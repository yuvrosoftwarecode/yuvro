from rest_framework import permissions
from rest_framework.permissions import BasePermission, SAFE_METHODS

# ============================================================================
# Base Permission Classes
# ============================================================================


class IsAdminUser(BasePermission):
    """
    Permission class that allows access only to admin users.
    """

    def has_permission(self, request, view):
        return (
            request.user and request.user.is_authenticated and request.user.is_admin()
        )


class IsAuthenticatedUser(BasePermission):
    """
    Permission class that allows access only to authenticated users.
    """

    def has_permission(self, request, view):
        return request.user and request.user.is_authenticated


# ============================================================================
# Role-Based Permission Classes
# ============================================================================


def _has_instructor_or_admin_role(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    is_instructor = getattr(user, "is_instructor", None)
    if callable(is_instructor) and is_instructor():
        return True
    return user.is_admin() or user.can_manage_content()


class IsInstructorOrAdmin(BasePermission):
    """
    Permission class that allows access to instructors and admins.
    """

    def has_permission(self, request, view):
        return _has_instructor_or_admin_role(request.user)


class IsStudentUser(BasePermission):
    """
    Permission class that allows access only to student users.
    """

    def has_permission(self, request, view):
        return (
            request.user and request.user.is_authenticated and request.user.is_student()
        )


class IsRecruiterUser(BasePermission):
    """
    Permission class that allows access only to recruiter users.
    """

    def has_permission(self, request, view):
        return (
            request.user
            and request.user.is_authenticated
            and request.user.is_recruiter()
        )


class IsCollegeAdmin(BasePermission):
    """
    Permission class that allows access only to college_admin users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_college_admin()
        )


class IsCollegeClubHead(BasePermission):
    """
    Permission class that allows access only to college_club_head users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_college_club_head()
        )


class IsCollegeUser(BasePermission):
    """
    Permission class that allows access to college_admin, college_club_head,
    and college_club_member users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_college_user()
        )


class IsAdminOrCollegeAdmin(BasePermission):
    """
    Permission class for platform admin or college_admin users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and (request.user.is_admin() or request.user.is_college_admin())
        )


class IsAdminOrCollegeClubHead(BasePermission):
    """
    Permission class for platform admin or college_club_head users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and (request.user.is_admin() or request.user.is_college_club_head())
        )


class IsAdminOrCollegeContestCreator(BasePermission):
    """
    Permission class for platform admin, college_admin, or college_club_head users.
    """

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and (
                request.user.is_admin()
                or request.user.is_college_admin()
                or request.user.is_college_club_head()
            )
        )


class ReadOnlyPermission(BasePermission):
    """
    Permission class that allows only read operations.
    """

    def has_permission(self, request, view):
        return request.method in SAFE_METHODS


class IsAuthenticatedOrReadOnly(BasePermission):
    """
    Permission class that allows read access to everyone,
    but write access only to authenticated users.
    """

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return request.user and request.user.is_authenticated


# ============================================================================
# Object-Level Permission Classes
# ============================================================================


class IsOwnerOrAdmin(BasePermission):
    """
    Permission class that allows access to the owner of the object or admin users.
    """

    def has_permission(self, request, view):
        return request.user and request.user.is_authenticated

    def has_object_permission(self, request, view, obj):
        # Admin users have full access
        if request.user.is_admin():
            return True

        # Check if the object has a user field (for user-owned objects)
        if hasattr(obj, "user"):
            return obj.user == request.user

        # Check if the object has a created_by field
        if hasattr(obj, "created_by"):
            return obj.created_by == request.user

        # Check if the object is the user itself
        if hasattr(obj, "id") and hasattr(request.user, "id"):
            return obj.id == request.user.id

        return False


class IsOwnerOrReadOnly(BasePermission):
    """
    Custom permission to only allow owners of an object to edit it.
    Read permissions are allowed to any request,
    so we'll always allow GET, HEAD or OPTIONS requests.
    """

    def has_object_permission(self, request, view, obj):
        # Read permissions are allowed to any request,
        # so we'll always allow GET, HEAD or OPTIONS requests.
        if request.method in SAFE_METHODS:
            return True

        # Write permissions are only allowed to the owner of the object.
        return obj.user == request.user


# ============================================================================
# Content Management Permission Classes
# ============================================================================


class CanManageContent(BasePermission):
    """
    Permission class for content management operations.
    Allows content admins and admins to create/update/delete content.
    Students can only read.
    """

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False

        # Read permissions for all authenticated users
        if request.method in SAFE_METHODS:
            return True

        # Write permissions only for instructors and admins
        return request.user.can_manage_content()


class CanManageCourses(BasePermission):
    """
    Permission class for course management operations.
    Allows instructors and admins to manage courses.
    """

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False

        # Read permissions for all authenticated users
        if request.method in SAFE_METHODS:
            return True

        # Write permissions only for instructors and admins
        return _has_instructor_or_admin_role(request.user)


class CanManageUsers(BasePermission):
    """
    Permission class for user management operations.
    Only admins can manage users.
    """

    def has_permission(self, request, view):
        return (
            request.user
            and request.user.is_authenticated
            and request.user.can_manage_users()
        )


# ============================================================================
# Job-Related Permission Classes
# ============================================================================


class IsHRorReadOnly(BasePermission):
    """
    Permission class for HR operations.
    Allows read access to everyone, write access only to HR staff.
    """

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return request.user and request.user.is_staff


# ============================================================================
# Combined Permission Classes
# ============================================================================


class IsInstructorOrAdminOrReadOnly(BasePermission):
    """
    Permission class that allows read access to everyone,
    but write access only to instructors and admins.
    """

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True

        return _has_instructor_or_admin_role(request.user)


class IsOwnerOrInstructorOrAdmin(BasePermission):
    """
    Permission class that allows access to:
    - Object owners
    - Instructors (for content they can manage)
    - Admins (full access)
    """

    def has_permission(self, request, view):
        return request.user and request.user.is_authenticated

    def has_object_permission(self, request, view, obj):
        # Safe methods: GET, HEAD, OPTIONS
        if request.method in SAFE_METHODS:
            return True

        # Admin users have full access
        if (
            request.user.is_admin()
            or request.user.is_staff
            or request.user.is_superuser
        ):
            return True

        # Instructors have access to content management
        if _has_instructor_or_admin_role(request.user):
            return True

        # Check ownership
        if hasattr(obj, "created_by"):
            return obj.created_by == request.user

        if hasattr(obj, "user"):
            return obj.user == request.user

        return False
