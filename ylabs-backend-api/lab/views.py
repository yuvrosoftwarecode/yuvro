import json
import re
import shutil
import tempfile
from rest_framework import viewsets, status
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.views import APIView
from rest_framework.response import Response
from authentication.permissions import IsAdminUser
from .models import (
    Lab, LabStatus, LabSprint, LabSprintTicket,
    UserLabEnrollment, UserLabSprintTicketSubmission,
    TicketProgressStatus, UserLabActivity, SystemDesign, LabType,
    LearnRecurringTask, LearnRecurringTaskEnrollment,
    WeeklyTask, WeeklyTaskEnrollment,
    UserYPDeduction, YPDeductionStatus,
)
from .serializers import (
    LabSerializer,
    LabSprintSerializer,
    LabSprintTicketSerializer,
    UserLabEnrollmentSerializer,
    UserLabSprintTicketSubmissionSerializer,
    SystemDesignSerializer,
    LearnRecurringTaskSerializer,
    LearnRecurringTaskEnrollmentSerializer,
    WeeklyTaskSerializer,
    WeeklyTaskEnrollmentSerializer,
    VitarkaProjectSerializer,
)
from .system_design_utils import (
    normalize_system_design,
    evaluate_system_design,
    evaluate_system_design_with_ai,
)
from rest_framework.decorators import api_view, permission_classes, action
from django.utils import timezone
from datetime import timedelta
from django.db.models import Sum
import threading
import logging
from .github_client import GithubClient
from .workspace_manager import provision_user_lab_repo, get_repo_name_from_url, provision_lab_starter_repo, run_git_with_token

logger = logging.getLogger(__name__)
import os
import subprocess
from django.conf import settings
from rest_framework.exceptions import ValidationError
from .services import (
    evaluate_and_score_submission,
    get_user_yp_summary,
    deduct_user_yp,
    reverse_user_yp_deduction,
    InsufficientYPError,
    YPDeductionNotFoundError,
)
import threading
from .frontend_validator import validate_frontend_ticket
import requests as http_requests

