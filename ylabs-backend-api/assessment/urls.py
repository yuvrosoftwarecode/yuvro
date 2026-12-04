from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    ContestCourseViewSet,
    ContestQuestionViewSet,
    ContestSubmissionViewSet,
    ContestViewSet,
)

app_name = "assessment"

router = DefaultRouter()
router.register(r"contests", ContestViewSet, basename="contest")
router.register(
    r"contest/submissions", ContestSubmissionViewSet, basename="contest-submission"
)
router.register(r"questions", ContestQuestionViewSet, basename="contest-question")
router.register(r"courses", ContestCourseViewSet, basename="contest-course")

urlpatterns = [
    path("", include(router.urls)),
]
