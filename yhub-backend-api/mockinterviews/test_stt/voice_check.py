"""TEST mock interview: is this the learner's own voice? (speaker check on the voice service)

Only active when the browser asks for it (?voice_check=1, sent by the TEST interview page only); the real
interview's connection is unchanged.

How it works:
- Every committed segment's audio (PCM16, 16 kHz) is turned into a voice print (WeSpeaker ResNet34, ONNX,
  run on the CPU through sherpa-onnx; about 0.1-0.3 s per segment, off the event loop).
- Enrolment: the browser says which segments are the learner (their lips were moving, or no camera) with
  {"type": "voice_enroll", "segment": id}. The profile is the average of those prints (at least 2 segments and
  4 s of speech before it is used); a print that doesn't fit the others is not enrolled.
- Every segment then gets {"type": "voice", "segment", "verdict": match | other | unsure | enrolling, "score", "ms"}.
  Thresholds from a check on recorded voices: same speaker 0.57-0.92 (later answers vs profile 0.66-0.80),
  different speakers at most 0.40 (0.33 vs a profile). Between OTHER and MATCH = unsure (the lip check decides).
- Profiles live in memory per interview session (the voice service is one process); a reconnect keeps them.
- If sherpa-onnx or the model is missing, the check is off (no "voice" messages): the browser falls back to
  the lip check only. The model (26 MB) is downloaded once from GitHub into a cache folder.
"""
from __future__ import annotations

import asyncio
import logging
import os
import threading
import time
import urllib.request
from pathlib import Path

logger = logging.getLogger("mockinterviews.test_stt")

MODEL_URL = os.environ.get(
    "VOICE_CHECK_MODEL_URL",
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx",
)
MODEL_PATH = Path(os.environ.get("VOICE_CHECK_MODEL_PATH", "/tmp/yuvro-voice/wespeaker_en_voxceleb_resnet34.onnx"))
SAMPLE_RATE = 16000
MATCH = float(os.environ.get("VOICE_CHECK_MATCH", "0.50"))      # at or above: the learner
OTHER = float(os.environ.get("VOICE_CHECK_OTHER", "0.42"))      # below (with enough audio): someone else
MIN_SEGMENT_S = 1.2            # shorter segments are "unsure" (too little audio for a reliable print)
ENROL_MIN_S = 4.0              # profile used once this much enrolled speech ...
ENROL_MIN_SEGMENTS = 2         # ... from at least this many segments
ENROL_MAX = 8                  # prints kept in a profile
ENROL_FIT = 0.45               # a new enrolment print must be this close to the profile so far
MAX_SEGMENT_S = 20
PROFILE_TTL_S = 4 * 3600

_extractor = None
_state = "idle"                # idle | loading | ready | unavailable
_lock = threading.Lock()
_profiles: dict[str, dict] = {}


def _load() -> None:
    global _extractor, _state
    try:
        import sherpa_onnx  # noqa: F401
        if not MODEL_PATH.exists():
            MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = MODEL_PATH.with_suffix(".part")
            logger.info("Voice check: downloading the voice model (26 MB) ...")
            with urllib.request.urlopen(MODEL_URL, timeout=60) as r, open(tmp, "wb") as f:
                while True:
                    block = r.read(1 << 16)
                    if not block:
                        break
                    f.write(block)
            if tmp.stat().st_size < 1_000_000:
                raise RuntimeError("voice model download looks incomplete")
            tmp.rename(MODEL_PATH)
        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(MODEL_PATH), num_threads=2)
        _extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
        _state = "ready"
        logger.info("Voice check ready")
    except Exception as exc:  # noqa: BLE001 - the lip check still works without it
        _state = "unavailable"
        logger.warning("Voice check unavailable: %s", exc)


def ensure_loaded() -> str:
    """Starts loading the model in the background (once); returns the current state."""
    global _state
    with _lock:
        if _state == "idle":
            _state = "loading"
            threading.Thread(target=_load, name="voice-check-load", daemon=True).start()
    return _state


