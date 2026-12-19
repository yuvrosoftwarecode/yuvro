import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateCheckAgainstBoard,
  getStepStatus,
  loadPlanFromFiles,
  parseMarkdownPlanToSections,
  planToMarkdown,
  sameSections,
  serializePlanToFiles,
  type BoardSnapshot,
  type Plan,
  type PlanSection,
  type PlanStep,
} from "../planLogic.ts";

function makeStep(overrides: Partial<PlanStep> = {}): PlanStep {
  return {
    id: "1.1",
    number: "1.1",
    title: "Add Load Balancer to URL Service",
    whatToDo: "Place Load Balancer before URL Service.",
    checks: [{ id: "c1", label: "Load Balancer → URL Service", passed: false }],
    notes: "",
    sessions: [],
    ...overrides,
  };
}

function makePlan(versionsCount = 1): Plan {
  const versions = Array.from({ length: versionsCount }, (_, idx) => {
    const version = idx + 1;
    return {
      version,
      createdAt: `14:${String(10 + idx).padStart(2, "0")}`,
      label: version === 1 ? "initial" : undefined,
      sections: [
        {
          id: "s1",
          view: "hld" as const,
          title: "Architecture",
          steps: [makeStep({ title: `Step v${version}` })],
        },
      ],
    };
  });
  return {
    id: "url-shortener",
    name: "URL shortener system design",
    fileName: "1_plan_url_shortener.md",
    filePath: ".yuvro-developer/plan/1_plan_url_shortener.md",
    createdAt: "10/12/2026, 14:10:00",
    versions,
    currentVersion: versionsCount,
  };
}

test("one plan per problem: serializePlanToFiles + loadPlanFromFiles + null delete", () => {
  const plan = makePlan(4);
  plan.versions[3].sections[0].steps[0].notes = "Shard by hash of short_code";

  const files = serializePlanToFiles(plan);
  assert.deepEqual(Object.keys(files).sort(), [
    ".yuvro-developer/plan/plan.json",
    ".yuvro-developer/plan/plan.md",
    ".yuvro-developer/plan/versions/v1.md",
    ".yuvro-developer/plan/versions/v2.md",
    ".yuvro-developer/plan/versions/v3.md",
    ".yuvro-developer/plan/versions/v4.md",
  ]);

  // Empty/null deletes everything
  assert.deepEqual(serializePlanToFiles(null), {});

  // Reloading preserves versions and "My thinking" notes, and reflects them in Document Markdown
  const reloaded = loadPlanFromFiles(files);
  assert.ok(reloaded);
  assert.equal(reloaded.versions.length, 4);
  assert.equal(reloaded.currentVersion, 4);
  const current = reloaded.versions[3];
  assert.equal(current.sections[0].steps[0].notes, "Shard by hash of short_code");
  const md = planToMarkdown(reloaded, current);
  assert.match(md, /> my thinking: Shard by hash of short_code/);
});

test("duplicate regenerate detection & linear versioning (v5, v6)", () => {
  const v4: PlanSection[] = [
    { id: "s1", view: "hld", title: "Architecture", steps: [makeStep({ title: "Add Gateway" })] },
  ];
  const duplicate: PlanSection[] = [
    { id: "s1", view: "hld", title: "Architecture", steps: [makeStep({ title: "  add gateway " })] },
  ];
  const v5: PlanSection[] = [
    { id: "s1", view: "hld", title: "Architecture", steps: [makeStep({ title: "Add Load Balancer" })] },
  ];

  assert.equal(sameSections(v4, duplicate), true);
  assert.equal(sameSections(v4, v5), false);

  const plan = makePlan(6);
  const files = serializePlanToFiles(plan);
  assert.equal(Object.keys(files).filter((k) => k.endsWith(".json")).length, 1);
  assert.ok(files[".yuvro-developer/plan/versions/v5.md"]);
  assert.ok(files[".yuvro-developer/plan/versions/v6.md"]);
});

