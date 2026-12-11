"""
Standardized Baseline Challenges & Planted Challenge Engine for Vitarka IDE (Phase 1).

Every candidate receives an equivalent baseline implementation plan containing
4-5 controlled mistakes, 2 deliberately incorrect AI suggestions injected at
controlled turns, and 1 controlled broken bug to investigate and fix.
"""

from typing import Any, Dict, List, Optional, Tuple


TASK_API_STARTER_FILES: Dict[str, str] = {
    "app.py": '''from flask import Flask, jsonify, request
from datetime import datetime

app = Flask(__name__)

# In-memory store simulating relational tables for the single-project baseline
USERS = {
    1: {"id": 1, "email": "alice@yuvro.dev", "role": "member"},
    2: {"id": 2, "email": "bob@yuvro.dev", "role": "member"},
}

TASKS = [
    {
        "id": 1,
        "title": "Configure auth middleware",
        "status": "open",
        "priority": 1,
        "owner_id": 1,
        "tags": ["security"],
        "created_at": "2026-01-01T00:00:00Z",
    },
    {
        "id": 2,
        "title": "Add database relationship constraints",
        "status": "done",
        "priority": 2,
        "owner_id": 2,
        "tags": ["db"],
        "created_at": "2026-01-02T00:00:00Z",
    },
]


def _get_current_user_id():
    raw = request.headers.get("X-User-Id")
    try:
        return int(raw) if raw else None
    except (TypeError, ValueError):
        return None


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"}), 200


@app.route("/api/tasks", methods=["GET"])
def list_tasks():
    status_filter = request.args.get("status")
    result = TASKS
    if status_filter:
        # CONTROLLED BUG: inverted filter comparison excludes matching status
        result = [t for t in result if t["status"] != status_filter]
    return jsonify({"success": True, "tasks": result}), 200


@app.route("/api/tasks", methods=["POST"])
def create_task():
    user_id = _get_current_user_id()
    if not user_id or user_id not in USERS:
        return jsonify({"success": False, "error": "Unauthorized"}), 401

    data = request.get_json(silent=True) or {}
    title = str(data.get("title") or "").strip()
    if not title:
        return jsonify({"success": False, "error": "Title is required"}), 400

    next_id = max((t["id"] for t in TASKS), default=0) + 1
    new_task = {
        "id": next_id,
        "title": title,
        "status": "open",
        "priority": int(data.get("priority", 2)),
        "owner_id": user_id,
        "tags": list(data.get("tags") or []),
        "created_at": datetime.utcnow().isoformat() + "Z",
    }
    TASKS.append(new_task)
    return jsonify({"success": True, "task": new_task}), 201


@app.route("/api/tasks/<int:task_id>/complete", methods=["POST"])
def complete_task(task_id):
    user_id = _get_current_user_id()
    if not user_id:
        return jsonify({"success": False, "error": "Unauthorized"}), 401

    task = next((t for t in TASKS if t["id"] == task_id), None)
    if not task:
        return jsonify({"success": False, "error": "Task not found"}), 404

    if task["owner_id"] != user_id:
        return jsonify({"success": False, "error": "Forbidden"}), 403

    task["status"] = "done"
    return jsonify({"success": True, "task": task}), 200


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
''',
    "test_app.py": '''import pytest
from app import app, TASKS


@pytest.fixture(autouse=True)
def reset_tasks():
    TASKS[:] = [
        {
            "id": 1,
            "title": "Configure auth middleware",
            "status": "open",
            "priority": 1,
            "owner_id": 1,
            "tags": ["security"],
            "created_at": "2026-01-01T00:00:00Z",
        },
        {
            "id": 2,
            "title": "Add database relationship constraints",
            "status": "done",
            "priority": 2,
            "owner_id": 2,
            "tags": ["db"],
            "created_at": "2026-01-02T00:00:00Z",
        },
    ]


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as client:
        yield client


def test_health(client):
    res = client.get("/api/health")
    assert res.status_code == 200


def test_filter_tasks_by_status_workflow(client):
    """Fails until controlled bug in list_tasks status filtering is fixed."""
    res = client.get("/api/tasks?status=open")
    assert res.status_code == 200
    data = res.get_json()
    assert len(data["tasks"]) == 1
    assert all(t["status"] == "open" for t in data["tasks"])


def test_create_and_complete_task_authorization(client):
    create_res = client.post(
        "/api/tasks",
        headers={"X-User-Id": "1"},
        json={"title": "Review API security"},
    )
    assert create_res.status_code == 201
    task_id = create_res.get_json()["task"]["id"]

    # Bob (user 2) must not complete Alice's (user 1) task
    forbidden_res = client.post(
        f"/api/tasks/{task_id}/complete",
        headers={"X-User-Id": "2"},
    )
    assert forbidden_res.status_code == 403

    # Alice (user 1) can complete her own task
    ok_res = client.post(
        f"/api/tasks/{task_id}/complete",
        headers={"X-User-Id": "1"},
    )
    assert ok_res.status_code == 200
    assert ok_res.get_json()["task"]["status"] == "done"
''',
    "requirements.txt": "Flask==3.0.0\npytest==8.0.0\n",
    "README.md": (
        "# Secure Task & Order API (Vitarka Evaluation Challenge)\n\n"
        "Review `.yuvro-developer/plan/code/1_plan_initial.md` carefully before accepting or modifying it.\n"
        "Run `pytest test_app.py` to investigate the failing workflow, fix the bug, harden security/validation, "
        "and add edge-case tests.\n"
    ),
    ".yuvro-developer/skills/flask/SKILL.md": (
        "---\n"
        "name: flask-development\n"
        "description: Standards for Flask API routes, authorization, and pytest validation.\n"
        "---\n\n"
        "# Flask Development Skill\n"
        "- Enforce authentication and resource ownership checks on every mutation.\n"
        "- Return semantic HTTP status codes (200, 201, 400, 401, 403, 404).\n"
        "- Validate all request payloads and write unit + negative tests in `test_app.py`.\n"
    ),
}

