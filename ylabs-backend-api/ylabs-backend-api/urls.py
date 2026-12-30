from django.contrib import admin
from django.urls import path, include
from django.http import JsonResponse
from drf_spectacular.views import (
    SpectacularAPIView,
    SpectacularRedocView,
    SpectacularSwaggerView,
)
from django.conf import settings
from django.conf.urls.static import static


def health_check(request):
    return JsonResponse({"status": "healthy", "service": "ylabs-backend-api"})

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path("api/redoc/", SpectacularRedocView.as_view(url_name="schema"), name="redoc"),
    path("api/health/", health_check, name="health_check"),
    path("accounts/", include("allauth.urls")),
    path("api/auth/", include("authentication.urls")),
    path("api/clubs/", include("clubs.urls")),
    path("api/lab/", include("lab.urls")),
    path("api/skill_evaluation/", include("skill_evaluation.urls")),
    path("api/recruiter/", include("recruiter.urls")),
    path("api/mock/", include("mock_apis.urls")),
    path("api/research/", include("research.urls")),
    path("api/assessment/", include("assessment.urls")),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
