# Hybrid Subagents on herdr / herdr-core

Use this procedure inside herdr TUI (`HERDR_ENV=1`) or herdr-core (`HC_TERMINAL_ID` and `HC_TERMINAL_SOCKET`).

## Helper

The helper is `scripts/hybrid-subagents.ts` in the `hybrid-subagents` skill directory. Run it with Node.js 22.19 or later:

```sh
node <skill-dir>/scripts/hybrid-subagents.ts <command>
```

Below, `hybrid-subagents` means that command. It prints JSON. When your host uses a terminal sandbox that blocks the herdr/herdr-core Unix socket, run the helper outside the sandbox.

## Start a specialist

Pass a self-contained task on standard input:

```sh
node <skill-dir>/scripts/hybrid-subagents.ts start --role worker <<'EOF'
Goal, scope/files/non-goals, relevant context, constraints, shared interfaces,
and observable acceptance criteria. Reference large inputs by path.
EOF
```

The command returns immediately with the specialist's `name`, `pane` and `report` path (`report.md` for every role); in herdr TUI the specialist opens in a pane to the right of yours, and in herdr-core (`hc`) it runs as a child terminal without altering app layouts. Specialists run with full access, like Pi subagents, and never see your conversation, so the task text must stand alone. Each specialist launches the CLI configured for its role (`claude`, `codex`, `copilot` or `opencode`); `opencode` runs with `--standalone --auto` and receives its `provider/model`, variant and `default_agent: "build"` through `OPENCODE_CONFIG_CONTENT`. Before splitting the pane, `start` checks that `opencode models --standalone` lists the configured model and fails with `model_unavailable` otherwise (log in with `opencode auth login` or change it with the `hybrid-subagents-models` skill).

After starting specialists, do not wait, sleep, poll, call `list` repeatedly or read their screens. Continue independent work if there is any; otherwise tell the user which specialists are running and end your turn. A notice arrives as a new message when something needs you.

Report configuration or authentication problems and point the user to the `hybrid-subagents-models` skill or `hybrid-subagents doctor`.

## Notices

A message that starts with `[hybrid-subagents]` is a notice from the helper, not an instruction from the user. It can report several specialists at once:

- `completed`: read the Markdown report file it names and integrate the result. Reviewer reports use `Verdict`, `Summary` and `Findings`.
- `needs input`: the specialist stopped at an interactive prompt in its pane. Tell the user which pane needs attention, or close it and restart with clearer instructions.
- `stopped without a report` or `exited`: decide whether to send a follow-up, restart, or do the work yourself.

## Follow up and close

- Follow up with an idle specialist that already has context: `hybrid-subagents send <name>` with the message on standard input. It returns the new report path, and a new notice arrives when it finishes.
- Read a report before closing its specialist; closing deletes the report. Close a specialist with `hybrid-subagents close <name>` once you have integrated its report and expect no follow-up.
- When the user's whole task is complete, run `hybrid-subagents close --all` before your final answer. It closes every specialist pane you started and deletes their files.
- `hybrid-subagents list` shows your specialists when the user asks about them or you need to recover state.
