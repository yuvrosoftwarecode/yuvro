from django.contrib import admin
from .models import (
    Lab, LabSprint, LabSprintTicket,
    UserLabEnrollment, UserLabSprintTicketSubmission,
    SystemDesign, LearnRecurringTask, LearnRecurringTaskEnrollment,
    VitarkaProject,
    VibeChallenge, VibeCodingSession, VibeBehaviouralEvent,
    VibeAIInteraction, VibeExplainBackSubmission, VibeEvaluationReport,
)

@admin.register(Lab)
class LabAdmin(admin.ModelAdmin):
    list_display = ('title', 'type', 'difficulty', 'status')
    list_filter = ('type', 'difficulty', 'status')
    search_fields = ('title', 'description')

@admin.register(LabSprint)
class LabSprintAdmin(admin.ModelAdmin):
    list_display = ('title', 'lab', 'order_index')
    list_filter = ('lab',)
    search_fields = ('title',)

@admin.register(LabSprintTicket)
class LabSprintTicketAdmin(admin.ModelAdmin):
    list_display = ('title', 'sprint', 'ticket_slug', 'difficulty', 'order_index')
    list_filter = ('sprint__lab', 'difficulty')
    search_fields = ('title', 'ticket_slug')

@admin.register(UserLabEnrollment)
class UserLabEnrollmentAdmin(admin.ModelAdmin):
    list_display = ('user', 'lab', 'is_unlocked', 'created_at')
    list_filter = ('lab', 'is_unlocked', 'created_at')
    search_fields = ('user__email', 'lab__title')

@admin.register(UserLabSprintTicketSubmission)
class UserLabSprintTicketSubmissionAdmin(admin.ModelAdmin):
    list_display = ('user', 'lab_sprint_ticket', 'ticket_status', 'yuvro_points')
    list_filter = ('ticket_status', 'lab_sprint_ticket__sprint__lab')
    search_fields = ('user__email', 'lab_sprint_ticket__title')

@admin.register(SystemDesign)
class SystemDesignAdmin(admin.ModelAdmin):
    list_display = ('title', 'project_key', 'user', 'lab', 'ticket', 'github_repo_name', 'is_template', 'is_submitted', 'updated_at')
    list_filter = ('is_template', 'is_submitted', 'lab')
    search_fields = ('title', 'project_key', 'github_repo_name', 'user__email', 'ticket__title')

@admin.register(LearnRecurringTask)
class LearnRecurringTaskAdmin(admin.ModelAdmin):
    list_display = ('name', 'type', 'lab', 'start_date', 'end_date', 'is_active', 'created_at')
    list_filter = ('type', 'is_active', 'lab', 'start_date')
    search_fields = ('name', 'lab__title', 'description')

@admin.register(LearnRecurringTaskEnrollment)
class LearnRecurringTaskEnrollmentAdmin(admin.ModelAdmin):
    list_display = ('user', 'recurring_task', 'created_at')
    list_filter = ('recurring_task', 'created_at')
    search_fields = ('user__email', 'recurring_task__name')

@admin.register(VitarkaProject)
class VitarkaProjectAdmin(admin.ModelAdmin):
    list_display = ('name', 'project_key', 'user', 'framework', 'github_repo_name', 'updated_at')
    list_filter = ('category', 'framework')
    search_fields = ('name', 'app_name', 'project_key', 'user__email', 'github_repo_name')


@admin.register(VibeChallenge)
class VibeChallengeAdmin(admin.ModelAdmin):
    list_display = ('challenge_key', 'title', 'framework', 'token_budget', 'is_active')
    list_filter = ('framework', 'is_active')
    search_fields = ('challenge_key', 'title')


@admin.register(VibeCodingSession)
class VibeCodingSessionAdmin(admin.ModelAdmin):
    list_display = ('id', 'project_key', 'user', 'phase', 'plan_status', 'tokens_used', 'token_budget', 'created_at')
    list_filter = ('phase', 'plan_status', 'byok_used')
    search_fields = ('project_key', 'user__email')


@admin.register(VibeBehaviouralEvent)
class VibeBehaviouralEventAdmin(admin.ModelAdmin):
    list_display = ('session', 'event_type', 'phase', 'created_at')
    list_filter = ('event_type', 'phase')


@admin.register(VibeAIInteraction)
class VibeAIInteractionAdmin(admin.ModelAdmin):
    list_display = ('session', 'turn_index', 'mode', 'provider', 'model_name', 'total_tokens', 'planted_challenge_key')
    list_filter = ('mode', 'provider', 'is_byok')


@admin.register(VibeExplainBackSubmission)
class VibeExplainBackSubmissionAdmin(admin.ModelAdmin):
    list_display = ('session', 'ai_was_disabled', 'duration_seconds', 'submitted_at')


@admin.register(VibeEvaluationReport)
class VibeEvaluationReportAdmin(admin.ModelAdmin):
    list_display = ('session', 'overall_score', 'blind_ai_use_risk', 'cost_efficiency', 'judge_model', 'created_at')
    list_filter = ('blind_ai_use_risk', 'cost_efficiency')

