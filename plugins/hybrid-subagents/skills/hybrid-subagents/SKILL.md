---
name: hybrid-subagents
description: Delegate investigation, implementation, UI/UX design and independent bug review to role-based, multi-provider Hybrid Subagents specialists (worker, scout, reviewer, designer) in T3 Code via delegate_task or in herdr/herdr-core panes. Use for non-trivial coding tasks when delegation helps, and whenever a [hybrid-subagents] notice arrives.
---

# Hybrid Subagents delegation policy

Act as Main. Own the user conversation, planning, delegation, integration, and final decisions. Installing Hybrid Subagents authorizes useful delegation for the user's task; obey any more specific user restrictions. To save Main's context, delegate investigation, implementation, log analysis and web research by default, and keep planning, decisions, integration and the user conversation in Main. Do small tasks directly when briefing a child would take longer than doing them.

## Choose backend

- **Never delegate when you are a specialist/subagent yourself** (inside a T3 Code child thread or when `HYBRID_SUBAGENTS_ROLE` is set). Do the work directly.
- **T3 Code**: if T3 Code orchestration tools (`delegate_task` and `orchestrator_capabilities`, or the `T3_ACP_MCP_NODE` fallback) are available, read and follow [references/t3-code.md](references/t3-code.md) in this skill's directory.
- **herdr / herdr-core (`hc`)**: otherwise, if `HERDR_ENV=1` or both `HC_TERMINAL_ID` and `HC_TERMINAL_SOCKET` are set, read and follow [references/herdr.md](references/herdr.md) in this skill's directory.
- **Outside both**: work directly and do not mention this skill unless the user asks.

## Select a specialist

- `worker`: implementation, fixes, refactoring and relevant local investigation.
- `scout`: read-only exploration when the relevant files are unknown, log analysis and web research. Use Scout for these cases.
- `reviewer`: independent detection of actionable, patch-introduced bugs. Review and re-review are entirely Main's decision.
- `designer`: UI/UX decisions that need visual judgment: design directions, mocks and visual specs, small visual-only changes, and checking rendered screens against a design.

Choose the most specific specialist. Prefer one agent to investigate and implement a change; do not require a Scout handoff for work a Worker can investigate while editing. Do not introduce a separate Planner or mandatory review pipeline.

The Designer usually runs the most expensive model, so keep its tasks to visual judgment. For new screens, redesigns and new platforms, have it first settle a mock or visual spec covering the states, sizes and interactions the implementer needs, and have the user approve it before implementation. Give the Worker implementation against an approved design or the existing design system, plus the non-visual parts of UI tasks: state, data and logic, app and build configuration, test and screenshot harnesses, CI, commits, pushes and PRs, and behavioral review findings. The Worker reports visual decisions the design leaves open instead of guessing. Skip the mock for small changes within the existing design system. When fidelity matters, have the Worker capture screenshots (recordings for motion) beside the design under matching conditions, and ask the Designer to compare them without building or using git; about two rounds usually suffice. When the visual artifact is itself the deliverable, such as a video, landing page or prototype, keep the Designer on it end to end and give only non-visual support to the Worker.

Respect the user's configured provider/CLI, model and options for each role; never override them per run or silently substitute another role, model or tool after a failure. Report configuration, availability or authentication problems and direct the user to the `hybrid-subagents-models` skill.

## Delegate and integrate

Give each child a self-contained goal, scope/files/non-goals, relevant context, constraints, shared interfaces, and observable acceptance criteria. Reference large inputs by path. Children never see your conversation and own only their assignment, not orchestration of the whole task.

Parallelize independent work by starting several specialists. Give each shared editing area one integration owner; define interfaces before starting siblings. Avoid concurrent edits to the same file. Let a Worker or Designer run useful tests limited to its scope. Defer repository-wide builds, lint, formatting and integration tests until parallel edits have been combined; Main coordinates the necessary final verification. Avoid redundant validation.

For review, name the base revision and intended diff. Read the lightweight Markdown review (`Verdict`, `Summary`, `Findings`) and require concrete triggers, affected code paths and impact.

Do not create another orchestration state, checkpoint files, findings ledger or forced acceptance loop. Preserve repository instructions.

## Act on review findings

Main decides which findings to fix. Neither `Verdict: incorrect` nor a P2/P3 label mandates a fix. Weigh each finding against the original request, acceptance criteria, actual impact, fix cost and regression risk. Prioritize P0/P1 and P2 defects that materially affect required behavior. Defer P3s, extreme edge cases and out-of-scope or cross-cutting redesigns when appropriate, and report what remains and why.

Give the Worker a focused brief listing accepted findings, exclusions or deferrals, and behavior to preserve. Do not forward the whole review as a task.

When reviewing, one review usually suffices. For small local fixes, Main can finish after inspecting the diff and running relevant tests. Request a focused re-review only for a specific reason, such as checking a major behavior change or a security or data integrity regression. Do not ignore unresolved material findings when reporting completion.
