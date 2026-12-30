import { WizardState, TaskItem } from "../types";

export function buildLabQuestionPayload(
  state: WizardState,
  overrides?: {
    tasks?: TaskItem[];
    solutionFiles?: Record<string, string>;
    rulesFiles?: Record<string, string>;
  }
) {
  // 1. Language mapping
  const langMap: Record<string, string> = {
    "C": "C",
    "C++": "CPP",
    "Python": "PYTHON",
    "Java": "JAVA",
    "SQL": "SQL",
    "Bash": "BASH",
    "JavaScript": "JAVASCRIPT",
    "TypeScript": "TYPESCRIPT",
  };
  const programming_languages = Array.from(state.stack.lang).map(
    (l) => langMap[l] || l.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  );

  // 2. Database mapping
  const dbMap: Record<string, string> = {
    "SQLite": "SQLITE",
    "PostgreSQL": "POSTGRESQL",
    "MySQL": "MYSQL",
    "MongoDB": "MONGODB",
    "Redis": "REDIS",
    "Elasticsearch": "ELASTICSEARCH",
  };
  const databases = Array.from(state.stack.db).map(
    (d) => dbMap[d] || d.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  );

  // 3. Backend framework mapping
  const beMap: Record<string, string> = {
    "Django": "DJANGO",
    "Django REST Framework": "DJANGO_REST_FRAMEWORK",
    "FastAPI": "FASTAPI",
    "Flask": "FLASK",
    "Spring Boot": "SPRING_BOOT",
    "NodeJS": "NODEJS",
    "Express": "EXPRESS",
    "NestJS": "NESTJS",
  };
  const backend_frameworks = Array.from(state.stack.be).map(
    (b) => beMap[b] || b.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  );

  // 4. Frontend framework mapping
  const feMap: Record<string, string> = {
    "React": "REACT",
    "NextJS": "NEXTJS",
    "Vue": "VUE",
    "Angular": "ANGULAR",
  };
  const frontend_frameworks = Array.from(state.stack.fe).map(
    (f) => feMap[f] || f.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  );

  // 5. Domain mapping: strict adherence to Django choices (ERP, FINANCE, PAYMENT, SUPPLY_CHAIN, RETAIL, HEALTHCARE, INSURANCE, EDTECH, OTHER)
  const domainMap: Record<string, string> = {
    "Enterprise resource planning (ERP)": "ERP",
    "Finance": "FINANCE",
    "Payment": "PAYMENT",
    "Supply chain": "SUPPLY_CHAIN",
    "Healthcare": "HEALTHCARE",
    "Retail": "RETAIL",
    "E-commerce": "RETAIL",
    "EdTech": "EDTECH",
    "Insurance": "INSURANCE",
    "ERP": "ERP",
  };
  const domain = domainMap[state.f.domain] || "ERP";

  // 6. Scenario mapping
  const scenarioMap: Record<string, string> = {
    "Feature development": "FEATURE_DEVELOPMENT",
    "Debugging": "DEBUGGING",
    "Performance optimization": "PERFORMANCE_OPTIMIZATION",
    "Architecture": "ARCHITECTURE",
    "Production incident": "PRODUCTION_INCIDENT",
  };
  const scenario = scenarioMap[state.f.scenario] || "FEATURE_DEVELOPMENT";

  // 7. Role to Lab Type mapping
  const roleMap: Record<string, string> = {
    "Backend": "BACKEND",
    "Frontend": "FRONTEND",
    "Full stack": "FULL_STACK",
    "DevOps": "DEVOPS",
    "Data": "DATABASE",
    "BACKEND": "BACKEND",
    "FRONTEND": "FRONTEND",
    "FULL_STACK": "FULL_STACK",
    "DEVOPS": "DEVOPS",
    "DATABASE": "DATABASE",
  };
  const labType = roleMap[state.f.role] || "BACKEND";

  // 8. Prepared tasks
  const tasksToUse = overrides?.tasks || state.t.tasks;
  const preparedTasks = tasksToUse.map((t, idx) => ({
    id: t.id,
    order_index: idx,
    title: t.title,
    description: t.desc,
    marks: Number(t.marks),
    duration_minutes: Number(t.min),
    difficulty: (t.diff || "Easy").toUpperCase(),
    solution: { code: t.ref },
    parent_task_id: t.dep || null,
    parent_task: t.dep || null,
    scoring_rules: {
      parent_task_id: t.dep || null,
    },
  }));

  // Combined solution files map
  const solutionFiles: Record<string, string> = {
    ...(state.sc.solutionFiles || {}),
    ...(overrides?.solutionFiles || {}),
  };
  tasksToUse.forEach((t, idx) => {
    if (t.ref) {
      solutionFiles[`solution_task_${idx + 1}.py`] = t.ref;
      solutionFiles[`task_${idx + 1}.patch`] = t.ref;
    }
  });

  return {
    title: state.f.title,
    description: state.f.desc,
    difficulty: (state.f.difficulty || "Easy").toUpperCase(),
    domain,
    type: labType,
    scenario,
    marks: Number(state.f.marks) || 10,
    duration_minutes: Number(state.f.dur) || 30,
    categories:
      Array.isArray(state.f.categories) && state.f.categories.length > 0
        ? state.f.categories
        : ["contest", "evaluation"],
    git_repo_starter_url: state.f.url,
    git_repo_starter_branch: state.f.branch || "main",
    startup_command: state.sc.startup,
    test_command: state.sc.test,
    allow_task_selection: state.sc.allow,
    allow_individual_task_selection: state.sc.allow,
    programming_languages,
    databases,
    backend_frameworks,
    frontend_frameworks,
    tasks: preparedTasks,
    scoring_rules: overrides?.rulesFiles || state.sc.rules?.files || {},
    solution: solutionFiles,
    github_app_installation: state.f.github_app_installation || state.f.github_installation_id || null,
    github_repo_id: state.f.github_repo_id || state.f.repo || null,
    repo_source_type: (state.f.github_app_installation || state.f.github_installation_id) ? "RECRUITER_GITHUB_APP" : "ADMIN_SYSTEM",
  };
}
