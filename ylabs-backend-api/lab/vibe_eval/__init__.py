from .challenges import (
    BASELINE_CHALLENGES,
    PROJECT_V1_MISTAKES,
    get_challenge_definition,
    list_public_challenges,
    maybe_inject_planted_suggestion,
    build_explain_back_prompt_bundle,
    resolve_project_v1_mistake,
    inject_v1_mistake_naturally,
)
from .efficiency import analyze_cost_efficiency
from .judge import (
    JudgeUnavailableError,
    VIBE_RUBRIC,
    build_blinded_evidence_packet,
    evaluate_session_with_judge,
    score_session_deterministic,
)

__all__ = [
    "BASELINE_CHALLENGES",
    "PROJECT_V1_MISTAKES",
    "get_challenge_definition",
    "list_public_challenges",
    "maybe_inject_planted_suggestion",
    "build_explain_back_prompt_bundle",
    "resolve_project_v1_mistake",
    "inject_v1_mistake_naturally",
    "analyze_cost_efficiency",
    "JudgeUnavailableError",
    "VIBE_RUBRIC",
    "build_blinded_evidence_packet",
    "evaluate_session_with_judge",
    "score_session_deterministic",
    "scoring_worker",
]


def __getattr__(name):
    if name == "scoring_worker":
        from . import scoring_worker
        return scoring_worker
    if name in {
        "build_frozen_evidence_packet",
        "claim_scoring_job",
        "compute_evidence_checksum",
        "create_or_get_frozen_scoring_job",
        "dispatch_scoring_job",
        "execute_claimed_scoring_job",
        "is_job_lease_stale",
        "recover_stale_scoring_jobs",
    }:
        from . import scoring_worker
        return getattr(scoring_worker, name)
    raise AttributeError(name)
