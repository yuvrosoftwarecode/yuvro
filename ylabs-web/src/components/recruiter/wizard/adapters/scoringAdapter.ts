import { TaskItem, ScoringFileRule } from "../types";
import { labTaskAIService, ScoringRulesResponse } from "@/services/labTaskAIService";

export async function generateCommandsWithAI(
  labContext: any,
  tasks: TaskItem[]
): Promise<{ startup: string; test: string }> {
  const res = await labTaskAIService.generateLifecycleCommands(labContext, tasks);
  const langList = labContext?.stack?.languages || [];
  const isPy =
    langList.some((l: string) => l.toLowerCase().includes("python")) ||
    !langList.some((l: string) => l.toLowerCase().includes("javascript") || l.toLowerCase().includes("typescript"));
  const defaultTest = isPy ? "python yuvro_scoring_rules/main_test.py" : "node yuvro_scoring_rules/main_test.js";
  const testCmd = (res?.test_command && res.test_command.includes("yuvro_scoring_rules"))
    ? res.test_command
    : defaultTest;

  return {
    startup: res?.startup_command || "",
    test: testCmd,
  };
}

export function ensureAllScoringRulesFiles(
  existingFiles: Record<string, string>,
  tasks: TaskItem[],
  stack?: any,
  totalMarks?: number
): Record<string, string> {
  const result: Record<string, string> = { ...(existingFiles || {}) };
  if (!tasks || tasks.length === 0) return result;

  const langList = stack?.languages || [];
  const isPy =
    langList.some((l: string) => l.toLowerCase().includes("python")) ||
    !langList.some((l: string) => l.toLowerCase().includes("javascript") || l.toLowerCase().includes("typescript"));
  const ext = isPy ? "py" : "js";

  const totalPossible = totalMarks || tasks.reduce((sum, t) => sum + (Number(t.marks) || 10), 0);

  // 1. Ensure test<idx> exists for each task
  tasks.forEach((t, i) => {
    const fname = `yuvro_scoring_rules/test${i + 1}.${ext}`;
    if (!result[fname] || !result[fname].trim()) {
      const marks = Number(t.marks) || 10;
      const title = t.title || `Task ${i + 1}`;
      if (isPy) {
        result[fname] = `# Task ${i + 1}: ${title}\n# Allocated marks: ${marks}\n\ndef evaluate():\n    return {\n        "result": "failed",\n        "score": 0,\n        "message": "Scoring rule for Task ${i + 1} (${title}) has not been generated yet."\n    }\n`;
      } else {
        result[fname] = `// Task ${i + 1}: ${title}\n// Allocated marks: ${marks}\n\nasync function evaluate() {\n  return {\n    result: 'failed',\n    score: 0,\n    message: 'Scoring rule for Task ${i + 1} (${title}) has not been generated yet.'\n  };\n}\n\nmodule.exports = { evaluate };\n`;
      }
    }
  });

  // 2. Build or update main_test.<ext> to ALWAYS run all tasks
  const mainFile = `yuvro_scoring_rules/main_test.${ext}`;
  const existingMain = result[mainFile] || "";

  if (isPy) {
    let djangoSetup = "";
    if (existingMain.includes("django.setup()")) {
      const match = existingMain.match(/([ \t]*import os[\s\S]*?django\.setup\(\)[\s\S]*?except Exception:[\s\S]*?pass)/);
      if (match) {
        djangoSetup = match[1];
      }
    }
    if (!djangoSetup) {
      djangoSetup = `import os
if not os.environ.get("DJANGO_SETTINGS_MODULE"):
    for root, dirs, files in os.walk(os.getcwd()):
        if "settings.py" in files and "yuvro_scoring_rules" not in root and ".venv" not in root:
            mod = os.path.relpath(root, os.getcwd()).replace(os.path.sep, ".").strip(".")
            os.environ["DJANGO_SETTINGS_MODULE"] = f"{mod}.settings" if mod else "settings"
            break
try:
    import django
    django.setup()
except Exception:
    pass`;
    }

    const runs = tasks.map((_, i) => `    if not target_task or target_task == "task${i + 1}":
        try:
            import test${i + 1}
            res${i + 1} = test${i + 1}.evaluate()
            results['task${i + 1}'] = res${i + 1}
            total_score += res${i + 1}.get('score', 0)
        except Exception as e:
            results['task${i + 1}'] = {'result': 'failed', 'score': 0, 'message': str(e)}`);

    result[mainFile] = `import json
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.getcwd())

${djangoSetup}

def main():
    target_task = os.environ.get("YUVRO_RUN_TASK")
    results = {}
    total_score = 0
    max_score = ${totalPossible}

${runs.join("\n\n")}

    output = {
        "tasks": results,
        "total_score": total_score,
        "max_possible_score": max_score
    }

    print(json.dumps(output, indent=2))
    sys.exit(0)

if __name__ == "__main__":
    main()
`;
  } else {
    const runs = tasks.map((_, i) => `  if (!targetTask || targetTask === 'task${i + 1}') {
    try {
      const test${i + 1} = require('./test${i + 1}');
      const res${i + 1} = await test${i + 1}.evaluate();
      results['task${i + 1}'] = res${i + 1};
      totalScore += (res${i + 1} && res${i + 1}.score) || 0;
    } catch (err) {
      results['task${i + 1}'] = { result: 'failed', score: 0, message: err.message || 'Execution error' };
    }
  }`);

    result[mainFile] = `const fs = require('fs');

async function main() {
  const targetTask = process.env.YUVRO_RUN_TASK;
  const results = {};
  let totalScore = 0;
  const maxScore = ${totalPossible};

${runs.join("\n\n")}

  const output = {
    tasks: results,
    total_score: totalScore,
    max_possible_score: maxScore
  };

  console.log(JSON.stringify(output, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;
  }

  if (!result["yuvro_scoring_rules/readme.md"]) {
    result["yuvro_scoring_rules/readme.md"] = `# Yuvro Automated Scoring Rules

This directory contains automated grading scripts for evaluating candidate code.

## Runner Command
\`\`\`bash
${isPy ? "python yuvro_scoring_rules/main_test.py" : "node yuvro_scoring_rules/main_test.js"}
\`\`\`

## Structure
- \`main_test.${ext}\`: Entry point that executes each individual task test and outputs JSON scorecard to stdout.
- \`test*.*\`: One test file per lab task.
`;
  }

  return result;
}

