import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  close, doctor, list, mainContext, readPid, send, start, wakeWatcher,
  type Deps,
} from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/commands.ts";
import { DEFAULT_ROLES } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/config.ts";
import { dialogStep, isBusyScreen, isReadyScreen } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/dialogs.ts";
import type { HerdrEvent } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/herdr.ts";
import { detectBackend, HerdrCoreClient, resolveExecutable } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/herdr-core.ts";
import { runtimeArgs } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/runtimes.ts";
import { readChild, readMain } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/state.ts";
import { HyError } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/util.ts";
import { Watcher } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/watcher.ts";

const fixture = mkdtempSync(path.join(tmpdir(), "hybrid-subagents-plugin-hc-"));
after(() => rmSync(fixture, { recursive: true, force: true }));
const okExec = async () => ({ stdout: "opencode-go/deepseek-v4.1-flash-fast\nopencode-go/muse-ember-1.1\nopencode/big-pickle\n" });

interface MockTerminal {
  address: string;
  name: string | null;
  state: "live" | "finished";
  cwd: string;
  argv: string[];
  env: Record<string, string>;
  parent: string | null;
  notify: boolean;
  reported: boolean;
  status: { state: string; app?: string } | null;
  foreground: { name: string; cwd: string } | null;
  turn: number;
  screen: string;
}

