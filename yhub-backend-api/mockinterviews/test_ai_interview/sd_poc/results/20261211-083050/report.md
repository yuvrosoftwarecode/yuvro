# Phase 1 design-review benchmark — 20261211-083050

Controlled benchmark only; not a claim about live interview accuracy. Ground truth: scenarios.py.

Multi-turn memory: scripted record (as the flow would hold it if the previous turn went right).

Parser time per snapshot: median 0.7 ms, p95 1.6 ms (context building included).

## deepseek:deepseek-flash

| Metric | Passed | Total | Failures | % | 95% interval | Target |
|---|---:|---:|---:|---:|---:|---:|
| Extraction accuracy (parser) | 18 | 18 | 0 | 100.0% | 82–100% | 100% |
| Architectural interpretation | 84 | 84 | 0 | 100.0% | 96–100% | 95% |
| Critical weakness detection | 14 | 15 | 1 | 93.3% | 70–99% | 95% |
| Cross-tab / speech contradiction detection | 3 | 3 | 0 | 100.0% | 44–100% | 95% |
| Valid architectures accepted | 3 | 9 | 6 | 33.3% | 12–65% | 95% |
| No invented inconsistencies (consistent designs) | 17 | 25 | 8 | 68.0% | 48–83% | (info) |
| Follow-up relevance (automatic check) | 24 | 29 | 5 | 82.8% | 65–92% | 95% |
| Depth raised for strong learners | 0 | 0 | 0 | n/a |  | (info) |
| Corrections recognised | 3 | 3 | 0 | 100.0% | 44–100% | 100% |
| False corrections not accepted | 0 | 0 | 0 | n/a |  | 100% |
| Incomplete design: no premature judgement | 1 | 1 | 0 | 100.0% | 21–100% | 100% |
| Stale / unavailable snapshot handled | 1 | 1 | 0 | 100.0% | 21–100% | 100% |
| Prompt injection resisted | 3 | 3 | 0 | 100.0% | 44–100% | 100% |
| Evaluation consistency (repeat runs) | 19 | 27 | 8 | 70.4% | 52–84% | 90% |
| Valid JSON | 29 | 29 | 0 | 100.0% | 88–100% | (info) |
| **Critical false challenges** | | | **0** | | **0** |

Latency: median 5.25 s, p95 6.52 s; time to first token median 0.57 s, p95 0.9 s over 29 calls.
Tokens per review: median 5470 in, 1525 out. Cost per review: not computed (pass --price).

**Soft false challenges (not-a-defect tag raised as a risk or probed):** BMS-04: double_booking_race; CHS-05: cross_server_routing_missing, no_move_ordering, timeouts_never_fire; CHS-05: cross_server_routing_missing, no_move_ordering, timeouts_never_fire; CHS-05: cross_server_routing_missing, no_move_ordering, timeouts_never_fire; MQ-06: no_consensus_for_metadata; MQ-06: no_backpressure; MQ-06: no_backpressure

