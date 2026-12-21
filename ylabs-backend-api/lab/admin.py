from django.contrib import admin
from .models import (
    Lab, LabSprint, LabSprintTicket,
    UserLabEnrollment, UserLabSprintTicketSubmission,
    SystemDesign, LearnRecurringTask, LearnRecurringTaskEnrollment,
    UserYPDeduction,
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


@admin.register(UserYPDeduction)
class UserYPDeductionAdmin(admin.ModelAdmin):
    list_display = ('user', 'yp_amount', 'reason', 'status', 'idempotency_key', 'created_at')
    list_filter = ('status', 'reason', 'created_at')
    search_fields = ('user__email', 'idempotency_key')
    readonly_fields = ('id', 'created_at', 'updated_at')

