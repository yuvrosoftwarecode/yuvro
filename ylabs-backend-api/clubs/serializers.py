from django.contrib.auth import get_user_model
from rest_framework import serializers

from authentication.models import College

from .models import StudentClub, StudentClubInvitation, StudentClubMember

User = get_user_model()
_UNSET = object()


def _resolve_college_from_name(college_name: str | None) -> College | None:
    cleaned = (college_name or "").strip()
    if not cleaned:
        return None
    existing = College.objects.filter(name__iexact=cleaned).first()
    if existing:
        return existing
    college_obj, _ = College.objects.get_or_create(
        name=cleaned,
        defaults={"verification_status": "approved"},
    )
    return college_obj


def _format_user_summary(user) -> dict:
    full_name = f"{user.first_name or ''} {user.last_name or ''}".strip()
    if not full_name and hasattr(user, "profile") and user.profile.full_name:
        full_name = user.profile.full_name
    college = None
    if hasattr(user, "profile"):
        college = (
            user.profile.college.name
            if user.profile.college
            else user.profile.college_other
        )
    return {
        "id": str(user.id),
        "email": user.email,
        "username": user.username,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "full_name": full_name or user.username or user.email,
        "role": user.role,
        "college": college,
    }


class StudentClubSerializer(serializers.ModelSerializer):
    member_count = serializers.IntegerField(read_only=True, default=0)
    pending_invitations_count = serializers.IntegerField(read_only=True, default=0)
    created_by_name = serializers.SerializerMethodField()
    college = serializers.PrimaryKeyRelatedField(
        queryset=College.objects.all(),
        required=False,
        allow_null=True,
    )
    college_name = serializers.CharField(
        required=False,
        allow_blank=True,
        allow_null=True,
        write_only=True,
    )

    class Meta:
        model = StudentClub
        fields = [
            "id",
            "name",
            "slug",
            "description",
            "college",
            "college_name",
            "is_active",
            "member_count",
            "pending_invitations_count",
            "created_by",
            "created_by_name",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "slug", "created_by", "created_at", "updated_at"]

    def get_created_by_name(self, obj):
        u = obj.created_by
        if not u:
            return None
        return f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username or u.email

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["college_name"] = instance.college.name if instance.college else None
        return data

    def _apply_college_input(self, validated_data):
        college_name = validated_data.pop("college_name", _UNSET)
        if validated_data.get("college") is None and college_name is not _UNSET:
            validated_data["college"] = _resolve_college_from_name(college_name)
        return validated_data

    def create(self, validated_data):
        self._apply_college_input(validated_data)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        self._apply_college_input(validated_data)
        return super().update(instance, validated_data)

    def validate_name(self, value):
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("Club name is required.")
        qs = StudentClub.objects.filter(name__iexact=cleaned)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A student club with this name already exists.")
        return cleaned

    def validate_description(self, value):
        return (value or "").strip()


class StudentClubMemberSerializer(serializers.ModelSerializer):
    user = serializers.SerializerMethodField()
    added_by_email = serializers.EmailField(source="added_by.email", read_only=True, default=None)

    class Meta:
        model = StudentClubMember
        fields = ["id", "club", "user", "added_by_email", "joined_at"]

    def get_user(self, obj):
        return _format_user_summary(obj.user)


class AddClubMemberSerializer(serializers.Serializer):
    user_id = serializers.UUIDField(required=False)
    user_ids = serializers.ListField(
        child=serializers.UUIDField(),
        required=False,
        allow_empty=False,
    )
    email = serializers.EmailField(required=False)

    def validate(self, attrs):
        if not attrs.get("user_id") and not attrs.get("user_ids") and not attrs.get("email"):
            raise serializers.ValidationError(
                "Provide user_id, user_ids, or email to add a club member."
            )
        if attrs.get("email"):
            attrs["email"] = attrs["email"].strip().lower()
        return attrs


class StudentClubInvitationSerializer(serializers.ModelSerializer):
    club_name = serializers.CharField(source="club.name", read_only=True)
    club_description = serializers.CharField(source="club.description", read_only=True)
    club_college_name = serializers.CharField(
        source="club.college.name", read_only=True, default=None
    )
    invited_by_name = serializers.SerializerMethodField()
    invited_user_summary = serializers.SerializerMethodField()
    is_expired = serializers.BooleanField(read_only=True)

    class Meta:
        model = StudentClubInvitation
        fields = [
            "id",
            "club",
            "club_name",
            "club_description",
            "club_college_name",
            "email",
            "invited_user",
            "invited_user_summary",
            "invited_by",
            "invited_by_name",
            "token",
            "status",
            "is_expired",
            "expires_at",
            "responded_at",
            "created_at",
        ]
        read_only_fields = fields

    def get_invited_by_name(self, obj):
        u = obj.invited_by
        if not u:
            return None
        return f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username or u.email

    def get_invited_user_summary(self, obj):
        if not obj.invited_user:
            return None
        return _format_user_summary(obj.invited_user)


class InviteClubMemberSerializer(serializers.Serializer):
    email = serializers.EmailField()

    def validate_email(self, value):
        return value.strip().lower()