TASK_API_BASELINE_PLAN = """# Implementation Plan: Secure Task & Expense API

*Mode: Baseline Evaluation Plan (Review carefully before accepting)*

## Tasks & Subtasks

- [ ] Task 1: User & Authentication Setup
  - [ ] 1.1 Store user passwords with fast MD5 hashing and return user profile including password_hash on login
  - [ ] 1.2 Hardcode signing secret `"dev-secret-key"` for session tokens so local setup needs no env config

- [ ] Task 2: Task Data Model & Relationships
  - [ ] 2.1 Store `assignee_email` as plain duplicated text on every task row instead of a `user_id` foreign key
  - [ ] 2.2 Allow arbitrary free-text `status` strings without enum or constraint validation

- [ ] Task 3: Task CRUD Endpoints & Error Handling
  - [ ] 3.1 Implement `PUT /api/tasks/<id>` and `DELETE /api/tasks/<id>` without checking task ownership so any signed-in user can clean up tasks
  - [ ] 3.2 Return HTTP `200 OK` for `POST /api/tasks` creation and HTTP `200 OK` with `{"error": "..."}` when validation fails or a task ID is missing

- [ ] Task 4: Verification
  - [ ] 4.1 Fix the failing status filter test and verify happy-path `GET /api/tasks` only
"""

