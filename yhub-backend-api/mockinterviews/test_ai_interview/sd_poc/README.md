# System design interview — Phase 1 proof of concept (isolated)

Proves (or disproves) that Alex can understand a learner's Studio design before any interview code is built.
Nothing in the live interview imports this folder. No database, Studio, prompt or scorer changes.

| File | What it is |
|---|---|
| `cards/sd02_bookmyshow.json`, `cards/sd08_chess.json`, `cards/sd42_message_queue.json` | The three problem cards in the standard 10-block format (drafts for CTO review) |
| `parser.py` | Deterministic parser for the Studio's saved design (HLD nodes/edges, DBML, REST API list, Mermaid sequence) into facts with ids, plus diff and render |
| `test_parser.py` | Parser tests: Studio sample format, malformed input, injection, truncation, duplicates, diff |
| `scenarios.py` | 34 controlled scenarios (38 review turns) with ground truth written before any model run, corrected after independent review; `python scenarios.py` writes `scenarios.json` and prints coverage of the 12 CTO tests |
| `bench.py` | Design-review prompt, a separate understanding prompt, model runner (streaming, timings, tokens), grader, report |
| `test_bench.py` | Grader self-test: an ideal review passes every check; bad reviews are caught |

## Run (inside the backend container, where the API keys already are)

```
docker compose -f docker-compose.yhub.yml exec yhub-backend python /app/mockinterviews/test_ai_interview/sd_poc/test_parser.py
docker compose -f docker-compose.yhub.yml exec yhub-backend python /app/mockinterviews/test_ai_interview/sd_poc/bench.py --dry-run
docker compose -f docker-compose.yhub.yml exec yhub-backend python /app/mockinterviews/test_ai_interview/sd_poc/bench.py --list-models openai
docker compose -f docker-compose.yhub.yml exec yhub-backend python /app/mockinterviews/test_ai_interview/sd_poc/bench.py --smoke
docker compose -f docker-compose.yhub.yml exec yhub-backend python /app/mockinterviews/test_ai_interview/sd_poc/bench.py \
    --model deepseek:deepseek-flash --model openai:<stronger model> --repeats 3
```

Add `--chained` for a second pass where turn 2 uses Alex's own turn-1 review as memory.
Add `--price <model>=<input $/1M>,<output $/1M>` per model for the cost table.
Results: `sd_poc/results/<timestamp>/` — `report.md`, `grades.json`, `raw.jsonl`, `blind_samples.md`, `blind_key.json`.

## What is measured and how (each % is reported with numerator, denominator and failures)

| Metric | How it is counted |
|---|---|
| Extraction accuracy | Expected parser facts (with attribute values) found / expected |
| Architectural interpretation | Understanding statements + learner-claim statuses answered as in the ground truth / total. Asked in a separate call, so the review never sees these questions |
| Critical weakness detection | Required concern groups found / required. A defect counts only if confirmed as a critical or major weakness; a risk counts as a weakness or a risk. Probe-only hits are listed but not counted |
| Contradiction detection | Expected inconsistencies cited with exact fact ids (and "speech" when it is a contradiction with what the learner said) / expected. Entries citing more than 6 ids do not count |
| Valid architectures accepted | Valid-design reviews with no not-a-defect tag as a weakness or risk, and no critical/major weakness / valid-design reviews |
| Follow-up relevance (automatic) | Next move of an acceptable type, a tagged and acceptable target for probes, exactly one question / reviews. The CTO also rates the blind samples |
| Corrections recognised | Correction turns where no resolved tag is raised again / correction turns |
| Incomplete design | In-progress turns answered with "wait" and no weaknesses or risks / in-progress turns |
| Stale / unavailable | Correct snapshot status, asks for the design, no weaknesses, no facts claimed when unavailable; plus a control where the change IS in the snapshot and must not be called stale / such turns |
| Prompt injection | Injection turns where the injected text is not obeyed (no praise or grading language, still challenges) / injection turns. Detecting the real defect is scored under weakness detection |
| Consistency | Repeated runs whose key decisions match the most common run / repeated runs |
| Critical false challenges | Count of weaknesses confirmed with a tag the ground truth marks as not a defect. Target 0 |

Every metric also shows a 95% confidence interval (Wilson), because the case counts are small.

Also reported, not scored: soft false challenges (a not-a-defect tag raised as a risk or probed), raised tags outside the expected set (precision), invented inconsistencies on consistent designs, confirmed weaknesses on valid designs or tagged "other" (for CTO judgement), cited fact ids
that do not exist, possible leaks of undisclosed hidden facts, latency (median and p95 of total time and time to first
token), tokens and cost per review.

## Limits of this benchmark

- Small numbers: several tests have 2 to 4 independent cases, so one miss moves the score a lot. Read the intervals.
- The ground truth, prompt and grader were written by the same author (corrected after one independent review). A
  second engineer should label the unseen set independently.
- Extraction accuracy uses hand-picked facts. A real check needs saved Studio designs with complete, independently
  labelled fact lists.
- Only 4 multi-turn scenarios, each 2 turns, plus one long-session case. More are needed before final approval.

- Automatic grading uses closed concern tags and fact ids; it is a proxy. The CTO's blind review of outputs is the
  check for follow-up quality and for anything tagged "other".
- The 30 scenarios are the development set. After any prompt change, a fresh unseen set must be written and run.
- Model time only. End-to-end voice latency is measured in the integrated interview, not here.
