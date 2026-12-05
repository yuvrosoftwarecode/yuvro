from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views
from .views import get_all_users

app_name = "authentication"

router = DefaultRouter()
router.register(r"colleges", views.CollegeViewSet, basename="college")
router.register(r"departments", views.DepartmentViewSet, basename="department")

urlpatterns = [
    path("user/", views.user_info_view, name="user_info"),
    path("profile/detail/", views.ProfileDetailView.as_view(), name="profile_detail"),
    path("sync-shadow-user/", views.sync_shadow_user, name="sync_shadow_user"),
    path("users/", get_all_users, name="get_all_users"),
    path("", include(router.urls)),
]