test("getStepStatus enforces board checks, Needs fix, and self-mark rules", () => {
  // Agent ran without board change -> needs-fix
  const needsFix = makeStep({
    sessions: [
      { id: "a1", type: "Agent", time: "14:21", durationSec: 4, model: "DeepSeek", boardChanged: false },
    ],
  });
  assert.equal(getStepStatus(needsFix), "needs-fix");

  // Self-marking cannot mark a step with checks as done
  const cheatedSelfMark = makeStep({ selfMarkedDone: true });
  assert.notEqual(getStepStatus(cheatedSelfMark), "done");

  // Once check passes, step becomes done
  const passed = makeStep({
    checks: [{ id: "c1", label: "Load Balancer → URL Service", passed: true }],
    sessions: [
      { id: "a1", type: "Agent", time: "14:21", durationSec: 4, model: "DeepSeek", boardChanged: false },
    ],
  });
  assert.equal(getStepStatus(passed), "done");

  // Step without checks can be marked done manually
  const noChecks = makeStep({ checks: [], selfMarkedDone: true });
  assert.equal(getStepStatus(noChecks), "done");
});

test("evaluateCheckAgainstBoard verifies HLD edges, DBML tables/refs, sequence alt, and REST endpoints", () => {
  const emptyBoard: BoardSnapshot = {
    nodes: [{ id: "n1", kind: "lb", label: "Load Balancer", icon: "lb", x: 0, y: 0 }],
    edges: [],
    schema: "",
    seq: "",
    apis: [],
    notes: {},
  };
  assert.equal(evaluateCheckAgainstBoard("Load Balancer → URL Service", "hld", emptyBoard), false);

  const fullBoard: BoardSnapshot = {
    nodes: [
      { id: "n1", kind: "lb", label: "Load Balancer", icon: "lb", x: 0, y: 0 },
      { id: "n2", kind: "service", label: "Microservice", icon: "service", x: 100, y: 0 },
      { id: "n3", kind: "redis", label: "Redis", icon: "redis", x: 200, y: 0 },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n2", label: "write request" },
      { id: "e2", from: "n2", to: "n3", label: "read lookup" },
    ],
    schema: `
      Table urls {
        id uuid [pk]
        short_code varchar [unique]
        long_url text
      }
      Table clicks {
        id uuid [pk]
        url_id uuid [ref: > urls.id]
      }
    `,
    seq: `
      sequenceDiagram
      Client->>Gateway: GET /abc
      alt cache hit
        Redis-->>Gateway: 301 URL
      else cache miss
        Postgres-->>Gateway: row
      end
    `,
    apis: [
      { id: "a1", method: "POST", path: "/urls", status: "201 Created", summary: "Create short url" },
      { id: "a2", method: "GET", path: "/{code}", status: "301 Moved Permanently", summary: "Redirect 301 to long url" },
    ],
    notes: {},
  };

  assert.equal(evaluateCheckAgainstBoard("Load Balancer → URL Service", "hld", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("Read vs write paths labeled", "hld", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("urls table with unique short_code", "schema", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("clicks table references urls", "schema", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("Cache hit / miss branches in alt block", "sequence", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("POST /urls endpoint", "api", fullBoard), true);
  assert.equal(evaluateCheckAgainstBoard("GET /{code} returns 301", "api", fullBoard), true);
});

test("parseMarkdownPlanToSections round-trips Document edits back into Tasks structure", () => {
  const plan = makePlan(1);
  plan.versions[0].sections[0].steps[0].notes = "Consider consistent hashing";
  const md = planToMarkdown(plan, plan.versions[0]);
  const parsed = parseMarkdownPlanToSections(md);

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].view, "hld");
  assert.equal(parsed[0].steps.length, 1);
  assert.equal(parsed[0].steps[0].title, "Step v1");
  assert.equal(parsed[0].steps[0].checks[0].label, "Load Balancer → URL Service");
  assert.equal(parsed[0].steps[0].notes, "Consider consistent hashing");
});
