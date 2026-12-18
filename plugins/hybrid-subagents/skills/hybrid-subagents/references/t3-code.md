# Hybrid Subagents on T3 Code

Use this procedure when running as a top-level Main thread in T3 Code (`delegate_task` and `orchestrator_capabilities` are available, or `T3_ACP_MCP_NODE` fallback is present).

## Helper

The helper is `scripts/hybrid-subagents.ts` in the `hybrid-subagents` skill directory. Run it with Node.js 22.19 or later:

```sh
node <skill-dir>/scripts/hybrid-subagents.ts <command>
```

It only reads/writes Hybrid Subagents config and builds role briefs locally (no sockets or background watchers).

## 1. Check capabilities once per thread

Before your first `delegate_task` in a thread, call `orchestrator_capabilities` once (only call it again after an error or a user-requested provider change). Confirm that the configured `providerInstanceId` for each role you plan to launch has `canRunChildTask: true`.

## 2. Prepare the role target and brief

Pass a self-contained task on standard input to `t3 prepare`:

```sh
node <skill-dir>/scripts/hybrid-subagents.ts t3 prepare --role worker --isolation shared <<'EOF'
Goal, scope/files/non-goals, relevant context, constraints, shared interfaces,
and observable acceptance criteria. Reference large inputs by path.
EOF
```

- Roles: `worker`, `scout`, `reviewer`, `designer`.
- OpenCode targets keep the `provider/model` form in `model` (for example `opencode-go/deepseek-v4.1-flash-fast`) and pass the variant in `options` (for example `{"variant":"max"}`). If `provider` or `driver` is `opencode`, a model without `provider/model` form is rejected; a model-only override needs an explicit provider (for example `provider: "codex"` with `gpt-6.1-sol`).
- Isolation: defaults to `shared` (shared workspace; split file ownership when running siblings in parallel). Pass `--isolation worktree` only when you want an isolated checkout/branch/PR for that child. Never create a child's worktree in the shell.
- Optional `--title "..."` sets a concise title for the child thread.

`t3 prepare` returns JSON containing `target` (`providerInstanceId`, optional `driverKind`, `model`, `options`), `delegateRole` (`implementation`, `research`, `review`, `design`), `isolation` and `task` (the role prompt + your task + Markdown finish instructions).

Check `target.providerInstanceId` and `target.model` against `orchestrator_capabilities` (if a provider has `omittedModels`, pass `search` only when needed). If the configured provider or model is disabled or unavailable, report that to the user and point them to the `hybrid-subagents-models` skill—never silently switch to another provider/model or fall back to native subagent tools.

## 3. Launch via `delegate_task`

Invoke T3 Code's `delegate_task` directly using the values from `t3 prepare`:

- `task`: `prepared.task`
- `target`: `prepared.target`
- `role`: `prepared.delegateRole`
- `isolation`: `prepared.isolation`
- `mode`: `"async"`
- `title`: `prepared.title` (or a concise `<role>: <short goal>` label)

Use `delegate_task` for every Hybrid Subagents role (even when a role uses the same provider as Main) so the user's configured model, options and async lifecycle apply consistently.

After launching one or more delegates, do not poll (`task_status` loops, `sleep`, watchers or timers). Continue independent work if any; otherwise tell the user which specialists are running (mentioning each child thread by its verbatim `link`) and end your turn. T3 Code wakes you automatically when a delegate completes.

## 4. Integrate, re-check and cancel

- When a delegate finishes, read its returned summary (and call `t3_thread_read` if you need full details) and integrate the result. No report files or pane cleanup are needed.
- Fix small review findings yourself rather than spawning another delegate.
- For any new review or re-check, start a **new** `delegate_task` (with the brief, findings or objections), never `t3_thread_send`.
- Stop a running delegate you no longer need with `task_cancel`.
- When referring to any child thread in your reply to the user, use its verbatim `link`.
- Run `node <skill-dir>/scripts/hybrid-subagents.ts doctor --backend t3` when diagnosing local T3 role configuration.
