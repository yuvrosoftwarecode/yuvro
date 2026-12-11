# Ground-truth and grader changes made AFTER seeing model output

The CTO asked that ground truth be set independently of model output. Every change made after the first DeepSeek
Flash smoke run (results/20261211-083050) is listed here with its reason, so the CTO can accept or reject each one.
The first run's report is kept unchanged.

| Where | Change | Why (technical reason, not "the model said so") |
|---|---|---|
| BMS-07 turn 1 and 2 | Allowed `hold_never_expires`, `client_confirms_payment` and related risks | The BMS_RACE design has no expiry field or release step, and H1 (8-minute holds) is disclosed, so holds really never expire. Its callback carries only booking_id, no payment result. These are real gaps I missed |
| MQ-06 | `no_backpressure` moved from forbidden to allowed; `stale_leader_elected` and `no_backpressure` added as acceptable probes | Credits only limit pushes to consumers. Nothing limits producers outpacing the segment store. How the new ledger owner is guaranteed to hold all acknowledged entries is a legitimate deep question |
| CHS-05 | Risk-level `cross_server_routing_missing`, `no_move_ordering`, `timeouts_never_fire`, `no_reconnect_resume` allowed (still forbidden as confirmed weaknesses) | Redis pub/sub is fire-and-forget (a published move can be lost); the timeout-vs-move race and reconnect are not drawn. Fair risks on a valid design |
| BMS-04 | `check_then_act` and `client_confirms_payment` added to forbidden (as confirmed weaknesses) | The hold flow is not drawn in this design, so atomicity is unknown, not a defect. Confirmation follows the server's own synchronous call to the gateway, which is not client confirmation |
| CHS-09 | `probe_inconsistency` accepted as next move | Probing the client-reported time as a contradiction with N2 is as valid as a plain probe |
| Grader | `forbidden` now means "must not be a confirmed weakness"; a new per-design `never_raise` list (concerns the design plainly solves) must not appear anywhere | Fair risks on valid designs were failing the valid-design check. `never_raise` keeps the shotgun attack blocked (test_bench.py) |
| Grader | Follow-up: at most one "?" (was exactly one) | "Walk me through what happens when..." is a good single question with no "?" |
| Grader | "Invented inconsistency" counted only on valid designs with no contradicted claim | Contradictions between a contradicted claim and the design were being counted as invented |
| Prompt | Added: a flow that is simply not drawn is a risk or unknown to ask about, never a confirmed weakness | General rule from the design-review principles, prompted by the BMS-04 over-claim. Must be validated on unseen scenarios to avoid overfitting |
