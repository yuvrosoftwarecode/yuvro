"""Safe clean-up of spoken answers (speech-to-text output) before Alex, the scorer and the transcript.

Removes only what never carries meaning:
- standalone hesitation sounds: uh, uhh, um, umm, uhm, er, erm, hmm, hm, ah, ahh (not "uh-huh"/"mhm", which mean yes);
- ", you know," when it is a parenthetical between commas (never "do you know", "you know the answer");
- an immediately repeated word ("the the" -> "the"), except repeats that can be meaningful
  ("that that", "had had", "no no", "very very", numbers);
- a cut-off start of a word right before the full word ("de- developed" -> "developed").
Never touches code: fenced blocks and lines that look like code are kept exactly. If cleaning would leave
nothing (the answer was only "um"), the original text is returned unchanged.
The same rules are mirrored in ylabs-web/src/services/transcriptCleaner.ts (shared test cases).
"""
from __future__ import annotations

import re

_FILLER = r"(?:u+h+|u+h*m+|e+r+m+|er|h+m+|hm|a+h+)"
_KEEP_REPEATS = {"that", "had", "is", "no", "yes", "very", "so", "bye", "really", "many", "much", "ha", "go", "knock"}
_NUMBER_WORDS = {"zero", "oh", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"}
_CODE_LINE = re.compile(r"[;{}`]|==|=>|!=|\(\)|^\s*(def|class|return|import|from|for|while|if|elif|else|function|"
                        r"const|let|var|public|private|select|insert|update|delete|create|alter|drop)\b.*[(=:;,*]",
                        re.IGNORECASE)

# Filler at the start of the text or of a sentence, with its comma: "Uh, I have" -> "I have".
_START_FILLER = re.compile(rf"(^|[.!?]\s+)(?:{_FILLER}(?![\w'-])[,.…]?\s*)+(?=\S)", re.IGNORECASE)
# Filler between commas: "managed to, uh, develop" -> "managed to develop".
_COMMA_FILLER = re.compile(rf"\s*,\s*{_FILLER}(?![\w'-])\s*,\s*", re.IGNORECASE)
# Any other standalone filler, with a comma right after it: "I, um used" / "so um the".
_FILLER_ANY = re.compile(rf"(?<![\w'-])\s*{_FILLER}(?![\w'-])\s*,?", re.IGNORECASE)
_YOU_KNOW = re.compile(r"\s*,\s*you know\s*,\s*", re.IGNORECASE)
_REPEAT = re.compile(r"\b([A-Za-z]+)(?:[ \t]*,?[ \t]+\1\b)+", re.IGNORECASE)
_FRAGMENT = re.compile(r"\b([A-Za-z]{1,6})-\s+(\1[A-Za-z]+)\b", re.IGNORECASE)


def _repeat(match: re.Match) -> str:
    word = match.group(1)
    if word.lower() in _KEEP_REPEATS or word.lower() in _NUMBER_WORDS:
        return match.group(0)
    return word


def _upper_first(prefix: str, rest: str) -> str:
    return prefix + rest[:1].upper() + rest[1:]


def _clean_line(line: str) -> str:
    text = line
    text = _FRAGMENT.sub(lambda m: m.group(2), text)
    text = _YOU_KNOW.sub(" ", text)
    text = _COMMA_FILLER.sub(" ", text)
    text = _START_FILLER.sub(lambda m: m.group(1) + "\x00", text)          # mark: capitalise what follows
    text = _FILLER_ANY.sub(" ", text)
    text = _REPEAT.sub(_repeat, text)
    text = re.sub(r"\x00\s*(\S)", lambda m: m.group(1).upper(), text)
    text = text.replace("\x00", "")
    text = re.sub(r"\s+([,.!?;:])", r"\1", text)        # no space before punctuation
    text = re.sub(r",\s*([,.!?])", r"\1", text)         # ",." / ",," left by a removal
    text = re.sub(r"^[\s,.;:]+", "", text)              # nothing dangling at the start
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text.strip()


def clean_spoken_answer(text: str) -> str:
    """Clean transcript of a spoken answer; see the module docstring. Code is never changed."""
    if not text or not text.strip():
        return text or ""
    lines = text.split("\n")
    if len(lines) > 1 and any(l.strip().startswith("```") or _CODE_LINE.search(l) or re.match(r"^( {2,}|\t)\S", l)
                              for l in lines):
        return text.strip()  # a multi-line answer with code in it (coding round): never changed
    out: list[str] = []
    in_fence = False
    for line in text.split("\n"):
        if line.strip().startswith("```"):
            in_fence = not in_fence
            out.append(line)
            continue
        out.append(line if in_fence or _CODE_LINE.search(line) else _clean_line(line))
    cleaned = "\n".join(out).strip()
    return cleaned if re.search(r"[A-Za-z0-9]", cleaned) else text.strip()