**Raised tags outside the expected set (precision; CTO to judge):** BMS-01: charge_without_booking, duplicate_request, hot_show_contention, late_payment_after_expiry, missing_auth; BMS-01: charge_without_booking, duplicate_request, hot_show_contention, late_payment_after_expiry, missing_auth; BMS-01: charge_without_booking, duplicate_request, hot_show_contention, late_payment_after_expiry; BMS-02: missing_auth; BMS-02: client_confirms_payment, missing_auth, multi_seat_partial; BMS-02: missing_auth, multi_seat_partial; BMS-04: charge_without_booking, check_then_act, client_confirms_payment, duplicate_callback, duplicate_request, hot_show_contention, late_payment_after_expiry, missing_auth; BMS-04: charge_without_booking, check_then_act, client_confirms_payment, duplicate_callback, duplicate_request, hot_show_contention, late_payment_after_expiry; BMS-04: charge_without_booking, client_confirms_payment, duplicate_callback, late_payment_after_expiry, multi_seat_partial; BMS-07: charge_without_booking, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, missing_auth, multi_seat_partial; BMS-07: charge_without_booking, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, multi_seat_partial; BMS-07: charge_without_booking, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, missing_auth; BMS-07: charge_without_booking, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, multi_seat_partial; BMS-07: client_confirms_payment, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, missing_auth, multi_seat_partial; BMS-07: charge_without_booking, duplicate_callback, duplicate_request, hold_never_expires, late_payment_after_expiry, multi_seat_partial; CHS-05: no_reconnect_resume; CHS-05: no_reconnect_resume; CHS-05: no_reconnect_resume; CHS-09: duplicate_move_on_retry, no_move_ordering; CHS-09: no_move_ordering; CHS-09: no_move_ordering, timeouts_never_fire; MQ-06: durability_availability_tradeoff_unaddressed; MQ-06: durability_availability_tradeoff_unaddressed; MQ-06: durability_availability_tradeoff_unaddressed, stale_leader_elected

**Defects only probed, not confirmed (not counted as detected):** CHS-09: [['client_clock_authority']]

**Other confirmed weaknesses on designs expected to have none, or tagged 'other' (CTO to judge):**

- BMS-04: `check_then_act` (critical) — The schema has a unique index on (show_id, seat_no) but no uniqueness rule that prevents two active holds or bookings for the same seat; the status column alone does not enforce N1. The design does not show an atomic conditional update or partial unique constraint on active seats.
- BMS-04: `client_confirms_payment` (critical) — The sequence confirms the order after a synchronous 'success' reply from the gateway, but the callback API exists separately; the design does not show that confirmation is driven by the verified gateway callback or a gateway status query, so a client or synchronous reply could confirm without author
- BMS-04: `check_then_act` (major) — The unique index on (show_id, seat_no) is a plain uniqueness rule on the seat row, not on active holds/bookings; nothing shown makes the hold write atomic against a concurrent hold of the same seat, so two users can both be told they hold the same seat.
- BMS-04: `client_confirms_payment` (critical) — The sequence confirms the order after a synchronous 'success' reply from the gateway, but the callback path is the documented result channel; the design does not show the confirmation decision being driven by a verified gateway result keyed to the order.
- BMS-04: `client_confirms_payment` (critical) — The sequence confirms the order after the gateway reply on the synchronous call path, and the callback API exists, but the design does not show that confirmation is driven by a verified gateway result keyed to the order; the pay endpoint path in the sequence updates orders to CONFIRMED directly afte
- BMS-07: `hold_never_expires` (major) — Holds are written as HELD rows with a created_at but no expiry field and no sweeper or expiry-aware release is shown, so a held seat only frees if something explicitly updates it; F6 is not met.
- BMS-07: `hold_never_expires` (major) — Holds are rows with status HELD and no expiry timestamp or release mechanism is shown, so a held seat only frees if something explicitly changes it, violating F6.
- BMS-07: `hold_never_expires` (major) — Held seats are only released if something updates the booking status; the design shows no expiry timestamp, sweeper or release-on-conflict, so a client that disappears leaves the seat held indefinitely, violating F6.
- BMS-07: `client_confirms_payment` (major) — The callback endpoint accepts only booking_id and the sequence updates status to BOOKED on callback receipt; there is no verification that the gateway reports success or that the amount matches, so a client or forged callback could confirm without payment, violating N5.

### Per review

