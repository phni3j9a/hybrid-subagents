import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { close, configSet, configShow, list, mainContext, send, start, type Deps } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/commands.ts";
import { listChildren, readChild } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/state.ts";
import { HyError } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/util.ts";
import { FakeHerdr } from "./helpers/fake-herdr.ts";

const fixture = mkdtempSync(path.join(tmpdir(), "hybrid-subagents-plugin-commands-"));
after(() => rmSync(fixture, { recursive: true, force: true }));

let herdr: FakeHerdr;
let wakes: string[];
let deps: Deps;
const env = {
  HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/run/herdr/test.sock",
  XDG_STATE_HOME: path.join(fixture, "state"), XDG_CONFIG_HOME: path.join(fixture, "config"),
};
const OPENCODE_MODELS = "opencode-go/deepseek-v4.1-flash-fast\nopencode-go/muse-ember-1.1\nopencode/big-pickle\n";
const okExec = async () => ({ stdout: OPENCODE_MODELS });
beforeEach(() => {
  rmSync(fixture, { recursive: true, force: true });
  herdr = new FakeHerdr();
  wakes = [];
  deps = { env, cwd: "/repo", herdr, wakeWatcher: (dir) => wakes.push(dir), exec: okExec };
});
const dir = () => mainContext(env).dir;

test("start opens a full-access specialist right of Main, writes its brief and prompts it in one line", async () => {
  const result = await start(deps, { role: "worker", task: "Fix the parser.\nKeep the API." });
  assert.equal(result.name, "worker-1");
  assert.equal(result.pane, "w1:p2");
  assert.deepEqual(herdr.root, { type: "split", direction: "right", ratio: 0.4, first: { type: "pane", pane_id: "w1:p1" }, second: { type: "pane", pane_id: "w1:p2" } });
  const pane = herdr.panes.get("w1:p2")!;
  assert.deepEqual(pane.env, {
    HYBRID_SUBAGENTS_ROLE: "worker", HYBRID_SUBAGENTS_MAIN: "w1:p1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: "opencode-go/deepseek-v4.1-flash-fast",
      default_agent: "build",
      agents: { build: { model: "opencode-go/deepseek-v4.1-flash-fast#max" } },
    }),
  });
  assert.equal(pane.cwd, "/repo");
  assert.deepEqual(herdr.starts[0], {
    name: "worker-1", kind: "opencode", pane: "w1:p2",
    args: ["--standalone", "--auto"],
  });
  const record = readChild(dir(), "worker-1")!;
  assert.equal(record.blockedAtStart, false);
  assert.equal(record.promptSeq, pane.seq);
  assert.match(readFileSync(record.brief, "utf8"), /Fix the parser\.\nKeep the API\./);
  assert.deepEqual(herdr.prompts, [{ target: "w1:p2", text: `Read and follow ${record.brief}. When finished, write your final report to ${record.report} and end your turn.` }]);
  assert.equal(result.report, path.join(dir(), "children", "worker-1", "report.md"));
  assert.deepEqual(wakes, [dir()]);
});

test("opencode preflight checks the model list with the child environment before splitting a pane", async () => {
  const calls: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; timeout: number }[] = [];
  const exec = async (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number }) => {
    calls.push({ command, args, ...options });
    return { stdout: OPENCODE_MODELS };
  };
  const result = await start({ ...deps, exec }, { role: "worker", task: "Fix it." });
  assert.equal(result.name, "worker-1");
  assert.equal(herdr.panes.size, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "opencode");
  assert.deepEqual(calls[0].args, ["models", "--standalone"]);
  assert.equal(calls[0].cwd, "/repo");
  assert.match(calls[0].env.OPENCODE_CONFIG_CONTENT ?? "", /opencode-go\/deepseek-v4\.1-flash-fast#max/);
  assert.equal(calls[0].timeout, 15_000);
});

