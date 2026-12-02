from django.contrib import admin

from .models import StudentClub, StudentClubInvitation, StudentClubMember


class StudentClubMemberInline(admin.TabularInline):
    model = StudentClubMember
    extra = 0
    raw_id_fields = ("user", "added_by")


@admin.register(StudentClub)
class StudentClubAdmin(admin.ModelAdmin):
    list_display = ("name", "college", "slug", "is_active", "created_by", "created_at")
    search_fields = ("name", "description", "slug", "college__name")
    list_filter = ("is_active", "college", "created_at")
    raw_id_fields = ("college",)
    inlines = [StudentClubMemberInline]


@admin.register(StudentClubMember)
class StudentClubMemberAdmin(admin.ModelAdmin):
    list_display = ("club", "user", "added_by", "joined_at")
    search_fields = ("club__name", "user__email", "user__username")
    raw_id_fields = ("club", "user", "added_by")


@admin.register(StudentClubInvitation)
class StudentClubInvitationAdmin(admin.ModelAdmin):
    list_display = ("email", "club", "status", "invited_by", "expires_at", "created_at")
    list_filter = ("status", "created_at")
    search_fields = ("email", "club__name")
    raw_id_fields = ("club", "invited_user", "invited_by")
