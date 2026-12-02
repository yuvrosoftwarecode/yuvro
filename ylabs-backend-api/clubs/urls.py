from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    StudentClubViewSet,
    accept_club_invitation_view,
    check_invite_email_view,
    decline_club_invitation_view,
    invitation_detail_by_token_view,
    list_club_colleges_view,
    my_club_invitations_view,
    my_clubs_view,
)

router = DefaultRouter()
router.register(r"", StudentClubViewSet, basename="student-club")

app_name = "clubs"

urlpatterns = [
    path("colleges/", list_club_colleges_view, name="club-colleges"),
    path("check-invite-email/", check_invite_email_view, name="check-invite-email"),
    path("my-clubs/", my_clubs_view, name="my-clubs"),
    path("my-invitations/", my_club_invitations_view, name="my-invitations"),
    path(
        "invitations/<uuid:token>/",
        invitation_detail_by_token_view,
        name="invitation-detail",
    ),
    path(
        "invitations/<uuid:token>/accept/",
        accept_club_invitation_view,
        name="invitation-accept",
    ),
    path(
        "invitations/<uuid:token>/decline/",
        decline_club_invitation_view,
        name="invitation-decline",
    ),
    path("", include(router.urls)),
]
