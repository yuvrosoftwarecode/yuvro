from rest_framework import serializers
from authentication.models import College, Department, get_user_college
from clubs.models import StudentClub
from skill_evaluation.models import (
    KnowledgeQuestionBank,
    KnowledgeQuestionFormat,
    LabQuestionBank,
    SystemDesignQuestionBank,
)
from core.storage import build_public_url

from .models import (
    Contest,
    ContestReferralLink,
    ContestRegistration,
    ContestSubmission,
    ContestQuestionActivity,
    default_questions_config,
    default_questions_random_config,
)

FORMAT_TO_CONTEST_TYPE = {
    KnowledgeQuestionFormat.MCQ: "mcq_single",
    KnowledgeQuestionFormat.MULTIPLE_SELECT: "mcq_multiple",
    KnowledgeQuestionFormat.CODING: "coding",
    KnowledgeQuestionFormat.DESCRIPTION: "descriptive",
}

CONTEST_TYPE_TO_FORMAT = {v: k for k, v in FORMAT_TO_CONTEST_TYPE.items()}


LEGACY_KNOWLEDGE_KEYS = ("mcq_single", "mcq_multiple", "coding", "descriptive")


def map_question_to_contest_item(q: KnowledgeQuestionBank) -> dict:
    """Normalize YLabs KnowledgeQuestionBank row to the contest question picker contract."""
    return {
        "id": str(q.id),
        "category": "knowledge",
        "type": FORMAT_TO_CONTEST_TYPE.get(q.format, "mcq_single"),
        "title": q.title,
        "content": q.content or q.description or "",
        "difficulty": (q.difficulty or "medium").lower(),
        "marks": q.marks or 0,
        "duration": q.duration_minutes or 0,
        "course": q.course or "",
        "topic": q.topic or "",
        "domain": q.domain or "",
        "categories": list(q.categories or []),
    }


def map_lab_question_to_contest_item(q: LabQuestionBank) -> dict:
    """Normalize YLabs LabQuestionBank row to the contest question picker contract."""
    return {
        "id": str(q.id),
        "category": "lab",
        "type": "lab",
        "title": q.title,
        "content": q.description or "",
        "difficulty": (q.difficulty or "medium").lower(),
        "marks": q.marks or 0,
        "duration": q.duration_minutes or 0,
        "course": "",
        "topic": q.scenario or "",
        "domain": q.domain or "",
        "lab_type": q.type or "",
        "categories": list(q.categories or []),
    }


def map_system_design_question_to_contest_item(q: SystemDesignQuestionBank) -> dict:
    """Normalize YLabs SystemDesignQuestionBank row to the contest question picker contract."""
    return {
        "id": str(q.id),
        "category": "system_design",
        "type": "system_design",
        "title": q.title,
        "content": q.description or "",
        "difficulty": (q.difficulty or "medium").lower(),
        "marks": q.marks or 0,
        "duration": q.duration_minutes or 0,
        "course": "",
        "topic": q.scenario_type or "",
        "domain": q.domain or "",
        "categories": list(q.categories or []),
    }


def _resolve_event_urls(events):
    if not isinstance(events, list):
        return []
    resolved = []
    for ev in events:
        if isinstance(ev, dict):
            item = dict(ev)
            for key in ("image_path", "screen_path"):
                val = item.get(key)
                if val and isinstance(val, str) and not val.startswith("http"):
                    item[key] = build_public_url(val) or val
            resolved.append(item)
        else:
            resolved.append(ev)
    return resolved


def user_can_manage_contest(user, contest) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if user.is_staff or user.is_superuser or user.is_admin():
        return True
    if user.is_college_club_head() or user.is_college_admin():
        if contest.created_by_id == user.id:
            return True
        college = get_user_college(user)
        if college and contest.club_id and getattr(contest.club, "college_id", None) == college.id:
            return True
        if (
            user.is_college_admin()
            and college
            and contest.allowed_colleges.filter(id=college.id).exists()
            and getattr(getattr(contest, "created_by", None), "role", "")
            in ("college_admin", "college_club_head")
        ):
            return True
    return False


