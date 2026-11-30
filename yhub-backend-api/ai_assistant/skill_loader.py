import os
import re
from typing import Optional

_SKILLS_CACHE = {}

def get_skill_system_prompt(app_type: str, mode: Optional[str] = None) -> str:
    """
    Load and return the minimal system prompt from SKILL.md.
    app_type: 'system_design_studio' or 'vitarka_ide'
    mode: 'plan', 'agent', 'bugfix', 'ask', or None
    """
    app_key = "system_design_studio" if "design" in app_type.lower() or "sds" in app_type.lower() else "vitarka_ide"
    
    current_dir = os.path.dirname(os.path.abspath(__file__))
    skill_path = os.path.join(current_dir, "skills", app_key, "SKILL.md")
    
    if skill_path not in _SKILLS_CACHE:
        if os.path.exists(skill_path):
            with open(skill_path, "r", encoding="utf-8") as f:
                content = f.read()
            # Strip YAML frontmatter
            if content.startswith("---"):
                parts = content.split("---", 2)
                if len(parts) >= 3:
                    content = parts[2].strip()
            _SKILLS_CACHE[skill_path] = content
        else:
            _SKILLS_CACHE[skill_path] = ""
            
    full_skill = _SKILLS_CACHE.get(skill_path, "")
    if not full_skill:
        return ""
        
    if not mode:
        return full_skill

    # Extract mode-specific section if present
    normalized_mode = mode.lower().replace("-", "").replace("_", "")
    mode_patterns = {
        "plan": [r"##\s*1\.\s*Plan Mode.*?(?=\n##\s*\d|\Z)", r"##\s*Plan Mode.*?(?=\n##\s*\d|\Z)"],
        "agent": [r"##\s*2\.\s*Agent Mode.*?(?=\n##\s*\d|\Z)", r"##\s*Agent Mode.*?(?=\n##\s*\d|\Z)"],
        "bugfix": [r"##\s*3\.\s*Bug Fix Mode.*?(?=\n##\s*\d|\Z)", r"##\s*Bug Fix Mode.*?(?=\n##\s*\d|\Z)"],
        "ask": [r"##\s*4\.\s*Ask Mode.*?(?=\n##\s*\d|\Z)", r"##\s*Ask Mode.*?(?=\n##\s*\d|\Z)"],
    }

    intro_match = re.search(r"^(.*?)(?=\n##\s*\d)", full_skill, re.DOTALL)
    intro = intro_match.group(1).strip() if intro_match else ""

    patterns = mode_patterns.get(normalized_mode, [])
    for pat in patterns:
        m = re.search(pat, full_skill, re.DOTALL | re.IGNORECASE)
        if m:
            section = m.group(0).strip()
            return f"{intro}\n\n{section}" if intro else section

    return full_skill
