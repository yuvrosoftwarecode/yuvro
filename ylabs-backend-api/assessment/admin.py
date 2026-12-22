from django.contrib import admin

from .models import (
    Contest,
    ContestQuestionActivity,
    ContestRegistration,
    ContestSubmission,
)


@admin.register(Contest)
class ContestAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "organizer",
        "type",
        "status",
        "publish_status",
        "start_datetime",
        "end_datetime",
    )
    list_filter = ("type", "status", "publish_status", "difficulty")
    search_fields = ("title", "organizer")


@admin.register(ContestRegistration)
class ContestRegistrationAdmin(admin.ModelAdmin):
    list_display = ("contest", "user", "student_id", "payment_status", "registered_at")
    list_filter = ("payment_status",)


@admin.register(ContestSubmission)
class ContestSubmissionAdmin(admin.ModelAdmin):
    list_display = ("contest", "user", "status", "marks", "started_at", "submitted_at")
    list_filter = ("status", "is_passed")


@admin.register(ContestQuestionActivity)
class ContestQuestionActivityAdmin(admin.ModelAdmin):
    list_display = ("contest_submission", "user", "question_ref", "marks_obtained", "is_correct")
    list_filter = ("is_final_answer", "is_correct", "has_violations")