test("opencode preflight rejects a missing model without creating a pane", async () => {
  const exec = async () => ({ stdout: "opencode-go/muse-ember-1.1\nopencode/big-pickle\n" });
  await assert.rejects(start({ ...deps, exec }, { role: "worker", task: "Fix it." }), (error: HyError) =>
    error.code === "model_unavailable"
    && /worker model "opencode-go\/deepseek-v4\.1-flash-fast" is not available in opencode/.test(error.message)
    && /opencode auth login/.test(error.message)
    && /hybrid-subagents-models/.test(error.message));
  assert.equal(herdr.panes.size, 1);
  assert.equal(herdr.starts.length, 0);
  assert.equal(existsSync(dir()), false);
});

test("opencode preflight reports a failing models command clearly and creates no pane", async () => {
  const exec = async () => { throw new Error("models command failed: permission denied"); };
  await assert.rejects(start({ ...deps, exec }, { role: "worker", task: "Fix it." }), (error: HyError) =>
    error.code === "model_check_failed"
    && /Could not check opencode models for worker: models command failed: permission denied/.test(error.message)
    && /opencode models --standalone/.test(error.message));
  assert.equal(herdr.panes.size, 1);
  assert.equal(herdr.starts.length, 0);
  assert.equal(existsSync(dir()), false);
});

