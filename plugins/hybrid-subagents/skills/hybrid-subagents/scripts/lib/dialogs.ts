import type { Runtime } from "./config.ts";

/**
 * Startup screens the user agreed to accept automatically. Matching is
 * best-effort text detection; anything unrecognized is reported to Main.
 */
interface Dialog {
  id: string;
  runtime: Runtime;
  detect: RegExp;
  /** The option to select. */
  accept?: RegExp;
  /** Keys to send when the selected option cannot be identified, if that is safe. */
  fallback?: string[];
  /** Keys that dismiss the screen directly. */
  keys?: string[];
}

const DIALOGS: Dialog[] = [
  { id: "claude-bypass-permissions", runtime: "claude", detect: /Bypass Permissions mode/i, accept: /Yes,?\s+I\s+accept/i },
  {
    id: "claude-trust-folder", runtime: "claude",
    detect: /trust\s+(the\s+files\s+in\s+)?this\s+folder|project\s+you\s+created\s+or\s+one\s+you\s+trust/i,
    accept: /Yes,?\s+(I\s+trust|proceed|continue)/i, fallback: ["enter"],
  },
  { id: "codex-update-picker", runtime: "codex", detect: /Update\s+available[\s\S]*esc\s+skip/i, keys: ["esc"] },
  { id: "codex-update", runtime: "codex", detect: /Update\s+available!/i, accept: /^Skip(?!\s+until)/i },
  {
    id: "codex-trust-directory", runtime: "codex",
    detect: /Do\s+you\s+trust\s+the\s+contents\s+of\s+this\s+directory\?|Trust\s+this\s+folder\?/i,
    accept: /Yes,?\s+continue|Trust\s+and\s+continue/i, fallback: ["enter"],
  },
  {
    id: "copilot-trust-folder", runtime: "copilot",
    detect: /trust\s+the\s+files\s+in\s+this\s+folder|folder\s+trust/i,
    accept: /Yes,?\s+and\s+remember/i, fallback: ["enter"],
  },
];

// `>` is left out: Codex starts its trust screen with "> You are in <dir>".
const SELECTED = /^\s*[❯›▶➤]\s*(?:\d+[.)]\s*)?(.*\S)/;
const OPTION = /^\s*(?:[❯›▶➤]\s*)?(?:\d+[.)]\s*)?(.*\S)/;

export type DialogStep = { id: string; keys: string[] };

/**
 * One key step toward accepting a recognized dialog, or undefined when the
 * screen is not a known startup dialog. Call again after each step.
 */
export function dialogStep(runtime: Runtime, screen: string): DialogStep | undefined {
  const dialog = DIALOGS.find((item) => item.runtime === runtime && item.detect.test(screen));
  if (!dialog) return undefined;
  if (dialog.keys) return { id: dialog.id, keys: dialog.keys };
  const lines = screen.split(/\r?\n/);
  const target = lines.findIndex((line) => dialog.accept!.test(OPTION.exec(line)?.[1] ?? ""));
  // A prompt marker elsewhere on screen is not the selection; take the one nearest the option.
  const selected = lines.map((line, index) => (SELECTED.test(line) ? index : -1)).filter((index) => index >= 0)
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] ?? -1;
  if (selected >= 0 && target >= 0) {
    if (selected === target) return { id: dialog.id, keys: ["enter"] };
    return { id: dialog.id, keys: [target > selected ? "down" : "up"] };
  }
  return dialog.fallback ? { id: dialog.id, keys: dialog.fallback } : undefined;
}

const READY_SCREENS: Record<Runtime, RegExp[]> = {
  codex: [/^\s*›\s/m, /(?:\?\s*for\s+shortcuts|Context\s+\d+%\s+left|Ask\s+Codex)/i],
  claude: [/^\s*❯/m, /(?:\?\s*for\s+shortcuts|bypass\s+permissions)/i],
  copilot: [/^\s*[❯›>]\s/m, /(?:\?\s*for\s+shortcuts|shift\+tab|copilot)/i],
  // opencode 2.5.1 emits OSC 7501 itself (live capture: state=idle:app=opencode at startup),
  // so herdr-core normally reports its state; this is the fallback for unreported sessions.
  // The home screen has "Ask anything", while a session prompt has no placeholder; both
  // show the prompt footer hints ("shift+tab agents  ctrl+p commands"). Busy screens add
  // "esc interrupt", and isReadyScreen checks BUSY_SCREENS first.
  opencode: [/(?:Ask anything|shift\+tab agents|ctrl\+p commands)/i],
};

const BUSY_SCREENS: Record<Runtime, RegExp> = {
  codex: /esc\s+to\s+interrupt|\bWorking\s*\(/i,
  claude: /esc\s+to\s+interrupt|ctrl\+c\s+to\s+interrupt/i,
  copilot: /esc\s+to\s+interrupt|ctrl\+c\s+to\s+cancel/i,
  // opencode 2.5.1 renders "esc interrupt" (then "esc again to interrupt") in the prompt footer
  // while a turn is running (verified live on 2.5.1 with "esc interrupt").
  opencode: /esc\s+(?:again\s+to\s+)?interrupt/i,
};

/** Best-effort check for CLIs that do not emit OSC 7501 status at startup/idle. */
export function isBusyScreen(runtime: Runtime, screen: string): boolean {
  return BUSY_SCREENS[runtime].test(screen);
}

export function isReadyScreen(runtime: Runtime, screen: string): boolean {
  if (!screen.trim() || dialogStep(runtime, screen) || isBusyScreen(runtime, screen)) return false;
  return READY_SCREENS[runtime].every((pattern) => pattern.test(screen));
}
