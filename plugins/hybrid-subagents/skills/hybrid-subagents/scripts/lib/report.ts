import { existsSync, statSync } from "node:fs";

export type ReportCheck = { status: "missing" } | { status: "ok" };

export function checkReport(file: string): ReportCheck {
  if (!existsSync(file) || statSync(file).size === 0) return { status: "missing" };
  return { status: "ok" };
}
