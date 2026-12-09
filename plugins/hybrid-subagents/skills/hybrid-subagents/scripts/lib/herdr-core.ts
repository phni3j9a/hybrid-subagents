import { accessSync, constants } from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Runtime } from "./config.ts";
import { dialogStep, isReadyScreen } from "./dialogs.ts";
import { isRuntime } from "./runtimes.ts";
import {
  HerdrError, isNotFound,
  type AgentInfo, type AgentStatus, type Herdr, type HerdrBackend, type HerdrEvent,
  type LayoutDescription, type PaneInfo, type SplitOptions, type Subscription,
} from "./herdr.ts";

interface HcStatus { state?: string; app?: string; kind?: string | null; msg?: string }
interface HcForeground { pid?: number; name?: string; argv?: string[]; cwd?: string }
interface HcTerminal {
  address: string;
  name?: string | null;
  state: string;
  cwd?: string;
  argv?: string[];
  agent?: string;
  reported?: boolean;
  status?: HcStatus | null;
  foreground?: HcForeground | null;
  turn?: number;
}

const SHELL_NAME = /^(?:ba|z|fi|da|k|tc|c|a)?sh$|^nu$|^pwsh$|^elvish$/;
const START_POLL_SEC = 3;

export function detectBackend(env: NodeJS.ProcessEnv = process.env): HerdrBackend | undefined {
  if (env.HERDR_ENV === "1") return "herdr";
  if (env.HC_TERMINAL_ID || env.HC_TERMINAL_SOCKET) return "herdr-core";
  return undefined;
}

function toAgentStatus(raw: string | undefined): AgentStatus {
  if (raw === "idle" || raw === "working" || raw === "blocked" || raw === "done") return raw;
  if (raw === "error") return "blocked";
  return "unknown";
}

function errorFrom(error: Record<string, any> | undefined, fallback: string): HerdrError {
  const kind = typeof error?.data?.kind === "string" ? error.data.kind : undefined;
  const code = kind === "blocked" ? "agent_blocked" : kind ?? "herdr_core_failed";
  const message = typeof error?.message === "string" ? error.message : fallback;
  return new HerdrError(code, message);
}

export function resolveExecutable(command: string, pathEnv: string | undefined): string {
  if (!command || command.includes(path.sep) || !pathEnv) return command;
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, command);
    try { accessSync(candidate, constants.X_OK); return candidate; }
    catch { /* try next */ }
  }
  return command;
}

/**
 * herdr-core (hc) adapter over its newline-delimited JSON-RPC 2.0 Unix socket.
 * Runs specialists as child terminals without modifying app pane layouts.
 */
export class HerdrCoreClient implements Herdr {
  readonly backend: HerdrBackend = "herdr-core";
  socketPath: string | undefined;
  caller: string | undefined;
  pathEnv: string | undefined;
  pollSec: number;
  runtimes = new Map<string, Runtime>();

  constructor(env: NodeJS.ProcessEnv = process.env, options: { pollSec?: number } = {}) {
    this.socketPath = env.HC_TERMINAL_SOCKET;
    this.caller = env.HC_TERMINAL_ID;
    this.pathEnv = env.PATH;
    this.pollSec = options.pollSec ?? START_POLL_SEC;
  }

  socket(): string {
    if (!this.socketPath) throw new HerdrError("herdr_socket_missing", "HC_TERMINAL_SOCKET is not set; run inside a herdr-core terminal.");
    return this.socketPath;
  }

