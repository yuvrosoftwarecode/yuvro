# YLabs Vibe Coding Evaluation Engine — Architecture & Reference Documentation

The YLabs Vibe Coding Evaluation Engine evaluates **how candidates plan, collaborate with AI, critique recommendations, debug issues, make architectural choices, and validate working software** inside **Vitarka IDE**. Scoring is **project-centric**, **model-blind**, and **evidence-backed**.

---

## 1. Core Principles

1. **Same AI Path (`Yuvro AI Gateway`)**: All AI Mentor interactions during an evaluation attempt are authorized and logged server-side (`/api/lab/vibe-evaluation/<id>/ai-gateway/`) under a uniform **`50,000`-token budget**. Model selection (free default vs. BYOK) never changes marks.
2. **Project-Centric Evaluation**: The active `VitarkaProject` is the primary evaluated entity (`Project → Evaluation Attempt → Evidence & Snapshot → Fixed AI Judge → Project Report`). A project can accumulate multiple numbered attempts (`attempt_number = 1, 2, ...`), with all historical reports preserved independently.
3. **Model- & Identity-Blinded Fixed AI Judge**: Candidate name, email, college/institution, and AI model/provider metadata are stripped (`strip_identity_and_model`) before judging.
4. **Optional, Separate Explain-Back**: Candidates receive their primary 100-mark evaluation report immediately upon ending evaluation. Explain-Back is an optional verification activity that does **not** block scoring and never alters the primary 100-mark score.

---

## 2. Database Relationships

Defined in `ylabs-backend-api/lab/models.py` (migrations `0015`–`0018`):

- `VitarkaProject` → `VibeCodingSession` (`vibe_sessions`, scoped by `vitarka_project`, `project_key`, and `attempt_number`)
- `VibeCodingSession` & `VitarkaProject` → `VibeScoringJob` (`scoring_job` / `vibe_scoring_jobs`, 1-to-1 per attempt with immutable `frozen_evidence_packet`, SHA-256 `evidence_checksum`, worker lease/heartbeat, and retry tracking)
- `VibeCodingSession` & `VitarkaProject` → `VibeBehaviouralEvent` (`events` / `vibe_events`)
- `VibeCodingSession` & `VitarkaProject` → `VibeAIInteraction` (`ai_interactions` / `vibe_interactions`)
- `VibeCodingSession` & `VitarkaProject` → `VibeExplainBackSubmission` (`explain_back` / `vibe_explain_backs`, scoped by `attempt_number`)
- `VibeCodingSession` & `VitarkaProject` → `VibeEvaluationReport` (`report` / `vibe_reports`, 1-to-1 with `session`, scoped by `attempt_number`, storing `scoring_job_id` and `evidence_checksum`)

---

## 3. Evaluation Lifecycle

### Primary Scoring Lifecycle

```text
STARTED ──▶ ENDING ──▶ SCORING ──▶ COMPLETED
                          │
                          ▼ (Judge unavailable)
                   SCORING (FAILED) ──retry──▶ COMPLETED
```

1. **`STARTED` (Development & Background Tracking)**:
   - Candidate opens a project in Vitarka IDE (loaded directly from the backend, zero client project/file cache) and clicks **Start Evaluation**.
   - Backend locks candidate rows (`select_for_update()`), resumes an already-open session on the same project idempotently (`200`), or rejects starting while another project has an open session (`409 Conflict`).
   - Vitarka AI works normally while `vibeEvaluationService` records prompts, plan actions, code edits, debugging activity, and test executions.
