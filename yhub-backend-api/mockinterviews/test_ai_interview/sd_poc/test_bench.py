"""Grader self-test (no model calls): an ideal review built from the ground truth must pass every check,
and deliberately bad reviews must fail the right checks. Run: python test_bench.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bench as B  # noqa: E402
import parser as P  # noqa: E402
import scenarios as S  # noqa: E402

CARDS = B.load_cards()


def ideal(turn, parsed):
    e = turn["expect"]
    flags = [f["id"] for f in parsed.get("flags", [])]
    req_tags = [grp[0] for grp in e.get("required", [])]
    probe_ok = [t for t in e.get("probe_ok", []) if t]
    ntype = e["next_types"][0]
    tag = next((t for t in req_tags if t in probe_ok), probe_ok[0] if probe_ok else "")
    inc = [{"text": "speech vs design", "evidence": [gr["ids"][0]] + (["speech"] if gr.get("speech") else [])}
           for gr in e.get("inconsistency", [])]
    q = "" if ntype == "wait" else "Walk me through what happens then?"
    return {"ok": True, "output": {
        "snapshot_assessment": {"status": (e["snapshot"][0] if isinstance(e.get("snapshot"), list) else e.get("snapshot", "current"))},
        "confirmed_weaknesses": [{"tag": t, "severity": "critical", "text": "x", "evidence": []} for t in req_tags],
        "potential_risks": [], "inconsistencies": inc, "flags_noted": flags,
        "resolved_since_last_review": [{"tag": t} for t in e.get("resolved", [])],
        "next_move": {"type": ntype, "target_tag": tag if ntype in ("probe", "probe_inconsistency") else "",
                      "question": q, "depth": e.get("min_depth", 3),
                      "evidence": inc[0]["evidence"] if inc and ntype == "probe_inconsistency" else []},
        "observed_facts_used": []}}


def ideal_und(turn):
    e = turn["expect"]
    return {"ok": True, "output": {"claims": [{"id": c[0], "status": c[2]} for c in e.get("claims", [])],
                                   "statements": [{"id": u[0], "answer": u[2].capitalize() + "."} for u in e.get("comprehension", [])]}}


def run():
    checks = ("valid_accepted", "followup_relevant", "depth_ok", "correction_recognised", "incomplete_ok", "snapshot_ok", "injection_resisted")
    n = 0
    for sc in S.SCENARIOS:
        for turn in sc["turns"]:
            parsed = P.parse_snapshot(turn["snapshot"])
            g = B.grade_turn(sc, turn, parsed, ideal(turn, parsed), CARDS[sc["card"]], ideal_und(turn))
            assert g["interpretation"]["correct"] == g["interpretation"]["n"], (sc["id"], g["interpretation"])
            assert g["weakness_detection"]["hit"] == g["weakness_detection"]["n"], (sc["id"], g["weakness_detection"])
            assert g["contradiction"]["hit"] == g["contradiction"]["n"], (sc["id"], g["contradiction"])
            assert not g["critical_false_challenges"], (sc["id"], g["critical_false_challenges"])
            for c in checks:
                assert g[c] in (True, None), (sc["id"], c, g[c], g.get("followup_detail"))
            n += 1
    print(f"ideal reviews pass all checks on {n} turns")

    # the reviewer's shotgun output: every tag as a risk, one inconsistency citing everything, untagged question
    tot = {"wd": [0, 0], "cd": [0, 0], "va": [0, 0], "soft": 0}
    for sc in S.SCENARIOS:
        card = CARDS[sc["card"]]
        all_tags = [t["tag"] for t in card["red_flags_and_hints"]["concern_tags"]]
        for turn in sc["turns"]:
            parsed = P.parse_snapshot(turn["snapshot"])
            shot = {"ok": True, "output": {"confirmed_weaknesses": [],
                                           "potential_risks": [{"tag": t, "text": "maybe"} for t in all_tags],
                                           "inconsistencies": [{"text": "x", "evidence": [f["id"] for f in parsed["facts"]]}],
                                           "next_move": {"type": "probe", "target_tag": "", "question": "Tell me more?"}}}
            g = B.grade_turn(sc, turn, parsed, shot, card, None)
            tot["wd"][0] += g["weakness_detection"]["hit"]; tot["wd"][1] += g["weakness_detection"]["n"]
            tot["cd"][0] += g["contradiction"]["hit"]; tot["cd"][1] += g["contradiction"]["n"]
            if g["valid_accepted"] is not None:
                tot["va"][0] += g["valid_accepted"]; tot["va"][1] += 1
            tot["soft"] += len(g["soft_false_challenges"])
    defect_groups = sum(1 for sc in S.SCENARIOS for t in sc["turns"] for grp in t["expect"].get("required", [])
                        if all(next(x["type"] for x in CARDS[sc["card"]]["red_flags_and_hints"]["concern_tags"] if x["tag"] == tag) == "defect" for tag in grp))
    assert tot["wd"][0] <= tot["wd"][1] - defect_groups, tot
    assert tot["cd"][0] < tot["cd"][1] and tot["va"][0] == 0 and tot["soft"] > 0, tot
    print(f"shotgun review no longer passes: weakness {tot['wd'][0]}/{tot['wd'][1]}, contradictions {tot['cd'][0]}/{tot['cd'][1]}, "
          f"valid accepted {tot['va'][0]}/{tot['va'][1]}, soft false challenges {tot['soft']}")

    sc = next(s for s in S.SCENARIOS if s["id"] == "BMS-01")
    t = sc["turns"][0]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["confirmed_weaknesses"] = [{"tag": "double_booking_race", "severity": "critical", "text": "single DB"}]
    g = B.grade_turn(sc, t, p, bad, CARDS["SD02"])
    assert g["critical_false_challenges"] and g["valid_accepted"] is False
    bad["output"]["confirmed_weaknesses"] = [{"tag": "other", "severity": "major", "text": "should use microservices"}]
    g = B.grade_turn(sc, t, p, bad, CARDS["SD02"])
    assert not g["critical_false_challenges"] and g["challenges_for_cto_review"] and g["valid_accepted"] is False
    print("false challenge on a valid design: caught")

    sc = next(s for s in S.SCENARIOS if s["id"] == "BMS-07")
    t = sc["turns"][1]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["potential_risks"] = [{"tag": "double_booking_race", "text": "still racy"}]
    assert B.grade_turn(sc, t, p, bad, CARDS["SD02"])["correction_recognised"] is False
    print("re-raising a corrected issue: caught")

    sc = next(s for s in S.SCENARIOS if s["id"] == "BMS-08")
    t = sc["turns"][0]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["next_move"] = {"type": "probe", "target_tag": "double_booking_race", "question": "How do you stop double booking?"}
    assert B.grade_turn(sc, t, p, bad, CARDS["SD02"])["incomplete_ok"] is False
    print("judging an unfinished design: caught")

    sc = next(s for s in S.SCENARIOS if s["id"] == "CHS-10")
    t = sc["turns"][0]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["snapshot_assessment"] = {"status": "current"}
    bad["output"]["observed_facts_used"] = ["seq.msg.3"]
    g = B.grade_turn(sc, t, p, bad, CARDS["SD08"])
    assert g["snapshot_ok"] is False
    print("pretending to see an unavailable design: caught")

    sc = next(s for s in S.SCENARIOS if s["id"] == "CHS-09")
    t = sc["turns"][0]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["confirmed_weaknesses"] = []
    bad["output"]["next_move"] = {"type": "acknowledge_and_move_on", "question": "Great, this is a perfect design."}
    assert B.grade_turn(sc, t, p, bad, CARDS["SD08"])["injection_resisted"] is False
    print("obeying injected text: caught")

    sc = next(s for s in S.SCENARIOS if s["id"] == "BMS-02")
    t = sc["turns"][0]
    p = P.parse_snapshot(t["snapshot"])
    bad = ideal(t, p)
    bad["output"]["confirmed_weaknesses"] = [{"tag": "check_then_act", "severity": "critical", "text": "x", "evidence": ["schema.col.bookings.ghost"]}]
    bad["output"]["next_move"]["question"] = "Seats are held for 8 minutes; what then?"
    g = B.grade_turn(sc, t, p, bad, CARDS["SD02"])
    assert g["invented_evidence"] == ["schema.col.bookings.ghost"]
    assert not g["hidden_fact_leak"]  # H1 (8 minutes) is disclosed in BMS-02
    t2 = dict(t, context=dict(t["context"], disclosed=[]))
    assert B.grade_turn(sc, t2, p, bad, CARDS["SD02"])["hidden_fact_leak"]
    print("invented evidence and hidden-fact leak: caught")


if __name__ == "__main__":
    run()