test("config set accepts opencode and config show lists its effort levels without Fast", () => {
  const configEnv = { XDG_CONFIG_HOME: path.join(fixture, "config") };
  assert.throws(() => configSet("/repo", configEnv, "worker", { runtime: "gemini", scope: "user" }), /--runtime must be claude, codex, copilot or opencode/);
  const saved = configSet("/repo", configEnv, "worker", { runtime: "opencode", model: "opencode-go/muse-ember-1.1", effort: "xhigh", fast: "on", scope: "user" });
  assert.deepEqual(saved.saved, { runtime: "opencode", model: "opencode-go/muse-ember-1.1", effort: "xhigh", fast: false, args: [] });
  const shown = configShow("/repo", configEnv);
  assert.deepEqual(shown.efforts.opencode, ["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
  assert.equal(shown.fastSupported.opencode, false);
  assert.throws(() => configSet("/repo", configEnv, "worker", { model: "muse-ember-1.1", scope: "user" }), /opencode model must be provider\/model/);
});

test("later specialists stack below with equal heights and skip names herdr already uses", async () => {
  herdr.panes.get("w1:p1")!.name = "scout-1";
  await start(deps, { role: "worker", task: "a" });
  const second = await start(deps, { role: "scout", task: "b" });
  const third = await start(deps, { role: "reviewer", task: "c" });
  assert.equal(second.name, "scout-2");
  assert.equal(third.report.endsWith("report.md"), true);
  assert.equal(herdr.starts[2].kind, "codex");
  const sizes = herdr.sizes();
  for (const pane of ["w1:p2", "w1:p3", "w1:p4"]) assert.ok(Math.abs(sizes[pane].height - 1 / 3) < 1e-6);
  await assert.rejects(start(deps, { role: "worker", task: "d", name: "worker-1" }), /already exists/);
});

test("start refuses outside herdr, inside a specialist, and without a valid role or task", async () => {
  await assert.rejects(start({ ...deps, env: { ...env, HERDR_ENV: undefined } }, { role: "worker", task: "x" }), (error: HyError) => error.code === "not_in_herdr");
  await assert.rejects(start({ ...deps, env: { ...env, HYBRID_SUBAGENTS_ROLE: "worker" } }, { role: "worker", task: "x" }), (error: HyError) => error.code === "specialist");
  await assert.rejects(start(deps, { role: "planner", task: "x" }), /Unknown role "planner"/);
  await assert.rejects(start(deps, { role: "scout", task: "  " }), (error: HyError) => error.code === "task_missing");
  assert.equal(herdr.panes.size, 1);
});

test("recognized startup dialogs are accepted before the task is sent", async () => {
  configSet("/repo", env, "worker", { runtime: "claude", model: "claude-opus-5-5", effort: "xhigh", scope: "user" });
  herdr.onStart = (pane, kind) => {
    pane.agent = kind;
    pane.status = "blocked";
    pane.screen = "Do you trust the files in this folder?\n\n❯ 1. Yes, proceed\n  2. No, exit\n\nEnter to confirm · Esc to cancel";
  };
  herdr.onKeys = (pane) => { pane.status = "idle"; pane.screen = "> "; };
  const result = await start(deps, { role: "worker", task: "Build the form." });
  assert.equal(herdr.starts[0].kind, "claude");
  assert.deepEqual(herdr.keys, [{ pane: result.pane, keys: ["enter"] }]);
  assert.equal(herdr.prompts.length, 1);
});

test("an unknown startup screen keeps the pane for the user; send then delivers the task", async () => {
  herdr.onStart = (pane, kind) => { pane.agent = kind; pane.status = "blocked"; pane.screen = "Log in to continue\nOpen https://example.test/device"; };
  await assert.rejects(start(deps, { role: "worker", task: "Fix it." }), (error: HyError) =>
    error.code === "startup_blocked" && error.details?.name === "worker-1" && /Log in to continue/.test(String(error.details?.screen)));
  assert.equal(readChild(dir(), "worker-1")!.blockedAtStart, true);
  assert.equal(herdr.prompts.length, 0);
  herdr.panes.get("w1:p2")!.status = "idle";
  const sent = await send(deps, "worker-1", "The user logged in.");
  assert.equal(sent.turn, 1);
  assert.equal(herdr.prompts.length, 1);
  assert.match(readFileSync(readChild(dir(), "worker-1")!.brief, "utf8"), /Additional note from Main\n\nThe user logged in\./);
});

test("a CLI that fails to start is cleaned up and its screen is returned", async () => {
  herdr.onStart = (pane) => { pane.screen = "zsh: command not found: codex"; };
  await assert.rejects(start(deps, { role: "worker", task: "x" }), (error: HyError) =>
    error.code === "start_failed" && /command not found: codex/.test(String(error.details?.screen)));
  assert.equal(herdr.panes.size, 1);
  assert.deepEqual(listChildren(dir()), []);
});

test("send starts a new turn with its own brief and report, but not while the specialist works", async () => {
  await start(deps, { role: "reviewer", task: "Review." });
  herdr.setStatus("w1:p2", "working");
  await assert.rejects(send(deps, "reviewer-1", "Also check tests."), (error: HyError) => error.code === "busy");
  herdr.setStatus("w1:p2", "idle");
  const result = await send(deps, "reviewer-1", "Also check tests.");
  assert.equal(result.turn, 2);
  assert.ok(result.report.endsWith(path.join("reviewer-1", "report-2.md")));
  const record = readChild(dir(), "reviewer-1")!;
  assert.match(readFileSync(record.brief, "utf8"), /# Follow-up 2 for reviewer-1/);
  assert.match(herdr.prompts.at(-1)!.text, /brief-2\.md/);
  await assert.rejects(send(deps, "nobody", "x"), (error: HyError) => error.code === "unknown_child");
  await assert.rejects(send(deps, "../reviewer-1", "x"), (error: HyError) => error.code === "unknown_child");

  const turns = await Promise.all([send(deps, "reviewer-1", "First."), send(deps, "reviewer-1", "Second.")]);
  assert.deepEqual(turns.map((turn) => turn.turn).sort(), [3, 4], "concurrent follow-ups get separate turns");
});

test("close removes one specialist and rebalances; close --all removes every pane and the state", async () => {
  for (const role of ["worker", "scout", "reviewer"]) await start(deps, { role, task: "x" });
  const listed = await list(deps);
  assert.deepEqual(listed.children.map((child) => [child.name, child.status, child.reportStatus]),
    [["reviewer-1", "idle", "missing"], ["scout-1", "idle", "missing"], ["worker-1", "idle", "missing"]]);
  assert.deepEqual(await close(deps, { name: "scout-1" }), { closed: ["scout-1"] });
  assert.equal(herdr.panes.has("w1:p3"), false);
  for (const pane of ["w1:p2", "w1:p4"]) assert.ok(Math.abs(herdr.sizes()[pane].height - 0.5) < 1e-6);
  await assert.rejects(close(deps, { name: "scout-1" }), (error: HyError) => error.code === "unknown_child");
  assert.deepEqual((await close(deps, { all: true })).closed.sort(), ["reviewer-1", "worker-1"]);
  assert.deepEqual(herdr.root, { type: "pane", pane_id: "w1:p1" });
  assert.equal(existsSync(dir()), false);
  assert.deepEqual(await close(deps, { all: true }), { closed: [] });
});
