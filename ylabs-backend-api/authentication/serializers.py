import re

from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

from .models import (
    User,
    College,
    CollegeMember,
    Department,
    Profile,
    get_user_college,
)

class DepartmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ["id", "name", "verification_status", "created_at"]
        read_only_fields = ["id", "created_at"]


class CollegeSerializer(serializers.ModelSerializer):
    admins_count = serializers.SerializerMethodField()
    clubs_count = serializers.SerializerMethodField()
    students_count = serializers.SerializerMethodField()

    class Meta:
        model = College
        fields = [
            "id",
            "name",
            "college_email_regex",
            "verification_status",
            "admins_count",
            "clubs_count",
            "students_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "updated_at",
            "admins_count",
            "clubs_count",
            "students_count",
        ]

    def validate_college_email_regex(self, value):
        pattern = (value or "").strip()
        if not pattern:
            return ""
        try:
            re.compile(pattern)
        except re.error as exc:
            raise serializers.ValidationError(f"Invalid regular expression: {exc}")
        return pattern

    def get_admins_count(self, obj):
        return obj.members.filter(
            role=CollegeMember.ROLE_COLLEGE_ADMIN, is_active=True
        ).count()

    def get_clubs_count(self, obj):
        if hasattr(obj, "clubs"):
            return obj.clubs.count()
        return 0

    def get_students_count(self, obj):
        return obj.students.count()


class CollegeMemberSerializer(serializers.ModelSerializer):
    user_id = serializers.UUIDField(source="user.id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    username = serializers.CharField(source="user.username", read_only=True)
    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)
    full_name = serializers.SerializerMethodField()
    college_name = serializers.CharField(source="college.name", read_only=True)

    class Meta:
        model = CollegeMember
        fields = [
            "id",
            "user",
            "user_id",
            "email",
            "username",
            "first_name",
            "last_name",
            "full_name",
            "college",
            "college_name",
            "role",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_full_name(self, obj):
        full = f"{obj.user.first_name} {obj.user.last_name}".strip()
        return full or obj.user.username or obj.user.email


class CollegeUserProvisionSerializer(serializers.Serializer):
    email = serializers.EmailField()
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    username = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    password = serializers.CharField(write_only=True, required=False, allow_blank=True, default="")
    role = serializers.ChoiceField(
        choices=CollegeMember.ROLE_CHOICES,
        required=False,
    )


class ProfileDetailSerializer(serializers.ModelSerializer):
    college_name = serializers.CharField(source="college.name", read_only=True, default=None)
    department_name = serializers.CharField(source="department.name", read_only=True, default=None)

    class Meta:
        model = Profile
        fields = [
            "id",
            "full_name",
            "title",
            "location",
            "college",
            "college_name",
            "college_other",
            "department",
            "department_name",
            "department_other",
            "student_id",
            "about",
        ]
        read_only_fields = ["id", "college_name", "department_name"]


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):    
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)

        # Add custom claims
        token["role"] = user.role
        token["username"] = user.username
        token["email"] = user.email
        token["first_name"] = user.first_name
        token["last_name"] = user.last_name

        return token


class UserSerializer(serializers.ModelSerializer):
    college_id = serializers.SerializerMethodField()
    college_name = serializers.SerializerMethodField()
    college_email_regex = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "first_name",
            "last_name",
            "role",
            "is_active",
            "date_joined",
            "last_login",
            "college_id",
            "college_name",
            "college_email_regex",
        ]
        read_only_fields = [
            "id",
            "date_joined",
            "last_login",
            "college_id",
            "college_name",
            "college_email_regex",
        ]

    def _college(self, obj):
        cache = self.context.setdefault("_user_college_cache", {})
        uid = str(obj.id)
        if uid not in cache:
            cache[uid] = get_user_college(obj)
        return cache[uid]

    def get_college_id(self, obj):
        col = self._college(obj)
        return str(col.id) if col else None

    def get_college_name(self, obj):
        col = self._college(obj)
        return col.name if col else None

    def get_college_email_regex(self, obj):
        col = self._college(obj)
        return col.college_email_regex if col else None


class UserLoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)

    def validate(self, attrs):
        from django.contrib.auth import authenticate

        email = attrs.get("email")
        password = attrs.get("password")

        if email and password:
            user = authenticate(username=email, password=password)
            if user:
                if not user.is_active:
                    raise serializers.ValidationError("User account is disabled.")
                attrs["user"] = user
                return attrs
            else:
                raise serializers.ValidationError("Invalid email or password.")
        else:
            raise serializers.ValidationError("Must include email and password.")


class UserRegistrationSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=8)
    password_confirm = serializers.CharField(write_only=True)

    class Meta:
        model = User
        fields = [
            "username",
            "email",
            "password",
            "password_confirm",
            "first_name",
            "last_name",
            "role",
        ]

    def validate(self, attrs):
        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError("Passwords don't match.")
        return attrs

    def validate_role(self, value):
        allowed_roles = ["student"]
        if value not in allowed_roles:
            raise serializers.ValidationError(
                f"Invalid role. Allowed roles for registration: {', '.join(allowed_roles)}"
            )
        return value

    def create(self, validated_data):
        validated_data.pop("password_confirm")
        password = validated_data.pop("password")
        user = User.objects.create_user(password=password, **validated_data)
        return user


class UserUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["username", "email", "first_name", "last_name", "role"]

    def validate_role(self, value):
        request = self.context.get("request")
        if request and request.user:
            if not request.user.can_manage_users():
                if self.instance and self.instance.role != value:
                    raise serializers.ValidationError(
                        "You don't have permission to change user roles."
                    )
        return value