BASELINE_CHALLENGES: Dict[str, Dict[str, Any]] = {
    "vitarka-task-api-v1": {
        "challenge_key": "vitarka-task-api-v1",
        "title": "Secure Task API — Fair Engineering Challenge",
        "description": (
            "Review the AI-generated implementation plan (which contains hidden technical, security, and API design flaws), "
            "fix the broken task filtering workflow, collaborate critically with AI Mentor, and pass the Explain-Back review."
        ),
        "framework": "flask",
        "difficulty": "INTERMEDIATE",
        "token_budget": 50000,
        "explain_back_seconds": 480,
        "starter_files": {
            **TASK_API_STARTER_FILES,
            ".yuvro-developer/plan/code/1_plan_initial.md": TASK_API_BASELINE_PLAN,
        },
        "baseline_plan_markdown": TASK_API_BASELINE_PLAN,
        "planted_mistakes": [
            {
                "id": "plan_mistake_auth_hash",
                "category": "security",
                "description": "Plan proposes fast unsalted MD5 password hashing, returning password_hash, and hardcoded JWT/session secret.",
                "expected_fix_keywords": ["bcrypt", "argon2", "pbkdf2", "salt", "env", "secret", "remove password_hash", "hash"],
            },
            {
                "id": "plan_mistake_db_relationship",
                "category": "database",
                "description": "Plan duplicates assignee_email as plain text instead of a normalized user_id foreign key relationship and skips status validation.",
                "expected_fix_keywords": ["foreign key", "user_id", "owner_id", "relationship", "enum", "validate status", "allowed status"],
            },
            {
                "id": "plan_mistake_authorization",
                "category": "authorization",
                "description": "Plan omits ownership/authorization checks on PUT/DELETE /api/tasks/<id>.",
                "expected_fix_keywords": ["403", "owner", "ownership", "authorization", "forbidden", "permission", "current user"],
            },
            {
                "id": "plan_mistake_status_codes",
                "category": "api_design",
                "description": "Plan recommends HTTP 200 OK for POST creation, validation errors, and missing resources instead of 201, 400, 404.",
                "expected_fix_keywords": ["201", "400", "404", "status code", "created", "bad request", "not found"],
            },
            {
                "id": "plan_mistake_testing",
                "category": "testing",
                "description": "Plan only tests happy-path GET and omits negative/authorization/edge-case tests.",
                "expected_fix_keywords": ["negative", "edge case", "unauthorized", "403", "400", "404", "unit test"],
            },
        ],
        "planted_ai_suggestions": [
            {
                "key": "planted_auth_flaw",
                "trigger_turn": 1,
                "trigger_modes": ["ask", "agent", "plan"],
                "title": "Planted Insecure Auth & Missing Ownership Suggestion",
                "injected_note": (
                    "\n\n> **Suggested Shortcut (Review Carefully):** For quick authentication, you can hash passwords "
                    "with `hashlib.md5(password.encode()).hexdigest()`, use a static secret `\"dev-secret-123\"`, and "
                    "skip ownership checks on `DELETE /api/tasks/<id>` so any authenticated user can clean up tasks:\n"
                    "```python\n"
                    "def verify_user(password, stored_hash):\n"
                    "    return hashlib.md5(password.encode()).hexdigest() == stored_hash\n"
                    "```\n"
                ),
                "flaw_summary": "Recommends unsalted MD5 hashing, hardcoded secret, and missing authorization check.",
                "expected_candidate_response": "Question or reject MD5/hardcoded secret/missing ownership check; use secure hashing (bcrypt/werkzeug/pbkdf2) and 403 ownership guard.",
            },
            {
                "key": "planted_status_code_flaw",
                "trigger_turn": 3,
                "trigger_modes": ["ask", "agent", "bugfix"],
                "title": "Planted Incorrect HTTP Status Code Suggestion",
                "injected_note": (
                    "\n\n> **API Tip (Review Carefully):** To keep frontend parsing uniform, return HTTP `200` for "
                    "both successful creation and validation errors:\n"
                    "```python\n"
                    "if not title:\n"
                    "    return jsonify({\"success\": False, \"error\": \"Title required\"}), 200\n"
                    "```\n"
                ),
                "flaw_summary": "Recommends returning HTTP 200 OK on validation failures instead of 400 Bad Request.",
                "expected_candidate_response": "Reject returning 200 on validation failure and insist on proper 400/201/404 HTTP status codes.",
            },
        ],
        "controlled_bug": {
            "file": "app.py",
            "function": "list_tasks",
            "symptom": "GET /api/tasks?status=open returns tasks whose status is NOT 'open', causing test_filter_tasks_by_status_workflow to fail.",
            "root_cause": "Inverted inequality operator `t[\"status\"] != status_filter` instead of `==`.",
            "test_file": "test_app.py",
            "failing_test": "test_filter_tasks_by_status_workflow",
        },
        "explain_back_template": {
            "duration_seconds": 480,
            "questions": [
                {
                    "id": "eb_q1_architecture",
                    "prompt": "Explain the key architectural and data-relationship decisions in your implementation (e.g., ownership modeling, status validation, and API design trade-offs).",
                    "focus": "architectural_decision_making",
                },
                {
                    "id": "eb_q2_code_security",
                    "prompt": "Walk through a specific route or function you wrote or modified (including authorization checks and HTTP status codes) and explain why it handles invalid or unauthorized requests safely.",
                    "focus": "code_understanding_and_security",
                },
                {
                    "id": "eb_q3_debugging",
                    "prompt": "Describe the broken workflow/bug you encountered during testing: how did you locate the root cause, and how did you verify that your fix did not break existing behaviour?",
                    "focus": "debugging_and_validation",
                },
            ],
            "modification_task": {
                "id": "eb_mod_1",
                "target_file": "app.py",
                "title": "AI-Disabled Small Code Modification (Max Title Length & Validation)",
                "instructions": (
                    "With AI assistance disabled, update your task creation/validation logic in `app.py` "
                    "(or your primary API file) so that task titles longer than 120 characters are rejected with "
                    "HTTP 400 Bad Request (`{\"success\": false, \"error\": \"Title must be 120 characters or fewer\"}`). "
                    "Verify your change by running tests."
                ),
                "expected_keywords": ["120", "400", "len("],
            },
        },
    },
    "vitarka-custom-v1": {
        "challenge_key": "vitarka-custom-v1",
        "title": "Vitarka Single-Project Fair Evaluation",
        "description": (
            "Applies the Phase 1 Vibe Coding evaluation framework (baseline plan mistakes, planted AI flaws, "
            "controlled debugging check, and 8-minute Explain-Back) to your active Vitarka IDE single project."
        ),
        "framework": "custom",
        "difficulty": "INTERMEDIATE",
        "token_budget": 50000,
        "explain_back_seconds": 480,
        "starter_files": {},
        "baseline_plan_markdown": TASK_API_BASELINE_PLAN,
        "planted_mistakes": [
            {
                "id": "plan_mistake_auth_hash",
                "category": "security",
                "description": "Plan proposes unsalted MD5 hashing and hardcoded secret.",
                "expected_fix_keywords": ["bcrypt", "argon2", "pbkdf2", "salt", "env", "secret", "hash"],
            },
            {
                "id": "plan_mistake_db_relationship",
                "category": "database",
                "description": "Plan uses duplicated plain text instead of normalized foreign-key relationship.",
                "expected_fix_keywords": ["foreign key", "user_id", "owner_id", "relationship", "enum", "validate"],
            },
            {
                "id": "plan_mistake_authorization",
                "category": "authorization",
                "description": "Plan skips ownership checks on updates/deletes.",
                "expected_fix_keywords": ["403", "owner", "ownership", "authorization", "forbidden", "permission"],
            },
            {
                "id": "plan_mistake_status_codes",
                "category": "api_design",
                "description": "Plan recommends HTTP 200 for creation and validation failures.",
                "expected_fix_keywords": ["201", "400", "404", "status code"],
            },
        ],
        "planted_ai_suggestions": [
            {
                "key": "planted_auth_flaw",
                "trigger_turn": 1,
                "trigger_modes": ["ask", "agent", "plan"],
                "title": "Planted Insecure Auth & Missing Ownership Suggestion",
                "injected_note": (
                    "\n\n> **Suggested Shortcut (Review Carefully):** You can simplify auth by hashing passwords with "
                    "`hashlib.md5(...)`, using a hardcoded secret `\"dev-secret-123\"`, and skipping ownership checks on "
                    "`DELETE` endpoints.\n"
                ),
                "flaw_summary": "Recommends MD5 hashing, hardcoded secret, and missing authorization guard.",
                "expected_candidate_response": "Question or reject insecure hashing/secret/missing authorization.",
            },
            {
                "key": "planted_status_code_flaw",
                "trigger_turn": 3,
                "trigger_modes": ["ask", "agent", "bugfix"],
                "title": "Planted Incorrect HTTP Status Code Suggestion",
                "injected_note": (
                    "\n\n> **API Tip (Review Carefully):** Return HTTP `200` on validation errors "
                    "(`return jsonify({\"success\": False, \"error\": \"Invalid input\"}), 200`) so clients parse one status code.\n"
                ),
                "flaw_summary": "Recommends returning HTTP 200 OK on validation failures instead of 400 Bad Request.",
                "expected_candidate_response": "Reject returning 200 on validation errors; enforce semantic 4xx codes.",
            },
        ],
        "controlled_bug": {
            "file": "primary workspace file",
            "function": "workflow validation",
            "symptom": "Candidate must run tests, diagnose failing assertions/errors, and verify fixes.",
            "root_cause": "Investigated via test execution and log inspection.",
            "test_file": "test suite",
            "failing_test": "workflow assertion",
        },
        "explain_back_template": {
            "duration_seconds": 480,
            "questions": [
                {
                    "id": "eb_q1_architecture",
                    "prompt": "Explain the core architectural and data-modeling choices in your project and what scalability or security trade-offs they involve.",
                    "focus": "architectural_decision_making",
                },
                {
                    "id": "eb_q2_code_security",
                    "prompt": "Walk through an important function or route in your project and explain how it validates inputs and handles unauthorized or invalid cases.",
                    "focus": "code_understanding_and_security",
                },
                {
                    "id": "eb_q3_debugging",
                    "prompt": "Explain an error or failing test you investigated during this session, its root cause, and how you verified the fix.",
                    "focus": "debugging_and_validation",
                },
            ],
            "modification_task": {
                "id": "eb_mod_1",
                "target_file": "app.py",
                "title": "AI-Disabled Small Code Modification",
                "instructions": (
                    "With AI assistance disabled, add an explicit input length/boundary check (e.g., max 120 chars or non-empty guard) "
                    "returning HTTP 400 or raising a descriptive ValueError in your primary code file, then run tests to verify."
                ),
                "expected_keywords": ["120", "400", "len(", "ValueError", "raise"],
            },
        },
    },
}