class FrontendValidateView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ticket_slug = request.data.get("ticket_slug")
        user_html   = request.data.get("user_html", "")
        user_css    = request.data.get("user_css", "")
        user_js     = request.data.get("user_js", "")
        # Falls back to the legacy "frontend-portfolio" folder if not provided.
        lab_id      = request.data.get("lab_id", "")

        if not ticket_slug:
            return Response({"error": "ticket_slug is required"}, status=status.HTTP_400_BAD_REQUEST)

        executor_url = os.environ.get("CODE_EXECUTOR_URL", "http://yuvro-yuvro-code-executor-1:8009")
        try:
            resp = http_requests.post(
                f"{executor_url}/workspace/ui-validate",
                json={
                    "ticket_slug": ticket_slug,
                    "user_html":   user_html,
                    "user_css":    user_css,
                    "user_js":     user_js,
                    "lab_name":    "frontend-portfolio",  # legacy fallback
                    "lab_id":      lab_id,                # new canonical lookup
                },
                timeout=60, 
            )
            if resp.status_code == 404:
                return Response(
                    {"error": f"Base files not found for ticket '{ticket_slug}'. "
                              "Ensure the starter repo has been cloned and contains tickets/<ticket_slug>/index.html."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if not resp.ok:
                return Response(
                    {"error": f"Executor error: {resp.text[:500]}"},
                    status=status.HTTP_502_BAD_GATEWAY,
                )
            return Response(resp.json())
        except Exception as e:
            return Response({"error": f"Could not reach executor: {e}"}, status=status.HTTP_502_BAD_GATEWAY)



class LabViewSet(viewsets.ModelViewSet):
    queryset = Lab.objects.all()
    serializer_class = LabSerializer
    
    def get_queryset(self):
        from django.db.models import Count
        queryset = Lab.objects.annotate(total_tickets=Count('sprints__tasks'))
        user = self.request.user
        is_admin = bool(
            user.is_authenticated and (
                user.is_staff or 
                user.is_superuser or 
                getattr(user, 'role', '') == 'admin'
            )
        )
        if not is_admin:
            queryset = queryset.filter(status__in=[LabStatus.ACTIVE, LabStatus.UPCOMING])
        else:
            status_param = self.request.query_params.get('status')
            if status_param:
                queryset = queryset.filter(status=status_param)
        return queryset

    
    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminUser()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        lab = serializer.save(created_by=self.request.user)
        if lab.git_repo_starter_url:
            threading.Thread(target=provision_lab_starter_repo, args=(lab.id, lab.git_repo_starter_url)).start()

    def perform_update(self, serializer):
        lab = serializer.save()
        if lab.git_repo_starter_url:
            threading.Thread(target=provision_lab_starter_repo, args=(lab.id, lab.git_repo_starter_url)).start()

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def verify_payment(self, request, pk=None):
        lab = self.get_object()
        enrollment, created = UserLabEnrollment.objects.get_or_create(
            user=request.user,
            lab=lab
        )
        enrollment.is_unlocked = True
        enrollment.save(update_fields=['is_unlocked'])
        return Response({"status": "success", "message": "Lab unlocked successfully."})

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_unlocks(self, request):
        enrollments = UserLabEnrollment.objects.filter(user=request.user, is_unlocked=True)
        unlocked_lab_ids = list(enrollments.values_list('lab_id', flat=True))
        return Response({"unlocked_lab_ids": [str(lid) for lid in unlocked_lab_ids]})

class LabSprintViewSet(viewsets.ModelViewSet):
    queryset = LabSprint.objects.all()
    serializer_class = LabSprintSerializer
    
    def get_queryset(self):
        queryset = super().get_queryset()
        lab_id = self.request.query_params.get('lab')
        if lab_id:
            queryset = queryset.filter(lab_id=lab_id)
        return queryset
    
    def get_queryset(self):
        queryset = LabSprint.objects.all()
        lab = self.request.query_params.get('lab')
        if lab is not None:
            queryset = queryset.filter(lab=lab)
        return queryset

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminUser()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

def _sanitize_github_error(msg, token=None):
    text = str(msg or "")
    if token:
        text = text.replace(token, "***")
    return text


def _extract_repo_full_name(raw_repo, default_username=None):
    val = (raw_repo or "").strip()
    if val.endswith(".git"):
        val = val[:-4]
    if "github.com/" in val:
        val = val.split("github.com/", 1)[1].strip("/")
    parts = [p for p in val.split("/") if p]
    if len(parts) >= 2:
        return f"{parts[0]}/{parts[1]}"
    if len(parts) == 1 and default_username:
        return f"{default_username}/{parts[0]}"
    return ""


def _create_github_repo_for_user(user, raw_name, private=True):
    clean_name = re.sub(r'[^a-zA-Z0-9._-]', '-', (raw_name or "").strip()).strip('.-') or f"yuvro-project-{int(timezone.now().timestamp())}"
    client = GithubClient(user.id)
    if not client._fetch_token():
        raise ValidationError("GitHub account not connected. Please connect your GitHub account first.")
    try:
        repo_data = client.create_repository(clean_name, private=private)
    except Exception as e:
        raise ValidationError(_sanitize_github_error(e, client.access_token))
    return {
        "client": client,
        "github_repo_name": repo_data.get("name", clean_name),
        "github_repo_url": repo_data.get("url", ""),
        "default_branch": repo_data.get("default_branch") or "main",
    }


def _import_github_repo_files(user, raw_repo, branch=""):
    clean_input = (raw_repo or "").strip()
    if not clean_input:
        raise ValidationError("Git repository URL or owner/repo is required.")

    client = GithubClient(user.id)
    has_token = client._fetch_token()
    full_name = _extract_repo_full_name(clean_input, default_username=client.github_username if has_token else None)
    if not full_name and not clean_input.startswith(("http://", "https://")):
        raise ValidationError("Invalid repository format. Use owner/repo or a full GitHub URL.")

    repo_url = clean_input.replace(".git", "") if clean_input.startswith(("http://", "https://")) else f"https://github.com/{full_name}"
    repo_name = full_name or clean_input.split("/")[-1].replace(".git", "")
    default_branch = (branch or "").strip() or "main"
    token = client.access_token if has_token else None

    if has_token and full_name and "github.com" in repo_url:
        try:
            repo_data = client.connect_existing_repository(full_name)
            repo_name = repo_data.get("name", repo_name.split("/")[-1])
            repo_url = repo_data.get("url", repo_url)
            if not branch:
                default_branch = repo_data.get("default_branch") or "main"
        except Exception as e:
            raise ValidationError(_sanitize_github_error(e, token))

    clone_url = repo_url
    if token and "github.com" in clone_url and "@" not in clone_url:
        clone_url = clone_url.replace("https://github.com/", f"https://{token}@github.com/")

    files_out = {}
    skip_dirs = {".git", "node_modules", "__pycache__", ".venv", "venv", ".next", "dist", "build"}
    total_bytes = 0
    max_total_bytes = 4 * 1024 * 1024
    max_file_bytes = 512 * 1024

    with tempfile.TemporaryDirectory() as tmp_dir:
        try:
            cmd = ["git", "clone", "--depth", "1"]
            if default_branch:
                cmd += ["--branch", default_branch]
            cmd += [clone_url, tmp_dir]
            run_git_with_token(cmd, token)
        except Exception:
            if default_branch:
                for entry in os.listdir(tmp_dir):
                    p = os.path.join(tmp_dir, entry)
                    shutil.rmtree(p, ignore_errors=True) if os.path.isdir(p) else os.remove(p)
                try:
                    run_git_with_token(["git", "clone", "--depth", "1", clone_url, tmp_dir], token)
                except Exception as e2:
                    err_detail = e2.stderr.decode("utf-8", errors="replace") if getattr(e2, "stderr", None) else str(e2)
                    raise ValidationError(_sanitize_github_error(err_detail, token))
            else:
                raise

        branch_proc = subprocess.run(
            ["git", "-c", "safe.directory=*", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=tmp_dir,
            capture_output=True,
            text=True,
        )
        if branch_proc.returncode == 0 and branch_proc.stdout.strip() and branch_proc.stdout.strip() != "HEAD":
            default_branch = branch_proc.stdout.strip()

        for root, dirs, filenames in os.walk(tmp_dir):
            dirs[:] = [d for d in dirs if d not in skip_dirs]
            for fname in sorted(filenames):
                if len(files_out) >= 250 or total_bytes >= max_total_bytes:
                    break
                full_path = os.path.join(root, fname)
                rel_path = os.path.relpath(full_path, tmp_dir).replace("\\", "/")
                if any(x in rel_path.lower() for x in ["yuvro_scoring_rules", "scoring_rules"]):
                    continue
                try:
                    size = os.path.getsize(full_path)
                    if size > max_file_bytes or total_bytes + size > max_total_bytes:
                        continue
                    with open(full_path, "r", encoding="utf-8") as f:
                        content = f.read()
                    files_out[rel_path] = content
                    total_bytes += len(content.encode("utf-8"))
                except (UnicodeDecodeError, OSError):
                    continue

    return {
        "files": files_out,
        "github_repo_name": repo_name,
        "github_repo_url": repo_url,
        "default_branch": default_branch or "main",
    }


def _link_github_repo_for_user(user, raw_repo):
    client = GithubClient(user.id)
    if not client._fetch_token():
        raise ValidationError("GitHub account not connected. Please connect your GitHub account first.")
    full_name = _extract_repo_full_name(raw_repo, default_username=client.github_username)
    if not full_name:
        raise ValidationError("Invalid repository format. Use owner/repo or a GitHub URL.")
    try:
        repo_data = client.connect_existing_repository(full_name)
    except Exception as e:
        raise ValidationError(_sanitize_github_error(e, client.access_token))
    return {
        "client": client,
        "github_repo_name": repo_data.get("name", full_name.split("/")[-1]),
        "github_repo_url": repo_data.get("url", f"https://github.com/{full_name}"),
        "default_branch": repo_data.get("default_branch") or "main",
    }


def _write_files_safely(root_dir, files, clean_existing=False):
    os.makedirs(root_dir, exist_ok=True)
    real_root = os.path.realpath(root_dir)
    if clean_existing:
        for entry in os.listdir(real_root):
            if entry == ".git":
                continue
            entry_path = os.path.join(real_root, entry)
            if os.path.isdir(entry_path):
                shutil.rmtree(entry_path, ignore_errors=True)
            else:
                try:
                    os.remove(entry_path)
                except OSError:
                    pass
    for fname, content in (files or {}).items():
        if not fname or not isinstance(content, str):
            continue
        rel_path = fname.lstrip("/")
        lower_name = rel_path.lower()
        if any(x in lower_name for x in ["yuvro_scoring_rules", "scoring_rules", ".git/", "__pycache__"]) or lower_name.startswith(".git"):
            continue
        target_path = os.path.realpath(os.path.join(real_root, rel_path))
        if target_path == real_root or os.path.commonpath([real_root, target_path]) != real_root:
            continue
        os.makedirs(os.path.dirname(target_path), exist_ok=True)
        with open(target_path, "w", encoding="utf-8") as f:
            f.write(content)
    return real_root


def _sync_git_repo_head(workspace_dir, auth_repo_url, git_name, git_email, target_branch, access_token, checkout_remote=True):
    os.makedirs(workspace_dir, exist_ok=True)
    real_ws = os.path.realpath(workspace_dir)
    git_dir = os.path.join(real_ws, ".git")

    subprocess.run(["git", "-c", "safe.directory=*", "init"], cwd=real_ws, check=True, capture_output=True)
    subprocess.run(["git", "-c", "safe.directory=*", "config", "user.name", git_name], cwd=real_ws, check=True, capture_output=True)
    subprocess.run(["git", "-c", "safe.directory=*", "config", "user.email", git_email], cwd=real_ws, check=True, capture_output=True)

    # Clear any interrupted rebase/merge state from earlier failed attempts
    for leftover in ("rebase-merge", "rebase-apply"):
        shutil.rmtree(os.path.join(git_dir, leftover), ignore_errors=True)
    for leftover_file in ("MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "index.lock", "HEAD.lock"):
        p = os.path.join(git_dir, leftover_file)
        if os.path.exists(p):
            try:
                os.remove(p)
            except OSError:
                pass

    proc = subprocess.run(["git", "-c", "safe.directory=*", "remote", "get-url", "origin"], cwd=real_ws, capture_output=True, text=True)
    if proc.returncode == 0:
        subprocess.run(["git", "-c", "safe.directory=*", "remote", "set-url", "origin", auth_repo_url], cwd=real_ws, check=True, capture_output=True)
    else:
        subprocess.run(["git", "-c", "safe.directory=*", "remote", "add", "origin", auth_repo_url], cwd=real_ws, check=True, capture_output=True)

    remote_exists = False
    try:
        run_git_with_token(["git", "-c", "safe.directory=*", "fetch", "origin", target_branch], access_token, cwd=real_ws)
        verify = subprocess.run(
            ["git", "-c", "safe.directory=*", "rev-parse", "--verify", f"origin/{target_branch}"],
            cwd=real_ws,
            capture_output=True,
            text=True,
        )
        remote_exists = verify.returncode == 0
    except Exception:
        remote_exists = False

    if remote_exists:
        if checkout_remote:
            # Align HEAD and index with origin/<target_branch> before writing workspace files
            subprocess.run(
                ["git", "-c", "safe.directory=*", "checkout", "-f", "-B", target_branch, f"origin/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
        else:
            # Preserve existing working tree files while aligning HEAD parent with origin/<target_branch>
            subprocess.run(
                ["git", "-c", "safe.directory=*", "update-ref", f"refs/heads/{target_branch}", f"origin/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
            subprocess.run(
                ["git", "-c", "safe.directory=*", "symbolic-ref", "HEAD", f"refs/heads/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
            subprocess.run(
                ["git", "-c", "safe.directory=*", "read-tree", f"origin/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
    else:
        # Empty remote repo: point HEAD cleanly to refs/heads/<target_branch> (safe for unborn & detached HEAD across all Git versions)
        head_exists = subprocess.run(
            ["git", "-c", "safe.directory=*", "rev-parse", "--verify", "HEAD"],
            cwd=real_ws,
            capture_output=True,
            text=True,
        ).returncode == 0
        if head_exists and checkout_remote:
            subprocess.run(
                ["git", "-c", "safe.directory=*", "checkout", "-f", "-B", target_branch],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
        elif head_exists:
            head_sha = subprocess.run(
                ["git", "-c", "safe.directory=*", "rev-parse", "HEAD"],
                cwd=real_ws,
                check=True,
                capture_output=True,
                text=True,
            ).stdout.strip()
            subprocess.run(
                ["git", "-c", "safe.directory=*", "update-ref", f"refs/heads/{target_branch}", head_sha],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
            subprocess.run(
                ["git", "-c", "safe.directory=*", "symbolic-ref", "HEAD", f"refs/heads/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
        else:
            subprocess.run(
                ["git", "-c", "safe.directory=*", "symbolic-ref", "HEAD", f"refs/heads/{target_branch}"],
                cwd=real_ws,
                check=True,
                capture_output=True,
            )
    return real_ws


def _git_commit_and_push(workspace_dir, git_name, git_email, commit_message, target_branch, access_token):
    subprocess.run(["git", "-c", "safe.directory=*", "add", "-A"], cwd=workspace_dir, check=True, capture_output=True)
    subprocess.run(
        ["git", "-c", "safe.directory=*", "commit", "--allow-empty", "-m", commit_message, f"--author={git_name} <{git_email}>"],
        cwd=workspace_dir,
        check=True,
        capture_output=True,
    )
    try:
        run_git_with_token(["git", "-c", "safe.directory=*", "push", "-u", "origin", target_branch], access_token, cwd=workspace_dir)
    except subprocess.CalledProcessError as push_err:
        stderr_txt = (
            push_err.stderr.decode("utf-8", errors="replace")
            if isinstance(push_err.stderr, bytes)
            else str(push_err.stderr or "")
        ).lower()
        if "non-fast-forward" in stderr_txt or "fetch first" in stderr_txt or "rejected" in stderr_txt:
            run_git_with_token(["git", "-c", "safe.directory=*", "fetch", "origin", target_branch], access_token, cwd=workspace_dir)
            subprocess.run(
                ["git", "-c", "safe.directory=*", "reset", "--soft", f"origin/{target_branch}"],
                cwd=workspace_dir,
                check=True,
                capture_output=True,
            )
            subprocess.run(
                ["git", "-c", "safe.directory=*", "commit", "--allow-empty", "-m", commit_message, f"--author={git_name} <{git_email}>"],
                cwd=workspace_dir,
                check=True,
                capture_output=True,
            )
            run_git_with_token(["git", "-c", "safe.directory=*", "push", "-u", "origin", target_branch], access_token, cwd=workspace_dir)
        else:
            raise


def _push_workspace_to_github(user, workspace_dir, files, commit_message, github_repo_url="", github_repo_name="", branch="main", auto_create_repo_name=None, private=True, clean_existing=True):
    client = GithubClient(user.id)
    if not client._fetch_token():
        raise ValidationError("GitHub account not connected. Please connect your GitHub account first.")

    repo_url = (github_repo_url or "").strip()
    repo_name = (github_repo_name or "").strip()
    target_branch = (branch or "main").strip() or "main"

    if not repo_url:
        created = _create_github_repo_for_user(
            user,
            auto_create_repo_name or f"yuvro-project-{int(timezone.now().timestamp())}",
            private=private,
        )
        repo_url = created["github_repo_url"]
        repo_name = created["github_repo_name"]
        target_branch = created["default_branch"] or target_branch
    elif not repo_name:
        repo_name = get_repo_name_from_url(repo_url)

    git_name = client.github_username or user.username or "Student"
    git_email = (
        f"{client.github_username}@users.noreply.github.com"
        if client.github_username
        else (user.email or "student@yuvro.ai")
    )

    auth_repo_url = repo_url
    if client.access_token and "github.com" in auth_repo_url and "@" not in auth_repo_url:
        auth_repo_url = auth_repo_url.replace("https://github.com/", f"https://{client.access_token}@github.com/")

    try:
        real_ws = _sync_git_repo_head(
            workspace_dir,
            auth_repo_url,
            git_name,
            git_email,
            target_branch,
            client.access_token,
        )
        _write_files_safely(real_ws, files, clean_existing=clean_existing)

        gitignore_path = os.path.join(real_ws, ".gitignore")
        if not os.path.exists(gitignore_path):
            with open(gitignore_path, "w", encoding="utf-8") as f:
                f.write(".DS_Store\n*.tmp\nnode_modules/\n__pycache__/\n*.pyc\n")

        _git_commit_and_push(real_ws, git_name, git_email, commit_message, target_branch, client.access_token)
    except Exception as e:
        err_detail = ""
        if hasattr(e, "stderr") and e.stderr:
            err_detail = e.stderr.decode("utf-8", errors="replace") if isinstance(e.stderr, bytes) else str(e.stderr)
        raise Exception(_sanitize_github_error(err_detail or e, client.access_token))

    return {
        "status": "success",
        "message": "Changes committed and pushed to GitHub successfully",
        "github_repo_url": repo_url,
        "github_repo_name": repo_name,
        "branch": target_branch,
        "commit_message": commit_message,
    }


def _build_system_design_files(title, clean_design):
    hld_notes = clean_design.get("notes", {}).get("hld", "")
    seq_code = clean_design.get("seq", "")
    seq_notes = clean_design.get("notes", {}).get("sequence", "")
    schema_code = clean_design.get("schema", "")
    schema_notes = clean_design.get("notes", {}).get("schema", "")
    apis = clean_design.get("apis", [])
    api_notes = clean_design.get("notes", {}).get("api", "")

    api_table_lines = ["| Method | Path | Summary | Response Status |", "| --- | --- | --- | --- |"]
    if apis:
        for a in apis:
            m = a.get("method", "GET")
            p = a.get("path", "/")
            s = (a.get("summary") or "-").replace("|", "\\|")
            st = (a.get("status") or "200 OK").replace("|", "\\|")
            api_table_lines.append(f"| `{m}` | `{p}` | {s} | `{st}` |")
    else:
        api_table_lines.append("| - | - | *No endpoints defined* | - |")
    api_table_md = "\n".join(api_table_lines)

    readme_content = f"""# {title}

Welcome to the **{title}** specification document.

## 🏛️ High-Level Architecture (HLD)
- **Components:** {len(clean_design.get('nodes', []))} services / datastores
- **Connections:** {len(clean_design.get('edges', []))} network flows

{hld_notes}

## 🔄 Interaction Flows (Mermaid Sequence)
```mermaid
{seq_code or '// No sequence diagram defined'}
```
{seq_notes}

## 🗄️ Database Modeling (DBML)
```dbml
{schema_code or '// No database schema defined'}
```
{schema_notes}

## 🌐 REST API Endpoints
{api_table_md}

{api_notes}

---
*Created and exported from Yuvro System Design Studio*
"""

    files_to_write = {
        "high_level_design.json": json.dumps({"nodes": clean_design.get("nodes", []), "edges": clean_design.get("edges", [])}, indent=2),
        "architecture.json": json.dumps({"title": title, "nodes": clean_design.get("nodes", []), "edges": clean_design.get("edges", []), "notes": hld_notes}, indent=2),
        "sequence_diagram.mmd": seq_code or "// No sequence diagram defined",
        "sequence.mmd": seq_code or "// No sequence diagram defined",
        "db_schema.dbml": schema_code or "// No DBML schema defined",
        "schema.dbml": schema_code or "// No DBML schema defined",
        "rest_api.json": json.dumps(apis, indent=2),
        "endpoints.json": json.dumps({"endpoints": apis, "notes": api_notes}, indent=2),
        "system-design.json": json.dumps(clean_design, indent=2),
        "README.md": readme_content,
    }
    if isinstance(clean_design.get("plans"), dict):
        for p_path, p_content in clean_design["plans"].items():
            if p_path and isinstance(p_content, str):
                files_to_write[p_path] = p_content
    if isinstance(clean_design.get("customFiles"), dict):
        for c_path, c_content in clean_design["customFiles"].items():
            if c_path and isinstance(c_content, str):
                files_to_write[c_path] = c_content
    return files_to_write


def commit_ticket_to_github(user, lab=None, ticket=None, files=None, design=None, commit_message=None, sprint_no=None, ticket_no=None):
    # 1. Resolve Lab
    if not lab and ticket and ticket.sprint:
        lab = ticket.sprint.lab
    if not lab and ticket:
        lab = getattr(ticket, 'lab', None)
    if not lab:
        lab = Lab.objects.filter(type=LabType.SYSTEM_DESIGN).first() or Lab.objects.filter(title__icontains="System Design").first()
    if not lab:
        raise ValidationError("Lab not found for this ticket.")

    # 2. Authenticate GitHub client
    client = GithubClient(user.id)
    if not client._fetch_token():
        raise ValidationError("GitHub account not connected. Please connect your GitHub account.")

    # 3. Resolve or create enrollment
    enrollment = UserLabEnrollment.objects.filter(user=user, lab=lab).first()
    if not enrollment:
        clean_title = re.sub(r'[^a-zA-Z0-9_-]', '_', lab.title.lower()).strip('_')
        repo_name = f"yuvro_{clean_title}"
        try:
            repo_data = client.create_repository(repo_name, private=True)
            enrollment = UserLabEnrollment.objects.create(
                user=user,
                lab=lab,
                github_repo_name=repo_data['name'],
                github_repo_url=repo_data['url'],
                default_branch=repo_data.get('default_branch') or 'main'
            )
        except Exception as e:
            raise ValidationError(f"Failed to create GitHub repository: {str(e)}")

    # 4. Resolve workspace directory and align git branch before writing files
    workspace_dir = os.path.join(settings.WORKSPACES_ROOT, "labs", str(lab.id), "users", str(user.id))
    os.makedirs(workspace_dir, exist_ok=True)

    git_name = client.github_username or user.username or "Student"
    git_email = f"{client.github_username}@users.noreply.github.com" if client.github_username else (user.email or "student@yuvro.ai")
    target_branch = getattr(enrollment, "default_branch", None) or "main"
    auth_repo_url = enrollment.github_repo_url
    if client.access_token and "github.com" in auth_repo_url and "@" not in auth_repo_url:
        auth_repo_url = auth_repo_url.replace("https://github.com/", f"https://{client.access_token}@github.com/")

    is_system_design = (lab.type == LabType.SYSTEM_DESIGN) or (ticket and getattr(ticket, 'ticket_type', None) == 'system_design') or bool(design)

    if is_system_design or (files and isinstance(files, dict)):
        _sync_git_repo_head(
            workspace_dir,
            auth_repo_url,
            git_name,
            git_email,
            target_branch,
            client.access_token,
        )

    # 5. File generation

    if is_system_design:
        clean_design = normalize_system_design(design or {})
        title = ticket.title if ticket else lab.title
        hld_notes = clean_design.get("notes", {}).get("hld", "")
        seq_code = clean_design.get("seq", "")
        seq_notes = clean_design.get("notes", {}).get("sequence", "")
        schema_code = clean_design.get("schema", "")
        schema_notes = clean_design.get("notes", {}).get("schema", "")
        apis = clean_design.get("apis", [])
        api_notes = clean_design.get("notes", {}).get("api", "")

        api_table_lines = ["| Method | Path | Summary | Response Status |", "| --- | --- | --- | --- |"]
        if apis:
            for a in apis:
                m = a.get("method", "GET")
                p = a.get("path", "/")
                s = (a.get("summary") or "-").replace("|", "\\|")
                st = (a.get("status") or "200 OK").replace("|", "\\|")
                api_table_lines.append(f"| `{m}` | `{p}` | {s} | `{st}` |")
        else:
            api_table_lines.append("| - | - | *No endpoints defined* | - |")
        api_table_md = "\n".join(api_table_lines)

        readme_content = f"""# {title}

Welcome to the **{title}** specification document.

## 🏛️ High-Level Architecture (HLD)
- **Components:** {len(clean_design.get('nodes', []))} services / datastores
- **Connections:** {len(clean_design.get('edges', []))} network flows

{hld_notes}

## 🔄 Interaction Flows (Mermaid Sequence)
```mermaid
{seq_code or '// No sequence diagram defined'}
```
{seq_notes}

## 🗄️ Database Modeling (DBML)
```dbml
{schema_code or '// No database schema defined'}
```
{schema_notes}

## 🌐 REST API Endpoints
{api_table_md}

{api_notes}

---
*Created and exported from Yuvro System Design Studio*
"""

        files_to_write = {
            "architecture.json": json.dumps({"title": title, "nodes": clean_design.get("nodes", []), "edges": clean_design.get("edges", []), "notes": hld_notes}, indent=2),
            "sequence.mmd": seq_code or "// No sequence diagram defined",
            "schema.dbml": schema_code or "// No DBML schema defined",
            "endpoints.json": json.dumps({"endpoints": apis, "notes": api_notes}, indent=2),
            "system-design.json": json.dumps(clean_design, indent=2),
            "README.md": readme_content,
        }

        # Write root files
        for filename, content in files_to_write.items():
            with open(os.path.join(workspace_dir, filename), "w", encoding="utf-8") as f:
                f.write(content)

        # Write ticket-specific snapshot under designs/<ticket_slug>/ (including any custom files & plans)
        ticket_slug = getattr(ticket, "ticket_slug", None) or (str(ticket.id) if ticket else "sd-overview")
        ticket_dir = os.path.join(workspace_dir, "designs", ticket_slug)
        os.makedirs(ticket_dir, exist_ok=True)
        for filename, content in files_to_write.items():
            with open(os.path.join(ticket_dir, filename), "w", encoding="utf-8") as f:
                f.write(content)
        extra_sd_files = {}
        if isinstance(clean_design.get("plans"), dict):
            extra_sd_files.update({k: v for k, v in clean_design["plans"].items() if k and isinstance(v, str)})
        if isinstance(clean_design.get("customFiles"), dict):
            extra_sd_files.update({k: v for k, v in clean_design["customFiles"].items() if k and isinstance(v, str)})
        if extra_sd_files:
            _write_files_safely(ticket_dir, extra_sd_files, clean_existing=False)
            _write_files_safely(workspace_dir, extra_sd_files, clean_existing=False)

        # Sync SystemDesign model
        SystemDesign.objects.update_or_create(
            user=user,
            ticket=ticket,
            defaults={
                "title": f"{title} - {user.email}",
                "lab": lab,
                "design": clean_design,
            }
        )
    else:
        # Code / Algo / DSA Ticket Commit
        # 1. Parse sprint/ticket number from commit_message if present: feat(S1-T1)
        parsed_sprint = None
        parsed_ticket = None
        if commit_message:
            match = re.search(r'feat\(S(\d+)-T(\d+)\)', commit_message, re.IGNORECASE)
            if match:
                try:
                    parsed_sprint = int(match.group(1))
                    parsed_ticket = int(match.group(2))
                except (ValueError, TypeError):
                    pass

        # 2. Resolve sprint_no (prefer explicit param or parsed commit message, then order_index)
        resolved_sprint = sprint_no or parsed_sprint
        if not resolved_sprint and ticket and ticket.sprint:
            order_idx = getattr(ticket.sprint, 'order_index', None)
            resolved_sprint = order_idx if (order_idx is not None and order_idx > 0) else 1
        if not resolved_sprint:
            resolved_sprint = 1

        # 3. Resolve ticket_no
        resolved_ticket = ticket_no or parsed_ticket
        if not resolved_ticket and ticket and hasattr(ticket, 'order_index') and ticket.order_index is not None:
            order_idx = ticket.order_index
            resolved_ticket = order_idx if (order_idx is not None and order_idx > 0) else 1
        if not resolved_ticket:
            resolved_ticket = 1

        ticket_slug = getattr(ticket, "ticket_slug", None) or (f"ticket_{resolved_ticket}" if ticket else "solution")
        
        ticket_dir_rel = os.path.join(f"sprint_{resolved_sprint}", f"ticket_{resolved_ticket}_{ticket_slug}")
        ticket_dir = os.path.join(workspace_dir, ticket_dir_rel)
        os.makedirs(ticket_dir, exist_ok=True)

        wrote_files = False
        if files and isinstance(files, dict):
            for fname, content in files.items():
                if not fname or not isinstance(content, str):
                    continue
                lower_name = fname.lower()
                if any(x in lower_name for x in ["yuvro_scoring_rules", "scoring_rules", ".git", "__pycache__"]):
                    continue
                # Write to ticket dir
                t_path = os.path.join(ticket_dir, fname)
                os.makedirs(os.path.dirname(t_path), exist_ok=True)
                with open(t_path, "w", encoding="utf-8") as f:
                    f.write(content)
                # Write to root workspace dir
                r_path = os.path.join(workspace_dir, fname)
                os.makedirs(os.path.dirname(r_path), exist_ok=True)
                with open(r_path, "w", encoding="utf-8") as f:
                    f.write(content)
                wrote_files = True

        if not wrote_files and ticket:
            # Fallback: check if workspace on disk exists at /workspaces/labs/{slug}_{ticket.id}/users/{user.id}
            candidate_ws_dirs = [
                os.path.join(settings.WORKSPACES_ROOT, "labs", f"{lab.slug}_{ticket.id}", "users", str(user.id)) if hasattr(lab, 'slug') else None,
                os.path.join(settings.WORKSPACES_ROOT, "labs", f"{lab.id}_{ticket.id}", "users", str(user.id)),
            ]
            for candidate in candidate_ws_dirs:
                if candidate and os.path.exists(candidate):
                    shutil.copytree(candidate, ticket_dir, ignore=shutil.ignore_patterns('.git', 'yuvro_scoring_rules', '__pycache__'), dirs_exist_ok=True)
                    shutil.copytree(candidate, workspace_dir, ignore=shutil.ignore_patterns('.git', 'yuvro_scoring_rules', '__pycache__'), dirs_exist_ok=True)
                    wrote_files = True
                    break

        # Write ticket README.md
        ticket_readme = os.path.join(ticket_dir, "README.md")
        if not os.path.exists(ticket_readme):
            with open(ticket_readme, "w", encoding="utf-8") as f:
                f.write(f"# {ticket.title if ticket else 'Problem'}\n\n{(ticket.description if ticket else '')}\n")

        # Write root README.md if not present
        root_readme = os.path.join(workspace_dir, "README.md")
        if not os.path.exists(root_readme):
            with open(root_readme, "w", encoding="utf-8") as f:
                f.write(f"# {lab.title}\n\n{(lab.description or '')}\n")

        # Sync submission solution code
        if ticket:
            try:
                submission, _ = UserLabSprintTicketSubmission.objects.get_or_create(
                    user=user,
                    lab_sprint_ticket=ticket,
                    defaults={"ticket_status": TicketProgressStatus.IN_PROGRESS}
                )
                if files and isinstance(files, dict):
                    primary_code = files.get("main.py") or files.get("solution.py") or files.get("Solution.java") or next(iter(files.values()), "")
                    if primary_code:
                        submission.solution = primary_code
                        submission.save(update_fields=["solution"])
            except Exception as e:
                logger.warning(f"Failed to sync submission code during git commit: {e}")

    # Write a top-level .gitignore if not present
    gitignore_path = os.path.join(workspace_dir, ".gitignore")
    if not os.path.exists(gitignore_path):
        with open(gitignore_path, "w", encoding="utf-8") as f:
            f.write(".DS_Store\n*.tmp\nnode_modules/\n__pycache__/\n*.pyc\n")

    # 6. Git commands
    if not (is_system_design or (files and isinstance(files, dict))):
        _sync_git_repo_head(
            workspace_dir,
            auth_repo_url,
            git_name,
            git_email,
            target_branch,
            client.access_token,
            checkout_remote=False,
        )

    if not commit_message:
        if ticket:
            sprint_no = (ticket.sprint.order_index + 1) if ticket.sprint else 1
            ticket_no = (ticket.order_index + 1) if ticket.order_index is not None else 1
            commit_message = f"feat(S{sprint_no}-T{ticket_no}) : Solution for {ticket.title}"
        else:
            commit_message = f"feat(Lab) : Update code for {lab.title}"

    _git_commit_and_push(workspace_dir, git_name, git_email, commit_message, target_branch, client.access_token)

    return {
        "status": "success",
        "message": "Changes committed and pushed to GitHub successfully",
        "github_repo_url": enrollment.github_repo_url,
        "github_repo_name": enrollment.github_repo_name,
        "commit_message": commit_message,
    }


def commit_system_design_to_github(user, lab=None, ticket=None, design=None, commit_message=None):
    return commit_ticket_to_github(user=user, lab=lab, ticket=ticket, design=design, commit_message=commit_message)


class LabSprintTicketViewSet(viewsets.ModelViewSet):
    queryset = LabSprintTicket.objects.all()
    serializer_class = LabSprintTicketSerializer
    
    def get_queryset(self):
        queryset = super().get_queryset()
        sprint_id = self.request.query_params.get('sprint')
        if sprint_id:
            queryset = queryset.filter(sprint_id=sprint_id)
        lab_id = self.request.query_params.get('lab')
        if lab_id:
            queryset = queryset.filter(sprint__lab_id=lab_id)
        return queryset
    
    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminUser()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=False, methods=['get'], url_path='my-stats')
    def my_stats(self, request):
        user = request.user
        
        # We need stats per lab: total tickets and resolved tickets for this user
        from django.db.models import Count, Q
        from .models import Lab, UserLabSprintTicketSubmission
        
        stats = {}
        labs = Lab.objects.all()
        
        for lab in labs:
            total = LabSprintTicket.objects.filter(sprint__lab=lab).count()
            resolved = UserLabSprintTicketSubmission.objects.filter(
                user=user, 
                lab_sprint_ticket__sprint__lab=lab, 
                ticket_status__in=['in_review', 'done']
            ).count()
            stats[str(lab.id)] = {'total_tickets': total, 'resolved_tickets': resolved}
            
        return Response(stats)

    @action(detail=True, methods=['get', 'post'], url_path='system-design')
    def system_design(self, request, pk=None):
        ticket = self.get_object()
        user = request.user

        submission = UserLabSprintTicketSubmission.objects.filter(
            user=user,
            lab_sprint_ticket=ticket,
        ).first()

        if request.method == 'GET':
            template_design = ticket.system_design if ticket.system_design else normalize_system_design({})
            user_design = submission.system_design if (submission and submission.system_design) else None
            stored_design = user_design if isinstance(user_design, dict) else {}
            if "elapsed_seconds" in stored_design and stored_design.get("elapsed_seconds") is not None:
                try:
                    elapsed_seconds = max(0, int(stored_design.get("elapsed_seconds") or 0))
                except (TypeError, ValueError):
                    elapsed_seconds = 0
            elif submission and submission.minutes_solved:
                elapsed_seconds = int(submission.minutes_solved) * 60
            else:
                elapsed_seconds = 0
            return Response({
                "ticket_id": str(ticket.id),
                "ticket_title": ticket.title,
                "template_design": template_design,
                "user_design": user_design,
                "elapsed_seconds": elapsed_seconds,
                "status": submission.ticket_status if submission else TicketProgressStatus.BACKLOG,
                "solution_revealed": submission.solution_revealed if submission else False,
                "yuvro_points": submission.yuvro_points if submission else 0,
                "solution_output": submission.solution_output if submission else "",
            })

        # Lightweight timer sync so refreshing or leaving preserves elapsed time without full AI re-evaluation
        if request.data.get("action") == "sync_timer":
            try:
                elapsed_val = max(0, int(request.data.get("elapsed_seconds") or 0))
            except (TypeError, ValueError):
                elapsed_val = 0
            minutes_val = max(1, int(round(elapsed_val / 60))) if elapsed_val > 0 else 0
            if not submission:
                base_design = normalize_system_design(ticket.system_design or {})
                base_design["elapsed_seconds"] = elapsed_val
                submission = UserLabSprintTicketSubmission.objects.create(
                    user=user,
                    lab_sprint_ticket=ticket,
                    ticket_status=TicketProgressStatus.IN_PROGRESS,
                    system_design=base_design,
                    minutes_solved=minutes_val,
                    yuvro_points=0,
                )
            else:
                existing_design = (
                    dict(submission.system_design)
                    if isinstance(submission.system_design, dict)
                    else normalize_system_design({})
                )
                existing_design["elapsed_seconds"] = elapsed_val
                submission.system_design = existing_design
                if elapsed_val > 0:
                    submission.minutes_solved = minutes_val
                elif request.data.get("reset") is True:
                    submission.minutes_solved = 0
                if submission.ticket_status == TicketProgressStatus.BACKLOG:
                    submission.ticket_status = TicketProgressStatus.IN_PROGRESS
                    submission.save(update_fields=["system_design", "minutes_solved", "ticket_status"])
                else:
                    submission.save(update_fields=["system_design", "minutes_solved"])
            return Response({
                "status": "success",
                "elapsed_seconds": elapsed_val,
            })

        # POST: save, evaluate, or submit design
        raw_design = request.data.get("design") if "design" in request.data else request.data
        clean_design = normalize_system_design(raw_design)
        if "elapsed_seconds" in request.data and request.data.get("elapsed_seconds") is not None:
            try:
                clean_design["elapsed_seconds"] = max(0, int(request.data.get("elapsed_seconds") or 0))
            except (TypeError, ValueError):
                pass
        elif (
            "elapsed_seconds" not in clean_design
            and submission
            and isinstance(submission.system_design, dict)
            and submission.system_design.get("elapsed_seconds") is not None
        ):
            clean_design["elapsed_seconds"] = submission.system_design.get("elapsed_seconds")

        # Check for Run / Evaluate action
        is_evaluate = (
            request.data.get("action") == "evaluate"
            or request.data.get("run") is True
        )
        if is_evaluate:
            eval_result = evaluate_system_design_with_ai(ticket, clean_design, user=user)
            eval_output_str = json.dumps(eval_result)
            if not submission:
                elapsed_val = clean_design.get("elapsed_seconds") or 0
                submission = UserLabSprintTicketSubmission.objects.create(
                    user=user,
                    lab_sprint_ticket=ticket,
                    ticket_status=TicketProgressStatus.IN_PROGRESS,
                    system_design=clean_design,
                    solution=json.dumps(clean_design),
                    solution_output=eval_output_str,
                    minutes_solved=(max(1, int(round(elapsed_val / 60))) if elapsed_val > 0 else 0),
                    yuvro_points=0,
                )
            else:
                submission.system_design = clean_design
                submission.solution = json.dumps(clean_design)
                submission.solution_output = eval_output_str
                elapsed_val = clean_design.get("elapsed_seconds") or 0
                if elapsed_val > 0:
                    submission.minutes_solved = max(1, int(round(elapsed_val / 60)))
                if submission.ticket_status == TicketProgressStatus.BACKLOG:
                    submission.ticket_status = TicketProgressStatus.IN_PROGRESS
                submission.save()

            return Response({
                "status": "success",
                "evaluation": eval_result,
                "elapsed_seconds": clean_design.get("elapsed_seconds", 0),
                "ticket_status": submission.ticket_status,
                "solution_output": submission.solution_output,
            })

        is_submit = (
            request.data.get("is_submitted") is True
            or request.data.get("submit") is True
            or request.data.get("status") in ["done", "in_review"]
        )

        # Handle solution_output
        solution_output_raw = request.data.get("solution_output")
        if solution_output_raw:
            submission_output_str = json.dumps(solution_output_raw) if isinstance(solution_output_raw, dict) else str(solution_output_raw)
            try:
                parsed_eval = solution_output_raw if isinstance(solution_output_raw, dict) else json.loads(submission_output_str)
                eval_percentage = parsed_eval.get("percentage", parsed_eval.get("total_score", 0))
            except Exception:
                eval_percentage = 0
        else:
            eval_result = evaluate_system_design_with_ai(ticket, clean_design, user=user)
            submission_output_str = json.dumps(eval_result)
            eval_percentage = eval_result.get("percentage", eval_result.get("overall_score", 0))

        client_status = request.data.get("status")
        is_passed = (
            client_status == "done"
            or (float(eval_percentage) >= 70.0)
        ) if is_submit else False
        is_reset_backlog = (client_status == "backlog" and not is_submit)
        new_status = (
            TicketProgressStatus.BACKLOG
            if is_reset_backlog
            else (TicketProgressStatus.DONE if is_passed else TicketProgressStatus.IN_PROGRESS)
        )
        elapsed_val = clean_design.get("elapsed_seconds") or 0
        minutes_val = 0 if is_reset_backlog else (max(1, int(round(elapsed_val / 60))) if elapsed_val > 0 else 0)

        if not submission:
            submission = UserLabSprintTicketSubmission.objects.create(
                user=user,
                lab_sprint_ticket=ticket,
                ticket_status=new_status,
                system_design=clean_design,
                solution=json.dumps(clean_design),
                solution_output=submission_output_str,
                minutes_solved=minutes_val,
                yuvro_points=0,
            )
        else:
            submission.system_design = clean_design
            submission.solution = json.dumps(clean_design)
            submission.solution_output = submission_output_str
            if is_reset_backlog:
                submission.ticket_status = TicketProgressStatus.BACKLOG
                submission.minutes_solved = 0
            elif is_submit:
                submission.ticket_status = new_status
                if minutes_val > 0:
                    submission.minutes_solved = minutes_val
            elif submission.ticket_status == TicketProgressStatus.BACKLOG:
                submission.ticket_status = TicketProgressStatus.IN_PROGRESS
            if not is_reset_backlog and minutes_val > 0:
                submission.minutes_solved = minutes_val
            submission.save()

        if is_submit:
            if not submission.minutes_solved:
                submission.minutes_solved = 1
            evaluate_and_score_submission(submission)
            submission.ticket_status = TicketProgressStatus.DONE if is_passed else TicketProgressStatus.IN_PROGRESS
            submission.save()
            UserLabActivity.objects.get_or_create(
                user=user,
                date=timezone.now().date()
            )

        # Sync to SystemDesign model for centralized storage
        SystemDesign.objects.update_or_create(
            user=user,
            ticket=ticket,
            defaults={
                "title": f"{ticket.title} - {user.email}",
                "lab": ticket.sprint.lab if ticket.sprint else None,
                "design": clean_design,
                "is_submitted": is_submit,
            }
        )

        return Response({
            "status": "success",
            "message": "System design submitted successfully" if is_submit else "System design saved successfully",
            "ticket_status": submission.ticket_status,
            "yuvro_points": submission.yuvro_points,
            "elapsed_seconds": clean_design.get("elapsed_seconds", 0),
            "design": clean_design,
            "solution_output": submission.solution_output,
        })

    @action(detail=True, methods=['post'], url_path='github-commit')
    def github_commit(self, request, pk=None):
        ticket = self.get_object()
        user = request.user
        raw_design = request.data.get("design") if "design" in request.data else None
        files = request.data.get("files")
        commit_message = request.data.get("commit_message") or request.data.get("message")
        sprint_no = request.data.get("sprint_no")
        ticket_no = request.data.get("ticket_no")

        try:
            result = commit_ticket_to_github(
                user=user,
                lab=ticket.sprint.lab if ticket.sprint else None,
                ticket=ticket,
                files=files,
                design=raw_design,
                commit_message=commit_message,
                sprint_no=sprint_no,
                ticket_no=ticket_no,
            )
            return Response(result)
        except ValidationError as e:
            return Response({"error": str(e.detail if hasattr(e, 'detail') else e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            logger.error(f"Failed to commit ticket to GitHub: {e}")
            return Response({"error": f"Failed to commit to GitHub: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class UserLabEnrollmentViewSet(viewsets.ModelViewSet):
    serializer_class = UserLabEnrollmentSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff or user.is_superuser or getattr(user, 'role', '') == 'admin':
            user_id = self.request.query_params.get('user_id')
            lab_id = self.request.query_params.get('lab_id')
            queryset = UserLabEnrollment.objects.all()
            if user_id:
                queryset = queryset.filter(user_id=user_id)
            if lab_id:
                queryset = queryset.filter(lab_id=lab_id)
            return queryset
        return UserLabEnrollment.objects.filter(user=user)

    def perform_create(self, serializer):
        lab = serializer.validated_data.get('lab')
        if lab and lab.status != LabStatus.ACTIVE:
            raise ValidationError(
                f"Cannot enroll in this lab because its status is '{lab.status}'. "
                "Only active labs are open for enrollment."
            )
        requested_repo_name = self.request.data.get('github_repo_name')
        if not requested_repo_name:
            requested_repo_name = f"yuvro_{lab.title.replace(' ', '_').lower()}"



        client = GithubClient(self.request.user.id)
        if not client._fetch_token():
            raise ValidationError("Please connect your GitHub account before starting a lab.")
            
        try:
            repo_data = client.create_repository(requested_repo_name, private=True)
            github_repo_url = repo_data['url']
            default_branch = repo_data['default_branch']
        except Exception as e:
            raise ValidationError(f"Failed to create GitHub repository: {str(e)}")

        enrollment = serializer.save(
            user=self.request.user,
            github_repo_name=repo_data['name'],
            github_repo_url=github_repo_url,
            default_branch=default_branch
        )
        
        starter_repo_path = None
        if lab.git_repo_starter_url:
            starter_repo_name = get_repo_name_from_url(lab.git_repo_starter_url)
            starter_repo_path = os.path.join(settings.WORKSPACES_ROOT, "labs", str(lab.id), starter_repo_name)
            
        threading.Thread(
            target=provision_user_lab_repo, 
            args=(lab.id, self.request.user.id, starter_repo_path, github_repo_url, client.access_token, client.github_username)
        ).start()

class UserLabSprintTicketSubmissionViewSet(viewsets.ModelViewSet):
    serializer_class = UserLabSprintTicketSubmissionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff or getattr(user, 'role', '') == 'admin':
            user_id = self.request.query_params.get('user_id')
            if user_id:
                qs = UserLabSprintTicketSubmission.objects.filter(user_id=user_id)
            else:
                qs = UserLabSprintTicketSubmission.objects.filter(user=user)
        else:
            qs = UserLabSprintTicketSubmission.objects.filter(user=user)
            
        ticket_id = self.request.query_params.get('lab_sprint_ticket')
        if ticket_id:
            qs = qs.filter(lab_sprint_ticket_id=ticket_id)
        return qs.select_related('lab_sprint_ticket__sprint__lab')

    def perform_create(self, serializer):
        submission = serializer.save(user=self.request.user)
        evaluate_and_score_submission(submission)
        submission.save()
        
        if submission.ticket_status in [TicketProgressStatus.IN_REVIEW, TicketProgressStatus.DONE]:
            UserLabActivity.objects.get_or_create(
                user=self.request.user,
                date=timezone.now().date()
            )

    def perform_update(self, serializer):
        submission = serializer.save()
        
        user_dir = None
        # If the user is submitting (status changed to in_review or done), extract diff
        is_system_design = (
            getattr(submission.lab_sprint_ticket.sprint.lab, 'type', None) == LabType.SYSTEM_DESIGN
            or bool(submission.system_design)
        )
        if not is_system_design and self.request.method == 'PATCH' and self.request.data.get('ticket_status') in ['in_review', 'done']:
            lab_uuid = submission.lab_sprint_ticket.sprint.lab_id
            user_uuid = submission.user_id
            user_dir = os.path.join(settings.WORKSPACES_ROOT, "labs", str(lab_uuid), "users", str(user_uuid))
            
            if os.path.exists(user_dir):
                try:
                    # Intend to add all files so untracked files show up in diff
                    subprocess.run(["git", "add", "-A", "-N"], cwd=user_dir, check=True, capture_output=True)
                    
                    sprint_no = submission.lab_sprint_ticket.sprint.order_index + 1
                    ticket_no = submission.lab_sprint_ticket.order_index + 1
                    prefix = f"feat(S{sprint_no}-T{ticket_no})"
                    
                    base_commit = "HEAD"
                    try:
                        log_output = subprocess.check_output(
                            ["git", "log", "--format=%H %s"], 
                            cwd=user_dir, 
                            stderr=subprocess.DEVNULL
                        ).decode().strip().split('\n')
                        
                        for line in log_output:
                            if not line.strip(): continue
                            parts = line.strip().split(' ', 1)
                            if len(parts) == 2:
                                commit_hash, subject = parts
                                if not subject.startswith(prefix):
                                    base_commit = commit_hash
                                    break
                    except Exception:
                        pass
                        
                    # Generate the diff patch against the base_commit
                    diff_output = subprocess.check_output(
                        ["git", "diff", base_commit], 
                        cwd=user_dir,
                        stderr=subprocess.DEVNULL
                    ).decode()
                    
                    submission.solution = diff_output
                except Exception as e:
                    pass

        evaluate_and_score_submission(submission)
        submission.save()
        
        if submission.ticket_status in [TicketProgressStatus.IN_REVIEW, TicketProgressStatus.DONE]:
            UserLabActivity.objects.get_or_create(
                user=self.request.user,
                date=timezone.now().date()
            )

    @action(detail=False, methods=['post'], url_path="reveal-solution")
    def reveal_solution(self, request):
        ticket_id = request.data.get("ticket_id")
        if not ticket_id:
            return Response({"error": "ticket_id is required"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            ticket = LabSprintTicket.objects.get(id=ticket_id)
        except LabSprintTicket.DoesNotExist:
            return Response({"error": "Ticket not found"}, status=status.HTTP_404_NOT_FOUND)

        submission, created = UserLabSprintTicketSubmission.objects.get_or_create(
            user=request.user,
            lab_sprint_ticket=ticket,
            defaults={"ticket_status": TicketProgressStatus.BACKLOG}
        )

        submission.yuvro_points = 0
        submission.solution_revealed = True
        submission.save(update_fields=['yuvro_points', 'solution_revealed'])
        raw_solution = ticket.solution or {}
        solutions_list = []
        if isinstance(raw_solution, dict) and isinstance(raw_solution.get("solutions"), list):
            solutions_list = raw_solution.get("solutions")
        elif isinstance(raw_solution, list):
            solutions_list = raw_solution
        elif isinstance(raw_solution, dict):
            lang_map = {
                'py': 'python', 'js': 'javascript', 'jsx': 'javascript',
                'ts': 'typescript', 'tsx': 'typescript', 'sql': 'sql',
                'sh': 'bash', 'java': 'java', 'cpp': 'cpp', 'c': 'c',
                'html': 'html', 'css': 'css', 'json': 'json'
            }
            for file_path, code in raw_solution.items():
                if file_path == "solutions" and isinstance(code, list):
                    solutions_list.extend(code)
                elif isinstance(code, str):
                    ext = file_path.split('.')[-1].lower() if '.' in file_path else ''
                    lang = lang_map.get(ext, 'python')
                    is_file = '.' in file_path or '/' in file_path
                    solutions_list.append({
                        "title": file_path if is_file else "Official Solution",
                        "file_path": file_path if is_file else "",
                        "filePath": file_path if is_file else "",
                        "language": lang,
                        "code": code,
                        "approach": file_path if is_file else "solution"
                    })
        elif isinstance(raw_solution, str) and raw_solution.strip():
            starter_path = ""
            if isinstance(ticket.scoring_rules, dict):
                starter_path = ticket.scoring_rules.get("starter_path") or ""
            solutions_list.append({
                "title": starter_path or "Official Solution",
                "file_path": starter_path,
                "filePath": starter_path,
                "language": "python",
                "code": raw_solution,
                "approach": starter_path if starter_path else "solution"
            })

        return Response({
            "solutions": solutions_list,
            "solution": raw_solution,
            "raw_solution": raw_solution
        })

    @action(detail=False, methods=['post'], url_path="reveal-hint")
    def reveal_hint(self, request):
        ticket_id = request.data.get("ticket_id")
        hint_index = request.data.get("hint_index")
        
        if not ticket_id or hint_index is None:
            return Response({"error": "ticket_id and hint_index are required"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            ticket = LabSprintTicket.objects.get(id=ticket_id)
        except LabSprintTicket.DoesNotExist:
            return Response({"error": "Ticket not found"}, status=status.HTTP_404_NOT_FOUND)

        submission, created = UserLabSprintTicketSubmission.objects.get_or_create(
            user=request.user,
            lab_sprint_ticket=ticket,
            defaults={"ticket_status": TicketProgressStatus.BACKLOG}
        )

        if hint_index not in submission.revealed_hints:
            submission.revealed_hints.append(hint_index)
            
        if not submission.hint_penalty_applied:
            submission.hint_penalty_applied = True
            # Halve current score if it has one
            submission.yuvro_points = submission.yuvro_points // 2
            
        submission.save(update_fields=['revealed_hints', 'hint_penalty_applied', 'yuvro_points'])

        return Response({"status": "success", "revealed_hints": submission.revealed_hints})




@api_view(['GET'])
@permission_classes([IsAuthenticated])
def student_stats_view(request):
    user = request.user

    yp_summary = get_user_yp_summary(user)
    total_yp = yp_summary['total_yp']

    # Calculate rank based on net total_yp (earned - applied deductions) of all users
    earned_by_user = dict(
        UserLabSprintTicketSubmission.objects.filter(
            ticket_status__in=['in_review', 'done']
        ).values('user_id').annotate(
            user_earned_yp=Sum('yuvro_points')
        ).values_list('user_id', 'user_earned_yp')
    )
    deducted_by_user = dict(
        UserYPDeduction.objects.filter(
            status=YPDeductionStatus.APPLIED
        ).values('user_id').annotate(
            user_deducted_yp=Sum('yp_amount')
        ).values_list('user_id', 'user_deducted_yp')
    )
    rank_count = sum(
        1 for uid, earned in earned_by_user.items()
        if max(0, int(earned or 0) - int(deducted_by_user.get(uid, 0) or 0)) > total_yp
    )

    rank = rank_count + 1

    # Fetch unique activity dates from the UserLabActivity model
    activities = UserLabActivity.objects.filter(user=user).values_list('date', flat=True)
    sorted_dates = sorted(list(activities), reverse=True)
    
    streak = 0
    today = timezone.now().date()
    yesterday = today - timedelta(days=1)
    
    current_date_to_check = today
    
    if sorted_dates and sorted_dates[0] == today:
        streak = 1
        current_date_to_check = yesterday
        for d in sorted_dates[1:]:
            if d == current_date_to_check:
                streak += 1
                current_date_to_check -= timedelta(days=1)
            else:
                break
    elif sorted_dates and sorted_dates[0] == yesterday:
        streak = 1
        current_date_to_check = yesterday - timedelta(days=1)
        for d in sorted_dates[1:]:
            if d == current_date_to_check:
                streak += 1
                current_date_to_check -= timedelta(days=1)
            else:
                break
    
    return Response({
        'day_streak': streak,
        'total_yp': total_yp,
        'rank': rank,
        'activity_dates': [d.isoformat() for d in sorted_dates],
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def yp_balance_view(request):
    """Returns the authenticated user's earned, deducted, and net available YP."""
    return Response(get_user_yp_summary(request.user), status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def yp_deduct_view(request):
    """
    Atomically deducts YP from the authenticated user's total_yp.
    Used by YHub coin conversion service with idempotency_key.
    """
    raw_amount = request.data.get('yp_amount')
    if isinstance(raw_amount, bool):
        return Response({'error': 'invalid_amount', 'message': 'yp_amount must be a positive integer.'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        yp_amount = int(raw_amount)
    except (TypeError, ValueError):
        return Response({'error': 'invalid_amount', 'message': 'yp_amount must be a positive integer.'}, status=status.HTTP_400_BAD_REQUEST)

    if yp_amount <= 0:
        return Response({'error': 'invalid_amount', 'message': 'yp_amount must be greater than zero.'}, status=status.HTTP_400_BAD_REQUEST)

    idempotency_key = (request.data.get('idempotency_key') or '').strip()
    if not idempotency_key:
        return Response({'error': 'missing_idempotency_key', 'message': 'idempotency_key is required.'}, status=status.HTTP_400_BAD_REQUEST)

    reason = (request.data.get('reason') or 'coin_conversion').strip()
    metadata = request.data.get('metadata') if isinstance(request.data.get('metadata'), dict) else {}

    try:
        deduction, summary, was_already_deducted = deduct_user_yp(
            user=request.user,
            yp_amount=yp_amount,
            idempotency_key=idempotency_key,
            reason=reason,
            metadata=metadata,
        )
        return Response({
            'deduction_id': str(deduction.id),
            'yp_deducted': deduction.yp_amount,
            'was_already_deducted': was_already_deducted,
            **summary,
        }, status=status.HTTP_200_OK if was_already_deducted else status.HTTP_201_CREATED)
    except InsufficientYPError as e:
        return Response({
            'error': 'insufficient_yp',
            'message': str(e),
            'available_yp': e.available,
            'required_yp': e.required,
        }, status=status.HTTP_400_BAD_REQUEST)
    except ValueError as e:
        return Response({'error': 'invalid_request', 'message': str(e)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def yp_reverse_view(request):
    """
    Compensating reversal for a previously applied YP deduction.
    Used if downstream coin crediting fails after YP deduction.
    """
    idempotency_key = (request.data.get('idempotency_key') or '').strip()
    if not idempotency_key:
        return Response({'error': 'missing_idempotency_key', 'message': 'idempotency_key is required.'}, status=status.HTTP_400_BAD_REQUEST)

    reason = (request.data.get('reason') or 'conversion_rollback').strip()
    try:
        deduction, summary, was_already_reversed = reverse_user_yp_deduction(
            user=request.user,
            idempotency_key=idempotency_key,
            reason=reason,
        )
        return Response({
            'deduction_id': str(deduction.id),
            'yp_restored': deduction.yp_amount,
            'was_already_reversed': was_already_reversed,
            'status': deduction.status,
            **summary,
        }, status=status.HTTP_200_OK)
    except YPDeductionNotFoundError as e:
        return Response({'error': 'not_found', 'message': str(e)}, status=status.HTTP_404_NOT_FOUND)
    except ValueError as e:
        return Response({'error': 'invalid_request', 'message': str(e)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["GET"])
@permission_classes([])
def public_milestone_view(request, slug, user_id):
    """
    Public milestone showcase endpoint for LinkedIn viewers.
    No auth required. Returns verified details of student's achievement.
    """
    try:
        lab = Lab.objects.get(slug=slug)
    except Lab.DoesNotExist:
        return Response({"error": "Lab not found"}, status=status.HTTP_404_NOT_FOUND)

    from django.contrib.auth import get_user_model
    UserModel = get_user_model()
    try:
        student = UserModel.objects.get(id=user_id)
    except (UserModel.DoesNotExist, ValueError):
        return Response({"error": "Student not found"}, status=status.HTTP_404_NOT_FOUND)

    # Gather lab sprints and tickets
    sprints = lab.sprints.all().prefetch_related("tasks")
    all_ticket_ids = [t.id for s in sprints for t in s.tasks.all()]

    submissions = UserLabSprintTicketSubmission.objects.filter(
        user=student,
        lab_sprint_ticket_id__in=all_ticket_ids
    ).select_related("lab_sprint_ticket")

    sub_map = {str(s.lab_sprint_ticket_id): s for s in submissions}

    completed_tickets_count = 0
    total_earned_yp = 0
    total_max_yp = 0

    sprint_data = []
    for s in sprints:
        s_tasks = s.tasks.all()
        s_completed = 0
        s_score_sum = 0
        for t in s_tasks:
            total_max_yp += t.yuvro_points
            sub = sub_map.get(str(t.id))
            if sub and sub.ticket_status == TicketProgressStatus.DONE:
                s_completed += 1
                completed_tickets_count += 1
                earned = sub.yuvro_points if sub.yuvro_points is not None else t.yuvro_points
                total_earned_yp += earned
                test_score = 100
                if sub.solution_output:
                    try:
                        import json
                        parsed = json.loads(sub.solution_output) if isinstance(sub.solution_output, str) else sub.solution_output
                        test_score = parsed.get("percentage") or parsed.get("total_score") or 100
                    except Exception:
                        test_score = 100
                s_score_sum += test_score
            elif sub and sub.ticket_status == TicketProgressStatus.IN_REVIEW:
                s_completed += 1
                s_score_sum += 75

        s_pct = round(s_score_sum / len(s_tasks)) if s_tasks else 0
        sprint_data.append({
            "id": str(s.id),
            "name": s.title,
            "tickets_total": len(s_tasks),
            "tickets_completed": s_completed,
            "is_completed": s_completed == len(s_tasks) and len(s_tasks) > 0,
            "score": s_pct,
        })

    total_tickets = len(all_ticket_ids)
    overall_progress = round((completed_tickets_count / total_tickets) * 100) if total_tickets else 0

    first_name = student.first_name or ""
    last_name = student.last_name or ""
    display_name = f"{first_name} {last_name}".strip() or student.username

    return Response({
        "student": {
            "name": display_name,
            "username": student.username,
            "profile_image": getattr(student, "profile_image", None),
        },
        "lab": {
            "id": str(lab.id),
            "slug": lab.slug,
            "title": lab.title,
            "description": lab.description,
            "difficulty": lab.difficulty,
            "language": lab.language,
            "tags": lab.tags,
            "total_sprints": len(sprints),
            "total_tickets": total_tickets,
        },
        "achievement": {
            "completed_tickets": completed_tickets_count,
            "total_tickets": total_tickets,
            "overall_progress": overall_progress,
            "earned_yp": total_earned_yp,
            "max_yp": total_max_yp,
            "sprints": sprint_data,
        }
    })


@api_view(["GET"])
@permission_classes([])
def public_user_stats_view(request, username):
    clean_username = (username or "").strip()
    if not clean_username:
        return Response({"error": "Username is required"}, status=status.HTTP_400_BAD_REQUEST)

    from django.contrib.auth import get_user_model
    UserModel = get_user_model()
    student = UserModel.objects.filter(username__iexact=clean_username).first()

    default_stats = {
        "labsCompleted": 0,
        "sprintsShipped": 0,
        "ticketsClosed": 0,
        "mockInterviews": 0,
        "stats": {
            "total": 0,
            "activeDays": 0,
            "currentStreak": 0,
            "longestStreak": 0,
        },
        "activityDates": [],
        "verifiedSkills": [],
    }

    if not student:
        return Response(default_stats, status=status.HTTP_200_OK)

    submissions = list(UserLabSprintTicketSubmission.objects.filter(
        user=student,
        ticket_status__in=['in_review', 'done']
    ).select_related('lab_sprint_ticket', 'lab_sprint_ticket__sprint', 'lab_sprint_ticket__sprint__lab'))

    closed_submissions = [s for s in submissions if s.ticket_status == 'done']
    tickets_closed = len(closed_submissions)

    sprint_set = set()
    for s in submissions:
        sprint_id = getattr(s, 'sprint_id', None) or (s.lab_sprint_ticket.sprint_id if s.lab_sprint_ticket else None)
        if sprint_id:
            sprint_set.add(str(sprint_id))
    sprints_shipped = len(sprint_set)

    # Count completed labs: labs where user has completed all tickets
    completed_enrollments = 0
    enrollments = UserLabEnrollment.objects.filter(user=student).select_related('lab')
    for enr in enrollments:
        lab = enr.lab
        total_tickets = LabSprintTicket.objects.filter(sprint__lab=lab).count()
        if total_tickets > 0:
            done_tickets = sum(1 for s in closed_submissions if s.lab_sprint_ticket and s.lab_sprint_ticket.sprint and s.lab_sprint_ticket.sprint.lab_id == lab.id)
            if done_tickets >= total_tickets:
                completed_enrollments += 1

    activities = list(UserLabActivity.objects.filter(user=student).values_list('date', flat=True))
    sorted_dates = sorted(activities, reverse=True)

    today = timezone.now().date()
    yesterday = today - timedelta(days=1)
    streak = 0
    if sorted_dates and sorted_dates[0] == today:
        streak = 1
        current_check = yesterday
        for d in sorted_dates[1:]:
            if d == current_check:
                streak += 1
                current_check -= timedelta(days=1)
            else:
                break
    elif sorted_dates and sorted_dates[0] == yesterday:
        streak = 1
        current_check = yesterday - timedelta(days=1)
        for d in sorted_dates[1:]:
            if d == current_check:
                streak += 1
                current_check -= timedelta(days=1)
            else:
                break

    count_per_lab = {}
    lab_names = {}
    for s in submissions:
        lab_obj = None
        if s.lab_sprint_ticket and s.lab_sprint_ticket.sprint and s.lab_sprint_ticket.sprint.lab:
            lab_obj = s.lab_sprint_ticket.sprint.lab
        lab_id = str(lab_obj.id) if lab_obj else "core"
        lab_name = lab_obj.title if lab_obj else "Engineering Lab"
        count_per_lab[lab_id] = count_per_lab.get(lab_id, 0) + 1
        lab_names[lab_id] = lab_name

    verified_skills = []
    for lab_id, count in count_per_lab.items():
        level = "Advanced" if count >= 15 else ("Intermediate" if count >= 5 else "Beginner")
        verified_skills.append({
            "id": f"vs-{lab_id}",
            "name": lab_names.get(lab_id, f"Engineering Lab #{lab_id}"),
            "level": level,
            "tasksCount": count,
        })

    event_dates = []
    for d in sorted_dates:
        event_dates.append(d.isoformat())
    for s in submissions:
        dt = s.updated_at or s.created_at
        if dt:
            event_dates.append(dt.isoformat() if hasattr(dt, 'isoformat') else str(dt))

    unique_active_days = len(set(d.split("T")[0] for d in event_dates))
    total_contributions = len(event_dates)

    return Response({
        "labsCompleted": completed_enrollments,
        "sprintsShipped": sprints_shipped,
        "ticketsClosed": tickets_closed,
        "mockInterviews": 0,
        "stats": {
            "total": total_contributions,
            "activeDays": unique_active_days,
            "currentStreak": streak,
            "longestStreak": streak,
        },
        "activityDates": event_dates,
        "verifiedSkills": verified_skills,
    }, status=status.HTTP_200_OK)


class SystemDesignViewSet(viewsets.ModelViewSet):
    serializer_class = SystemDesignSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        is_template = self.request.query_params.get("is_template")
        standalone = self.request.query_params.get("standalone")
        project_key = str(self.request.query_params.get("project_key") or "").strip()

        # Strict IDOR: personal/standalone projects and per-key lookups are ALWAYS scoped to the owning user
        is_admin_user = bool(user.is_staff or getattr(user, 'role', '') == 'admin')
        template_only = bool(is_template and is_template.lower() in ["true", "1"])

        if standalone and standalone.lower() in ["true", "1"]:
            qs = SystemDesign.objects.filter(user=user, ticket__isnull=True).exclude(project_key="")
        elif project_key:
            qs = SystemDesign.objects.filter(user=user, project_key=project_key, ticket__isnull=True)
        elif template_only and is_admin_user:
            qs = SystemDesign.objects.filter(is_template=True)
        elif is_admin_user and self.request.query_params.get("ticket"):
            qs = SystemDesign.objects.all()
        else:
            qs = SystemDesign.objects.filter(user=user)

        ticket_id = self.request.query_params.get("ticket")
        if ticket_id:
            qs = qs.filter(ticket_id=ticket_id)
        lab_id = self.request.query_params.get("lab")
        if lab_id:
            qs = qs.filter(lab_id=lab_id)
        if is_template is not None:
            qs = qs.filter(is_template=template_only)
        return qs

    @action(detail=False, methods=['get'], url_path='by-key')
    def by_key(self, request):
        project_key = str(request.query_params.get("project_key") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)
        obj = SystemDesign.objects.filter(
            user=request.user,
            project_key=project_key,
            ticket__isnull=True,
        ).first()
        if not obj:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        serializer = self.get_serializer(obj)
        return Response(serializer.data)

    def perform_create(self, serializer):
        design = serializer.save(user=self.request.user)
        if design.ticket:
            UserLabSprintTicketSubmission.objects.update_or_create(
                user=self.request.user,
                lab_sprint_ticket=design.ticket,
                defaults={
                    "system_design": design.design,
                    "solution": json.dumps(design.design),
                    "ticket_status": TicketProgressStatus.DONE if design.is_submitted else TicketProgressStatus.IN_PROGRESS,
                }
            )

    def perform_update(self, serializer):
        design = serializer.save()
        if design.ticket:
            UserLabSprintTicketSubmission.objects.update_or_create(
                user=self.request.user,
                lab_sprint_ticket=design.ticket,
                defaults={
                    "system_design": design.design,
                    "solution": json.dumps(design.design),
                    "ticket_status": TicketProgressStatus.DONE if design.is_submitted else TicketProgressStatus.IN_PROGRESS,
                }
            )

    @action(detail=False, methods=['post'], url_path='upsert-project')
    def upsert_project(self, request):
        data = request.data or {}
        project_key = str(data.get("project_key") or data.get("id") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)

        raw_design = data.get("design") if isinstance(data.get("design"), dict) else {}
        clean_design = normalize_system_design(raw_design)
        defaults = {
            "title": str(data.get("title") or data.get("name") or project_key)[:255],
            "description": str(data.get("description") or ""),
            "design": clean_design,
        }
        if data.get("github_repo_name") is not None:
            defaults["github_repo_name"] = str(data.get("github_repo_name") or "")[:255]
        if data.get("github_repo_url") is not None:
            defaults["github_repo_url"] = str(data.get("github_repo_url") or "")
        if data.get("github_branch") is not None:
            defaults["github_branch"] = str(data.get("github_branch") or "main")[:100]

        obj, created = SystemDesign.objects.update_or_create(
            user=request.user,
            project_key=project_key,
            ticket__isnull=True,
            defaults=defaults,
        )
        serializer = self.get_serializer(obj)
        return Response(serializer.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='delete-project')
    def delete_project(self, request):
        project_key = str(request.data.get("project_key") or request.data.get("id") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)
        deleted, _ = SystemDesign.objects.filter(
            user=request.user,
            project_key=project_key,
            ticket__isnull=True,
        ).delete()
        return Response({"status": "success", "deleted": deleted})

    @action(detail=False, methods=['post'], url_path='create-github-repo')
    def create_github_repo(self, request):
        raw_name = str(request.data.get("repo_name") or request.data.get("name") or "").strip()
        if not raw_name:
            return Response({"error": "Repository name is required."}, status=status.HTTP_400_BAD_REQUEST)
        is_private = bool(request.data.get("private", True))
        project_key = str(request.data.get("project_key") or "").strip()
        lab_id = request.data.get("lab_id") or request.data.get("lab")
        ticket_id = request.data.get("ticket_id") or request.data.get("ticket")

        try:
            created = _create_github_repo_for_user(request.user, raw_name, private=is_private)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)

        repo_name_res = created["github_repo_name"]
        repo_url = created["github_repo_url"]
        default_branch = created["default_branch"]

        if project_key:
            try:
                title = str(request.data.get("title") or request.data.get("name") or raw_name or project_key).strip()[:255]
                obj, created = SystemDesign.objects.get_or_create(
                    user=request.user,
                    project_key=project_key,
                    ticket__isnull=True,
                    defaults={
                        "title": title,
                        "design": normalize_system_design(request.data.get("design") or {}),
                        "github_repo_name": repo_name_res,
                        "github_repo_url": repo_url,
                        "github_branch": default_branch,
                    },
                )
                if not created:
                    obj.github_repo_name = repo_name_res
                    obj.github_repo_url = repo_url
                    obj.github_branch = default_branch
                    obj.save(update_fields=["github_repo_name", "github_repo_url", "github_branch", "updated_at"])
            except Exception as db_err:
                logger.warning(f"Could not update SystemDesign repo metadata: {db_err}")

        if lab_id or ticket_id:
            lab_obj = Lab.objects.filter(id=lab_id).first() if lab_id else None
            if not lab_obj and ticket_id:
                tk = LabSprintTicket.objects.filter(id=ticket_id).select_related("sprint__lab").first()
                lab_obj = tk.sprint.lab if (tk and tk.sprint) else None
            if lab_obj:
                UserLabEnrollment.objects.update_or_create(
                    user=request.user,
                    lab=lab_obj,
                    defaults={
                        "github_repo_name": repo_name_res,
                        "github_repo_url": repo_url,
                        "default_branch": default_branch,
                    },
                )

        return Response({
            "status": "success",
            "github_repo_name": repo_name_res,
            "github_repo_url": repo_url,
            "default_branch": default_branch,
        })

    @action(detail=False, methods=['post'], url_path='link-github-repo')
    def link_github_repo(self, request):
        raw_repo = str(request.data.get("repo") or request.data.get("repo_url") or "").strip()
        project_key = str(request.data.get("project_key") or "").strip()
        lab_id = request.data.get("lab_id") or request.data.get("lab")
        ticket_id = request.data.get("ticket_id") or request.data.get("ticket")
        if not raw_repo:
            return Response({"error": "Repository name or GitHub URL is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            linked = _link_github_repo_for_user(request.user, raw_repo)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)

        repo_name_res = linked["github_repo_name"]
        repo_url = linked["github_repo_url"]
        default_branch = linked["default_branch"]

        if project_key:
            try:
                title = str(request.data.get("title") or request.data.get("name") or repo_name_res or project_key).strip()[:255]
                obj, created = SystemDesign.objects.get_or_create(
                    user=request.user,
                    project_key=project_key,
                    ticket__isnull=True,
                    defaults={
                        "title": title,
                        "design": normalize_system_design(request.data.get("design") or {}),
                        "github_repo_name": repo_name_res,
                        "github_repo_url": repo_url,
                        "github_branch": default_branch,
                    },
                )
                if not created:
                    obj.github_repo_name = repo_name_res
                    obj.github_repo_url = repo_url
                    obj.github_branch = default_branch
                    obj.save(update_fields=["github_repo_name", "github_repo_url", "github_branch", "updated_at"])
            except Exception as db_err:
                logger.warning(f"Could not update SystemDesign linked repo metadata: {db_err}")

        if lab_id or ticket_id:
            lab_obj = Lab.objects.filter(id=lab_id).first() if lab_id else None
            if not lab_obj and ticket_id:
                tk = LabSprintTicket.objects.filter(id=ticket_id).select_related("sprint__lab").first()
                lab_obj = tk.sprint.lab if (tk and tk.sprint) else None
            if lab_obj:
                UserLabEnrollment.objects.update_or_create(
                    user=request.user,
                    lab=lab_obj,
                    defaults={
                        "github_repo_name": repo_name_res,
                        "github_repo_url": repo_url,
                        "default_branch": default_branch,
                    },
                )

        return Response({
            "status": "success",
            "github_repo_name": repo_name_res,
            "github_repo_url": repo_url,
            "default_branch": default_branch,
        })

    @action(detail=False, methods=['get'], url_path='github-repos')
    def github_repos(self, request):
        try:
            client = GithubClient(request.user.id)
            repos = client.list_repositories()
        except Exception as e:
            msg = str(e)
            code = status.HTTP_400_BAD_REQUEST if "not found" in msg.lower() or "invalid" in msg.lower() else status.HTTP_502_BAD_GATEWAY
            return Response({"error": msg}, status=code)
        return Response({"repos": repos})

    @action(detail=False, methods=['post'], url_path='import-github-repo')
    def import_github_repo(self, request):
        raw_repo = str(request.data.get("repo_url") or request.data.get("repo") or "").strip()
        branch = str(request.data.get("branch") or "").strip()
        try:
            imported = _import_github_repo_files(request.user, raw_repo, branch=branch)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({"error": f"Failed to clone GitHub repository: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        files = imported["files"]
        design = normalize_system_design({})
        if "system-design.json" in files:
            try:
                design = normalize_system_design(json.loads(files["system-design.json"]))
            except Exception:
                pass
        else:
            if "high_level_design.json" in files:
                try:
                    hld = json.loads(files["high_level_design.json"])
                    if isinstance(hld.get("nodes"), list):
                        design["nodes"] = hld["nodes"]
                    if isinstance(hld.get("edges"), list):
                        design["edges"] = hld["edges"]
                except Exception:
                    pass
            if "sequence_diagram.mmd" in files or "sequence.mmd" in files:
                design["seq"] = files.get("sequence_diagram.mmd") or files.get("sequence.mmd") or ""
            if "db_schema.dbml" in files or "schema.dbml" in files:
                design["schema"] = files.get("db_schema.dbml") or files.get("schema.dbml") or ""
            if "rest_api.json" in files:
                try:
                    apis_parsed = json.loads(files["rest_api.json"])
                    if isinstance(apis_parsed, list):
                        design["apis"] = apis_parsed
                except Exception:
                    pass

        plans = dict(design.get("plans") or {})
        custom_files = dict(design.get("customFiles") or {})
        known_sd_files = {
            "high_level_design.json", "architecture.json", "sequence_diagram.mmd", "sequence.mmd",
            "db_schema.dbml", "schema.dbml", "rest_api.json", "endpoints.json", "system-design.json",
            "README.md", ".gitignore",
        }
        for path, content in files.items():
            if path.startswith(".yuvro-developer/plan/") or (path.endswith(".md") and "plan" in path.lower()):
                plans[path] = content
            elif path not in known_sd_files and not path.startswith("designs/"):
                custom_files[path] = content
        design["plans"] = plans
        design["customFiles"] = custom_files

        return Response({
            "status": "success",
            "design": normalize_system_design(design),
            "files": files,
            "github_repo_name": imported["github_repo_name"],
            "github_repo_url": imported["github_repo_url"],
            "default_branch": imported["default_branch"],
        })

    @action(detail=False, methods=['post'], url_path='github-commit')
    def github_commit(self, request):
        user = request.user
        data = request.data or {}
        raw_design = data.get("design") if "design" in data else data
        clean_design = normalize_system_design(raw_design)
        commit_message = str(data.get("commit_message") or data.get("message") or "").strip()
        ticket_id = data.get("ticket_id") or data.get("ticket")
        lab_id = data.get("lab_id") or data.get("lab")
        project_key = str(data.get("project_key") or "").strip()

        # If tied to a lab ticket, use ticket commit flow unless a standalone project_key without ticket is passed
        if ticket_id:
            ticket = LabSprintTicket.objects.filter(id=ticket_id).first()
            lab = Lab.objects.filter(id=lab_id).first() if lab_id else (ticket.sprint.lab if ticket and ticket.sprint else None)
            try:
                result = commit_system_design_to_github(
                    user=user,
                    lab=lab,
                    ticket=ticket,
                    design=clean_design,
                    commit_message=commit_message or None,
                )
                return Response(result)
            except ValidationError as e:
                return Response({"error": str(e.detail if hasattr(e, 'detail') else e)}, status=status.HTTP_400_BAD_REQUEST)
            except Exception as e:
                logger.error(f"Failed to commit system design to GitHub: {e}")
                return Response({"error": f"Failed to commit to GitHub: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        # Standalone System Design Studio flow (supports creating/linking custom repos without requiring Lab enrollment)
        effective_key = project_key or "standalone_studio"
        title = str(data.get("title") or data.get("name") or effective_key).strip()
        existing_sd = None
        if project_key:
            try:
                existing_sd = SystemDesign.objects.filter(user=user, project_key=project_key, ticket__isnull=True).first()
            except Exception:
                existing_sd = None

        github_repo_url = str(
            data.get("github_repo_url")
            or (existing_sd.github_repo_url if existing_sd else "")
            or ""
        ).strip()
        github_repo_name = str(
            data.get("github_repo_name")
            or (existing_sd.github_repo_name if existing_sd else "")
            or ""
        ).strip()
        branch = str(
            data.get("branch")
            or data.get("github_branch")
            or (existing_sd.github_branch if existing_sd else "")
            or "main"
        ).strip() or "main"

        files_to_write = _build_system_design_files(title, clean_design)
        safe_key = re.sub(r'[^a-zA-Z0-9_-]', '_', effective_key).strip('_') or "studio"
        workspace_dir = os.path.join(settings.WORKSPACES_ROOT, "system_designs", str(user.id), safe_key)

        try:
            result = _push_workspace_to_github(
                user=user,
                workspace_dir=workspace_dir,
                files=files_to_write,
                commit_message=commit_message or f"feat(System Design) : Update {title}",
                github_repo_url=github_repo_url,
                github_repo_name=github_repo_name,
                branch=branch,
                auto_create_repo_name=str(data.get("repo_name") or title or effective_key),
                private=bool(data.get("private", True)),
                clean_existing=True,
            )
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            logger.error(f"Failed to push standalone system design to GitHub: {e}")
            return Response({"error": f"Failed to push to GitHub: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        if project_key:
            try:
                SystemDesign.objects.update_or_create(
                    user=user,
                    project_key=project_key,
                    ticket__isnull=True,
                    defaults={
                        "title": title[:255],
                        "design": clean_design,
                        "github_repo_name": result["github_repo_name"],
                        "github_repo_url": result["github_repo_url"],
                        "github_branch": result["branch"],
                    },
                )
            except Exception as db_err:
                logger.warning(f"Could not save SystemDesign to DB after GitHub commit: {db_err}")

        return Response(result)


class LearnRecurringTaskViewSet(viewsets.ModelViewSet):
    queryset = LearnRecurringTask.objects.all().select_related('lab')
    serializer_class = LearnRecurringTaskSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if not (user.is_staff or user.is_superuser or getattr(user, 'role', '') == 'admin'):
            queryset = queryset.filter(is_active=True)
        lab_id = self.request.query_params.get('lab')
        if lab_id:
            queryset = queryset.filter(lab_id=lab_id)
        task_type = self.request.query_params.get('type')
        if task_type:
            queryset = queryset.filter(type=task_type)
        is_active = self.request.query_params.get('is_active')
        if is_active is not None:
            queryset = queryset.filter(is_active=(is_active.lower() in ['true', '1']))
        return queryset

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminUser()]
        if self.action in ['enroll', 'complete_day']:
            return [IsAuthenticated()]
        return [AllowAny()]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=False, methods=['get'], url_path='active')
    def active_tasks(self, request):
        queryset = LearnRecurringTask.objects.filter(is_active=True).select_related('lab')
        task_type = request.query_params.get('type')
        if task_type:
            queryset = queryset.filter(type=task_type)
        tasks = queryset.order_by('-created_at')
        serializer = self.get_serializer(tasks, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], url_path='current')
    def current(self, request):
        today = timezone.now().date()
        task_type = request.query_params.get('type', 'weekly')

        # 1. Enrolled task that is active
        enrolled = LearnRecurringTaskEnrollment.objects.filter(
            user=request.user,
            recurring_task__is_active=True,
            recurring_task__type=task_type
        ).select_related('recurring_task', 'recurring_task__lab').first()

        task = None
        if enrolled:
            task = enrolled.recurring_task
        else:
            # 2. Active task covering today
            task = LearnRecurringTask.objects.filter(
                is_active=True,
                type=task_type,
                start_date__lte=today,
                end_date__gte=today
            ).select_related('lab').first()

            if not task:
                # 3. Most recently started active task
                task = LearnRecurringTask.objects.filter(
                    is_active=True,
                    type=task_type
                ).select_related('lab').order_by('-start_date').first()

        if not task:
            return Response({"detail": f"No active {task_type} task found"}, status=status.HTTP_404_NOT_FOUND)

        serializer = self.get_serializer(task)
        return Response(serializer.data)

    @action(detail=True, methods=['post'], url_path='enroll')
    def enroll(self, request, pk=None):
        task = self.get_object()
        enrollment, created = LearnRecurringTaskEnrollment.objects.get_or_create(
            user=request.user,
            recurring_task=task
        )
        return Response({
            "status": "enrolled",
            "created": created,
            "enrollment_id": str(enrollment.id),
            "task_id": str(task.id),
            "weekly_task_id": str(task.id),
            "recurring_task_id": str(task.id)
        }, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    def _compute_leaderboard_and_stats(self, task, current_user=None):
        from django.contrib.auth import get_user_model
        User = get_user_model()

        total_days = 7 if getattr(task, 'type', 'weekly') == 'weekly' else 30
        days_list = task.days if isinstance(task.days, list) else []

        day_ticket_ids_map = {}
        all_task_ticket_ids = set()

        for i, d in enumerate(days_list):
            day_idx = d.get('day_index', i)
            tids = set()
            if d.get('ticket_ids') and isinstance(d['ticket_ids'], list):
                for x in d['ticket_ids']:
                    if x:
                        tids.add(str(x).strip())
            elif d.get('ticket_id'):
                tids.add(str(d['ticket_id']).strip())

            if isinstance(d.get('tickets'), list):
                for tk in d['tickets']:
                    tid = tk.get('ticket_id', '') if isinstance(tk, dict) else tk
                    if tid:
                        tids.add(str(tid).strip())

            day_ticket_ids_map[day_idx] = tids
            all_task_ticket_ids.update(tids)

        enrolled_user_ids = set(
            task.enrollments.values_list('user_id', flat=True)
        )

        submission_user_ids = set()
        if all_task_ticket_ids:
            submission_user_ids = set(
                UserLabSprintTicketSubmission.objects.filter(
                    lab_sprint_ticket_id__in=all_task_ticket_ids
                ).values_list('user_id', flat=True)
            )

        candidate_user_ids = enrolled_user_ids | submission_user_ids
        if current_user and getattr(current_user, 'is_authenticated', False):
            candidate_user_ids.add(current_user.id)

        users_dict = {
            u.id: u for u in User.objects.filter(id__in=candidate_user_ids)
        }
        if current_user and getattr(current_user, 'is_authenticated', False) and current_user.id not in users_dict:
            users_dict[current_user.id] = current_user

        user_submissions = {uid: [] for uid in users_dict.keys()}
        if all_task_ticket_ids and users_dict:
            subs_qs = UserLabSprintTicketSubmission.objects.filter(
                user_id__in=users_dict.keys(),
                lab_sprint_ticket_id__in=all_task_ticket_ids,
                ticket_status__in=['done', 'in_review']
            ).values(
                'user_id', 'lab_sprint_ticket_id', 'minutes_solved',
                'yuvro_points', 'solution_output', 'updated_at'
            )
            for s in subs_qs:
                uid = s['user_id']
                if uid in user_submissions:
                    user_submissions[uid].append(s)

        today = timezone.now().date()
        if task.start_date:
            today_offset = (today - task.start_date).days
            today_idx = min(max(0, today_offset), total_days - 1)
        else:
            today_idx = (today.weekday()) % total_days

        user_scores = []
        for uid, u in users_dict.items():
            is_you = bool(current_user and getattr(current_user, 'is_authenticated', False) and current_user.id == uid)
            is_staff_user = getattr(u, 'is_staff', False) or getattr(u, 'is_superuser', False) or getattr(u, 'role', '') == 'admin'
            if is_staff_user and not is_you:
                continue

            subs = user_submissions.get(uid, [])
            done_ticket_ids = {str(s['lab_sprint_ticket_id']) for s in subs}

            completed_days = []
            for day_idx, tids in day_ticket_ids_map.items():
                if tids and tids.issubset(done_ticket_ids):
                    completed_days.append(day_idx)

            days_done = len(completed_days)
            points = days_done * 10 + (20 if days_done == total_days and total_days > 0 else 0)

            minutes_list = [s['minutes_solved'] for s in subs if s.get('minutes_solved')]
            avg_minutes = round(sum(minutes_list) / len(minutes_list)) if minutes_list else None

            scores_list = []
            for s in subs:
                output = s.get('solution_output')
                if output:
                    try:
                        parsed = json.loads(output) if isinstance(output, str) else output
                        if isinstance(parsed, dict):
                            pct = parsed.get('percentage', parsed.get('score', parsed.get('overall_score', parsed.get('total_score'))))
                            if pct is not None:
                                scores_list.append(float(pct))
                    except Exception:
                        pass
            avg_score_pct = round(sum(scores_list) / len(scores_list)) if scores_list else (85 if days_done > 0 else None)

            done_set = set(completed_days)
            streak = 0
            check_day = today_idx if today_idx in done_set else today_idx - 1
            while check_day >= 0 and check_day in done_set:
                streak += 1
                check_day -= 1

            first = (getattr(u, 'first_name', '') or '').strip()
            last = (getattr(u, 'last_name', '') or '').strip()
            if first and last:
                name = f"{first} {last[0].upper()}."
            elif first:
                name = first
            elif getattr(u, 'username', '') and '@' not in u.username:
                name = u.username
            elif getattr(u, 'email', ''):
                name = u.email.split('@')[0].capitalize()
            else:
                name = "Learner"

            is_you = bool(current_user and getattr(current_user, 'is_authenticated', False) and current_user.id == uid)

            latest_updated = max([s['updated_at'] for s in subs], default=getattr(u, 'created_at', None))

            user_scores.append({
                'user_id': str(uid),
                'name': name,
                'days_done': days_done,
                'total_days': total_days,
                'points': points,
                'avg_minutes': avg_minutes,
                'avg_score_pct': avg_score_pct,
                'streak': streak,
                'is_you': is_you,
                'latest_updated': latest_updated,
                'is_enrolled': uid in enrolled_user_ids,
            })

        user_scores.sort(
            key=lambda x: (
                -x['points'],
                -x['days_done'],
                x['avg_minutes'] if x['avg_minutes'] is not None else 999999,
                0 if x['is_enrolled'] else 1,
                x['latest_updated'] or timezone.now()
            )
        )

        for idx, item in enumerate(user_scores):
            item['rank'] = idx + 1

        total_enrolled = max(len(enrolled_user_ids), len(user_scores), 1)
        current_user_item = next((item for item in user_scores if item['is_you']), None)

        current_user_rank = None
        current_user_stats = {
            'rank': None,
            'total_enrolled': total_enrolled,
            'points': 0,
            'days_completed': 0,
            'streak': 0,
            'avg_minutes': None,
            'avg_score_pct': None,
        }

        if current_user_item:
            if current_user_item['days_done'] > 0 or current_user_item['points'] > 0:
                current_user_rank = current_user_item['rank']

            current_user_stats = {
                'rank': current_user_rank,
                'total_enrolled': total_enrolled,
                'points': current_user_item['points'],
                'days_completed': current_user_item['days_done'],
                'streak': current_user_item['streak'],
                'avg_minutes': current_user_item['avg_minutes'],
                'avg_score_pct': current_user_item['avg_score_pct'],
            }

        top_5 = user_scores[:5]
        top_entries = [
            {
                'rank': item['rank'],
                'name': "You" if item['is_you'] else item['name'],
                'daysDone': item['days_done'],
                'totalDays': item['total_days'],
                'points': item['points'],
                'isYou': item['is_you'],
            }
            for item in top_5
        ]

        user_entry = None
        if current_user_item and current_user_item['rank'] > 5:
            user_entry = {
                'rank': current_user_item['rank'],
                'name': "You",
                'daysDone': current_user_item['days_done'],
                'totalDays': current_user_item['total_days'],
                'points': current_user_item['points'],
                'isYou': True,
            }

        return {
            'top': top_entries,
            'userEntry': user_entry,
            'rank': current_user_rank,
            'totalEnrolled': total_enrolled,
            'stats': current_user_stats,
        }

    @action(detail=True, methods=['get'], url_path='leaderboard')
    def leaderboard(self, request, pk=None):
        task = self.get_object()
        data = self._compute_leaderboard_and_stats(task, request.user)
        return Response({
            "top": data['top'],
            "userEntry": data['userEntry'],
            "rank": data['rank'],
            "totalEnrolled": data['totalEnrolled'],
            "stats": data['stats']
        })

    @action(detail=True, methods=['get'], url_path='stats')
    def task_stats(self, request, pk=None):
        task = self.get_object()
        data = self._compute_leaderboard_and_stats(task, request.user)
        return Response(data['stats'])

    @action(detail=True, methods=['post'], url_path='complete-day')
    def complete_day(self, request, pk=None):
        task = self.get_object()
        day_index = request.data.get('day_index')
        if day_index is None:
            return Response({"error": "day_index is required"}, status=status.HTTP_400_BAD_REQUEST)

        try:
            day_index = int(day_index)
        except ValueError:
            return Response({"error": "day_index must be an integer"}, status=status.HTTP_400_BAD_REQUEST)

        days_list = task.days if isinstance(task.days, list) else []
        if day_index < 0 or day_index >= len(days_list):
            return Response({"error": f"day_index {day_index} out of range"}, status=status.HTTP_400_BAD_REQUEST)

        target_day = days_list[day_index]
        tids = []
        if target_day.get('ticket_ids') and isinstance(target_day['ticket_ids'], list):
            tids.extend([str(x) for x in target_day['ticket_ids'] if x])
        elif target_day.get('ticket_id'):
            tids.append(str(target_day['ticket_id']))

        if isinstance(target_day.get('tickets'), list):
            for tk in target_day['tickets']:
                tid = tk.get('ticket_id', '') if isinstance(tk, dict) else tk
                if tid and str(tid) not in tids:
                    tids.append(str(tid))

        tickets = LabSprintTicket.objects.filter(id__in=tids)
        for ticket in tickets:
            sub, _ = UserLabSprintTicketSubmission.objects.get_or_create(
                user=request.user,
                lab_sprint_ticket=ticket,
            )
            sub.ticket_status = TicketProgressStatus.DONE
            if not sub.yuvro_points:
                sub.yuvro_points = ticket.yuvro_points or 10
            if not sub.minutes_solved:
                sub.minutes_solved = ticket.minutes_max or 25
            sub.save()

        UserLabActivity.objects.get_or_create(
            user=request.user,
            date=timezone.now().date()
        )

        LearnRecurringTaskEnrollment.objects.get_or_create(
            user=request.user,
            recurring_task=task
        )

        data = self._compute_leaderboard_and_stats(task, request.user)
        task_serializer = self.get_serializer(task)
        return Response({
            "status": "success",
            "task": task_serializer.data,
            "leaderboard": {
                "top": data['top'],
                "userEntry": data['userEntry'],
                "rank": data['rank'],
            },
            "stats": data['stats']
        })


class LearnRecurringTaskEnrollmentViewSet(viewsets.ModelViewSet):
    serializer_class = LearnRecurringTaskEnrollmentSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff or user.is_superuser or getattr(user, 'role', '') == 'admin':
            task_id = self.request.query_params.get('recurring_task') or self.request.query_params.get('weekly_task')
            user_id = self.request.query_params.get('user')
            queryset = LearnRecurringTaskEnrollment.objects.all().select_related('user', 'recurring_task', 'recurring_task__lab')
            if task_id:
                queryset = queryset.filter(recurring_task_id=task_id)
            if user_id:
                queryset = queryset.filter(user_id=user_id)
            return queryset
        return LearnRecurringTaskEnrollment.objects.filter(user=user).select_related('recurring_task', 'recurring_task__lab')

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class VitarkaProjectViewSet(viewsets.ModelViewSet):
    serializer_class = VitarkaProjectSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = VitarkaProject.objects.filter(user=self.request.user)
        project_key = str(self.request.query_params.get("project_key") or "").strip()
        if project_key:
            qs = qs.filter(project_key=project_key)
        return qs

    @action(detail=False, methods=['get'], url_path='by-key')
    def by_key(self, request):
        project_key = str(request.query_params.get("project_key") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)
        project = VitarkaProject.objects.filter(
            user=request.user,
            project_key=project_key,
        ).first()
        if not project:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        serializer = self.get_serializer(project)
        return Response(serializer.data)

    def create(self, request, *args, **kwargs):
        data = request.data or {}
        project_key = str(data.get("project_key") or data.get("id") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)

        defaults = {
            "name": str(data.get("name") or project_key)[:255],
            "app_name": str(data.get("app_name") or data.get("appName") or "")[:255],
            "framework": str(data.get("framework") or "")[:100],
            "tag": str(data.get("tag") or "")[:100],
            "category": str(data.get("category") or "project")[:50],
            "template_id": str(data.get("template_id") or data.get("templateId") or "")[:100],
            "primary_file": str(data.get("primary_file") or data.get("primaryFile") or "")[:500],
            "startup_command": str(data.get("startup_command") or data.get("startupCommand") or "")[:500],
            "test_command": str(data.get("test_command") or data.get("testCommand") or "")[:500],
            "files": data.get("files") if isinstance(data.get("files"), dict) else {},
        }
        if data.get("github_repo_name") is not None:
            defaults["github_repo_name"] = str(data.get("github_repo_name") or "")[:255]
        if data.get("github_repo_url") is not None:
            defaults["github_repo_url"] = str(data.get("github_repo_url") or "")
        if data.get("github_branch") is not None:
            defaults["github_branch"] = str(data.get("github_branch") or "main")[:100]

        project, created = VitarkaProject.objects.update_or_create(
            user=request.user,
            project_key=project_key,
            defaults=defaults,
        )
        serializer = self.get_serializer(project)
        return Response(serializer.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='delete-by-key')
    def delete_by_key(self, request):
        project_key = str(request.data.get("project_key") or request.data.get("id") or "").strip()
        if not project_key:
            return Response({"error": "project_key is required"}, status=status.HTTP_400_BAD_REQUEST)
        deleted, _ = VitarkaProject.objects.filter(user=request.user, project_key=project_key).delete()
        return Response({"status": "success", "deleted": deleted})

    @action(detail=False, methods=['post'], url_path='create-github-repo')
    def create_github_repo(self, request):
        raw_name = str(request.data.get("repo_name") or request.data.get("name") or "").strip()
        if not raw_name:
            return Response({"error": "Repository name is required."}, status=status.HTTP_400_BAD_REQUEST)
        is_private = bool(request.data.get("private", True))
        project_key = str(request.data.get("project_key") or "").strip()

        try:
            created = _create_github_repo_for_user(request.user, raw_name, private=is_private)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)

        repo_name_res = created["github_repo_name"]
        repo_url = created["github_repo_url"]
        default_branch = created["default_branch"]

        if project_key:
            try:
                VitarkaProject.objects.filter(user=request.user, project_key=project_key).update(
                    github_repo_name=repo_name_res,
                    github_repo_url=repo_url,
                    github_branch=default_branch,
                )
            except Exception as db_err:
                logger.warning(f"Could not update VitarkaProject repo metadata: {db_err}")

        return Response({
            "status": "success",
            "github_repo_name": repo_name_res,
            "github_repo_url": repo_url,
            "default_branch": default_branch,
        })

    @action(detail=False, methods=['post'], url_path='link-github-repo')
    def link_github_repo(self, request):
        raw_repo = str(request.data.get("repo") or request.data.get("repo_url") or "").strip()
        project_key = str(request.data.get("project_key") or "").strip()
        if not raw_repo:
            return Response({"error": "Repository name or GitHub URL is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            linked = _link_github_repo_for_user(request.user, raw_repo)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)

        repo_name_res = linked["github_repo_name"]
        repo_url = linked["github_repo_url"]
        default_branch = linked["default_branch"]

        if project_key:
            try:
                VitarkaProject.objects.filter(user=request.user, project_key=project_key).update(
                    github_repo_name=repo_name_res,
                    github_repo_url=repo_url,
                    github_branch=default_branch,
                )
            except Exception as db_err:
                logger.warning(f"Could not update VitarkaProject linked repo metadata: {db_err}")

        return Response({
            "status": "success",
            "github_repo_name": repo_name_res,
            "github_repo_url": repo_url,
            "default_branch": default_branch,
        })

    @action(detail=False, methods=['get'], url_path='github-repos')
    def github_repos(self, request):
        try:
            client = GithubClient(request.user.id)
            repos = client.list_repositories()
        except Exception as e:
            msg = str(e)
            code = status.HTTP_400_BAD_REQUEST if "not found" in msg.lower() or "invalid" in msg.lower() else status.HTTP_502_BAD_GATEWAY
            return Response({"error": msg}, status=code)
        return Response({"repos": repos})

    @action(detail=False, methods=['post'], url_path='import-github-repo')
    def import_github_repo(self, request):
        raw_repo = str(request.data.get("repo_url") or request.data.get("repo") or "").strip()
        branch = str(request.data.get("branch") or "").strip()
        try:
            imported = _import_github_repo_files(request.user, raw_repo, branch=branch)
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({"error": f"Failed to clone GitHub repository: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        return Response({
            "status": "success",
            **imported,
        })

    @action(detail=False, methods=['post'], url_path='github-commit')
    def github_commit(self, request):
        user = request.user
        data = request.data or {}
        project_key = str(data.get("project_key") or data.get("id") or "vitarka_project").strip()
        files = data.get("files") if isinstance(data.get("files"), dict) else {}
        commit_message = str(data.get("commit_message") or data.get("message") or "").strip() or "chore: update Vitarka IDE project"
        branch = str(data.get("branch") or data.get("github_branch") or "main").strip() or "main"

        existing_proj = None
        try:
            existing_proj = VitarkaProject.objects.filter(user=user, project_key=project_key).first()
        except Exception:
            existing_proj = None

        github_repo_url = str(
            data.get("github_repo_url")
            or (existing_proj.github_repo_url if existing_proj else "")
            or ""
        ).strip()
        github_repo_name = str(
            data.get("github_repo_name")
            or (existing_proj.github_repo_name if existing_proj else "")
            or ""
        ).strip()

        safe_key = re.sub(r'[^a-zA-Z0-9_-]', '_', project_key).strip('_') or "project"
        workspace_dir = os.path.join(settings.WORKSPACES_ROOT, "vitarka", str(user.id), safe_key)

        try:
            result = _push_workspace_to_github(
                user=user,
                workspace_dir=workspace_dir,
                files=files,
                commit_message=commit_message,
                github_repo_url=github_repo_url,
                github_repo_name=github_repo_name,
                branch=branch,
                auto_create_repo_name=str(data.get("repo_name") or data.get("app_name") or data.get("name") or project_key),
                private=bool(data.get("private", True)),
                clean_existing=True,
            )
        except ValidationError as e:
            return Response({"error": str(e.detail[0] if isinstance(e.detail, list) else e.detail)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            logger.error(f"Failed to push Vitarka project to GitHub: {e}")
            return Response({"error": f"Failed to push to GitHub: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        try:
            VitarkaProject.objects.update_or_create(
                user=user,
                project_key=project_key,
                defaults={
                    "name": str(data.get("name") or (existing_proj.name if existing_proj else project_key))[:255],
                    "app_name": str(data.get("app_name") or (existing_proj.app_name if existing_proj else ""))[:255],
                    "framework": str(data.get("framework") or (existing_proj.framework if existing_proj else ""))[:100],
                    "tag": str(data.get("tag") or (existing_proj.tag if existing_proj else ""))[:100],
                    "category": str(data.get("category") or (existing_proj.category if existing_proj else "project"))[:50],
                    "template_id": str(data.get("template_id") or (existing_proj.template_id if existing_proj else ""))[:100],
                    "primary_file": str(data.get("primary_file") or (existing_proj.primary_file if existing_proj else ""))[:500],
                    "files": files,
                    "github_repo_name": result["github_repo_name"],
                    "github_repo_url": result["github_repo_url"],
                    "github_branch": result["branch"],
                },
            )
        except Exception as db_err:
            logger.warning(f"Could not save VitarkaProject to DB after GitHub commit: {db_err}")

        return Response(result)


# Backward compatibility aliases
WeeklyTaskViewSet = LearnRecurringTaskViewSet
WeeklyTaskEnrollmentViewSet = LearnRecurringTaskEnrollmentViewSet