class ContestSerializer(serializers.ModelSerializer):
    participants_count = serializers.SerializerMethodField()
    unique_candidates_count = serializers.SerializerMethodField()
    completed_count = serializers.SerializerMethodField()
    attempted_count = serializers.SerializerMethodField()
    is_registered = serializers.SerializerMethodField()
    my_submission_status = serializers.SerializerMethodField()
    my_submission_id = serializers.SerializerMethodField()
    my_submission_marks = serializers.SerializerMethodField()
    my_submission_is_passed = serializers.SerializerMethodField()
    my_submission_time_spent = serializers.SerializerMethodField()
    my_submission_answered_count = serializers.SerializerMethodField()
    my_submission_correct_count = serializers.SerializerMethodField()
    my_submission_total_questions = serializers.SerializerMethodField()
    my_submission_rank = serializers.SerializerMethodField()
    my_submission_violations = serializers.SerializerMethodField()
    total_questions_count = serializers.SerializerMethodField()
    questions_breakdown = serializers.SerializerMethodField()
    club = serializers.PrimaryKeyRelatedField(
        queryset=StudentClub.objects.all(), required=False, allow_null=True
    )
    club_name = serializers.CharField(source="club.name", read_only=True, default=None)
    created_by_name = serializers.SerializerMethodField()
    created_by_email = serializers.EmailField(source="created_by.email", read_only=True, default=None)
    created_by_role = serializers.CharField(source="created_by.role", read_only=True, default=None)
    can_manage = serializers.SerializerMethodField()
    referral_registrations_count = serializers.SerializerMethodField()
    allowed_colleges = serializers.PrimaryKeyRelatedField(
        many=True, queryset=College.objects.all(), required=False
    )
    allowed_departments = serializers.PrimaryKeyRelatedField(
        many=True, queryset=Department.objects.all(), required=False
    )
    allowed_colleges_details = serializers.SerializerMethodField()
    allowed_departments_details = serializers.SerializerMethodField()

    class Meta:
        model = Contest
        fields = [
            "id",
            "title",
            "organizer",
            "type",
            "status",
            "publish_status",
            "visibility",
            "club",
            "club_name",
            "start_datetime",
            "end_datetime",
            "registration_start_datetime",
            "registration_end_datetime",
            "allow_late_entry",
            "duration",
            "prize",
            "payment_type",
            "amount",
            "difficulty",
            "description",
            "instructions",
            "total_marks",
            "passing_marks",
            "enable_proctoring",
            "tab_switch_threshold",
            "violation_threshold",
            "questions_config",
            "questions_random_config",
            "participants_count",
            "unique_candidates_count",
            "completed_count",
            "attempted_count",
            "referral_registrations_count",
            "is_registered",
            "my_submission_status",
            "my_submission_id",
            "my_submission_marks",
            "my_submission_is_passed",
            "my_submission_time_spent",
            "my_submission_answered_count",
            "my_submission_correct_count",
            "my_submission_total_questions",
            "my_submission_rank",
            "my_submission_violations",
            "total_questions_count",
            "questions_breakdown",
            "open_for_all_colleges",
            "allowed_colleges",
            "allowed_colleges_details",
            "open_for_all_departments",
            "allowed_departments",
            "allowed_departments_details",
            "require_student_id",
            "public_registrations",
            "created_by",
            "created_by_name",
            "created_by_email",
            "created_by_role",
            "can_manage",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "status",
            "created_by",
            "created_by_name",
            "created_by_email",
            "created_by_role",
            "can_manage",
            "club_name",
            "created_at",
            "updated_at",
            "participants_count",
            "unique_candidates_count",
            "completed_count",
            "attempted_count",
            "referral_registrations_count",
            "is_registered",
            "my_submission_status",
            "my_submission_id",
            "my_submission_marks",
            "my_submission_is_passed",
            "my_submission_time_spent",
            "my_submission_answered_count",
            "my_submission_correct_count",
            "my_submission_total_questions",
            "my_submission_rank",
            "my_submission_violations",
            "total_questions_count",
            "questions_breakdown",
            "allowed_colleges_details",
            "allowed_departments_details",
        ]

    def _current_user(self):
        request = self.context.get("request")
        if request and getattr(request, "user", None) and request.user.is_authenticated:
            return request.user
        return None

    def _my_submission(self, obj):
        user = self._current_user()
        if not user:
            return None
        cache = self.context.setdefault("_my_submission_cache", {})
        key = (str(obj.id), str(user.id))
        if key not in cache:
            cache[key] = ContestSubmission.objects.filter(contest=obj, user=user).first()
        return cache[key]

    def get_is_registered(self, obj):
        user = self._current_user()
        if not user:
            return False
        return obj.registrations.filter(user=user).exists()

    def get_my_submission_status(self, obj):
        sub = self._my_submission(obj)
        return sub.status if sub else None

    def get_my_submission_id(self, obj):
        sub = self._my_submission(obj)
        return str(sub.id) if sub else None

    def get_my_submission_marks(self, obj):
        sub = self._my_submission(obj)
        return sub.marks if sub else None

    def get_my_submission_is_passed(self, obj):
        sub = self._my_submission(obj)
        if not sub or sub.status not in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return None
        return bool(sub.is_passed)

    def get_my_submission_time_spent(self, obj):
        sub = self._my_submission(obj)
        if not sub:
            return None
        if sub.total_time_spent:
            return round(float(sub.total_time_spent), 1)
        if sub.started_at and sub.submitted_at:
            return round(max(0.0, (sub.submitted_at - sub.started_at).total_seconds()), 1)
        return None

    def _my_question_activities(self, sub):
        if not sub:
            return []
        cache = self.context.setdefault("_my_qa_cache", {})
        key = str(sub.id)
        if key not in cache:
            cache[key] = list(
                sub.question_activities.filter(is_final_answer=True)
            )
        return cache[key]

    def get_my_submission_answered_count(self, obj):
        sub = self._my_submission(obj)
        if not sub:
            return None
        activities = self._my_question_activities(sub)
        if activities:
            count = 0
            for qa in activities:
                raw = (qa.answer_data or {}).get("raw") if isinstance(qa.answer_data, dict) else None
                if raw is not None and raw != "" and raw != []:
                    if isinstance(raw, dict):
                        if (raw.get("code") or "").strip():
                            count += 1
                    else:
                        count += 1
            return count
        answers = sub.answers or {}
        if isinstance(answers, dict):
            count = 0
            for val in answers.values():
                if val is None or val == "" or val == []:
                    continue
                if isinstance(val, dict):
                    if (val.get("code") or "").strip():
                        count += 1
                else:
                    count += 1
            return count
        return 0

    def get_my_submission_correct_count(self, obj):
        sub = self._my_submission(obj)
        if not sub or sub.status not in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return None
        activities = self._my_question_activities(sub)
        return sum(1 for qa in activities if qa.is_correct)

    def get_my_submission_total_questions(self, obj):
        sub = self._my_submission(obj)
        if not sub:
            return None
        if sub.question_ids:
            return len(sub.question_ids)
        return self.get_total_questions_count(obj)

    def get_my_submission_rank(self, obj):
        sub = self._my_submission(obj)
        if not sub or sub.status not in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return None
        all_subs = (
            ContestSubmission.objects.filter(contest=obj)
            .exclude(status=ContestSubmission.STATUS_CANCELLED)
            .order_by("-marks", "submitted_at")
            .values_list("id", flat=True)
        )
        for idx, sid in enumerate(all_subs, 1):
            if sid == sub.id:
                return idx
        return None

    def get_my_submission_violations(self, obj):
        sub = self._my_submission(obj)
        if not sub:
            return None
        non_violations = {
            "snapshot",
            "camera_enabled",
            "camera_disabled",
            "mic_enabled",
            "mic_disabled",
            "screen_share_started",
            "fullscreen_entered",
            "passport_photo_captured",
            "initial_screenshot_captured",
            "session_started",
            "navigation",
        }
        return sum(
            1
            for ev in (sub.proctoring_events or [])
            if isinstance(ev, dict) and ev.get("activity_type") not in non_violations
        )

    def get_questions_breakdown(self, obj):
        cfg = obj.questions_config or {}
        rcfg = obj.questions_random_config or {}
        lab_count = (
            (len(cfg.get("lab") or []) if isinstance(cfg.get("lab"), list) else 0)
            + (int(rcfg.get("lab") or 0) if rcfg.get("lab") else 0)
        )
        sd_count = (
            (
                len(cfg.get("system_design") or [])
                if isinstance(cfg.get("system_design"), list)
                else 0
            )
            + (int(rcfg.get("system_design") or 0) if rcfg.get("system_design") else 0)
        )
        know_count = (
            (
                len(cfg.get("knowledge") or [])
                if isinstance(cfg.get("knowledge"), list)
                else 0
            )
            + (int(rcfg.get("knowledge") or 0) if rcfg.get("knowledge") else 0)
        )
        for legacy_key in LEGACY_KNOWLEDGE_KEYS:
            if isinstance(cfg.get(legacy_key), list):
                know_count += len(cfg.get(legacy_key) or [])
            if rcfg.get(legacy_key):
                know_count += int(rcfg.get(legacy_key) or 0)
        return {
            "lab": lab_count,
            "knowledge": know_count,
            "system_design": sd_count,
        }

    def get_total_questions_count(self, obj):
        return sum(self.get_questions_breakdown(obj).values())

    def get_participants_count(self, obj):
        auth_count = obj.registrations.count()
        pub_count = len(obj.public_registrations or [])
        return auth_count + pub_count

    def get_unique_candidates_count(self, obj):
        reg_users = set(obj.registrations.values_list("user_id", flat=True))
        sub_users = set(obj.submissions.values_list("user_id", flat=True))
        pub_count = len(obj.public_registrations or [])
        return len(reg_users | sub_users) + pub_count

    def get_completed_count(self, obj):
        return obj.submissions.filter(
            status__in=[
                ContestSubmission.STATUS_SUBMITTED,
                ContestSubmission.STATUS_COMPLETED,
            ]
        ).count()

    def get_attempted_count(self, obj):
        return obj.submissions.exclude(
            status=ContestSubmission.STATUS_CANCELLED
        ).count()

    def get_allowed_colleges_details(self, obj):
        return [{"id": str(c.id), "name": c.name} for c in obj.allowed_colleges.all()]

    def get_allowed_departments_details(self, obj):
        return [{"id": str(d.id), "name": d.name} for d in obj.allowed_departments.all()]

    def get_created_by_name(self, obj):
        u = obj.created_by
        if not u:
            return None
        return f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username or u.email

    def get_can_manage(self, obj):
        return user_can_manage_contest(self._current_user(), obj)

    def get_referral_registrations_count(self, obj):
        return obj.registrations.filter(referred_by__isnull=False).count()

    def validate_questions_config(self, value):
        base = default_questions_config()
        if not value:
            return base
        if not isinstance(value, dict):
            raise serializers.ValidationError("questions_config must be a JSON object.")
        for key in base:
            items = value.get(key, [])
            if not isinstance(items, list):
                raise serializers.ValidationError(f"questions_config.{key} must be a list.")
            base[key] = [str(item) for item in items if item is not None]
        # Fold any legacy knowledge sub-type keys into knowledge without duplicates
        seen_knowledge = set(base["knowledge"])
        for legacy_key in LEGACY_KNOWLEDGE_KEYS:
            legacy_items = value.get(legacy_key)
            if isinstance(legacy_items, list):
                for item in legacy_items:
                    sid = str(item)
                    if item is not None and sid not in seen_knowledge:
                        base["knowledge"].append(sid)
                        seen_knowledge.add(sid)
        return base

    def validate_questions_random_config(self, value):
        base = default_questions_random_config()
        if not value:
            return base
        if not isinstance(value, dict):
            raise serializers.ValidationError("questions_random_config must be a JSON object.")
        for key in base:
            try:
                num = int(value.get(key, 0) or 0)
            except (TypeError, ValueError):
                raise serializers.ValidationError(
                    f"questions_random_config.{key} must be a non-negative integer."
                )
            if num < 0:
                raise serializers.ValidationError(
                    f"questions_random_config.{key} cannot be negative."
                )
            base[key] = num
        for legacy_key in LEGACY_KNOWLEDGE_KEYS:
            if value.get(legacy_key):
                try:
                    num = int(value.get(legacy_key) or 0)
                except (TypeError, ValueError):
                    raise serializers.ValidationError(
                        f"questions_random_config.{legacy_key} must be a non-negative integer."
                    )
                if num > 0:
                    base["knowledge"] += num
        return base

    def validate(self, attrs):
        instance = getattr(self, "instance", None)
        start_dt = attrs.get("start_datetime", getattr(instance, "start_datetime", None))
        end_dt = attrs.get("end_datetime", getattr(instance, "end_datetime", None))
        reg_start = attrs.get(
            "registration_start_datetime",
            getattr(instance, "registration_start_datetime", None),
        )
        reg_end = attrs.get(
            "registration_end_datetime",
            getattr(instance, "registration_end_datetime", None),
        )

        if start_dt and end_dt and end_dt <= start_dt:
            raise serializers.ValidationError(
                {"end_datetime": "End date/time must be after start date/time."}
            )
        if reg_start and reg_end and reg_end <= reg_start:
            raise serializers.ValidationError(
                {
                    "registration_end_datetime": "Registration end date/time must be after registration start date/time."
                }
            )
        if reg_start and start_dt and reg_start > start_dt:
            raise serializers.ValidationError(
                {
                    "registration_start_datetime": "Registration start date/time cannot be after contest start."
                }
            )
        if reg_end and end_dt and reg_end > end_dt:
            raise serializers.ValidationError(
                {
                    "registration_end_datetime": "Registration end date/time cannot be after contest end."
                }
            )

        total_marks = attrs.get("total_marks", getattr(instance, "total_marks", 100))
        passing_marks = attrs.get(
            "passing_marks", getattr(instance, "passing_marks", 60)
        )
        if total_marks is not None and passing_marks is not None and passing_marks > total_marks:
            raise serializers.ValidationError(
                {"passing_marks": "Passing marks cannot exceed total marks."}
            )

        payment_type = attrs.get(
            "payment_type", getattr(instance, "payment_type", Contest.PAYMENT_UNPAID)
        )
        amount = attrs.get("amount", getattr(instance, "amount", None))
        if payment_type == Contest.PAYMENT_PAID:
            if amount is None or float(amount) <= 0:
                raise serializers.ValidationError(
                    {"amount": "Amount must be greater than 0 for paid contests."}
                )
        elif payment_type == Contest.PAYMENT_UNPAID:
            attrs["amount"] = None

        difficulty = attrs.get("difficulty")
        if difficulty:
            attrs["difficulty"] = str(difficulty).upper()

        # Keep visibility and open_for_all_colleges synchronized
        if "visibility" in attrs:
            vis = attrs["visibility"]
            attrs["open_for_all_colleges"] = vis == Contest.VISIBILITY_PUBLIC
        elif "open_for_all_colleges" in attrs:
            open_all = bool(attrs["open_for_all_colleges"])
            attrs["visibility"] = (
                Contest.VISIBILITY_PUBLIC
                if open_all
                else Contest.VISIBILITY_SELECTED_COLLEGES
            )

        return attrs

    def to_internal_value(self, data):
        if isinstance(data, dict) and data.get("difficulty") is not None:
            data = dict(data)
            data["difficulty"] = str(data["difficulty"]).strip().upper()
        return super().to_internal_value(data)

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        if rep.get("difficulty"):
            rep["difficulty"] = str(rep["difficulty"]).lower()
        rep["visibility"] = (
            Contest.VISIBILITY_PUBLIC
            if instance.open_for_all_colleges
            else Contest.VISIBILITY_SELECTED_COLLEGES
        )
        return rep


