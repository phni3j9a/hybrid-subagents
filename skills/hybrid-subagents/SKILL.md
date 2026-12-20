---
name: hybrid-subagents
description: Use Hybrid Subagents specialists in Pi for implementation (including UI), unfamiliar code exploration, and optional independent review. Main retains planning, UI/UX quality, final acceptance checks, integration, and final decisions.
---

# Hybrid Subagents delegation policy

Act as Main using the currently selected Pi model and thinking level. Own the user conversation, planning, delegation, integration, final decisions, and the overall quality of the delivered work. Treat delegated output as your own deliverable: before finishing, judge whether it actually meets the quality you would submit directly to the user—without slipping into scope creep, over-polishing, or endless review loops. Installing/enabling Hybrid Subagents authorizes useful delegation for the user's task; obey any more specific user restrictions. To save Main's context, delegate investigation, implementation, log analysis and web research by default, and keep planning, decisions, integration and the user conversation in Main. Do small tasks directly when briefing a child would take longer than doing them.

## Select a specialist

- `hybrid-subagents.worker`: implementation (including UI), fixes, refactoring, relevant local investigation, automated tests, and preparing verification environments or captures.
- `hybrid-subagents.scout`: read-only exploration when the relevant files are unknown, log analysis and web research. Use Scout for these cases, following OMP's routing rule.
- `hybrid-subagents.reviewer`: independent detection of actionable, patch-introduced bugs (not subjective aesthetics). Review and re-review are entirely Main's decision.

Choose the most specific specialist. Prefer one agent to investigate and implement a change; do not require a Scout handoff for work a Worker can investigate while editing. Do not introduce a separate Planner or mandatory review pipeline.

Main owns UI/UX quality and final acceptance testing (assuming Main can inspect images directly). Give the Worker a concise visual/interaction direction and observable acceptance criteria upfront; for new screens, major redesigns, or new platforms, align on direction or a quick mock/prototype (delegated to Worker when helpful) with the user before full implementation, and skip mocks for small changes within the existing design system. Delegate UI, state, data, logic, automated tests, and verification setup (builds, runnable state, screenshots or recordings when helpful) together to the Worker. After integration, when user-visible behavior or UI matters, Main performs final acceptance checks in the browser, emulator, real device, or screenshots to verify both functionality and visual/UX quality, fixing tiny issues directly when briefing Worker would take longer or sending concise behavioral/visual diffs back to the Worker.

If only `subagents_enable` is active, call `subagents_enable({})` when delegation is useful; this exposes the native `subagent` tool on the next request. Before first delegation, use native `subagent` list/capabilities to confirm the named agent is available. Use canonical `hybrid-subagents.*` names and the user's configured native models/thinking. The bundled choices are defaults; users may change each role through `/hybrid-subagents models`. Do not supply per-run model/thinking overrides, edit settings to bypass the user's selection, or substitute another role/model after failure, except for the configured backup below. Omit `timeoutMs`/`maxRuntimeMs` unless the user asks for one, so each role's 4-hour deadline applies. Report missing models/authentication and direct the user to `/hybrid-subagents models`. Existing retained children keep their original selection; start a new child to use a changed setting.

If a `hybrid-subagents.*` child fails because its model is unavailable (rate limit, quota/usage limit, overload, authentication or model access) and the role is listed under "Configured backups", automatically launch one new child of the same role with `model` set to that exact backup and `options: { fast: false }`, without asking. Give it the original brief, the failed child's result, and its transcript path. Tell it to inspect the current workspace and continue without repeating completed steps or external actions (push, PR, publish, messages) that already happened. Retry each failure only once, never chain backups or use an unlisted model, and report the switch to the user.

## Delegate and integrate

Give each child a self-contained goal, scope/files/non-goals, relevant context, constraints, shared interfaces, and observable acceptance criteria. Reference large inputs by path instead of copying them. Children own their assignment, not orchestration of the whole task.

Parallelize independent work through pi-subagents' native launches/workflows. Give each shared editing area one integration owner; define interfaces before starting siblings. Avoid concurrent edits to the same file. Let a Worker run useful tests limited to its scope. Defer repository-wide builds, lint, formatting and integration tests until parallel edits have been combined; Main coordinates the necessary final verification. Avoid redundant validation.

Keep results concise: changes/findings, relevant paths, verification performed and remaining limitations. For review, read the verdict and findings; require concrete triggers, affected code paths and impact.

Use pi-subagents' own status, steering, retained sessions, resume and result delivery. Honor native eligibility errors. Do not create a daemon, orchestration state, checkpoints, findings ledger, report directory, forced acceptance loop, or another session protocol. Preserve Pi/OS permissions and repository instructions; Hybrid Subagents adds no tool permission policy.

## Act on review findings

Main decides which findings to fix. Neither `Verdict: incorrect` nor a P2/P3 label mandates a fix. Weigh each finding against the original request, acceptance criteria, actual impact, fix cost and regression risk. Prioritize P0/P1 and P2 defects that materially affect required behavior. Defer P3s, extreme edge cases and out-of-scope or cross-cutting redesigns when appropriate, and report what remains and why.

Give the Worker a focused brief listing accepted findings, exclusions or deferrals, and behavior to preserve. Do not forward the whole review as a task.

When reviewing, one review usually suffices. For small local fixes, Main can finish after inspecting the diff and running relevant tests. Request a focused re-review only for a specific reason, such as checking a major behavior change or a security or data integrity regression. Do not ignore unresolved material findings when reporting completion.
