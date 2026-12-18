---
name: hybrid-subagents-models
description: Show or change which provider/CLI, model and options each Hybrid Subagents role (worker, scout, reviewer, designer) uses in T3 Code or herdr/herdr-core. Use when the user asks to view, change or reset Hybrid Subagents models or settings.
---

# Hybrid Subagents model settings

The helper is `scripts/hybrid-subagents.ts` in the `hybrid-subagents` skill directory, a sibling of this skill's directory:

```sh
node <this-skill-dir>/../hybrid-subagents/scripts/hybrid-subagents.ts <command>
```

Below, `hybrid-subagents` means that command. It prints JSON. Settings work in any directory without requiring a live herdr pane.

Choose which settings section to edit:
- **T3 Code**: when `orchestrator_capabilities` is available or the user asks for T3 Code settings, use `--backend t3`.
- **herdr / herdr-core**: otherwise (or when the user asks for herdr settings), omit `--backend` (or pass `--backend herdr`).

## T3 Code settings (`--backend t3`)

1. Run `hybrid-subagents config show --backend t3` and call `orchestrator_capabilities` (once, unless you need `search` for omitted models). Present each role's effective `provider`, optional `driverKind`, `model`, `options`, and where each comes from (`default`, `user` or `project`).
2. Ask which role to change, or whether to reset. Then confirm, in order:
   - **Provider**: choose a `providerInstanceId` from `orchestrator_capabilities` where `canRunChildTask: true` (for example `codex`, `claudeAgent`, `antigravity`, `opencode`, `pi` or a custom instance). Pass `--driver <driverKind>` only when `driverKind` differs from `providerInstanceId`.
   - **Model**: offer models listed for that provider (or let the user type any catalog model ID). For `opencode` the model uses `provider/model` form (for example `opencode-go/muse-ember-1.1`); if the user overrides only the model while keeping the default OpenCode provider, also ask for an explicit provider (or driver).
   - **Options**: offer only the options that model exposes in `orchestrator_capabilities` (for example `reasoningEffort`/`serviceTier` for Codex, `effort`/`fastMode`/`ultracode` for Claude, `thought_level` for Antigravity, `thinking` for Pi, `variant` for OpenCode), or `{}` for the model's defaults.
   - **Scope**: `user` (all projects) or `project` (this repository; takes precedence).
3. Save with:

   ```sh
   hybrid-subagents config set <role> --backend t3 --provider <providerInstanceId> [--driver <driverKind|default>] --model <id> --options '<JSON object>' --scope <user|project>
   ```

   Report the saved file and effective value. If `shadowedByProject` is true, say so.
4. To reset, confirm first, then run `hybrid-subagents config reset --backend t3 --scope <user|project>`, adding `--role <role>` to reset one role.

## herdr / herdr-core settings

1. Run `hybrid-subagents config show`. Present each role's effective `runtime`, `model`, `effort`, `fast` and `args`, where each value comes from (`default`, `user` or `project`), and any `warnings`.
2. Ask which role to change, or whether to reset. Then ask, in order:
   - Runtime: `claude`, `codex`, `copilot` or `opencode`. Each must be installed and logged in where the specialist runs.
   - Model ID, passed unchanged to that CLI. For `opencode` it must be in `provider/model` form (for example `opencode-go/deepseek-v4.1-flash-fast`). Suggest the current value; the user may type any ID. It is checked only when a specialist starts; for `opencode`, start fails with `model_unavailable` unless `opencode models --standalone` lists it, so log in first with `opencode auth login`.
   - Reasoning effort: one of `efforts[<runtime>]` from `config show`, or `default` for the CLI's own default. For `opencode`, effort becomes the model variant (`#max` and so on).
   - Fast mode (`on`/`off`), only where `fastSupported[<runtime>]` is true; otherwise off. `opencode` and `copilot` have no Fast mode; `opencode` also starts with `--standalone --auto` (full access).
   - Scope: `user` (all projects) or `project` (this repository; takes precedence).
3. Save with:

   ```sh
   hybrid-subagents config set <role> --runtime <runtime> --model <id> --effort <level|default> --fast <on|off> --scope <user|project>
   ```

   Add `--args '<JSON array of strings>'` only when the user asks for extra CLI arguments. Report the saved file and the effective value the command returns. If `shadowedByProject` is true, say so.
4. To reset, confirm first, then run `hybrid-subagents config reset --scope <user|project>`, adding `--role <role>` to reset one role. Reset writes the bundled defaults to that scope.

Changes apply to specialists started afterwards; running specialists keep their settings. Do not edit model settings unless the user asked.