class ContestReferralLinkSerializer(serializers.ModelSerializer):
    shared_by_name = serializers.SerializerMethodField()
    shared_by_email = serializers.EmailField(source="shared_by.email", read_only=True)
    shared_by_role = serializers.CharField(source="shared_by.role", read_only=True)
    registrations_count = serializers.SerializerMethodField()

    class Meta:
        model = ContestReferralLink
        fields = [
            "id",
            "contest",
            "shared_by",
            "shared_by_name",
            "shared_by_email",
            "shared_by_role",
            "code",
            "clicks_count",
            "registrations_count",
            "created_at",
        ]
        read_only_fields = fields

    def get_shared_by_name(self, obj):
        u = obj.shared_by
        return f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username or u.email

    def get_registrations_count(self, obj):
        return obj.registrations.count()


class ContestRegistrationSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    user_email = serializers.SerializerMethodField()
    college_name = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    referred_by_name = serializers.SerializerMethodField()
    referred_by_email = serializers.EmailField(
        source="referred_by.email", read_only=True, default=None
    )
    referral_code = serializers.CharField(
        source="referral_link.code", read_only=True, default=None
    )

    class Meta:
        model = ContestRegistration
        fields = [
            "id",
            "contest",
            "user",
            "user_name",
            "user_email",
            "college_name",
            "department_name",
            "student_id",
            "registered_at",
            "payment_status",
            "payment_id",
            "referred_by",
            "referred_by_name",
            "referred_by_email",
            "referral_code",
        ]
        read_only_fields = ["id", "registered_at"]

    def get_referred_by_name(self, obj):
        u = obj.referred_by
        if not u:
            return None
        return f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username or u.email

    def get_user_name(self, obj):
        return obj.user.get_full_name() or obj.user.username or obj.user.email

    def get_user_email(self, obj):
        return obj.user.email

    def get_college_name(self, obj):
        profile = getattr(obj.user, "profile", None)
        if profile and profile.college:
            return profile.college.name
        if profile and profile.college_other:
            return profile.college_other
        return "N/A"

    def get_department_name(self, obj):
        profile = getattr(obj.user, "profile", None)
        if profile and profile.department:
            return profile.department.name
        return "N/A"


