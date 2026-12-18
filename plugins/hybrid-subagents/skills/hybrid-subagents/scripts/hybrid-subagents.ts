#!/usr/bin/env node
// Hybrid Subagents helper for T3 Code, herdr and herdr-core hosts.
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  claimWatcher, close, configReset, configSet, configShow, doctor, list, readPid, releaseWatcher, send, start,
  t3ConfigReset, t3ConfigSet, t3ConfigShow, t3Prepare, wakeWatcher,
  type Deps,
} from "./lib/commands.ts";
import { HerdrCli, type Herdr, type HerdrBackend } from "./lib/herdr.ts";
import { detectBackend, HerdrCoreClient } from "./lib/herdr-core.ts";
import { readMain } from "./lib/state.ts";
import { HyError } from "./lib/util.ts";
import { Watcher } from "./lib/watcher.ts";

const USAGE = `Usage: node hybrid-subagents.ts <command>

  t3 prepare --role <worker|scout|reviewer|designer> [--isolation <shared|worktree>]
             [--title <title>] [--cwd <dir>]    task on stdin
  start --role <worker|scout|reviewer|designer> [--name <name>] [--cwd <dir>]   task on stdin
  send <name>                                    follow-up message on stdin
  close <name> | close --all
  list
  doctor [--backend <herdr|t3>] [--cwd <dir>]
  config show [--backend <herdr|t3>] [--cwd <dir>]
  config set <role> [--backend herdr] [--runtime <claude|codex|copilot|opencode>] [--model <id>]
                    [--effort <level|default>] [--fast <on|off>] [--args '<JSON array>']
                    --scope <user|project> [--cwd <dir>]
  config set <role> --backend t3 [--provider <id>] [--driver <kind|default>] [--model <id>]
                    [--options '<JSON object>'] --scope <user|project> [--cwd <dir>]
  config reset [--backend <herdr|t3>] --scope <user|project> [--role <role>] [--cwd <dir>]`;

const BOOLEAN_FLAGS = new Set(["all", "help"]);

export function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const [key, inline] = arg.slice(2).split(/=(.*)/s, 2);
    if (inline !== undefined) flags[key] = inline;
    else if (BOOLEAN_FLAGS.has(key)) flags[key] = true;
    else if (i + 1 < argv.length) flags[key] = argv[++i];
    else throw new HyError("usage", `--${key} needs a value.\n${USAGE}`);
  }
  return { positional, flags };
}

/** Reads piped input; gives up if nothing arrives, so an open but idle stdin cannot hang the call. */
function readStdin(idleMs = 5000): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let text = "";
    const timer = setTimeout(() => { process.stdin.pause(); resolve(text); }, idleMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => { clearTimeout(timer); text += chunk; });
    process.stdin.on("end", () => { clearTimeout(timer); resolve(text); });
    process.stdin.on("error", () => { clearTimeout(timer); resolve(text); });
  });
}

const flag = (flags: Record<string, string | true>, name: string) => (typeof flags[name] === "string" ? flags[name] as string : undefined);

function parseBackend(value: string | undefined): "herdr" | "t3" | undefined {
  if (value === undefined) return undefined;
  if (value === "herdr" || value === "t3") return value;
  throw new HyError("usage", `--backend must be herdr or t3.\n${USAGE}`);
}

function createHerdr(env: NodeJS.ProcessEnv = process.env, backend?: HerdrBackend, fallbackSocket?: string, fallbackMain?: string): Herdr {
  const chosen = backend ?? (env.HERDR_ENV === "1" || env.HERDR_SOCKET_PATH ? "herdr" : detectBackend(env)) ?? "herdr";
  if (chosen === "herdr-core") {
    return new HerdrCoreClient({
      ...env,
      HC_TERMINAL_SOCKET: env.HC_TERMINAL_SOCKET ?? fallbackSocket,
      HC_TERMINAL_ID: env.HC_TERMINAL_ID ?? fallbackMain,
    });
  }
  return new HerdrCli({
    ...env,
    HERDR_SOCKET_PATH: env.HERDR_SOCKET_PATH ?? fallbackSocket,
  });
}