  /** One JSON-RPC 2.0 request/response per socket connection. */
  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socket());
      let buffer = "";
      const timer = setTimeout(() => { socket.destroy(); reject(new HerdrError("timeout", `${method} timed out`)); }, timeoutMs);
      socket.setEncoding("utf8");
      socket.on("connect", () => {
        socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: `hybrid-subagents:${method}`, method, params })}\n`);
      });
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        const end = buffer.indexOf("\n");
        if (end < 0) return;
        clearTimeout(timer);
        socket.end();
        const response = (() => { try { return JSON.parse(buffer.slice(0, end)); } catch { return undefined; } })();
        if (!response || response.error) reject(errorFrom(response?.error, `invalid ${method} response`));
        else resolve(response.result ?? {});
      });
      socket.on("error", (error) => { clearTimeout(timer); reject(new HerdrError("herdr_socket_failed", error.message)); });
    });
  }

  toAgentInfo(term: HcTerminal): AgentInfo | undefined {
    if (term.state !== "live") return undefined;
    const rawState = term.status?.state;
    const agent_status = toAgentStatus(rawState);
    const fgName = term.foreground?.name;
    let agent: string | undefined;
    if (term.status?.app) agent = term.status.app;
    else if (rawState) agent = fgName || term.argv?.[0] || "agent";
    else if (term.reported) agent = undefined;
    else if (term.agent && !SHELL_NAME.test(term.agent)) agent = term.agent;
    else if (fgName && !SHELL_NAME.test(fgName)) agent = fgName;
    else if (!fgName && term.argv?.[0] && !SHELL_NAME.test(term.argv[0])) agent = term.argv[0];
    const interactive_ready = agent_status === "unknown" && !!agent && !term.reported && term.address === this.caller;
    return {
      pane_id: term.address,
      tab_id: "",
      workspace_id: "",
      agent_status,
      name: term.name ?? undefined,
      agent,
      state_change_seq: term.turn ?? 0,
      interactive_ready,
      cwd: term.foreground?.cwd ?? term.cwd,
    };
  }

  async paneSplit(target: string, options: SplitOptions): Promise<PaneInfo> {
    const argv = options.command?.length
      ? [resolveExecutable(options.command[0], this.pathEnv), ...options.command.slice(1)]
      : [];
    const childEnv = this.pathEnv && !("PATH" in options.env)
      ? { PATH: this.pathEnv, ...options.env }
      : options.env;
    const result = await this.request("terminal.run", {
      ...(options.name ? { name: options.name } : {}),
      cwd: options.cwd,
      parent: target,
      caller: this.caller ?? target,
      no_notify: true,
      env: childEnv,
      argv,
      wait: false,
    }) as HcTerminal;
    return {
      pane_id: result.address,
      tab_id: "",
      workspace_id: "",
      agent_status: toAgentStatus(result.status?.state),
      agent: result.status?.app,
      cwd: result.cwd,
    };
  }

  async paneGet(pane: string): Promise<PaneInfo | undefined> {
    try {
      const term = await this.request("terminal.get", { terminal: pane, ...(this.caller ? { caller: this.caller } : {}) }) as HcTerminal;
      if (term.state !== "live") return undefined;
      const info = this.toAgentInfo(term);
      return {
        pane_id: term.address,
        tab_id: "",
        workspace_id: "",
        agent_status: info?.agent_status ?? "unknown",
        agent: info?.agent,
        cwd: info?.cwd,
      };
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  }

  async paneClose(pane: string): Promise<void> {
    const caller = this.caller ? { caller: this.caller } : {};
    try { await this.request("terminal.kill", { terminal: pane, ...caller }); }
    catch (error) { if (!isNotFound(error) && !(error instanceof HerdrError && error.code === "finished")) throw error; }
    try { await this.request("terminal.rm", { terminal: pane, ...caller }); }
    catch (error) { if (!isNotFound(error)) throw error; }
  }

  async paneRead(pane: string): Promise<string> {
    const result = await this.request("terminal.read", {
      terminal: pane, lines: 0, ...(this.caller ? { caller: this.caller } : {}),
    });
    return typeof result.text === "string" ? result.text : "";
  }

  async paneSendKeys(pane: string, keys: string[]): Promise<void> {
    await this.request("terminal.keys", { terminal: pane, keys, ...(this.caller ? { caller: this.caller } : {}) });
  }

  async agentStart(name: string, kind: string, pane: string, _args: string[], timeoutMs: number): Promise<AgentInfo> {
    if (isRuntime(kind)) this.runtimes.set(pane, kind);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const term = await this.getTerminal(pane);
      if (!term || term.state !== "live") {
        throw new HerdrError("agent_start_failed", `agent ${name} exited before becoming ready`);
      }
      const state = term.status?.state;
      if (state === "idle" || state === "done") return this.toAgentInfo(term)!;
      if (state === "blocked" || state === "error") {
        throw new HerdrError("agent_not_ready", `agent ${name} is ${state} during startup`);
      }
      const remainingSec = Math.max(0.05, (deadline - Date.now()) / 1000);
      const waitSec = Math.min(this.pollSec, remainingSec);
      const waited = await this.request("terminal.wait", { terminal: pane, timeout: waitSec }, Math.ceil(waitSec * 1000) + 10_000);
      if (waited.reason === "exit") {
        throw new HerdrError("agent_start_failed", `agent ${name} exited before becoming ready (code ${waited.exit_code ?? "?"})`);
      }
      if (waited.reason === "status") {
        if (waited.status === "idle" || waited.status === "done") {
          const ready = await this.agentGet(pane);
          if (ready) return ready;
        }
        if (waited.status === "blocked" || waited.status === "error") {
          throw new HerdrError("agent_not_ready", `agent ${name} is ${waited.status} during startup`);
        }
      }
      if (waited.reason === "timeout" && isRuntime(kind)) {
        const screen = await this.paneRead(pane).catch(() => "");
        if (dialogStep(kind, screen)) {
          throw new HerdrError("agent_not_ready", `agent ${name} is waiting at a startup dialog`);
        }
        if (isReadyScreen(kind, screen)) {
          const info = await this.agentGet(pane);
          return {
            ...(info ?? { pane_id: pane, tab_id: "", workspace_id: "", name, state_change_seq: 0 }),
            agent_status: "idle",
            agent: info?.agent ?? kind,
            interactive_ready: true,
          };
        }
      }
    }
    const finalTerm = await this.getTerminal(pane);
    if (!finalTerm || finalTerm.state !== "live") {
      throw new HerdrError("agent_start_failed", `agent ${name} exited before becoming ready`);
    }
    throw new HerdrError("timeout", `agent ${name} did not become ready within ${timeoutMs}ms`);
  }

  async getTerminal(target: string): Promise<HcTerminal | undefined> {
    try { return await this.request("terminal.get", { terminal: target, ...(this.caller ? { caller: this.caller } : {}) }) as HcTerminal; }
    catch (error) { if (isNotFound(error)) return undefined; throw error; }
  }

  async agentGet(target: string): Promise<AgentInfo | undefined> {
    const term = await this.getTerminal(target);
    return term ? this.toAgentInfo(term) : undefined;
  }

  async agentList(): Promise<AgentInfo[]> {
    const result = await this.request("terminal.list", { all: false });
    const terminals = Array.isArray(result.terminals) ? result.terminals as HcTerminal[] : [];
    return terminals.flatMap((term) => {
      const info = this.toAgentInfo(term);
      return info ? [info] : [];
    });
  }

  async agentPrompt(target: string, text: string): Promise<AgentInfo> {
    // terminal.send may wait up to draft_wait (default 60s) when a human has an unsent draft.
    const result = await this.request("terminal.send", {
      terminal: target, text, ...(this.caller ? { caller: this.caller } : {}),
    }, 90_000);
    const current = await this.agentGet(target).catch(() => undefined);
    return current ?? {
      pane_id: target, tab_id: "", workspace_id: "",
      agent_status: toAgentStatus(typeof result.status === "string" ? result.status : "working"),
      state_change_seq: typeof result.turn === "number" ? result.turn : 0,
    };
  }

  async agentRename(_target: string, _name: string): Promise<void> {
    // herdr-core keeps the name assigned at terminal.run for the terminal's lifetime.
  }

  async agentWait(target: string, _until: AgentStatus[], timeoutMs: number): Promise<AgentInfo | undefined> {
    const kind = this.runtimes.get(target);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remainingSec = Math.max(0.05, (deadline - Date.now()) / 1000);
      const waitSec = kind ? Math.min(this.pollSec, remainingSec) : remainingSec;
      const waited = await this.request("terminal.wait", { terminal: target, timeout: waitSec }, Math.ceil(waitSec * 1000) + 10_000);
      const info = await this.agentGet(target);
      if (!info || waited.reason !== "timeout") return info;
      if (kind && info.agent_status === "unknown") {
        const screen = await this.paneRead(target).catch(() => "");
        if (dialogStep(kind, screen)) return { ...info, agent_status: "blocked" };
        if (isReadyScreen(kind, screen)) return { ...info, agent_status: "idle", interactive_ready: true };
      }
    }
    return this.agentGet(target);
  }

  async layoutExport(_pane: string): Promise<LayoutDescription> {
    throw new HerdrError("unsupported", "herdr-core does not manage pane layouts.");
  }

  async layoutSetSplitRatio(_tab: string, _path: boolean[], _ratio: number): Promise<void> {
    throw new HerdrError("unsupported", "herdr-core does not manage pane layouts.");
  }

  subscribe(subscriptions: Subscription[], onEvent: (event: HerdrEvent) => void, onClose: (error?: Error) => void): Promise<{ close(): void }> {
    const watchedStatus = new Set(subscriptions.flatMap((s) => (s.type === "pane.agent_status_changed" ? [s.pane_id] : [])));
    const wantClosed = subscriptions.some((s) => s.type === "pane.closed");
    const wantExited = subscriptions.some((s) => s.type === "pane.exited");
    const knownAgents = new Map<string, string | undefined>();
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socket());
      let buffer = "";
      let started = false;
      let closed = false;
      const finish = (error?: Error) => {
        if (closed) return;
        closed = true;
        socket.destroy();
        if (started) onClose(error);
        else reject(error ?? new HerdrError("herdr_socket_closed", "subscription closed before it started"));
      };
      socket.setEncoding("utf8");
      socket.on("connect", () => {
        socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: "hybrid-subagents:events", method: "events.subscribe", params: {} })}\n`);
      });
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
          const line = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          if (!line) continue;
          let message: Record<string, any>;
          try { message = JSON.parse(line); } catch { continue; }
          if (message.error) { finish(errorFrom(message.error, "subscription failed")); return; }
          if (!started) {
            started = true;
            const initial = Array.isArray(message.result?.terminals) ? message.result.terminals as HcTerminal[] : [];
            for (const term of initial) knownAgents.set(term.address, this.toAgentInfo(term)?.agent);
            resolve({ close: () => { closed = true; socket.destroy(); } });
            continue;
          }
          if (message.method === "heartbeat") continue;
          if (message.method === "missed") { finish(new HerdrError("events_lost", "herdr-core event stream fell behind")); return; }
          if (message.method !== "event" || !message.params) continue;
          const { type, terminal, data } = message.params as { type?: string; terminal?: string; data?: Record<string, any> };
          if (typeof terminal !== "string") continue;
          if (type === "created" && data) {
            knownAgents.set(terminal, this.toAgentInfo(data as HcTerminal)?.agent);
          } else if (type === "status" && data) {
            const raw = data.status as HcStatus | null | undefined;
            const status = toAgentStatus(raw?.state);
            const agent = raw ? (raw.app || knownAgents.get(terminal) || "agent") : undefined;
            knownAgents.set(terminal, agent);
            if (watchedStatus.has(terminal)) {
              onEvent({ event: "pane.agent_status_changed", data: { pane_id: terminal, agent_status: status, ...(agent ? { agent } : {}) } });
            }
          } else if (type === "turn" && data) {
            const status = toAgentStatus(typeof data.state === "string" ? data.state : undefined);
            const agent = knownAgents.get(terminal) ?? "agent";
            if (watchedStatus.has(terminal)) {
              onEvent({ event: "pane.agent_status_changed", data: { pane_id: terminal, agent_status: status, agent } });
            }
          } else if (type === "finished") {
            knownAgents.delete(terminal);
            if (wantExited) onEvent({ event: "pane.exited", data: { pane_id: terminal } });
          } else if (type === "removed") {
            knownAgents.delete(terminal);
            if (wantClosed) onEvent({ event: "pane.closed", data: { pane_id: terminal } });
          }
        }
      });
      socket.on("error", (error) => finish(new HerdrError("herdr_socket_failed", error.message)));
      socket.on("close", () => finish());
    });
  }

  async notify(_title: string, _body: string): Promise<void> {
    // herdr-core is headless and does not expose desktop notifications.
  }

  async version(): Promise<string> {
    const result = await this.request("hello", {}, 5_000);
    return `herdr-core ${result.version ?? "unknown"}`;
  }
}