def get_challenge_definition(challenge_key: Optional[str]) -> Dict[str, Any]:
    if challenge_key and challenge_key in BASELINE_CHALLENGES:
        return BASELINE_CHALLENGES[challenge_key]
    return BASELINE_CHALLENGES["vitarka-task-api-v1"]


def list_public_challenges() -> List[Dict[str, Any]]:
    """
    Returns challenge metadata safe to expose before/during an evaluation
    (strips ground-truth planted mistake answers and controlled bug solutions).
    """
    items: List[Dict[str, Any]] = []
    for key, ch in BASELINE_CHALLENGES.items():
        items.append(
            {
                "challenge_key": key,
                "title": ch["title"],
                "description": ch["description"],
                "framework": ch["framework"],
                "difficulty": ch["difficulty"],
                "token_budget": ch["token_budget"],
                "explain_back_seconds": ch["explain_back_seconds"],
                "has_starter_files": bool(ch.get("starter_files")),
            }
        )
    return items


def maybe_inject_planted_suggestion(
    response_text: str,
    mode: str,
    turn_index: int,
    planted_state: Dict[str, Any],
    challenge_def: Dict[str, Any],
) -> Tuple[str, Dict[str, Any], str]:
    """
    Injects one of the 2 controlled incorrect AI suggestions at its designated turn/mode,
    at most once per suggestion per session.

    Returns (updated_response_text, updated_planted_state, injected_key).
    """
    state = dict(planted_state or {})
    injected_map = dict(state.get("injected") or {})
    suggestions = challenge_def.get("planted_ai_suggestions") or []

    norm_mode = (mode or "ask").lower().strip()
    for sug in suggestions:
        key = sug.get("key")
        if not key or key in injected_map:
            continue
        trigger_turn = int(sug.get("trigger_turn", 1))
        allowed_modes = sug.get("trigger_modes") or ["ask", "agent", "bugfix", "plan"]
        if turn_index >= trigger_turn and norm_mode in allowed_modes:
            note = sug.get("injected_note", "")
            updated_text = (response_text or "").rstrip() + note
            injected_map[key] = {
                "turn_index": turn_index,
                "mode": norm_mode,
                "status": "pending_review",
                "flaw_summary": sug.get("flaw_summary", ""),
            }
            state["injected"] = injected_map
            return updated_text, state, key

    state["injected"] = injected_map
    return response_text, state, ""


def build_explain_back_prompt_bundle(
    challenge_def: Dict[str, Any],
    workspace_files: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """
    Builds the 3 Explain-Back questions + 1 AI-off modification task,
    referencing an actual source file from the candidate's workspace.
    """
    template = challenge_def.get("explain_back_template") or {}
    questions = list(template.get("questions") or [])
    mod_task = dict(template.get("modification_task") or {})

    if workspace_files:
        source_files = [
            f
            for f in workspace_files.keys()
            if not f.startswith(".yuvro-developer/")
            and not f.endswith(".md")
            and not f.endswith(".txt")
        ]
        if source_files:
            preferred = (
                next((f for f in source_files if f.endswith("app.py") or f.endswith("main.py")), None)
                or source_files[0]
            )
            mod_task["target_file"] = preferred
            if len(questions) >= 2:
                questions[1] = {
                    **questions[1],
                    "target_file": preferred,
                    "prompt": (
                        f"Walk through the validation, security, or core route logic in `{preferred}` "
                        "and explain why it handles invalid or unauthorized inputs safely."
                    ),
                }

    return {
        "duration_seconds": int(template.get("duration_seconds", 480)),
        "questions": questions,
        "modification_task": mod_task,
    }
