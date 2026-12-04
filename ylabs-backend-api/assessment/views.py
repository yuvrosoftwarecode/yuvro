import random
from django.db.models import Avg, Case, CharField, Count, Max, Min, Q, Value, When
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from authentication.models import Profile
from authentication.permissions import IsAdminUser, IsAuthenticatedUser
from skill_evaluation.models import KnowledgeQuestionBank

from .ai_insights_service import (
    generate_college_insights_sync,
    generate_contest_insights_sync,
    generate_student_insights_sync,
)
from .analytics_service import ContestAnalyticsService
from .models import Contest, ContestQuestionActivity, ContestRegistration, ContestSubmission
from .serializers import (
    CONTEST_TYPE_TO_FORMAT,
    FORMAT_TO_CONTEST_TYPE,
    ContestRegistrationSerializer,
    ContestSerializer,
    ContestSubmissionSerializer,
    map_question_to_contest_item,
)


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


class ContestViewSet(viewsets.ModelViewSet):
    queryset = Contest.objects.all().prefetch_related(
        "allowed_colleges", "allowed_departments"
    )
    serializer_class = ContestSerializer

    def get_permissions(self):
        if self.action in [
            "create",
            "update",
            "partial_update",
            "destroy",
            "participants",
            "report",
            "recompute_status",
            "college_analytics",
        ]:
            return [IsAdminUser()]
        if self.action in ["list", "retrieve", "leaderboard", "contests_by_college"]:
            return [IsAuthenticatedUser()]
        return [IsAuthenticatedUser()]

    def list(self, request, *args, **kwargs):
        _bulk_refresh_contest_statuses()
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        instance.update_status()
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

        return qs.order_by("-start_datetime", "-created_at")

    def perform_create(self, serializer):
        contest = serializer.save(created_by=self.request.user)
        contest.update_status()

    def perform_update(self, serializer):
        contest = serializer.save()
        contest.update_status()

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
        if contest.registration_end_datetime and now > contest.registration_end_datetime:
            return Response(
                {"error": "Registration window has closed."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        profile = Profile.objects.filter(user=request.user).first()
        if not contest.open_for_all_colleges:
            user_college_id = profile.college_id if profile else None
            if not user_college_id or not contest.allowed_colleges.filter(id=user_college_id).exists():
                return Response(
                    {"error": "This contest is restricted to selected colleges."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        if not contest.open_for_all_departments:
            user_dept_id = profile.department_id if profile else None
            if not user_dept_id or not contest.allowed_departments.filter(id=user_dept_id).exists():
                return Response(
                    {"error": "This contest is restricted to selected departments."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        student_id = request.data.get("student_id") or (profile.student_id if profile else None)
        if contest.require_student_id and not student_id:
            return Response(
                {"error": "Student ID is required to register for this contest."},
                status=status.HTTP_400_BAD_REQUEST,
            )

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
            },
        )
        return Response(
            {
                "registered": True,
                "created": created,
                "registration": ContestRegistrationSerializer(reg).data,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get"])
    def participants(self, request, pk=None):
        contest = self.get_object()
        regs = contest.registrations.select_related(
            "user", "user__profile", "user__profile__college", "user__profile__department"
        ).order_by("-registered_at")
        return Response(ContestRegistrationSerializer(regs, many=True).data)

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

        submission, created = ContestSubmission.objects.get_or_create(
            contest=contest,
            user=request.user,
            defaults={"status": ContestSubmission.STATUS_IN_PROGRESS},
        )

        question_ids = list(submission.question_ids or [])
        if not question_ids:
            picked_ids = []
            cfg = contest.questions_config or {}
            for key in ("mcq_single", "mcq_multiple", "coding", "descriptive"):
                for qid in cfg.get(key, []) or []:
                    if qid not in picked_ids:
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
                tc for tc in (q.test_cases or []) if isinstance(tc, dict) and not tc.get("is_hidden")
            ]
            questions_payload.append(item)

        return Response(
            {
                "submission": ContestSubmissionSerializer(submission).data,
                "questions": questions_payload,
            }
        )

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        contest = self.get_object()
        submission = get_object_or_404(
            ContestSubmission, contest=contest, user=request.user
        )

        answers = request.data.get("answers", {})
        if not isinstance(answers, dict):
            answers = {}

        now = timezone.now()
        total_marks = 0
        q_ids = list(answers.keys()) or list(submission.question_ids or [])
        questions = {
            str(q.id): q
            for q in KnowledgeQuestionBank.objects.filter(id__in=q_ids)
        }

        for qid, q in questions.items():
            submitted_val = answers.get(qid)
            q_type = FORMAT_TO_CONTEST_TYPE.get(q.format, "mcq_single")
            is_correct = False
            obtained = 0.0

            if q_type in ("mcq_single", "mcq_multiple") and q.mcq_options:
                correct_texts = {
                    str(opt.get("text"))
                    for opt in q.mcq_options
                    if isinstance(opt, dict) and opt.get("is_correct")
                }
                if q_type == "mcq_single":
                    is_correct = str(submitted_val) in correct_texts
                elif isinstance(submitted_val, list):
                    is_correct = {str(x) for x in submitted_val} == correct_texts
                if is_correct:
                    obtained = float(q.marks or 0)
            total_marks += int(obtained)

            ContestQuestionActivity.objects.update_or_create(
                contest_submission=submission,
                question=q,
                user=request.user,
                defaults={
                    "question_ref": str(q.id),
                    "is_final_answer": True,
                    "answer_data": {"answer": submitted_val},
                    "marks_obtained": obtained,
                    "is_correct": is_correct,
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
        results = []
        for idx, sub in enumerate(submissions, 1):
            profile = getattr(sub.user, "profile", None)
            results.append(
                {
                    "rank": idx,
                    "user_id": str(sub.user_id),
                    "user_name": sub.user.get_full_name() or sub.user.username,
                    "college": profile.college.name if profile and profile.college else "N/A",
                    "marks": sub.marks,
                    "status": sub.status,
                    "submitted_at": sub.submitted_at,
                }
            )
        return Response({"results": results, "count": len(results)})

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
        return Response(ContestSerializer(qs, many=True).data)

    @action(detail=True, methods=["get"])
    def report(self, request, pk=None):
        contest = self.get_object()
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
                and ev.get("activity_type")
                not in ("snapshot", "camera_enabled", "camera_disabled")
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