2. **`ENDING` → `SCORING` (Triggered Immediately on End Evaluation)**:
   - Candidate clicks **End Evaluation** and confirms in the dialog (*"End Vibe Coding Evaluation?"*).
   - Pending background events are flushed before `POST /api/lab/vibe-evaluation/<id>/end/` is sent.
   - Backend freezes development tracking (`409 Conflict` `development_tracking_stopped` for subsequent dev events, plan actions, or decisions), captures an immutable `final_submission` workspace snapshot (never overwritten on retries), computes token/cost-efficiency telemetry, transitions `STARTED → ENDING → SCORING`, and launches the Fixed AI Judge in a durable background worker thread (independent of the candidate's HTTP connection, returning `202 Accepted` if still running or `200`/`503` when completed/failed).
3. **`COMPLETED` (Report Generated Immediately)**:
   - Backend transitions `SCORING → COMPLETED`, stores `scoring_status = "COMPLETED"`, and persists one `VibeEvaluationReport`.
   - Vitarka IDE opens `VibeReportModal` immediately with the 100-mark breakdown, strengths, areas requiring improvement, engineering decisions, debugging observations, recommendations, Blind AI Use Risk, and Cost Efficiency.

### Optional Post-Report Explain-Back (Separate)

- After `COMPLETED`, a candidate may optionally choose **Take Optional Explain-Back (8 min)** (`POST /start-explain-back/`).
- Backend keeps `status = "COMPLETED"` intact, sets `phase = "explain_back"` and an 8-minute (`480s`) deadline, generates 3 implementation-grounded questions + 1 AI-disabled code modification task, and enforces AI lockout (`403 ai_disabled` on `/ai-gateway/`).
- Manual or timer-expired submission (`POST /submit-explain-back/`) stores `VibeExplainBackSubmission` against the project and attempt number **without modifying, recalculating, or overwriting `VibeEvaluationReport`**.

---

## 4. Scoring Reliability, Retries & Idempotency

- **Persistent Database Scoring Jobs (`VibeScoringJob`)**: Because the project infrastructure has no external Celery/Redis/RQ queue, every evaluation attempt creates one unique `VibeScoringJob` row linked `1:1` to `VibeCodingSession` before background execution starts.
- **Frozen Immutable Evidence Packet + Checksum**: Before dispatching the worker, `scoring_worker.build_frozen_evidence_packet` snapshots the final workspace files, original V1 plan, modified plan history, behavioural events, AI interactions, engineering decisions, test runs, and cost-efficiency snapshot into `VibeScoringJob.frozen_evidence_packet` with a SHA-256 `evidence_checksum`. Every retry and crash recovery scores the exact same frozen packet after verifying checksum equality; the generated `VibeEvaluationReport` records matching `scoring_job_id` and `evidence_checksum`.
- **Worker Lease, Heartbeat & Backend Restart Recovery**: Workers claim jobs atomically inside `transaction.atomic()` (`select_for_update()`), setting a `worker_id` and `25s` `lease_expires_at` renewed every `7s` by a heartbeat. If the backend restarts mid-scoring and orphans an `IN_PROGRESS` job, stale leases are automatically reclaimed and re-dispatched by `GET /active/`, `POST /retry-scoring/`, or `python manage.py process_vibe_scoring_jobs`. Completed reports use `get_or_create` and are strictly immutable.
- **In-Flight, Failed & Exhausted States**: Concurrent clicks while an unexpired lease is `IN_PROGRESS` return `202 Accepted` (`VitarkaIDE` polls `/active/` every `2.5s`). Temporary YHub / Judge failures persist `status = "SCORING"`, `scoring_status = "FAILED"`, and `last_error`, returning `503 Service Unavailable`. Retries are capped at `MAX_SCORING_RETRIES = 5`.
- **Explicit Scoring Method Disclosure**: Primary AI Judge evaluations record `scoring_method = "ai_judge"`. Explicit deterministic fallback (`allow_fallback = True`) records `scoring_method = "deterministic_fallback"`, `judge_model = "deterministic-rubric-v1"`, and preserves `judge_failure_reason` (never masked as an AI-Judge score).

---

## 5. V1 Implementation Plan & Intentional Mistake Detection

- **On-Demand Triggering Only**: Neither opening a project nor starting an evaluation creates or opens a plan. V1 is created only when the candidate explicitly submits a request in AI Mentor **Plan** mode.
- **Predefined Backend-Only Mistakes**: Each project/framework type (`flask`, `fastapi`, `django`, `dsa`, `database`, `default`) maps deterministically to one realistic technical flaw integrated naturally into V1 (`inject_v1_mistake_naturally`) with zero labels or warning banners.
- **Immutable V1 & Granular Evidence**:
  - `session.original_plan` (and `plan_versions[0]`) stays immutable across subsequent edits.
  - Tracking distinguishes plan viewing (section/file inspection without inferring flaw discovery), questioning, asking AI to validate (`validated_with_ai`), `independently_identified` vs. `ai_assisted_identification`, plan/code `corrected`, `rejected`, and `proceeded_with_flaw`.
  - If V1 is never requested, `v1_plan_evidence.evidence_status` is recorded as `"unavailable"` with zero automatic penalty.
  - Hidden mistake definitions remain backend-only and are never returned to candidate UI or AI responses during an open session.

---

## 6. Durable Event Queue & Session Recovery

- While Vitarka IDE stores **zero** project/file caches locally (loading all workspaces from `/lab/vitarka-projects/`), unsent behavioural events in `vibeEvaluationService.ts` are durably persisted to `localStorage` (`yuvro_vibe_pending_events_<sessionId>`) with stable UUID `client_event_id`, `session_id`, and `project_key`.
- Queued events survive browser refreshes and temporary disconnections, flush automatically on reconnect (`online` event), session resume, manual sync click on the header unsent badge, and prior to **End Evaluation** (with last-mile `pending_events` also reconciled inside `POST /end/` before tracking freezes). Events are scope-checked by `session_id` and `project_key`, deduplicated on the backend by `metadata.client_event_id`, and removed from the active outbox only after backend confirmation (`accepted_client_event_ids`). On `409 development_tracking_stopped`, already-accepted IDs reconcile cleanly while late rejected events move to `yuvro_vibe_unreconciled_events_<sessionId>` and surface via `{pending/unreconciled}` header badges (never silently discarded); `401`/`403`/`404`/`5xx` and network errors preserve the active retry outbox.

---

## 7. 100-Mark Behavioural Rubric & Indicators

| Criterion | Max Marks | Primary Evidence |
|---|---:|---|
| 1. Implementation Plan Review | 15 | On-demand V1 inspection, questioning, modification/correction vs. immutable V1 (neutral when V1 unavailable) |
| 2. Prompt Engineering | 10 | Requirement clarity, context, constraints, meaningful follow-ups |
| 3. AI Response Evaluation | 15 | Critical evaluation of AI suggestions, V1/planted flaw handling, alternative requests |
| 4. Iterative Refinement | 10 | Incremental edits, feedback specificity, test validation |
| 5. Debugging & Troubleshooting | 15 | Error investigation, log/failure diagnosis, root cause, verified fixes |
| 6. Architectural Decision-Making | 15 | Auth/security boundaries, data modeling, trade-offs, documented decisions |
| 7. Testing & Validation | 10 | Test execution, edge/negative cases, API validation |
| 8. Completion & Self-Review | 10 | Implementation completeness, passing validation, final self-review, secure final code (no Explain-Back dependency) |
| **Total** | **100** | Evidence required for all awarded marks |

### Secondary Indicators (Separate from 100-Mark Score)
- **Blind AI Use Risk** (`Not Assessed` / `Low` / `Medium` / `High`): Defaults to `Not Assessed` when optional Explain-Back has not been attempted (unless blatantly unchallenged flaws indicate `Medium`). Never assigns `High` solely because Explain-Back was not taken.
- **AI Cost Efficiency** (`Efficient` / `Typical` / `Wasteful`): Analyzes token budget utilization (`50,000` cap) while protecting code-review and test-generation prompts from being flagged as waste.
- **Explain-Back Status**: `Not Assessed` unless the optional separate Explain-Back assessment is submitted.

---

## 8. Backend API Endpoints (`/api/lab/vibe-evaluation/`)

| Endpoint | Method | Behaviour |
|---|---|---|
| `/active/` | `GET` | Restores latest project session, recovers stale `SCORING` jobs automatically, and returns `explain_back_bundle` + `project_reports` history |
| `/project-reports/` | `GET` | Retrieves all historical `VibeEvaluationReport` records strictly for `project_id` / `project_key` |
| `/start/` | `POST` | Starts or resumes an evaluation attempt on a project (`409` if another project is open) |
| `/{id}/events/` | `POST` | Validates session/project scope, deduplicates by `client_event_id`, and returns `accepted_client_event_ids` (`201` or `409` once tracking ends) |
| `/{id}/plan-action/` | `POST` | Records plan actions (`generated`, `viewed`, `accepted`, `modified`, `rejected`) without mutating immutable V1 |
| `/{id}/decision/` | `POST` | Records architectural decisions & rationale |
| `/{id}/ai-gateway/` | `POST` | Pre-flight `authorize`, logs/proxies AI turns, injects V1/planted items, enforces `403` after end & `429` over budget |
| `/{id}/planted-action/` | `POST` | Records candidate reaction to an injected AI suggestion |
| `/{id}/end/` | `POST` | Reconciles `pending_events`, freezes dev tracking, creates `VibeScoringJob` with SHA-256 frozen evidence packet, dispatches Fixed AI Judge (`200`/`202`/`503`) |
| `/{id}/retry-scoring/` | `POST` | Claims failed or stale-leased `VibeScoringJob` up to `MAX_SCORING_RETRIES = 5` using the unchanged frozen evidence packet |
| `/{id}/complete/` | `POST` | Idempotent alias / recovery entry point into scoring pipeline |
| `/{id}/start-explain-back/` | `POST` | Starts optional 8-min Explain-Back after `COMPLETED` (never alters primary score) |
| `/{id}/submit-explain-back/` | `POST` | Saves optional Explain-Back submission separately against project & attempt |
| `/{id}/report/` | `GET` | Retrieves persisted `VibeEvaluationReport` for the session |

---

## 9. Operations & Verification Commands

```bash
# Apply database schema migrations
python manage.py migrate lab 0018

# Recover pending or stale-leased scoring jobs (one-shot or daemon mode)
python manage.py process_vibe_scoring_jobs --once

# Run Django/DRF integration tests against PostgreSQL
python manage.py test lab.tests_vibe_integration

# Run pure-Python evaluator unit tests & frontend outbox tests
python3 -m unittest ylabs-backend-api/lab/vibe_eval/tests_vibe_eval.py -v
cd ylabs-web && node --experimental-strip-types --test src/lib/__tests__/vibeEvaluation.test.ts
```