class ContestQuestionActivitySerializer(serializers.ModelSerializer):
    question_title = serializers.SerializerMethodField()
    question_type = serializers.SerializerMethodField()
    max_marks = serializers.SerializerMethodField()
    camera_snapshots = serializers.SerializerMethodField()
    proctoring_activities = serializers.SerializerMethodField()

    class Meta:
        model = ContestQuestionActivity
        fields = [
            "id",
            "contest_submission",
            "question",
            "question_ref",
            "question_title",
            "question_type",
            "max_marks",
            "is_final_answer",
            "answer_data",
            "marks_obtained",
            "is_correct",
            "total_question_time",
            "answer_attempt_count",
            "has_violations",
            "violation_count",
            "navigation_activities",
            "proctoring_activities",
            "camera_snapshots",
            "screen_snapshots",
            "created_at",
        ]

    def get_question_title(self, obj):
        if obj.question:
            return obj.question.title
        return obj.question_ref or "Question"

    def get_question_type(self, obj):
        if obj.question:
            return FORMAT_TO_CONTEST_TYPE.get(obj.question.format, "mcq_single")
        return "mcq_single"

    def get_max_marks(self, obj):
        return obj.question.marks if obj.question else 0

    def get_camera_snapshots(self, obj):
        return _resolve_event_urls(obj.camera_snapshots)

    def get_proctoring_activities(self, obj):
        return _resolve_event_urls(obj.proctoring_activities)


class ContestSubmissionSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    user_email = serializers.SerializerMethodField()
    college_name = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    contest_title = serializers.CharField(source="contest.title", read_only=True)
    proctoring_events = serializers.SerializerMethodField()
    general_events = serializers.SerializerMethodField()
    question_activities = ContestQuestionActivitySerializer(many=True, read_only=True)

    class Meta:
        model = ContestSubmission
        fields = [
            "id",
            "contest",
            "contest_title",
            "user",
            "user_name",
            "user_email",
            "college_name",
            "department_name",
            "status",
            "marks",
            "started_at",
            "submitted_at",
            "completed_at",
            "is_passed",
            "total_time_spent",
            "question_ids",
            "answers",
            "proctoring_events",
            "general_events",
            "question_activities",
        ]

    def get_user_name(self, obj):
        return obj.user.get_full_name() or obj.user.username or obj.user.email

    def get_user_email(self, obj):
        return obj.user.email

    def get_college_name(self, obj):
        profile = getattr(obj.user, "profile", None)
        if profile and profile.college:
            return profile.college.name
        if profile and profile.college_other:
            return profile.college_other
        return "N/A"

    def get_department_name(self, obj):
        profile = getattr(obj.user, "profile", None)
        if profile and profile.department:
            return profile.department.name
        return "N/A"

    def get_proctoring_events(self, obj):
        return _resolve_event_urls(obj.proctoring_events)

    def get_general_events(self, obj):
        return _resolve_event_urls(obj.general_events)
