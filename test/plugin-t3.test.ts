import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, beforeEach, test } from "node:test";
import {
  configSet, detectT3Env, doctor, t3ConfigReset, t3ConfigSet, t3ConfigShow, t3Doctor, t3Prepare, type Deps,
} from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/commands.ts";
import { DEFAULT_T3_ROLES, loadConfig, loadT3Config, userConfigPath } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/config.ts";
import { HyError } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/util.ts";
import { FakeHerdr } from "./helpers/fake-herdr.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const entry = path.join(root, "plugins", "hybrid-subagents", "skills", "hybrid-subagents", "scripts", "hybrid-subagents.ts");
const fixture = mkdtempSync(path.join(tmpdir(), "hybrid-subagents-plugin-t3-"));
const project = path.join(fixture, "repo");
const nested = path.join(project, "packages", "web");
const env = { XDG_CONFIG_HOME: path.join(fixture, "config") };
const userFile = userConfigPath(env);
const projectFile = path.join(project, ".agents", "hybrid-subagents.json");

after(() => rmSync(fixture, { recursive: true, force: true }));
beforeEach(() => {
  rmSync(fixture, { recursive: true, force: true });
  mkdirSync(path.join(project, ".git"), { recursive: true });
  mkdirSync(nested, { recursive: true });
});

const write = (file: string, value: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

function run(args: string[], options: { env?: NodeJS.ProcessEnv; input?: string; cwd?: string } = {}): Promise<{ code: number; result: Record<string, any> }> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [entry, ...args],
      { cwd: options.cwd ?? nested, env: { PATH: process.env.PATH, HOME: fixture, ...env, ...options.env } },
      (error, stdout) => {
        resolve({ code: error ? Number(error.code) : 0, result: JSON.parse(stdout) });
      },
    );
    child.stdin!.end(options.input ?? "");
  });
}