async function runWatcher(dir: string): Promise<void> {
  if (!claimWatcher(dir)) {
    const pid = readPid(dir);
    if (pid) process.kill(pid, "SIGHUP");
    return;
  }
  const mainRecord = readMain(dir);
  const watcher = new Watcher({
    herdr: createHerdr(process.env, mainRecord?.backend, mainRecord?.socketPath, mainRecord?.mainPane),
    dir,
    log: (message) => console.log(`${new Date().toISOString()} ${message}`),
    onStop: () => { releaseWatcher(dir); setTimeout(() => process.exit(0), 50); },
  });
  process.on("SIGHUP", () => void watcher.reload());
  process.on("SIGTERM", () => watcher.stop("terminated"));
  process.on("SIGINT", () => watcher.stop("interrupted"));
  await watcher.start();
}

async function main(argv: string[]): Promise<unknown> {
  const { positional, flags } = parseArgs(argv);
  const [command, ...rest] = positional;
  const cwdFlag = flag(flags, "cwd");
  const effectiveCwd = cwdFlag ? path.resolve(cwdFlag) : process.cwd();
  const deps: Deps = { env: process.env, cwd: effectiveCwd, herdr: createHerdr(process.env), wakeWatcher };
  if (!command || command === "help" || flags.help) return { usage: USAGE };
  switch (command) {
    case "t3": {
      const [sub] = rest;
      if (sub === "prepare") {
        const role = flag(flags, "role");
        if (!role) throw new HyError("usage", `t3 prepare needs --role.\n${USAGE}`);
        return t3Prepare(deps.cwd, deps.env, {
          role, task: await readStdin(), cwd: cwdFlag, isolation: flag(flags, "isolation"), title: flag(flags, "title"),
        });
      }
      throw new HyError("usage", USAGE);
    }
    case "start": {
      const role = flag(flags, "role");
      if (!role) throw new HyError("usage", `start needs --role.\n${USAGE}`);
      return start(deps, { role, task: await readStdin(), name: flag(flags, "name"), cwd: cwdFlag });
    }
    case "send":
      if (!rest[0]) throw new HyError("usage", `send needs a specialist name.\n${USAGE}`);
      return send(deps, rest[0], await readStdin());
    case "close":
      if (flags.all) return close(deps, { all: true });
      if (!rest[0]) throw new HyError("usage", `close needs a name or --all.\n${USAGE}`);
      return close(deps, { name: rest[0] });
    case "list":
      return list(deps);
    case "doctor":
      return doctor(deps, { backend: parseBackend(flag(flags, "backend")) });
    case "config": {
      const [sub, role] = rest;
      const backend = parseBackend(flag(flags, "backend"));
      if (sub === "show") return backend === "t3" ? t3ConfigShow(deps.cwd, deps.env) : configShow(deps.cwd, deps.env);
      if (sub === "set") {
        if (!role) throw new HyError("usage", `config set needs a role.\n${USAGE}`);
        if (backend === "t3") {
          return t3ConfigSet(deps.cwd, deps.env, role, {
            provider: flag(flags, "provider"), driver: flag(flags, "driver"), model: flag(flags, "model"),
            options: flag(flags, "options"), scope: flag(flags, "scope"),
          });
        }
        return configSet(deps.cwd, deps.env, role, {
          runtime: flag(flags, "runtime"), model: flag(flags, "model"), effort: flag(flags, "effort"),
          fast: flag(flags, "fast"), args: flag(flags, "args"), scope: flag(flags, "scope"),
        });
      }
      if (sub === "reset") {
        return backend === "t3"
          ? t3ConfigReset(deps.cwd, deps.env, { scope: flag(flags, "scope"), role: flag(flags, "role") })
          : configReset(deps.cwd, deps.env, { scope: flag(flags, "scope"), role: flag(flags, "role") });
      }
      throw new HyError("usage", USAGE);
    }
    case "watch": {
      const dir = flag(flags, "dir");
      if (!dir) throw new HyError("usage", "watch needs --dir.");
      await runWatcher(dir);
      return undefined;
    }
    default:
      throw new HyError("usage", `Unknown command "${command}".\n${USAGE}`);
  }
}

function isEntry(): boolean {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); }
  catch { return false; }
}

if (isEntry()) {
  main(process.argv.slice(2)).then((result) => {
    if (result !== undefined) console.log(JSON.stringify({ ok: true, ...(result as object) }));
  }, (error: unknown) => {
    const failure = error instanceof HyError
      ? { ok: false, error: error.code, message: error.message, ...error.details }
      : { ok: false, error: "internal", message: error instanceof Error ? error.message : String(error) };
    console.log(JSON.stringify(failure));
    process.exitCode = 1;
  });
}