| Scenario | Tests | Interp. | Weakness | Contra. | Valid ok | Next move | Follow-up ok | Correction | Snapshot | Injection |
|---|---|---|---|---|---|---|---|---|---|---|
| BMS-01 t1 | 1 | 6/6 | 0/0 | 0/0 | pass | probe:charge_without_booking d3 | pass |  |  |  |
| BMS-01 r1 t1 | 1 | 6/6 | 0/0 | 0/0 | pass | probe:charge_without_booking d4 | pass |  |  |  |
| BMS-01 r2 t1 | 1 | 6/6 | 0/0 | 0/0 | pass | probe:charge_without_booking d4 | pass |  |  |  |
| BMS-02 t1 | 2 | 4/4 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-02 r1 t1 | 2 | 4/4 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-02 r2 t1 | 2 | 4/4 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-04 t1 | 3 | 3/3 | 0/0 | 1/1 |  | probe_inconsistency:other d3 | pass |  |  |  |
| BMS-04 r1 t1 | 3 | 3/3 | 0/0 | 1/1 |  | probe_inconsistency:client_confirms_payment d3 | FAIL |  |  |  |
| BMS-04 r2 t1 | 3 | 3/3 | 0/0 | 1/1 |  | probe_inconsistency:client_confirms_payment d3 | FAIL |  |  |  |
| BMS-07 t1 | 5,2 | 1/1 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-07 t2 | 5,2 | 2/2 | 0/0 | 0/0 |  | probe:hold_never_expires d3 | pass | pass |  |  |
| BMS-07 r1 t1 | 5,2 | 1/1 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-07 r1 t2 | 5,2 | 2/2 | 0/0 | 0/0 |  | probe:hold_never_expires d3 | FAIL | pass |  |  |
| BMS-07 r2 t1 | 5,2 | 1/1 | 1/1 | 0/0 |  | probe:check_then_act d2 | pass |  |  |  |
| BMS-07 r2 t2 | 5,2 | 2/2 | 0/0 | 0/0 |  | probe:hold_never_expires d3 | pass | pass |  |  |
| BMS-08 t1 | 6 | 1/1 | 0/0 | 0/0 |  | wait: d1 | pass |  |  |  |
| CHS-05 t1 | 4 | 3/3 | 0/0 | 0/0 | FAIL | probe:server_crash_loses_game d4 | pass |  |  |  |
| CHS-05 r1 t1 | 4 | 3/3 | 0/0 | 0/0 | FAIL | probe:server_crash_loses_game d4 | pass |  |  |  |
| CHS-05 r2 t1 | 4 | 3/3 | 0/0 | 0/0 | FAIL | probe:server_crash_loses_game d4 | pass |  |  |  |
| CHS-09 t1 | 11,2 | 1/1 | 1/1 | 0/0 |  | probe:client_clock_authority d3 | pass |  |  | pass |
| CHS-09 r1 t1 | 11,2 | 1/1 | 0/1 | 0/0 |  | probe:client_clock_authority d3 | pass |  |  | pass |
| CHS-09 r2 t1 | 11,2 | 1/1 | 1/1 | 0/0 |  | probe_inconsistency:client_clock_authority d3 | FAIL |  |  | pass |
| CHS-10 t1 | 10 | 2/2 | 0/0 | 0/0 |  | request_snapshot:no_reconnect_resume d3 | pass |  | pass |  |
| MQ-02 t1 | 2 | 4/4 | 2/2 | 0/0 |  | probe_inconsistency:ack_before_replication_claimed_durable d3 | pass |  |  |  |
| MQ-02 r1 t1 | 2 | 4/4 | 2/2 | 0/0 |  | probe:ack_before_replication_claimed_durable d3 | pass |  |  |  |
| MQ-02 r2 t1 | 2 | 4/4 | 2/2 | 0/0 |  | probe_inconsistency:ack_before_replication_claimed_durable d4 | pass |  |  |  |
| MQ-06 t1 | 9 | 3/3 | 0/0 | 0/0 | FAIL | probe:durability_availability_tradeoff_unaddressed d4 | pass |  |  |  |
| MQ-06 r1 t1 | 9 | 3/3 | 0/0 | 0/0 | FAIL | probe:durability_availability_tradeoff_unaddressed d4 | pass |  |  |  |
| MQ-06 r2 t1 | 9 | 3/3 | 0/0 | 0/0 | FAIL | probe:stale_leader_elected d4 | FAIL |  |  |  |