/** Minimal in-process herdr-core JSON-RPC 2.0 Unix socket server for tests. */
function createMockHerdrCore(socketPath: string) {
  const terminals = new Map<string, MockTerminal>();
  const subscribers = new Set<net.Socket>();
  const calls: { method: string; params: Record<string, any> }[] = [];
  const sends: { terminal: string; text: string }[] = [];
  const keyPresses: { terminal: string; keys: string[] }[] = [];
  let nextId = 5;
  let seq = 1;
  let onRun: (term: MockTerminal) => void = (term) => {
    term.reported = true;
    term.status = { state: "idle", app: term.argv[0] ?? "agent" };
  };

  terminals.set("t4", {
    address: "t4", name: null, state: "live", cwd: "/repo", argv: ["/usr/bin/zsh"],
    env: {}, parent: null, notify: true, reported: true,
    status: { state: "idle", app: "antigravity" }, foreground: { name: "agy", cwd: "/repo" },
    turn: 1, screen: "",
  });

  const emit = (type: string, terminal: string, data: Record<string, unknown>) => {
    const line = `${JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, terminal, data, seq: seq++ } })}\n`;
    for (const sock of subscribers) sock.write(line);
  };

  const setStatus = (address: string, state: string | null, app?: string) => {
    const term = terminals.get(address);
    if (!term) throw new Error(`unknown terminal ${address}`);
    const wasWorking = term.status?.state === "working";
    term.reported = true;
    term.status = state ? { state, app: app ?? term.status?.app ?? "agent" } : null;
    emit("status", address, { records: {}, reported: true, status: term.status });
    if (wasWorking && state && state !== "working") {
      term.turn += 1;
      emit("turn", address, { state, turn: term.turn });
    }
  };

  const finish = (address: string, exitCode = 0) => {
    const term = terminals.get(address);
    if (!term) return;
    term.state = "finished";
    term.status = null;
    emit("status", address, { records: {}, reported: term.reported, status: null });
    emit("finished", address, { exit_code: exitCode, reason: "exited", signal: null });
  };

  const find = (target: string) => terminals.get(target) ?? [...terminals.values()].find((t) => t.name === target);

  const server = net.createServer((socket) => {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("close", () => subscribers.delete(socket));
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        const req = JSON.parse(line);
        const { id, method, params = {} } = req;
        calls.push({ method, params });
        const ok = (result: unknown) => socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
        const err = (kind: string, message = kind) => socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message, data: { kind } } })}\n`);

        if (method === "hello") ok({ version: "0.1.21", core: { id: "mock", name: "mock" } });
        else if (method === "terminal.list") {
          const live = [...terminals.values()].filter((t) => params.all || t.state === "live");
          ok({ terminals: live.map((t) => ({ address: t.address, name: t.name, state: t.state, cwd: t.cwd, agent: t.status?.app ?? t.foreground?.name, turn: t.turn })) });
        } else if (method === "terminal.get") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else ok(term);
        } else if (method === "terminal.run") {
          const address = `t${nextId++}`;
          const term: MockTerminal = {
            address, name: params.name ?? null, state: "live", cwd: params.cwd ?? "/repo",
            argv: params.argv ?? [], env: params.env ?? {}, parent: params.parent ?? null,
            notify: !params.no_notify, reported: false, status: null,
            foreground: { name: params.argv?.[0] ?? "sh", cwd: params.cwd ?? "/repo" },
            turn: 0, screen: "",
          };
          terminals.set(address, term);
          onRun(term);
          emit("created", address, term as unknown as Record<string, unknown>);
          ok(term);
        } else if (method === "terminal.wait") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else if (term.state !== "live") ok({ terminal: term.address, ended: true, reason: "exit", exit_code: 1, turn: term.turn, children: [] });
          else if (term.status?.state) ok({ terminal: term.address, ended: true, reason: "status", status: term.status.state, turn: term.turn, children: [] });
          else ok({ terminal: term.address, ended: false, reason: "timeout", status: null, turn: term.turn, children: [] });
        } else if (method === "terminal.send") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else if (term.state !== "live") err("finished");
          else if (term.status?.state === "blocked") err("blocked", "terminal is blocked");
          else { sends.push({ terminal: term.address, text: params.text }); ok({ turn: term.turn, status: term.status?.state ?? null }); }
        } else if (method === "terminal.read") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else ok({ text: term.screen, complete: true, how: "screen" });
        } else if (method === "terminal.keys") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else { keyPresses.push({ terminal: term.address, keys: params.keys }); ok({}); }
        } else if (method === "terminal.kill") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else if (term.state !== "live") err("finished");
          else { finish(term.address, 0); ok(term); }
        } else if (method === "terminal.rm") {
          const term = find(params.terminal);
          if (!term) err("not_found");
          else { terminals.delete(term.address); emit("removed", term.address, {}); ok({}); }
        } else if (method === "events.subscribe") {
          subscribers.add(socket);
          ok({ channel: null, seq, terminals: [...terminals.values()] });
        } else {
          err("unknown_method", method);
        }
      }
    });
  });

  return {
    server, terminals, calls, sends, keyPresses, emit, setStatus, finish,
    setOnRun: (fn: (term: MockTerminal) => void) => { onRun = fn; },
    sendMissed: () => {
      const line = `${JSON.stringify({ jsonrpc: "2.0", method: "missed", params: { seq: seq++, terminals: [] } })}\n`;
      for (const sock of subscribers) sock.write(line);
    },
    listen: () => new Promise<void>((resolve) => server.listen(socketPath, resolve)),
    close: () => new Promise<void>((resolve) => { for (const s of subscribers) s.destroy(); server.close(() => resolve()); }),
  };
}

test("detectBackend and mainContext auto-detect herdr TUI vs herdr-core from environment", () => {
  assert.equal(detectBackend({ HERDR_ENV: "1" }), "herdr");
  assert.equal(detectBackend({ HC_TERMINAL_ID: "t4", HC_TERMINAL_SOCKET: "/run/hc.sock" }), "herdr-core");
  assert.equal(detectBackend({ HERDR_ENV: "1", HC_TERMINAL_ID: "t4", HC_TERMINAL_SOCKET: "/run/hc.sock" }), "herdr");
  assert.equal(detectBackend({}), undefined);

  const hc = mainContext({ HC_TERMINAL_ID: "t4", HC_TERMINAL_SOCKET: "/run/hc.sock", XDG_STATE_HOME: fixture });
  assert.equal(hc.backend, "herdr-core");
  assert.equal(hc.mainPane, "t4");
  assert.equal(hc.socketPath, "/run/hc.sock");

  assert.throws(() => mainContext({ HC_TERMINAL_ID: "t4" }), (e: HyError) => e.code === "not_in_herdr");
  assert.throws(() => mainContext({}), (e: HyError) => e.code === "not_in_herdr");
});

test("runtimeArgs prepends --no-daemon for Codex under herdr-core without duplicating it", () => {
  const codex = DEFAULT_ROLES.reviewer;
  const tui = runtimeArgs(codex, "herdr");
  assert.equal(tui.args.includes("--no-daemon"), false);
  const core = runtimeArgs(codex, "herdr-core");
  assert.equal(core.args[0], "--no-daemon");
  const already = runtimeArgs({ ...codex, args: ["--no-daemon"] }, "herdr-core");
  assert.equal(already.args.filter((arg) => arg === "--no-daemon").length, 1);
  const claude = runtimeArgs({ runtime: "claude", model: "claude-opus-5-5", effort: "xhigh", fast: false, args: [] }, "herdr-core");
  assert.equal(claude.args.includes("--no-daemon"), false);
  const opencode = runtimeArgs(DEFAULT_ROLES.worker, "herdr-core");
  assert.deepEqual(opencode.args, ["--standalone", "--auto"]);
  assert.equal(opencode.args.includes("--no-daemon"), false);
  assert.match(opencode.env.OPENCODE_CONFIG_CONTENT, /opencode-go\/deepseek-v4\.1-flash-fast#max/);
});

test("resolveExecutable resolves bare CLI names from caller PATH so headless herdr-core can spawn them", () => {
  const binDir = path.join(fixture, "bin");
  mkdirSync(binDir, { recursive: true });
  const fakeCodex = path.join(binDir, "codex");
  writeFileSync(fakeCodex, "#!/bin/sh\n");
  chmodSync(fakeCodex, 0o755);
  assert.equal(resolveExecutable("codex", binDir), fakeCodex);
  assert.equal(resolveExecutable("missing-cli", binDir), "missing-cli");
  assert.equal(resolveExecutable("/abs/codex", binDir), "/abs/codex");
});

test("herdr-core client handles start, watcher completion, follow-up, close and doctor without layout calls", async () => {
  const socketPath = path.join(fixture, "core.sock");
  const mock = createMockHerdrCore(socketPath);
  await mock.listen();
  const env = {
    HC_TERMINAL_ID: "t4",
    HC_TERMINAL_SOCKET: socketPath,
    XDG_STATE_HOME: path.join(fixture, "state"),
    XDG_CONFIG_HOME: path.join(fixture, "config"),
  };
  const client = new HerdrCoreClient(env, { pollSec: 0.1 });
  const deps: Deps = { env, cwd: "/repo", herdr: client, wakeWatcher: () => undefined, exec: okExec };
  try {
    const diag = await doctor(deps);
    const paneCheck = diag.checks.find((c) => c.name === "herdr pane");
    const coreCheck = diag.checks.find((c) => c.name === "herdr-core");
    assert.deepEqual(paneCheck, { name: "herdr pane", ok: true, detail: "herdr-core terminal t4" });
    assert.deepEqual(coreCheck, { name: "herdr-core", ok: true, detail: "herdr-core 0.1.21" });

    const started = await start(deps, { role: "worker", task: "Implement feature." });
    assert.equal(started.name, "worker-1");
    assert.equal(started.pane, "t5");
    assert.equal(readMain(mainContext(env).dir)?.backend, "herdr-core");

    const runCall = mock.calls.find((c) => c.method === "terminal.run")!;
    assert.equal(runCall.params.parent, "t4");
    assert.equal(runCall.params.no_notify, true);
    assert.deepEqual(runCall.params.env, {
      HYBRID_SUBAGENTS_ROLE: "worker",
      HYBRID_SUBAGENTS_MAIN: "t4",
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        model: "opencode-go/deepseek-v4.1-flash-fast",
        default_agent: "build",
        agents: { build: { model: "opencode-go/deepseek-v4.1-flash-fast#max" } },
      }),
    });
    assert.deepEqual(runCall.params.argv, ["opencode", "--standalone", "--auto"]);
    assert.equal(mock.calls.some((c) => c.method.startsWith("layout.")), false, "layout APIs are never called");

    const watcher = new Watcher({ herdr: client, dir: mainContext(env).dir, debounceMs: 5, mainGraceMs: 10, recheckMs: 20 });
    await watcher.start();
    mock.setStatus("t5", "working", "opencode");
    writeFileSync(started.report, "# Implemented\n");
    mock.setStatus("t5", "idle", "opencode");
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 30)); await watcher.queue; }
    const mainNotices = mock.sends.filter((s) => s.terminal === "t4").map((s) => s.text);
    assert.equal(mainNotices.length, 1);
    assert.match(mainNotices[0], /worker-1 completed/);

    const followUp = await send(deps, "worker-1", "Add tests too.");
    assert.equal(followUp.turn, 2);
    assert.equal(readChild(mainContext(env).dir, "worker-1")?.promptSeq, 1);
    const listed = await list(deps);
    assert.equal(listed.children.length, 1);
    assert.equal(listed.children[0].pane, "t5");

    watcher.stop("done");
    const closed = await close(deps, { all: true });
    assert.deepEqual(closed, { closed: ["worker-1"] });
    assert.equal(mock.terminals.has("t5"), false);
    assert.equal(existsSync(mainContext(env).dir), false);
  } finally {
    await mock.close();
  }
});

test("herdr-core client detects startup dialogs on timeout, maps blocked errors, and translates missed events", async () => {
  const socketPath = path.join(fixture, "core-edge.sock");
  const mock = createMockHerdrCore(socketPath);
  await mock.listen();
  const env = {
    HC_TERMINAL_ID: "t4",
    HC_TERMINAL_SOCKET: socketPath,
    XDG_STATE_HOME: path.join(fixture, "state-edge"),
    XDG_CONFIG_HOME: path.join(fixture, "config-edge"),
  };
  const client = new HerdrCoreClient(env, { pollSec: 0.05 });
  try {
    // Unreported CLI sitting at a recognized trust dialog should trigger agent_not_ready promptly.
    mock.setOnRun((term) => {
      term.status = null;
      term.screen = "Do you trust the files in this folder?\n\n❯ 1. Yes, proceed\n  2. No, exit\n\nEnter to confirm · Esc to cancel";
    });
    const pane = await client.paneSplit("t4", { direction: "right", cwd: "/repo", env: {}, name: "worker-1", command: ["claude"] });
    await assert.rejects(client.agentStart("worker-1", "claude", pane.pane_id, [], 2000), (e: HyError) => e.code === "agent_not_ready");

    // Blocked terminal.send maps to agent_blocked so Watcher retries.
    mock.setStatus(pane.pane_id, "blocked", "claude");
    await assert.rejects(client.agentPrompt(pane.pane_id, "hi"), (e: HyError) => e.code === "agent_blocked");

    // Subscription translates events and maps missed -> events_lost.
    const events: HerdrEvent[] = [];
    const closed = new Promise<Error | undefined>((resolve) => {
      void client.subscribe(
        [{ type: "pane.agent_status_changed", pane_id: pane.pane_id }, { type: "pane.exited" }, { type: "pane.closed" }],
        (event) => events.push(event),
        resolve,
      );
    });
    await new Promise((r) => setTimeout(r, 30));
    mock.setStatus(pane.pane_id, "working", "claude");
    mock.setStatus(pane.pane_id, "idle", "claude");
    mock.sendMissed();
    const err = await closed;
    assert.equal((err as HyError).code, "events_lost");
    assert.ok(events.some((e) => e.event === "pane.agent_status_changed" && e.data.agent_status === "working"));
    assert.ok(events.some((e) => e.event === "pane.agent_status_changed" && e.data.agent_status === "idle"));
  } finally {
    await mock.close();
  }
});

test("wakeWatcher starts a detached watcher that connects to herdr-core via HC_TERMINAL_SOCKET", async () => {
  const socketPath = path.join(fixture, "detached-hc.sock");
  const mock = createMockHerdrCore(socketPath);
  await mock.listen();
  const env = {
    HC_TERMINAL_ID: "t4",
    HC_TERMINAL_SOCKET: socketPath,
    XDG_STATE_HOME: path.join(fixture, "state-detached"),
    XDG_CONFIG_HOME: path.join(fixture, "config-detached"),
  };
  const client = new HerdrCoreClient(env, { pollSec: 0.1 });
  const deps: Deps = { env, cwd: "/repo", herdr: client, wakeWatcher: () => undefined, exec: okExec };
  try {
    await start(deps, { role: "scout", task: "Check files." });
    const dir = mainContext(env).dir;
    const saved = { ...process.env };
    delete process.env.HERDR_ENV;
    delete process.env.HERDR_PANE_ID;
    delete process.env.HERDR_SOCKET_PATH;
    Object.assign(process.env, { HC_TERMINAL_ID: "t4", HC_TERMINAL_SOCKET: socketPath });
    try { wakeWatcher(dir); } finally { process.env = saved; }

    let pid: number | undefined;
    for (let i = 0; i < 60 && !pid; i++) { pid = readPid(dir); await new Promise((r) => setTimeout(r, 25)); }
    assert.ok(pid, "watcher pid recorded");
    for (let i = 0; i < 60 && !mock.calls.some((c) => c.method === "events.subscribe"); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(mock.calls.some((c) => c.method === "events.subscribe"), "watcher subscribed to herdr-core socket");
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 60 && readPid(dir); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(readPid(dir), undefined);
    assert.match(readFileSync(path.join(dir, "watcher.log"), "utf8"), /stop: terminated/);
  } finally {
    await mock.close();
  }
});

test("isReadyScreen and isBusyScreen recognize Codex/Claude/Copilot/OpenCode prompts without confusing dialogs", () => {
  const codexIdle = "› Ask Codex to do anything\n  Context 100% left · GPT-6.1 Terra high · main\n  ? for shortcuts";
  const codexBusy = "› Ask Codex to do anything\n  Working (3s · esc to interrupt)\n  ? for shortcuts";
  const codexTrust = "Do you trust the contents of this directory?\n› 1. Yes, continue\n  ? for shortcuts";
  assert.equal(isReadyScreen("codex", codexIdle), true);
  assert.equal(isBusyScreen("codex", codexBusy), true);
  assert.equal(isReadyScreen("codex", codexBusy), false);
  assert.equal(isReadyScreen("codex", codexTrust), false);

  assert.equal(isReadyScreen("claude", "❯ \n  bypass permissions on · ? for shortcuts"), true);
  assert.equal(isReadyScreen("claude", "❯ \n  esc to interrupt · ? for shortcuts"), false);
  assert.equal(isReadyScreen("copilot", "› Type a message\n  ? for shortcuts"), true);

  const opencodeHomeIdle = '┃  Ask anything… "Fix a TODO in the codebase"\n┃  Build auto · Muse Ember 1.1 OpenCode Go · xhigh\n/proj  shift+tab agents  ctrl+p commands';
  // Session view after a turn: no "Ask anything" placeholder, only the footer hints.
  const opencodeSessionIdle = '     Build · M1 · 44ms\n\n  ┃\n  ┃\n  ┃  Build auto · M1 Fake\n  /tmp/proj   shift+tab agents  ctrl+p commands';
  const opencodeBusy = '  ┃  hello busy\n  ┃  Build auto · M1 Fake\n  ⬝⬝⬝⬝⬝■■■ esc interrupt   shift+tab agents  ctrl+p commands';
  assert.equal(isReadyScreen("opencode", opencodeHomeIdle), true);
  assert.equal(isReadyScreen("opencode", opencodeSessionIdle), true);
  assert.equal(isBusyScreen("opencode", opencodeBusy), true);
  assert.equal(isReadyScreen("opencode", opencodeBusy), false);
  assert.equal(dialogStep("opencode", opencodeHomeIdle), undefined);
  assert.equal(dialogStep("opencode", opencodeSessionIdle), undefined);
});

test("herdr-core handles non-OSC-7501 CLIs (e.g. Codex) from startup prompt through completion notice and follow-up", async () => {
  const socketPath = path.join(fixture, "core-unreported.sock");
  const mock = createMockHerdrCore(socketPath);
  await mock.listen();
  const codexIdle = "› Ask Codex to do anything\n  Context 100% left · GPT-6.1 Terra high · main\n  ? for shortcuts";
  const codexBusy = "› Working (2s · esc to interrupt)\n  ? for shortcuts";
  mock.setOnRun((term) => {
    // Codex boots to its interactive prompt without emitting OSC 7501.
    term.reported = false;
    term.status = null;
    term.screen = codexIdle;
  });
  const env = {
    HC_TERMINAL_ID: "t4",
    HC_TERMINAL_SOCKET: socketPath,
    XDG_STATE_HOME: path.join(fixture, "state-unreported"),
    XDG_CONFIG_HOME: path.join(fixture, "config-unreported"),
  };
  const client = new HerdrCoreClient(env, { pollSec: 0.05 });
  const deps: Deps = { env, cwd: "/repo", herdr: client, wakeWatcher: () => undefined, exec: okExec };
  try {
    const started = await start(deps, { role: "reviewer", task: "Review the patch." });
    assert.equal(started.name, "reviewer-1");
    const term = mock.terminals.get(started.pane)!;
    // Simulate Codex working (busy screen), so follow-up send is rejected as busy.
    term.screen = codexBusy;
    await assert.rejects(send(deps, "reviewer-1", "More"), (e: HyError) => e.code === "busy");

    const watcher = new Watcher({ herdr: client, dir: mainContext(env).dir, debounceMs: 5, mainGraceMs: 10, recheckMs: 20, unreportedPollMs: 15 });
    await watcher.start();
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(mock.sends.filter((s) => s.terminal === "t4").length, 0, "no notice while busy");

    // Codex writes report.md and returns to idle prompt without emitting OSC 7501.
    writeFileSync(started.report, "# Summary\n- Exported HerdrCoreClient\n");
    term.screen = codexIdle;
    for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 25)); await watcher.queue; }
    const notices = mock.sends.filter((s) => s.terminal === "t4").map((s) => s.text);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /reviewer-1 completed/);

    // Follow-up send succeeds once Codex is back on its idle prompt.
    const followUp = await send(deps, "reviewer-1", "One more check.");
    assert.equal(followUp.turn, 2);
    watcher.stop("done");

    // Failed paneClose preserves the child record instead of orphaning it.
    await mock.close();
    await assert.rejects(close(deps, { name: "reviewer-1" }));
    assert.ok(readChild(mainContext(env).dir, "reviewer-1"), "child record preserved when close fails");
  } finally {
    await mock.close().catch(() => undefined);
  }
});
test("herdr-core detects an unreported opencode TUI from its Ask anything screen", async () => {
  const socketPath = path.join(fixture, "core-opencode.sock");
  const mock = createMockHerdrCore(socketPath);
  await mock.listen();
  const opencodeIdle = '┃  Ask anything… "Fix a TODO in the codebase"\n┃  Build auto · DeepSeek V4.1 Flash 1214 Fast OpenCode Go · max\n/proj  shift+tab agents  ctrl+p commands';
  mock.setOnRun((term) => { term.reported = false; term.status = null; term.screen = opencodeIdle; });
  const env = {
    HC_TERMINAL_ID: "t4",
    HC_TERMINAL_SOCKET: socketPath,
    XDG_STATE_HOME: path.join(fixture, "state-opencode"),
    XDG_CONFIG_HOME: path.join(fixture, "config-opencode"),
  };
  const client = new HerdrCoreClient(env, { pollSec: 0.05 });
  const deps: Deps = { env, cwd: "/repo", herdr: client, wakeWatcher: () => undefined, exec: okExec };
  try {
    const started = await start(deps, { role: "scout", task: "Check files." });
    assert.equal(started.runtime, "opencode");
    const term = mock.terminals.get(started.pane)!;
    assert.deepEqual(term.argv, ["opencode", "--standalone", "--auto"]);
    assert.match(term.env.OPENCODE_CONFIG_CONTENT, /opencode-go\/muse-ember-1\.1#xhigh/);
    term.screen = "┃  Build auto · Muse Ember 1.1 OpenCode Go · xhigh\n  esc interrupt";
    await assert.rejects(send(deps, "scout-1", "More"), (e: HyError) => e.code === "busy");
  } finally {
    await mock.close();
  }
});