export async function generateRulesWithAI(
  labContext: any,
  tasks: TaskItem[],
  repoFiles?: Record<string, string>
): Promise<{
  files: Record<string, string>;
  fileRules: ScoringFileRule[];
  timestamp: string;
  test_command?: string;
}> {
  const res: ScoringRulesResponse = await labTaskAIService.generateScoringRules(
    labContext,
    tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.desc,
      marks: t.marks,
      duration_minutes: t.min,
      difficulty: t.diff.toUpperCase(),
      solution: t.ref,
    })),
    repoFiles
  );

  if (res && res.files && Object.keys(res.files).length > 0) {
    const fileRules: ScoringFileRule[] = Object.keys(res.files).map((f) => {
      const isMain = f.includes("main_test");
      const base = f.split("/").pop() || f;
      return {
        name: f,
        title: isMain ? "Main test runner" : `Grading checks for ${base}`,
        desc: isMain
          ? "Executes all sub-task tests and aggregates scores into JSON output."
          : `Verifies assertions and scoring rules for ${base}.`,
        checks: [
          "Imports and instantiates module under test",
          "Validates return values and data structures",
          "Asserts error handling and edge cases",
        ],
      };
    });

    const langList = labContext?.stack?.languages || [];
    const isPy =
      langList.some((l: string) => l.toLowerCase().includes("python")) ||
      !langList.some((l: string) => l.toLowerCase().includes("javascript") || l.toLowerCase().includes("typescript"));
    const defaultTest = isPy ? "python yuvro_scoring_rules/main_test.py" : "node yuvro_scoring_rules/main_test.js";
    const testCmd = (res.test_command && res.test_command.includes("yuvro_scoring_rules"))
      ? res.test_command
      : defaultTest;

    const finalizedFiles = ensureAllScoringRulesFiles(res.files, tasks, labContext?.stack);
    return {
      files: finalizedFiles,
      fileRules,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      test_command: testCmd,
    };
  }

  throw new Error("No scoring rules were returned by the AI service.");
}

export async function pushRulesToRepo(payload: {
  repoIdentifier: string;
  branch: string;
  files: Record<string, string>;
  installationId?: string | null;
}): Promise<{ success: boolean; commit_sha?: string }> {
  const res = await labTaskAIService.pushScoringRules({
    repo_identifier: payload.repoIdentifier,
    branch: payload.branch,
    files: payload.files,
    installation_id: payload.installationId || undefined,
    commit_message: "feat(eval): add yuvro scoring rules for automated grading",
  });
  return { success: true, commit_sha: res?.commit_sha };
}
