from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    LabViewSet,
    LabSprintViewSet,
    LabSprintTicketViewSet,
    UserLabEnrollmentViewSet,
    UserLabSprintTicketSubmissionViewSet,
    SystemDesignViewSet,
    student_stats_view,
    yp_balance_view,
    yp_deduct_view,
    yp_reverse_view,
    FrontendValidateView,
    public_milestone_view,
    public_user_stats_view,
    LearnRecurringTaskViewSet,
    LearnRecurringTaskEnrollmentViewSet,
    WeeklyTaskViewSet,
    WeeklyTaskEnrollmentViewSet,
    VitarkaProjectViewSet,
)
from .vibe_views import VibeEvaluationViewSet

router = DefaultRouter()
router.register(r'labs', LabViewSet)
router.register(r'sprints', LabSprintViewSet)
router.register(r'tickets', LabSprintTicketViewSet)
router.register(r'enrollments', UserLabEnrollmentViewSet, basename='lab-enrollment')
router.register(r'submissions', UserLabSprintTicketSubmissionViewSet, basename='lab-submission')
router.register(r'system-designs', SystemDesignViewSet, basename='system-design')
router.register(r'learn-recurring-tasks', LearnRecurringTaskViewSet, basename='learn-recurring-task')
router.register(r'learn-recurring-task-enrollments', LearnRecurringTaskEnrollmentViewSet, basename='learn-recurring-task-enrollment')
router.register(r'weekly-tasks', WeeklyTaskViewSet, basename='weekly-task')
router.register(r'weekly-task-enrollments', WeeklyTaskEnrollmentViewSet, basename='weekly-task-enrollment')
router.register(r'vitarka-projects', VitarkaProjectViewSet, basename='vitarka-project')
router.register(r'vibe-evaluation', VibeEvaluationViewSet, basename='vibe-evaluation')

urlpatterns = [
    path('stats/', student_stats_view, name='student-stats'),
    path('yp/balance/', yp_balance_view, name='yp-balance'),
    path('yp/deduct/', yp_deduct_view, name='yp-deduct'),
    path('yp/reverse/', yp_reverse_view, name='yp-reverse'),
    path('frontend-validate/', FrontendValidateView.as_view(), name='frontend-validate'),
    path('public/milestone/<slug:slug>/<uuid:user_id>/', public_milestone_view, name='public-milestone'),
    path('public/user-stats/<str:username>/', public_user_stats_view, name='public-user-stats'),
    path('', include(router.urls)),
]