test("T3 defaults mirror the four role models and provider-native options", () => {
  const config = loadT3Config(nested, env);
  assert.deepEqual(config.roles, DEFAULT_T3_ROLES);
  assert.deepEqual(config.roles.worker, { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", options: { variant: "max" } });
  assert.deepEqual(config.roles.scout, { provider: "opencode", model: "opencode-go/muse-ember-1.1", options: { variant: "xhigh" } });
  assert.deepEqual(config.roles.reviewer, { provider: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } });
  assert.deepEqual(config.roles.designer, { provider: "claudeAgent", model: "claude-opus-5-5", options: { effort: "xhigh" } });
  assert.equal(config.sources.worker.provider, "default");
  assert.deepEqual(config.errors, []);
});

test("T3 config merges project over user and clears incompatible options on provider switch", () => {
  write(userFile, {
    t3: {
      roles: {
        worker: { provider: "antigravity", driverKind: "antigravity", model: "gemini-4-neon", options: { thought_level: "xhigh" } },
        scout: { provider: "codex", model: "gpt-6.1-sol" },
      },
    },
  });
  write(projectFile, {
    t3: {
      roles: {
        worker: { provider: "opencode", model: "opencode/big-pickle" },
        scout: { options: { reasoningEffort: "medium", serviceTier: "priority" } },
      },
    },
  });

  const config = loadT3Config(nested, env);
  // Switching provider without options/driverKind drops the old provider's options and driverKind.
  assert.deepEqual(config.roles.worker, { provider: "opencode", model: "opencode/big-pickle", options: {} });
  assert.equal(config.sources.worker.provider, "project");
  assert.equal(config.sources.worker.options, "project");
  assert.equal(config.roles.worker.driverKind, undefined);

  // Same provider preserves existing provider and merges model/options cleanly.
  assert.deepEqual(config.roles.scout, {
    provider: "codex",
    model: "gpt-6.1-sol",
    options: { reasoningEffort: "medium", serviceTier: "priority" },
  });
  assert.equal(config.sources.scout.model, "user");
  assert.equal(config.sources.scout.options, "project");

  // driverKind: null clears an inherited driverKind.
  write(projectFile, {
    t3: { roles: { worker: { driverKind: null } } },
  });
  const cleared = loadT3Config(nested, env);
  assert.equal(cleared.roles.worker.driverKind, undefined);
  assert.equal(cleared.roles.worker.provider, "antigravity");
  assert.deepEqual(cleared.roles.worker.options, { thought_level: "xhigh" });
});

test("invalid t3 config sections and fields are rejected clearly", () => {
  write(userFile, { t3: { unknown: {} } });
  assert.throws(() => loadT3Config(nested, env), (error: HyError) => error.code === "config_invalid" && /t3\.unknown/.test(error.message));

  write(userFile, { t3: { roles: { planner: { provider: "codex" } } } });
  assert.throws(() => loadT3Config(nested, env), /unknown role "planner"/);

  write(userFile, { t3: { roles: { worker: { options: { reasoningEffort: 123 } } } } });
  assert.throws(() => loadT3Config(nested, env), /must be a string without control characters or a boolean/);

  write(userFile, { t3: { roles: { worker: { provider: "bad provider" } } } });
  assert.throws(() => loadT3Config(nested, env), /provider instance ID without spaces/);
});

test("T3 rejects OpenCode roles whose model lacks provider/model, including model-only overrides", () => {
  write(userFile, { t3: { roles: { scout: { model: "gpt-6.1-sol" } } } });
  const config = loadT3Config(nested, env);
  assert.match(config.errors.join(" "), /t3\.scout\.model: OpenCode models use provider\/model form.*explicit provider/);
  assert.throws(() => t3Prepare(nested, env, { role: "scout", task: "Check files." }), (error: HyError) =>
    error.code === "config_invalid" && /provider\/model/.test(error.message));
  const diagnosis = t3Doctor(nested, env);
  assert.equal(diagnosis.ok, false);
  assert.equal(diagnosis.checks.find((check) => check.name === "config")?.ok, false);

  write(userFile, { t3: { roles: { scout: { provider: "opencode-custom", driverKind: "opencode", model: "gpt-6.1-sol" } } } });
  assert.match(loadT3Config(nested, env).errors.join(" "), /provider\/model/);

  write(userFile, { t3: { roles: { scout: { provider: "codex", model: "gpt-6.1-sol" } } } });
  assert.deepEqual(loadT3Config(nested, env).errors, []);
  assert.equal(t3Prepare(nested, env, { role: "scout", task: "Check files." }).target.providerInstanceId, "codex");

  write(userFile, {});
  assert.throws(() => t3ConfigSet(nested, env, "scout", { model: "gpt-6.1-sol", scope: "user" }), (error: HyError) =>
    error.code === "config_invalid" && /explicit provider/.test(error.message));
});

test("T3 and herdr config sections coexist in the same file without clobbering each other", () => {
  write(userFile, { note: "preserve" });
  configSet(nested, env, "worker", { runtime: "claude", model: "claude-opus-5-5", effort: "max", scope: "user" });
  const savedT3 = t3ConfigSet(nested, env, "worker", {
    provider: "antigravity",
    driver: "antigravity",
    model: "gemini-4-neon",
    options: '{"thought_level":"high"}',
    scope: "user",
  });
  assert.equal(savedT3.file, userFile);
  assert.deepEqual(savedT3.saved, { provider: "antigravity", driverKind: "antigravity", model: "gemini-4-neon", options: { thought_level: "high" } });
  assert.equal(savedT3.shadowedByProject, false);

  // Changing provider without --options clears old provider options and driverKind.
  const switched = t3ConfigSet(nested, env, "worker", { provider: "pi", model: "default", scope: "user" });
  assert.deepEqual(switched.effective, { provider: "pi", model: "default", options: {} });

  // Project shadowing is reported when saving user scope.
  t3ConfigSet(nested, env, "worker", { provider: "codex", model: "gpt-6.1-sol", options: '{"reasoningEffort":"medium"}', scope: "project" });
  const shadowed = t3ConfigSet(nested, env, "worker", { model: "anthropic/claude-opus-5-5", scope: "user" });
  assert.equal(shadowed.shadowedByProject, true);
  assert.equal(shadowed.effective.provider, "codex");

  // Resetting T3 config leaves herdr roles and unrelated fields intact.
  const reset = t3ConfigReset(nested, env, { scope: "user", role: "worker" });
  assert.deepEqual(reset.reset, ["worker"]);
  const raw = JSON.parse(readFileSync(userFile, "utf8"));
  assert.equal(raw.note, "preserve");
  assert.equal(raw.roles.worker.runtime, "claude");
  assert.equal(loadConfig(nested, env).roles.worker.model, "claude-opus-5-5");
  assert.deepEqual(raw.t3.roles.worker, DEFAULT_T3_ROLES.worker);
});

test("t3Prepare builds delegate_task target, role mapping, isolation and Markdown brief", () => {
  t3ConfigSet(nested, env, "designer", {
    provider: "claude-custom",
    driver: "claudeAgent",
    model: "claude-opus-5-5",
    options: '{"effort":"xhigh","fastMode":true}',
    scope: "project",
  });

  const designer = t3Prepare(nested, env, { role: "designer", task: "Design the settings modal.", title: "designer: modal" });
  assert.equal(designer.backend, "t3");
  assert.equal(designer.delegateRole, "design");
  assert.equal(designer.isolation, "shared");
  assert.equal(designer.title, "designer: modal");
  assert.deepEqual(designer.target, {
    providerInstanceId: "claude-custom",
    driverKind: "claudeAgent",
    model: "claude-opus-5-5",
    options: { effort: "xhigh", fastMode: true },
  });
  assert.match(designer.task, /You are the Hybrid Subagents Designer/);
  assert.match(designer.task, /Design the settings modal\./);
  assert.match(designer.task, /Do not delegate to other agents/);
  assert.match(designer.task, /Return your final report directly as concise Markdown/);

  // Explicit empty options remain `{}` so delegate_task clears inherited parent options.
  t3ConfigSet(nested, env, "scout", { provider: "antigravity", model: "gemini-4-carbon", options: "{}", scope: "project" });
  const scout = t3Prepare(nested, env, { role: "scout", task: "Trace startup flow.", isolation: "worktree" });
  assert.equal(scout.delegateRole, "research");
  assert.equal(scout.isolation, "worktree");
  assert.deepEqual(scout.target, { providerInstanceId: "antigravity", model: "gemini-4-carbon", options: {} });

  const reviewer = t3Prepare(nested, env, { role: "reviewer", task: "Review origin/main..HEAD." });
  assert.equal(reviewer.delegateRole, "review");
  assert.match(reviewer.task, /Verdict: correct \| incorrect/);
  assert.match(reviewer.task, /Findings:/);

  const worker = t3Prepare(nested, env, { role: "worker", task: "Fix parser bug." });
  assert.equal(worker.delegateRole, "implementation");

  assert.throws(() => t3Prepare(nested, env, { role: "worker", task: "  " }), (e: HyError) => e.code === "task_missing");
  assert.throws(() => t3Prepare(nested, env, { role: "worker", task: "x", isolation: "branch" }), (e: HyError) => e.code === "usage");
  assert.throws(() => t3Prepare(nested, { ...env, HYBRID_SUBAGENTS_ROLE: "worker" }, { role: "worker", task: "x" }), (e: HyError) => e.code === "specialist");
});

test("detectT3Env and doctor support explicit and automatic T3 diagnostics", async () => {
  assert.equal(detectT3Env({}), false);
  assert.equal(detectT3Env({ T3_ACP_MCP_ENDPOINT: "http://127.0.0.1:1234" }), true);
  assert.equal(detectT3Env({ T3_ACP_MCP_NODE: "/usr/bin/node" }), true);

  const direct = t3Doctor(nested, env);
  assert.equal(direct.backend, "t3");
  assert.equal(direct.ok, true);
  assert.ok(direct.checks.some((c) => c.name === "role:worker" && c.detail.includes("opencode/opencode-go/deepseek-v4.1-flash-fast")));

  const deps: Deps = { env: { ...env, T3_ACP_MCP_NODE: "/usr/bin/node" }, cwd: nested, herdr: new FakeHerdr(), wakeWatcher: () => undefined };
  const auto = await doctor(deps);
  assert.equal("backend" in auto && auto.backend, "t3");
  assert.equal(auto.ok, true);

  const explicit = await doctor({ ...deps, env: { ...env, HERDR_ENV: "1" } }, { backend: "t3" });
  assert.equal("backend" in explicit && explicit.backend, "t3");
  assert.equal(explicit.ok, true);
});

test("CLI handles t3 prepare, config --backend t3 and doctor --backend t3 end to end", async () => {
  const shown = await run(["config", "show", "--backend", "t3"]);
  assert.equal(shown.code, 0);
  assert.equal(shown.result.backend, "t3");
  assert.equal(shown.result.roles.reviewer.model, "gpt-6.3-astra");

  const saved = await run([
    "config", "set", "worker", "--backend", "t3",
    "--provider", "antigravity", "--model", "gemini-4-neon",
    "--options", '{"thought_level":"xhigh"}', "--scope", "user",
  ]);
  assert.equal(saved.code, 0);
  assert.equal(saved.result.effective.provider, "antigravity");
  assert.deepEqual(saved.result.effective.options, { thought_level: "xhigh" });

  const prepared = await run(["t3", "prepare", "--role", "worker", "--isolation", "worktree", "--title", "worker: fix"], {
    input: "Implement the fix.",
  });
  assert.equal(prepared.code, 0);
  assert.equal(prepared.result.delegateRole, "implementation");
  assert.equal(prepared.result.isolation, "worktree");
  assert.deepEqual(prepared.result.target, {
    providerInstanceId: "antigravity",
    model: "gemini-4-neon",
    options: { thought_level: "xhigh" },
  });
  assert.match(prepared.result.task, /Implement the fix\./);

  const doc = await run(["doctor", "--backend", "t3"]);
  assert.equal(doc.code, 0);
  assert.equal(doc.result.ok, true);

  const reset = await run(["config", "reset", "--backend", "t3", "--scope", "user", "--role", "worker"]);
  assert.equal(reset.code, 0);
  assert.equal(t3ConfigShow(nested, env).roles.worker.provider, "opencode");

  const badBackend = await run(["config", "show", "--backend", "tmux"]);
  assert.equal(badBackend.code, 1);
  assert.equal(badBackend.result.error, "usage");
});