def _print(pcm: bytes, rate: int = SAMPLE_RATE):
    import numpy as np
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    stream = _extractor.create_stream()
    stream.accept_waveform(rate, audio)
    stream.input_finished()
    vec = np.array(_extractor.compute(stream), dtype=np.float32)
    n = float(np.linalg.norm(vec))
    return vec / n if n else vec


def _profile(session_id: str) -> dict:
    now = time.time()
    for k in [k for k, p in _profiles.items() if now - p["at"] > PROFILE_TTL_S]:
        _profiles.pop(k, None)
    p = _profiles.setdefault(session_id, {"prints": [], "seconds": 0.0, "segments": 0, "at": now})
    p["at"] = now
    return p


def _mean(prints):
    import numpy as np
    m = np.mean(np.stack(prints), axis=0)
    n = float(np.linalg.norm(m))
    return m / n if n else m


def _ready(p: dict) -> bool:
    return p["segments"] >= ENROL_MIN_SEGMENTS and p["seconds"] >= ENROL_MIN_S


class VoiceCheck:
    """One per WebSocket connection (TEST interview only)."""

    def __init__(self, session_id: str, rate: int = SAMPLE_RATE):
        self.session_id = session_id
        self.rate = int(rate or SAMPLE_RATE)
        self.audio: dict[int, bytearray] = {}
        self.prints: dict[int, tuple] = {}      # segment -> (print, seconds)
        self.enrol_wanted: set[int] = set()
        ensure_loaded()

    @property
    def on(self) -> bool:
        return _state == "ready"

    def add(self, segment: int, pcm: bytes) -> None:
        buf = self.audio.setdefault(segment, bytearray())
        if len(buf) < MAX_SEGMENT_S * self.rate * 2:
            buf.extend(pcm)
        if len(self.audio) > 30:
            self.audio.pop(next(iter(self.audio)))

    def drop(self, segment: int) -> None:
        self.audio.pop(segment, None)

    async def check(self, segment: int) -> dict | None:
        """Voice verdict for a committed segment (None when the check is off)."""
        pcm = bytes(self.audio.pop(segment, b""))
        if not self.on or not pcm:
            return None
        seconds = len(pcm) / (2 * self.rate)
        started = time.monotonic()
        vec = await asyncio.get_running_loop().run_in_executor(None, _print, pcm, self.rate)
        self.prints[segment] = (vec, seconds)
        if len(self.prints) > 30:
            self.prints.pop(next(iter(self.prints)))
        if segment in self.enrol_wanted:
            self.enrol(segment)
        p = _profile(self.session_id)
        out = {"type": "voice", "segment": segment, "seconds": round(seconds, 1),
               "ms": round((time.monotonic() - started) * 1000), "profile": _ready(p)}
        if not _ready(p):
            out.update(verdict="enrolling", score=None)
            return out
        score = float(_mean(p["prints"]) @ vec)
        verdict = "match" if score >= MATCH else ("other" if score < OTHER and seconds >= MIN_SEGMENT_S else "unsure")
        if seconds < MIN_SEGMENT_S and verdict != "match":
            verdict = "unsure"
        out.update(verdict=verdict, score=round(score, 2))
        return out

    def enrol(self, segment: int) -> str:
        """The browser says this segment was the learner (lips moving / no camera). Returns what happened."""
        if not self.on:
            return "off"
        got = self.prints.get(segment)
        if not got:
            self.enrol_wanted.add(segment)   # print not ready yet: enrolled when it is
            return "later"
        self.enrol_wanted.discard(segment)
        vec, seconds = got
        if seconds < MIN_SEGMENT_S:
            return "too_short"
        p = _profile(self.session_id)
        if p["prints"]:
            fit = float(_mean(p["prints"]) @ vec)
            if fit < ENROL_FIT:
                return f"not_enrolled (fit {fit:.2f})"
            if _ready(p) and (len(p["prints"]) >= ENROL_MAX or fit < 0.6):
                return "not_needed"
        p["prints"] = (p["prints"] + [vec])[-ENROL_MAX:]
        p["seconds"] += seconds
        p["segments"] += 1
        return "enrolled"
