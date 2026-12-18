import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { initialBrief, promptLine } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/brief.ts";
import { dialogStep } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/dialogs.ts";
import { formatNotices } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/notify.ts";
import { checkReport } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/report.ts";
import { hasControlChars } from "../plugins/hybrid-subagents/skills/hybrid-subagents/scripts/lib/util.ts";

const fixture = mkdtempSync(path.join(tmpdir(), "hybrid-subagents-plugin-report-"));
after(() => rmSync(fixture, { recursive: true, force: true }));

test("checkReport distinguishes missing and non-empty Markdown reports", () => {
  const md = path.join(fixture, "report.md");
  assert.equal(checkReport(md).status, "missing");
  writeFileSync(md, "");
  assert.equal(checkReport(md).status, "missing");
  writeFileSync(md, "Verdict: correct\nSummary: Looks good.\n\nFindings: none\n");
  assert.equal(checkReport(md).status, "ok");
});

test("briefs carry the role, task and Markdown report contract; prompts stay on one line", () => {
  const brief = initialBrief("reviewer-1", "reviewer", "Review HEAD~1..HEAD.", "/state/reviewer-1/report.md");
  assert.match(brief, /You are the Hybrid Subagents Reviewer/);
  assert.match(brief, /Review HEAD~1\.\.HEAD\./);
  assert.match(brief, /`\/state\/reviewer-1\/report\.md`/);
  assert.match(brief, /Verdict: correct \| incorrect/);
  assert.match(brief, /Findings:/);
  assert.match(brief, /Work without asking interactive questions/);
  assert.ok(!hasControlChars(promptLine("/s/brief.md", "/s/report.md")));
});

const CLAUDE_TRUST = `Do you trust the files in this folder?\n\n/repo\n\n❯ 1. Yes, proceed\n  2. No, exit\n\nEnter to confirm · Esc to cancel`;
const CLAUDE_BYPASS = `WARNING: Claude Code running in Bypass Permissions mode\n\n❯ 1. No, exit\n  2. Yes, I accept\n\nEnter to confirm · Esc to cancel`;
const CODEX_TRUST = `> You are in /repo\n\n  Do you trust the contents of this directory? Working with untrusted contents comes with higher risk.\n\n› 1. Yes, continue\n  2. No, quit\n\n  Press enter to continue`;
const CODEX_UPDATE = `  Update available · 0.164.0 -> 0.165.0\n\n  enter continue · esc skip`;
const COPILOT_TRUST = `Confirm folder trust\n\n❯ 1. Yes\n  2. Yes, and remember this folder for future sessions\n  3. No (Esc)`;

test("recognized startup dialogs are accepted one key at a time; unknown screens are not", () => {
  assert.deepEqual(dialogStep("claude", CLAUDE_TRUST), { id: "claude-trust-folder", keys: ["enter"] });
  assert.deepEqual(dialogStep("claude", CLAUDE_BYPASS), { id: "claude-bypass-permissions", keys: ["down"] });
  assert.deepEqual(dialogStep("claude", CLAUDE_BYPASS.replace("❯ 1. No", "  1. No").replace("  2. Yes", "❯ 2. Yes")), { id: "claude-bypass-permissions", keys: ["enter"] });
  // "> You are in" is a heading, not the selection.
  assert.deepEqual(dialogStep("codex", CODEX_TRUST), { id: "codex-trust-directory", keys: ["enter"] });
  assert.deepEqual(dialogStep("codex", CODEX_UPDATE), { id: "codex-update-picker", keys: ["esc"] });
  assert.deepEqual(dialogStep("copilot", COPILOT_TRUST), { id: "copilot-trust-folder", keys: ["down"] });
  assert.equal(dialogStep("claude", "Which database should I use?\n❯ 1. Postgres\n  2. SQLite"), undefined);
  assert.equal(dialogStep("codex", CLAUDE_TRUST), undefined, "dialogs are matched per runtime");
  assert.equal(dialogStep("opencode", "Ask anything…"), undefined, "no startup dialog is known for opencode");
});

test("notices are one line, list running specialists and are marked as not from the user", () => {
  const text = formatNotices([
    { kind: "completed", name: "worker-1", report: "/s/worker-1/report.md" },
    { kind: "needs_input", name: "designer-1", screen: "Pick a color\n❯ 1. Blue" },
    { kind: "no_report", name: "reviewer-1", report: "/s/reviewer-1/report.md" },
  ], ["scout-1"]);
  assert.ok(!hasControlChars(text));
  assert.match(text, /^\[hybrid-subagents\] Notice for Main, not from the user:/);
  assert.match(text, /worker-1 completed; report: \/s\/worker-1\/report\.md\./);
  assert.match(text, /designer-1 needs input in its pane: "Pick a color ❯ 1\. Blue"\./);
  assert.match(text, /reviewer-1 stopped without a report/);
  assert.match(text, /Still running: scout-1\.$/);
});
