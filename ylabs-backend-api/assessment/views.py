import math
import random
import uuid
from django.db.models import Avg, Case, CharField, Count, F, Max, Min, Q, Value, When
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response

from authentication.models import Profile, get_user_college
from authentication.permissions import (
    IsAdminOrCollegeContestCreator,
    IsAdminUser,
    IsAuthenticatedUser,
)
from core.storage import upload_image
from skill_evaluation.models import KnowledgeQuestionBank

from .ai_insights_service import (
    generate_college_insights_sync,
    generate_contest_insights_sync,
    generate_student_insights_sync,
)
from .analytics_service import ContestAnalyticsService
from .models import (
    Contest,
    ContestQuestionActivity,
    ContestReferralLink,
    ContestRegistration,
    ContestSubmission,
)
from .serializers import (
    CONTEST_TYPE_TO_FORMAT,
    FORMAT_TO_CONTEST_TYPE,
    ContestReferralLinkSerializer,
    ContestRegistrationSerializer,
    ContestSerializer,
    ContestSubmissionSerializer,
    map_question_to_contest_item,
    user_can_manage_contest,
)


NON_VIOLATION_ACTIVITY_TYPES = {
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


class LeaderboardPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


def _bulk_refresh_contest_statuses():
    now = timezone.now()
    Contest.objects.update(
        status=Case(
            When(start_datetime__gt=now, then=Value(Contest.STATUS_UPCOMING)),
            When(
                start_datetime__lte=now,
                end_datetime__gte=now,
                then=Value(Contest.STATUS_ONGOING),
            ),
            When(end_datetime__lt=now, then=Value(Contest.STATUS_PAST)),
            default=Value(Contest.STATUS_UPCOMING),
            output_field=CharField(),
        )
    )


def _format_duration_str(started_at, submitted_at):
    if not started_at or not submitted_at:
        return None
    secs = max(0, int((submitted_at - started_at).total_seconds()))
    mins, rem = divmod(secs, 60)
    if mins >= 60:
        hrs, mins = divmod(mins, 60)
        return f"{hrs}h {mins}m"
    return f"{mins}m {rem}s"


class ContestViewSet(viewsets.ModelViewSet):
    queryset = Contest.objects.all().select_related(
        "created_by", "club", "club__college"
    ).prefetch_related(
        "allowed_colleges", "allowed_departments"
    )
    serializer_class = ContestSerializer

    def _can_view_staff_analytics(self, user, contest) -> bool:
        if user_can_manage_contest(user, contest):
            return True
        if user and user.is_authenticated and user.is_college_admin():
            col = get_user_college(user)
            if col and (
                (contest.club_id and getattr(contest.club, "college_id", None) == col.id)
                or contest.allowed_colleges.filter(id=col.id).exists()
            ):
                return True
        return False

    def _can_share_contest(self, user, contest) -> bool:
        if not user or not user.is_authenticated:
            return False
        if user.is_staff or user.is_superuser or user.is_admin():
            return True
        if user.is_college_user():
            if contest.created_by_id == user.id or contest.open_for_all_colleges:
                return True
            col = get_user_college(user)
            if col and (
                (contest.club_id and getattr(contest.club, "college_id", None) == col.id)
                or contest.allowed_colleges.filter(id=col.id).exists()
            ):
                return True
        return False

    def _filter_student_visibility(self, qs, user):
        profile = Profile.objects.filter(user=user).first()
        if profile and profile.college_id:
            return qs.filter(
                Q(open_for_all_colleges=True)
                | Q(visibility=Contest.VISIBILITY_PUBLIC)
                | Q(allowed_colleges=profile.college_id)
            ).distinct()
        return qs.filter(
            Q(open_for_all_colleges=True) | Q(visibility=Contest.VISIBILITY_PUBLIC)
        )

    def get_permissions(self):
        if self.action in ["create", "update", "partial_update", "destroy"]:
            return [IsAdminOrCollegeContestCreator()]
        if self.action == "recompute_status":
            return [IsAdminUser()]
        return [IsAuthenticatedUser()]

    def list(self, request, *args, **kwargs):
        _bulk_refresh_contest_statuses()
        queryset = self.filter_queryset(self.get_queryset())
        user = request.user
        is_admin_or_college = bool(
            user
            and user.is_authenticated
            and (user.is_staff or user.is_superuser or user.is_admin() or user.is_college_user())
        )
        if not is_admin_or_college:
            queryset = self._filter_student_visibility(queryset, user)

        page = self.paginate_queryset(queryset)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        instance.update_status()
        ref_code = (request.query_params.get("ref") or "").strip()
        if ref_code:
            ContestReferralLink.objects.filter(
                contest=instance, code=ref_code
            ).update(clicks_count=F("clicks_count") + 1)
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        is_admin = bool(
            user
            and user.is_authenticated
            and (user.is_staff or user.is_superuser or user.is_admin())
        )
        if not is_admin:
            if user.is_authenticated and user.is_college_user():
                my_col = get_user_college(user)
                scope = (self.request.query_params.get("scope") or "").strip().lower()
                college_q = Q(created_by=user)
                if my_col:
                    college_q |= Q(club__college=my_col) | Q(allowed_colleges=my_col)
                if scope == "college":
                    qs = qs.filter(college_q)
                else:
                    qs = qs.filter(
                        college_q
                        | Q(publish_status=Contest.PUBLISH_ACTIVE, open_for_all_colleges=True)
                    )
                if user.is_college_club_member():
                    qs = qs.filter(publish_status=Contest.PUBLISH_ACTIVE)
                qs = qs.distinct()
            else:
                qs = qs.filter(publish_status=Contest.PUBLISH_ACTIVE)

        status_param = self.request.query_params.get("status")
        if status_param and status_param != "all":
            qs = qs.filter(status=status_param)

        type_param = self.request.query_params.get("type")
        if type_param and type_param != "all":
            qs = qs.filter(type=type_param)

        publish_param = self.request.query_params.get("publish_status")
        if publish_param and publish_param != "all":
            qs = qs.filter(publish_status=publish_param)

        visibility_param = self.request.query_params.get("visibility")
        if visibility_param and visibility_param != "all":
            qs = qs.filter(visibility=visibility_param)

        return qs.order_by("-start_datetime", "-created_at")

    def perform_create(self, serializer):
        user = self.request.user
        if (user.is_college_club_head() or user.is_college_admin()) and not user.is_admin():
            my_col = get_user_college(user)
            if not my_col:
                raise ValidationError(
                    {"error": "No college is associated with your account."}
                )
            club = serializer.validated_data.get("club")
            if club and club.college_id != my_col.id:
                raise ValidationError(
                    {"club": "You can only create contests for clubs in your own college."}
                )
            raw_data = self.request.data if isinstance(self.request.data, dict) else {}
            extra_kwargs = {"created_by": user}
            if "visibility" not in raw_data and "open_for_all_colleges" not in raw_data:
                extra_kwargs["visibility"] = Contest.VISIBILITY_SELECTED_COLLEGES
                extra_kwargs["open_for_all_colleges"] = False
            if not serializer.validated_data.get("organizer"):
                extra_kwargs["organizer"] = my_col.name
            if "type" not in raw_data:
                extra_kwargs["type"] = Contest.TYPE_COLLEGE
            contest = serializer.save(**extra_kwargs)
            if not contest.open_for_all_colleges and not contest.allowed_colleges.exists():
                contest.allowed_colleges.add(my_col)
            contest.update_status()
            return

        contest = serializer.save(created_by=user)
        contest.update_status()

    def perform_update(self, serializer):
        if not user_can_manage_contest(self.request.user, serializer.instance):
            raise PermissionDenied("You do not have permission to edit this contest.")
        user = self.request.user
        if (user.is_college_club_head() or user.is_college_admin()) and not user.is_admin():
            my_col = get_user_college(user)
            club = serializer.validated_data.get("club", serializer.instance.club)
            if my_col and club and club.college_id != my_col.id:
                raise ValidationError(
                    {"club": "You can only attach clubs belonging to your own college."}
                )
        contest = serializer.save()
        if (
            (user.is_college_club_head() or user.is_college_admin())
            and not user.is_admin()
            and not contest.open_for_all_colleges
            and not contest.allowed_colleges.exists()
        ):
            my_col = get_user_college(user)
            if my_col:
                contest.allowed_colleges.add(my_col)
        contest.update_status()

    def perform_destroy(self, instance):
        if not user_can_manage_contest(self.request.user, instance):
            raise PermissionDenied("You do not have permission to delete this contest.")
        instance.delete()

    @action(detail=True, methods=["post"])
    def register(self, request, pk=None):
        contest = self.get_object()
        contest.update_status()

        if contest.publish_status != Contest.PUBLISH_ACTIVE:
            return Response(
                {"error": "This contest is not currently accepting registrations."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        now = timezone.now()
        if contest.registration_start_datetime and now < contest.registration_start_datetime:
            return Response(
                {"error": "Registration has not opened yet."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        is_late_entry = False
        if contest.registration_end_datetime and now > contest.registration_end_datetime:
            if contest.allow_late_entry and contest.end_datetime and now < contest.end_datetime:
                is_late_entry = True
            else:
                return Response(
                    {"error": "Registration window has closed."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        if contest.status == Contest.STATUS_PAST:
            return Response(
                {"error": "Contest has already ended."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        profile = Profile.objects.filter(user=request.user).first()

        if not contest.open_for_all_colleges:
            user_college_id = profile.college_id if profile else None
            if not user_college_id:
                return Response(
                    {
                        "error": "Please select your college in your profile before registering.",
                        "code": "missing_college",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not contest.allowed_colleges.filter(id=user_college_id).exists():
                return Response(
                    {
                        "error": "This contest is restricted to selected colleges.",
                        "code": "ineligible_college",
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

        if not contest.open_for_all_departments:
            user_dept_id = profile.department_id if profile else None
            if not user_dept_id:
                return Response(
                    {
                        "error": "Please select your department in your profile before registering.",
                        "code": "missing_department",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not contest.allowed_departments.filter(id=user_dept_id).exists():
                return Response(
                    {
                        "error": "This contest is restricted to selected departments.",
                        "code": "ineligible_department",
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

        student_id = (
            request.data.get("student_id")
            or (profile.student_id if profile else None)
            or ""
        ).strip() or None

        if contest.require_student_id and not student_id:
            return Response(
                {
                    "error": "Student ID is required to register for this contest.",
                    "code": "missing_student_id",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if student_id and profile and profile.student_id != student_id:
            profile.student_id = student_id
            profile.save(update_fields=["student_id", "updated_at"])

        payment_id = request.data.get("payment_id")
        if contest.payment_type == Contest.PAYMENT_PAID:
            if not payment_id and not request.data.get("payment_confirmed"):
                return Response(
                    {
                        "error": f"Payment of ₹{contest.amount or 0} is required to register.",
                        "code": "payment_required",
                    },
                    status=status.HTTP_402_PAYMENT_REQUIRED,
                )

        referral_code = (
            request.data.get("referral_code")
            or request.query_params.get("ref")
            or ""
        ).strip()
        ref_link = None
        referred_by = None
        if referral_code:
            ref_link = (
                ContestReferralLink.objects.select_related("shared_by")
                .filter(contest=contest, code=referral_code)
                .first()
            )
            if ref_link and ref_link.shared_by_id != request.user.id:
                referred_by = ref_link.shared_by

        reg, created = ContestRegistration.objects.get_or_create(
            contest=contest,
            user=request.user,
            defaults={
                "student_id": student_id,
                "payment_status": (
                    ContestRegistration.PAYMENT_COMPLETED
                    if contest.payment_type == Contest.PAYMENT_PAID
                    else ContestRegistration.PAYMENT_FREE
                ),
                "payment_id": payment_id or (f"ylabs_pay_{uuid.uuid4().hex[:10]}" if contest.payment_type == Contest.PAYMENT_PAID else None),
                "referred_by": referred_by,
                "referral_link": ref_link if referred_by else None,
            },
        )

        remaining_mins = None
        if is_late_entry and contest.end_datetime:
            remaining_mins = max(
                1, math.floor((contest.end_datetime - now).total_seconds() / 60)
            )

        return Response(
            {
                "status": "registered",
                "registered": True,
                "created": created,
                "is_late_entry": is_late_entry,
                "remaining_time_minutes": remaining_mins,
                "registration": ContestRegistrationSerializer(reg).data,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get"])
    def participants(self, request, pk=None):
        contest = self.get_object()
        if not self._can_view_staff_analytics(request.user, contest):
            raise PermissionDenied("You do not have permission to view participants.")
        regs = contest.registrations.select_related(
            "user",
            "user__profile",
            "user__profile__college",
            "user__profile__department",
            "referred_by",
            "referral_link",
        ).order_by("-registered_at")
        return Response(ContestRegistrationSerializer(regs, many=True).data)

    @action(detail=True, methods=["get", "post"], url_path="share-link")
    def share_link(self, request, pk=None):
        contest = self.get_object()
        if not self._can_share_contest(request.user, contest):
            raise PermissionDenied("You do not have permission to generate a share link for this contest.")
        link, _ = ContestReferralLink.objects.get_or_create(
            contest=contest,
            shared_by=request.user,
        )
        data = ContestReferralLinkSerializer(link).data
        data["share_path"] = f"/student/contests/{contest.id}?ref={link.code}"
        return Response(data)

    @action(detail=True, methods=["get"], url_path="referral-stats")
    def referral_stats(self, request, pk=None):
        contest = self.get_object()
        if not self._can_share_contest(request.user, contest):
            raise PermissionDenied("You do not have permission to view referral stats.")
        links = (
            ContestReferralLink.objects.filter(contest=contest)
            .select_related("shared_by")
            .annotate(registrations_total=Count("registrations"))
            .order_by("-registrations_total", "-clicks_count", "-created_at")
        )
        my_link = links.filter(shared_by=request.user).first()
        total_referral_regs = contest.registrations.filter(referred_by__isnull=False).count()
        return Response(
            {
                "contest_id": str(contest.id),
                "contest_title": contest.title,
                "total_registrations": contest.registrations.count(),
                "total_referral_registrations": total_referral_regs,
                "my_link": (
                    {
                        **ContestReferralLinkSerializer(my_link).data,
                        "share_path": f"/student/contests/{contest.id}?ref={my_link.code}",
                    }
                    if my_link
                    else None
                ),
                "links": ContestReferralLinkSerializer(links, many=True).data,
            }
        )

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        contest = self.get_object()
        contest.update_status()

        if contest.status == Contest.STATUS_UPCOMING:
            return Response(
                {"error": "Contest has not started yet."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if contest.status == Contest.STATUS_PAST and not contest.allow_late_entry:
            return Response(
                {"error": "Contest has already ended."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not contest.registrations.filter(user=request.user).exists():
            return Response(
                {"error": "Please register for this contest before entering."},
                status=status.HTTP_403_FORBIDDEN,
            )

        submission, created = ContestSubmission.objects.get_or_create(
            contest=contest,
            user=request.user,
            defaults={"status": ContestSubmission.STATUS_IN_PROGRESS},
        )

        if submission.status in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return Response(
                {"error": "You have already submitted this contest."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        now = timezone.now()
        full_duration_seconds = (contest.duration or 60) * 60
        elapsed_seconds = max(0.0, (now - submission.started_at).total_seconds())
        remaining_by_duration = max(0.0, full_duration_seconds - elapsed_seconds)
        remaining_by_window = (
            max(0.0, (contest.end_datetime - now).total_seconds())
            if contest.end_datetime
            else remaining_by_duration
        )
        remaining_seconds = int(min(remaining_by_duration, remaining_by_window))
        remaining_minutes = max(0, math.ceil(remaining_seconds / 60))

        question_ids = list(submission.question_ids or [])
        if not question_ids:
            picked_ids = []
            cfg = contest.questions_config or {}
            for key in ("mcq_single", "mcq_multiple", "coding", "descriptive"):
                for qid in cfg.get(key, []) or []:
                    if str(qid) not in picked_ids:
                        picked_ids.append(str(qid))

            rand_cfg = contest.questions_random_config or {}
            for key, count in rand_cfg.items():
                if count and int(count) > 0:
                    fmt = CONTEST_TYPE_TO_FORMAT.get(key)
                    qs = KnowledgeQuestionBank.objects.all()
                    if fmt:
                        qs = qs.filter(format=fmt)
                    if picked_ids:
                        qs = qs.exclude(id__in=picked_ids)
                    extra = list(
                        qs.order_by("?").values_list("id", flat=True)[: int(count)]
                    )
                    picked_ids.extend(str(qid) for qid in extra)

            random.shuffle(picked_ids)
            question_ids = picked_ids
            submission.question_ids = question_ids
            submission.save(update_fields=["question_ids", "updated_at"])

        questions_qs = KnowledgeQuestionBank.objects.filter(id__in=question_ids)
        q_map = {str(q.id): q for q in questions_qs}
        questions_payload = []
        for qid in question_ids:
            q = q_map.get(str(qid))
            if not q:
                continue
            item = map_question_to_contest_item(q)
            opts = []
            for opt in q.mcq_options or []:
                if isinstance(opt, dict):
                    clean_opt = {k: v for k, v in opt.items() if k != "is_correct"}
                    opts.append(clean_opt)
            item["mcq_options"] = opts
            item["test_cases"] = [
                tc
                for tc in (q.test_cases or [])
                if isinstance(tc, dict) and not tc.get("is_hidden")
            ]
            item["hints"] = q.hints or []
            questions_payload.append(item)

        violations = sum(
            1
            for ev in (submission.proctoring_events or [])
            if isinstance(ev, dict)
            and ev.get("activity_type") not in NON_VIOLATION_ACTIVITY_TYPES
        )
        tab_switches = sum(
            1
            for ev in (submission.proctoring_events or [])
            if isinstance(ev, dict) and ev.get("activity_type") == "tab_switched"
        )

        is_late_entry = bool(
            contest.registration_end_datetime
            and submission.started_at > contest.registration_end_datetime
        )

        return Response(
            {
                "submission_id": str(submission.id),
                "contest_title": contest.title,
                "duration": remaining_minutes,
                "remaining_seconds": remaining_seconds,
                "questions": questions_payload,
                "answers": submission.answers or {},
                "is_late_entry": is_late_entry,
                "enable_proctoring": contest.enable_proctoring,
                "tab_switch_threshold": contest.tab_switch_threshold,
                "violation_threshold": contest.violation_threshold,
                "violation_count": violations,
                "tab_switch_count": tab_switches,
                "started_at": submission.started_at,
                "submission": ContestSubmissionSerializer(submission).data,
            }
        )

    @action(detail=True, methods=["post"], url_path="save-progress")
    def save_progress(self, request, pk=None):
        contest = self.get_object()
        submission = get_object_or_404(
            ContestSubmission, contest=contest, user=request.user
        )
        if submission.status in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return Response(
                {"error": "Contest already submitted."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        answers = request.data.get("answers")
        if isinstance(answers, dict):
            submission.answers = answers
            submission.save(update_fields=["answers", "updated_at"])

        return Response({"saved": True})

    @action(detail=True, methods=["post"], url_path="log-activity")
    def log_activity(self, request, pk=None):
        contest = self.get_object()
        submission = ContestSubmission.objects.filter(
            contest=contest, user=request.user
        ).first()
        if not submission:
            return Response(
                {"error": "No active contest submission found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        activity_type = str(request.data.get("activity_type") or "event").strip()
        question_id = request.data.get("question_id")
        meta = request.data.get("meta_data") or {}
        if isinstance(meta, str):
            import json
            try:
                meta = json.loads(meta)
            except Exception:
                meta = {"raw": meta}

        image_path = None
        screen_path = None
        img_file = request.FILES.get("image")
        if img_file:
            ext = (img_file.name.rsplit(".", 1)[-1] if "." in img_file.name else "jpg").lower()
            key = f"contest_proctoring/{contest.id}/{submission.id}/{uuid.uuid4().hex}.{ext}"
            image_path = upload_image(key=key, file_obj=img_file)
        screen_file = request.FILES.get("screen_image")
        if screen_file:
            ext = (screen_file.name.rsplit(".", 1)[-1] if "." in screen_file.name else "jpg").lower()
            key = f"contest_proctoring/{contest.id}/{submission.id}/screen_{uuid.uuid4().hex}.{ext}"
            screen_path = upload_image(key=key, file_obj=screen_file)

        event = {
            "activity_type": activity_type,
            "timestamp": timezone.now().isoformat(),
            "question_id": str(question_id) if question_id else None,
            "meta": meta,
        }
        if image_path:
            event["image_path"] = image_path
        if screen_path:
            event["screen_path"] = screen_path

        is_violation = activity_type not in NON_VIOLATION_ACTIVITY_TYPES
        if is_violation or image_path or screen_path or activity_type in (
            "camera_enabled",
            "camera_disabled",
            "passport_photo_captured",
            "initial_screenshot_captured",
            "snapshot",
        ):
            events = list(submission.proctoring_events or [])
            events.append(event)
            submission.proctoring_events = events
            submission.save(update_fields=["proctoring_events", "updated_at"])
        else:
            events = list(submission.general_events or [])
            events.append(event)
            submission.general_events = events
            submission.save(update_fields=["general_events", "updated_at"])

        if question_id:
            q_obj = KnowledgeQuestionBank.objects.filter(id=question_id).first()
            if q_obj:
                qa, _ = ContestQuestionActivity.objects.get_or_create(
                    contest_submission=submission,
                    question=q_obj,
                    user=request.user,
                    defaults={"question_ref": str(q_obj.id)},
                )
                if activity_type in ("tab_switched", "window_blur", "window_lost_focus"):
                    navs = list(qa.navigation_activities or [])
                    navs.append(event)
                    qa.navigation_activities = navs
                if image_path or screen_path:
                    snaps = list(qa.camera_snapshots or [])
                    snaps.append(event)
                    qa.camera_snapshots = snaps
                if is_violation:
                    p_acts = list(qa.proctoring_activities or [])
                    p_acts.append(event)
                    qa.proctoring_activities = p_acts
                    qa.violation_count = (qa.violation_count or 0) + 1
                    qa.has_violations = True
                qa.save()

        violations = sum(
            1
            for ev in (submission.proctoring_events or [])
            if isinstance(ev, dict)
            and ev.get("activity_type") not in NON_VIOLATION_ACTIVITY_TYPES
        )
        tab_switches = sum(
            1
            for ev in (submission.proctoring_events or [])
            if isinstance(ev, dict) and ev.get("activity_type") == "tab_switched"
        )
        return Response(
            {
                "logged": True,
                "violation_count": violations,
                "tab_switch_count": tab_switches,
            }
        )

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        contest = self.get_object()
        submission = get_object_or_404(
            ContestSubmission, contest=contest, user=request.user
        )

        if submission.status in (
            ContestSubmission.STATUS_SUBMITTED,
            ContestSubmission.STATUS_COMPLETED,
        ):
            return Response(ContestSubmissionSerializer(submission).data)

        answers = request.data.get("answers", {})
        if not isinstance(answers, dict):
            answers = {}
        time_spent_map = request.data.get("time_spent") or {}
        if not isinstance(time_spent_map, dict):
            time_spent_map = {}

        now = timezone.now()
        total_marks = 0
        q_ids = list(submission.question_ids or []) or list(answers.keys())
        questions = {
            str(q.id): q for q in KnowledgeQuestionBank.objects.filter(id__in=q_ids)
        }

        for qid in q_ids:
            q = questions.get(str(qid))
            if not q:
                continue
            submitted_val = answers.get(str(qid))
            q_type = FORMAT_TO_CONTEST_TYPE.get(q.format, "mcq_single")
            is_correct = False
            obtained = 0.0
            formatted_student_ans = submitted_val

            if q_type in ("mcq_single", "mcq_multiple") and q.mcq_options:
                opt_texts = [
                    str(opt.get("text", ""))
                    for opt in q.mcq_options
                    if isinstance(opt, dict)
                ]
                correct_texts = {
                    str(opt.get("text", ""))
                    for opt in q.mcq_options
                    if isinstance(opt, dict) and opt.get("is_correct")
                }
                correct_indices = {
                    idx
                    for idx, opt in enumerate(q.mcq_options)
                    if isinstance(opt, dict) and opt.get("is_correct")
                }
                if q_type == "mcq_single":
                    if isinstance(submitted_val, int):
                        is_correct = submitted_val in correct_indices
                        if 0 <= submitted_val < len(opt_texts):
                            formatted_student_ans = opt_texts[submitted_val]
                    elif submitted_val is not None:
                        is_correct = str(submitted_val) in correct_texts
                elif isinstance(submitted_val, list):
                    if submitted_val and all(isinstance(x, int) for x in submitted_val):
                        is_correct = set(submitted_val) == correct_indices
                        formatted_student_ans = [
                            opt_texts[i] for i in submitted_val if 0 <= i < len(opt_texts)
                        ]
                    else:
                        is_correct = {str(x) for x in submitted_val} == correct_texts
                if is_correct:
                    obtained = float(q.marks or 0)
            elif q_type == "coding" and isinstance(submitted_val, dict):
                passed = int(submitted_val.get("passed_count") or 0)
                total_tc = int(submitted_val.get("total_count") or 0)
                if total_tc > 0 and passed > 0:
                    obtained = round(float(q.marks or 0) * (passed / total_tc), 2)
                    is_correct = passed == total_tc
                formatted_student_ans = submitted_val.get("code", submitted_val)

            total_marks += round(obtained)
            q_time = float(time_spent_map.get(str(qid)) or 0)

            ContestQuestionActivity.objects.update_or_create(
                contest_submission=submission,
                question=q,
                user=request.user,
                defaults={
                    "question_ref": str(q.id),
                    "is_final_answer": True,
                    "answer_data": {"answer": formatted_student_ans, "raw": submitted_val},
                    "marks_obtained": obtained,
                    "is_correct": is_correct,
                    "total_question_time": q_time,
                    "answer_attempt_count": 1 if submitted_val is not None else 0,
                },
            )

        submission.answers = answers
        submission.marks = total_marks
        submission.is_passed = total_marks >= (contest.passing_marks or 0)
        submission.status = ContestSubmission.STATUS_SUBMITTED
        submission.submitted_at = now
        submission.completed_at = now
        if submission.started_at:
            submission.total_time_spent = (now - submission.started_at).total_seconds()
        submission.save()

        return Response(ContestSubmissionSerializer(submission).data)

    @action(detail=True, methods=["get"])
    def leaderboard(self, request, pk=None):
        contest = self.get_object()
        submissions = (
            ContestSubmission.objects.filter(contest=contest)
            .exclude(status=ContestSubmission.STATUS_CANCELLED)
            .select_related("user", "user__profile", "user__profile__college")
            .order_by("-marks", "submitted_at")
        )

        paginator = LeaderboardPagination()
        page_subs = paginator.paginate_queryset(submissions, request)
        page_num = paginator.page.number if paginator.page else 1
        offset = (page_num - 1) * paginator.get_page_size(request)

        results = []
        for idx, sub in enumerate(page_subs, offset + 1):
            profile = getattr(sub.user, "profile", None)
            full_name = sub.user.get_full_name() or sub.user.username or sub.user.email
            results.append(
                {
                    "rank": idx,
                    "user_id": str(sub.user_id),
                    "user": full_name,
                    "user_name": full_name,
                    "avatar": profile.profile_image if profile else None,
                    "college": profile.college.name if profile and profile.college else "N/A",
                    "score": sub.marks,
                    "marks": sub.marks,
                    "time_taken": _format_duration_str(sub.started_at, sub.submitted_at),
                    "status": sub.status,
                    "submitted_at": sub.submitted_at,
                }
            )
        return paginator.get_paginated_response(results)

    @action(detail=False, methods=["post"], url_path="recompute-status")
    def recompute_status(self, request):
        _bulk_refresh_contest_statuses()
        return Response({"status": "updated"})

    @action(detail=False, methods=["get"], url_path="by-college")
    def contests_by_college(self, request):
        college_id = request.query_params.get("college_id")
        qs = self.get_queryset()
        if college_id:
            qs = qs.filter(
                Q(open_for_all_colleges=True) | Q(allowed_colleges__id=college_id)
            ).distinct()
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=True, methods=["get"])
    def report(self, request, pk=None):
        contest = self.get_object()
        if not self._can_view_staff_analytics(request.user, contest):
            raise PermissionDenied("You do not have permission to view contest reports.")
        submissions = (
            ContestSubmission.objects.filter(contest=contest)
            .exclude(status=ContestSubmission.STATUS_CANCELLED)
            .select_related(
                "user", "user__profile", "user__profile__college", "user__profile__department"
            )
            .order_by("-marks", "submitted_at")
        )

        registered_count = contest.registrations.count() + len(
            contest.public_registrations or []
        )
        attempted_count = submissions.count()
        completed_count = submissions.filter(
            status__in=[
                ContestSubmission.STATUS_SUBMITTED,
                ContestSubmission.STATUS_COMPLETED,
            ]
        ).count()
        completion_rate = (
            round(completed_count / attempted_count * 100, 1)
            if attempted_count > 0
            else 0
        )

        agg = submissions.aggregate(
            avg_marks=Avg("marks"),
            max_marks=Max("marks"),
            min_marks=Min("marks"),
        )

        summary = {
            "contest_title": contest.title,
            "organizer": contest.organizer,
            "type": contest.type,
            "difficulty": contest.difficulty,
            "start_datetime": contest.start_datetime,
            "end_datetime": contest.end_datetime,
            "duration_minutes": contest.duration,
            "total_marks": contest.total_marks,
            "passing_marks": contest.passing_marks,
            "registered_count": registered_count,
            "attempted_count": attempted_count,
            "completed_count": completed_count,
            "completion_rate": completion_rate,
            "avg_marks": round(agg["avg_marks"] or 0, 2),
            "max_marks": agg["max_marks"] or 0,
            "min_marks": agg["min_marks"] or 0,
        }

        top_performers = []
        for idx, sub in enumerate(submissions[:20], 1):
            profile = getattr(sub.user, "profile", None)
            top_performers.append(
                {
                    "rank": idx,
                    "user_id": str(sub.user_id),
                    "name": sub.user.get_full_name() or sub.user.username,
                    "college": profile.college.name if profile and profile.college else "N/A",
                    "department": (
                        profile.department.name
                        if profile and profile.department
                        else "N/A"
                    ),
                    "marks": sub.marks,
                    "submitted_at": sub.submitted_at,
                }
            )

        college_stats = {}
        dept_stats = {}
        for sub in submissions:
            profile = getattr(sub.user, "profile", None)
            c_id = str(profile.college.id) if profile and profile.college else None
            c_name = profile.college.name if profile and profile.college else "Independent"
            d_name = (
                profile.department.name if profile and profile.department else "Unknown"
            )
            is_comp = sub.status in (
                ContestSubmission.STATUS_SUBMITTED,
                ContestSubmission.STATUS_COMPLETED,
            )

            c_entry = college_stats.setdefault(
                c_name,
                {
                    "college": c_name,
                    "college_id": c_id,
                    "participants": 0,
                    "completed": 0,
                    "marks": [],
                },
            )
            c_entry["participants"] += 1
            if is_comp:
                c_entry["completed"] += 1
            c_entry["marks"].append(sub.marks or 0)

            d_entry = dept_stats.setdefault(
                d_name, {"department": d_name, "participants": 0, "marks": []}
            )
            d_entry["participants"] += 1
            d_entry["marks"].append(sub.marks or 0)

        college_breakdown = []
        for item in college_stats.values():
            m = item["marks"]
            college_breakdown.append(
                {
                    "college": item["college"],
                    "college_id": item["college_id"],
                    "participants": item["participants"],
                    "avg_marks": round(sum(m) / len(m), 2) if m else 0,
                    "max_marks": max(m) if m else 0,
                    "min_marks": min(m) if m else 0,
                    "completion_rate": (
                        round(item["completed"] / item["participants"] * 100, 1)
                        if item["participants"] > 0
                        else 0
                    ),
                }
            )
        college_breakdown.sort(key=lambda x: x["avg_marks"], reverse=True)

        department_comparison = []
        for item in dept_stats.values():
            m = item["marks"]
            department_comparison.append(
                {
                    "department": item["department"],
                    "participants": item["participants"],
                    "avg_marks": round(sum(m) / len(m), 2) if m else 0,
                }
            )
        department_comparison.sort(key=lambda x: x["avg_marks"], reverse=True)

        activities = ContestQuestionActivity.objects.filter(
            contest_submission__contest=contest,
            is_final_answer=True,
        ).select_related("question")

        q_stats = {}
        for qa in activities:
            q = qa.question
            q_key = str(q.id) if q else qa.question_ref
            entry = q_stats.setdefault(
                q_key,
                {
                    "question_title": q.title if q else (qa.question_ref or "Question"),
                    "topic": (q.topic or "General") if q else "General",
                    "type": FORMAT_TO_CONTEST_TYPE.get(q.format, "mcq_single")
                    if q
                    else "mcq_single",
                    "difficulty": (q.difficulty or "medium") if q else "medium",
                    "attempts": 0,
                    "correct": 0,
                    "total_time": 0.0,
                },
            )
            entry["attempts"] += 1
            if qa.is_correct:
                entry["correct"] += 1
            entry["total_time"] += qa.total_question_time or 0

        question_performance = []
        for entry in q_stats.values():
            attempts = entry["attempts"]
            question_performance.append(
                {
                    "question_title": entry["question_title"],
                    "topic": entry["topic"],
                    "type": entry["type"],
                    "difficulty": entry["difficulty"],
                    "correct_percentage": (
                        round(entry["correct"] / attempts * 100, 1)
                        if attempts > 0
                        else 0
                    ),
                    "avg_time_seconds": (
                        round(entry["total_time"] / attempts) if attempts > 0 else 0
                    ),
                }
            )
        question_performance.sort(key=lambda x: x["correct_percentage"])

        total_violations = 0
        flagged_sub_ids = set()
        for qa in activities:
            total_violations += qa.violation_count or 0
            if qa.has_violations:
                flagged_sub_ids.add(qa.contest_submission_id)

        for sub in submissions:
            sub_v = sum(
                1
                for ev in (sub.proctoring_events or [])
                if isinstance(ev, dict)
                and ev.get("activity_type") not in NON_VIOLATION_ACTIVITY_TYPES
            )
            if sub_v > 0 and sub.id not in flagged_sub_ids:
                flagged_sub_ids.add(sub.id)
                total_violations += sub_v

        clean_submissions = max(0, attempted_count - len(flagged_sub_ids))
        integrity = {
            "total_submissions": attempted_count,
            "clean_submissions": clean_submissions,
            "clean_percentage": (
                round(clean_submissions / attempted_count * 100, 1)
                if attempted_count > 0
                else 100
            ),
            "total_violations": total_violations,
            "proctoring_enabled": contest.enable_proctoring,
        }

        report_data = {
            "summary": summary,
            "top_performers": top_performers,
            "college_breakdown": college_breakdown,
            "department_comparison": department_comparison,
            "question_performance": question_performance,
            "integrity": integrity,
        }

        include_ai = (
            request.query_params.get("include_ai_insights", "false").lower() == "true"
        )
        if include_ai:
            report_data["ai_insights"] = generate_contest_insights_sync(
                report_data, contest.title
            )

        return Response(report_data)

    @action(detail=True, methods=["get"])
    def student_analytics(self, request, pk=None):
        contest = self.get_object()
        user_id = request.query_params.get("user_id") or str(request.user.id)
        if (
            str(user_id) != str(request.user.id)
            and not (request.user.is_staff or request.user.is_admin())
        ):
            return Response(
                {"error": "You can only view your own analytics."},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            service = ContestAnalyticsService(str(contest.id))
            analytics = service.get_student_analytics(user_id)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_404_NOT_FOUND)

        include_ai = (
            request.query_params.get("include_ai_insights", "false").lower() == "true"
        )
        if include_ai:
            analytics["ai_insights"] = generate_student_insights_sync(
                analytics, contest.title
            )
        return Response(analytics)

    @action(detail=True, methods=["get"])
    def college_analytics(self, request, pk=None):
        contest = self.get_object()
        if not self._can_view_staff_analytics(request.user, contest):
            raise PermissionDenied("You do not have permission to view college analytics.")
        college_id = request.query_params.get("college_id")
        if not college_id:
            return Response(
                {"error": "college_id query parameter is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            service = ContestAnalyticsService(str(contest.id))
            analytics = service.get_college_analytics(college_id)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_404_NOT_FOUND)

        include_ai = (
            request.query_params.get("include_ai_insights", "false").lower() == "true"
        )
        if include_ai:
            analytics["ai_insights"] = generate_college_insights_sync(
                analytics, contest.title
            )
        return Response(analytics)


class ContestSubmissionViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ContestSubmissionSerializer
    permission_classes = [IsAuthenticatedUser]

    def get_queryset(self):
        qs = ContestSubmission.objects.select_related(
            "contest",
            "user",
            "user__profile",
            "user__profile__college",
            "user__profile__department",
        ).prefetch_related("question_activities", "question_activities__question")

        user = self.request.user
        if not (user.is_staff or user.is_superuser or user.is_admin()):
            qs = qs.filter(user=user)

        contest_id = self.request.query_params.get("contest")
        if contest_id:
            qs = qs.filter(contest_id=contest_id)

        return qs.order_by("-marks", "submitted_at")


class ContestQuestionViewSet(viewsets.ViewSet):
    """Read-only adapter over YLabs KnowledgeQuestionBank for Contest Question Picker."""

    permission_classes = [IsAuthenticatedUser]

    def list(self, request):
        qs = KnowledgeQuestionBank.objects.all().order_by("-created_at")

        q_type = request.query_params.get("type")
        if q_type and q_type != "all":
            fmt = CONTEST_TYPE_TO_FORMAT.get(q_type)
            if fmt:
                qs = qs.filter(format=fmt)

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(title__icontains=search)
                | Q(topic__icontains=search)
                | Q(course__icontains=search)
            )

        course = (request.query_params.get("course") or "").strip()
        if course and course != "all":
            qs = qs.filter(course=course)

        difficulty = (request.query_params.get("difficulty") or "").strip()
        if difficulty and difficulty != "all":
            qs = qs.filter(difficulty__iexact=difficulty)

        items = [map_question_to_contest_item(q) for q in qs[:100]]
        return Response({"results": items, "count": len(items)})

    def retrieve(self, request, pk=None):
        q = get_object_or_404(KnowledgeQuestionBank, id=pk)
        return Response(map_question_to_contest_item(q))


class ContestCourseViewSet(viewsets.ViewSet):
    """Distinct course labels from YLabs KnowledgeQuestionBank for Contest filtering."""

    permission_classes = [IsAuthenticatedUser]

    def list(self, request):
        names = (
            KnowledgeQuestionBank.objects.exclude(course="")
            .values_list("course", flat=True)
            .distinct()
            .order_by("course")
        )
        return Response([{"id": name, "name": name, "title": name} for name in names])
