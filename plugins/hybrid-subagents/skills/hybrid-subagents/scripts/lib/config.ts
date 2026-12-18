import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { EFFORTS, FAST_SUPPORTED, isRuntime } from "./runtimes.ts";
import { HyError, hasControlChars, readJson, writeJsonAtomic } from "./util.ts";

export const ROLE_NAMES = ["worker", "scout", "reviewer", "designer"] as const;
export type RoleName = typeof ROLE_NAMES[number];
export type Runtime = "claude" | "codex" | "copilot" | "opencode";
/** `effort: null` keeps the CLI's own default. */
export interface RoleConfig { runtime: Runtime; model: string; effort: string | null; fast: boolean; args: string[] }
export type T3OptionValue = string | boolean;
export interface T3RoleConfig {
  provider: string;
  driverKind?: string;
  model: string;
  options: Record<string, T3OptionValue>;
}
export type Scope = "user" | "project";
export type Source = "default" | Scope;
const FIELDS = ["runtime", "model", "effort", "fast", "args"] as const;
type Field = typeof FIELDS[number];
const T3_FIELDS = ["provider", "driverKind", "model", "options"] as const;
export type T3Field = typeof T3_FIELDS[number];

// The same roles, models and effort levels as the Pi package defaults.
export const DEFAULT_ROLES: Record<RoleName, RoleConfig> = {
  worker: { runtime: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", effort: "max", fast: false, args: [] },
  scout: { runtime: "opencode", model: "opencode-go/muse-ember-1.1", effort: "xhigh", fast: false, args: [] },
  reviewer: { runtime: "codex", model: "gpt-6.3-astra", effort: "high", fast: false, args: [] },
  designer: { runtime: "claude", model: "claude-opus-5-5", effort: "xhigh", fast: false, args: [] },
};

export const DEFAULT_T3_ROLES: Record<RoleName, T3RoleConfig> = {
  worker: { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", options: { variant: "max" } },
  scout: { provider: "opencode", model: "opencode-go/muse-ember-1.1", options: { variant: "xhigh" } },
  reviewer: { provider: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } },
  designer: { provider: "claudeAgent", model: "claude-opus-5-5", options: { effort: "xhigh" } },
};

export const PROJECT_CONFIG = path.join(".agents", "hybrid-subagents.json");

export function isRole(name: unknown): name is RoleName {
  return typeof name === "string" && (ROLE_NAMES as readonly string[]).includes(name);
}

export function userConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "hybrid-subagents", "config.json");
}

export function findProjectConfig(cwd: string): string | undefined {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    const file = path.join(dir, PROJECT_CONFIG);
    if (existsSync(file)) return file;
    if (path.dirname(dir) === dir) return undefined;
  }
}

function projectRoot(cwd: string): string {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(cwd);
  }
}

export function configPath(scope: Scope, cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return scope === "user" ? userConfigPath(env) : findProjectConfig(cwd) ?? path.join(projectRoot(cwd), PROJECT_CONFIG);
}

type RoleOverride = Partial<RoleConfig>;
type T3RoleOverride = Partial<Omit<T3RoleConfig, "driverKind">> & { driverKind?: string | null };
interface T3ConfigSection { roles?: Partial<Record<RoleName, T3RoleOverride>> }
interface ConfigFile {
  roles?: Partial<Record<RoleName, RoleOverride>>;
  t3?: T3ConfigSection;
  [key: string]: unknown;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isIdentifier = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= maxLength && !/\s/.test(value) && !hasControlChars(value);

function fieldErrors(field: Field, value: unknown): string | undefined {
  switch (field) {
    case "runtime": return isRuntime(value) ? undefined : "must be claude, codex, copilot or opencode";
    case "model":
      return isIdentifier(value, 200) ? undefined : "must be a non-empty model ID without spaces";
    case "effort": return value === null || (typeof value === "string" && /^[a-z]+$/.test(value)) ? undefined : "must be a level name or null";
    case "fast": return typeof value === "boolean" ? undefined : "must be true or false";
    case "args":
      return Array.isArray(value) && value.every((arg) => typeof arg === "string" && !hasControlChars(arg))
        ? undefined : "must be an array of strings without control characters";
  }
}

export function t3OptionsError(value: unknown): string | undefined {
  if (!isPlainObject(value)) return "must be a JSON object of string or boolean values";
  for (const [key, item] of Object.entries(value)) {
    if (!isIdentifier(key, 120)) return `has invalid option key "${key}"`;
    if (typeof item !== "boolean" && (typeof item !== "string" || hasControlChars(item))) {
      return `option "${key}" must be a string without control characters or a boolean`;
    }
  }
  return undefined;
}

function t3FieldErrors(field: T3Field, value: unknown): string | undefined {
  switch (field) {
    case "provider":
      return isIdentifier(value, 120) ? undefined : "must be a non-empty provider instance ID without spaces";
    case "driverKind":
      return value === undefined || value === null || isIdentifier(value, 120)
        ? undefined : "must be a non-empty driver kind without spaces, or null";
    case "model":
      return isIdentifier(value, 200) ? undefined : "must be a non-empty model ID without spaces";
    case "options":
      return t3OptionsError(value);
  }
}

function readConfigFile(file: string): ConfigFile {
  const data = readJson<ConfigFile>(file);
  if (data === undefined) return {};
  if (!isPlainObject(data)) throw new HyError("config_invalid", `${file}: expected a JSON object.`);
  if (data.roles !== undefined) {
    if (!isPlainObject(data.roles)) throw new HyError("config_invalid", `${file}: "roles" must be an object.`);
    for (const [name, role] of Object.entries(data.roles)) {
      if (!isRole(name)) throw new HyError("config_invalid", `${file}: unknown role "${name}". Roles: ${ROLE_NAMES.join(", ")}.`);
      if (!isPlainObject(role)) throw new HyError("config_invalid", `${file}: roles.${name} must be an object.`);
      for (const [field, value] of Object.entries(role)) {
        if (!(FIELDS as readonly string[]).includes(field)) throw new HyError("config_invalid", `${file}: roles.${name}.${field} is not a setting. Use ${FIELDS.join(", ")}.`);
        const error = fieldErrors(field as Field, value);
        if (error) throw new HyError("config_invalid", `${file}: roles.${name}.${field} ${error}.`);
      }
    }
  }
  if (data.t3 !== undefined) {
    if (!isPlainObject(data.t3)) throw new HyError("config_invalid", `${file}: "t3" must be an object.`);
    for (const key of Object.keys(data.t3)) {
      if (key !== "roles") throw new HyError("config_invalid", `${file}: t3.${key} is not a setting. Use roles.`);
    }
    if (data.t3.roles !== undefined) {
      if (!isPlainObject(data.t3.roles)) throw new HyError("config_invalid", `${file}: "t3.roles" must be an object.`);
      for (const [name, role] of Object.entries(data.t3.roles)) {
        if (!isRole(name)) throw new HyError("config_invalid", `${file}: unknown role "${name}" in t3.roles. Roles: ${ROLE_NAMES.join(", ")}.`);
        if (!isPlainObject(role)) throw new HyError("config_invalid", `${file}: t3.roles.${name} must be an object.`);
        for (const [field, value] of Object.entries(role)) {
          if (!(T3_FIELDS as readonly string[]).includes(field)) {
            throw new HyError("config_invalid", `${file}: t3.roles.${name}.${field} is not a setting. Use ${T3_FIELDS.join(", ")}.`);
          }
          const error = t3FieldErrors(field as T3Field, value);
          if (error) throw new HyError("config_invalid", `${file}: t3.roles.${name}.${field} ${error}.`);
        }
      }
    }
  }
  return data;
}

/** Errors that make a role unusable as a whole, such as an effort the runtime does not accept. */
export function roleErrors(name: RoleName, role: RoleConfig): string[] {
  const errors = FIELDS.flatMap((field) => {
    const error = fieldErrors(field, role[field]);
    return error ? [`${name}.${field} ${error}`] : [];
  });
  if (!errors.length && role.runtime === "opencode" && !/^[^/#]+\/[^#]+$/.test(role.model)) {
    errors.push(`${name}: opencode model must be provider/model (for example opencode-go/deepseek-v4.1-flash-fast).`);
  }
  if (!errors.length && role.effort !== null && !EFFORTS[role.runtime].includes(role.effort)) {
    errors.push(`${name}: ${role.runtime} does not accept effort "${role.effort}". Use one of ${EFFORTS[role.runtime].join(", ")} or default.`);
  }
  return errors;
}

export function t3RoleErrors(name: RoleName, role: T3RoleConfig): string[] {
  const errors = T3_FIELDS.flatMap((field) => {
    const error = t3FieldErrors(field, role[field]);
    return error ? [`t3.${name}.${field} ${error}`] : [];
  });
  if (!errors.length && (role.provider === "opencode" || role.driverKind === "opencode") && !role.model.includes("/")) {
    errors.push(`t3.${name}.model: OpenCode models use provider/model form (for example opencode-go/muse-ember-1.1). A model-only override on the default opencode provider needs an explicit provider (for example provider "codex" for gpt-6.1-sol).`);
  }
  return errors;
}

export interface EffectiveConfig {
  roles: Record<RoleName, RoleConfig>;
  sources: Record<RoleName, Record<Field, Source>>;
  files: { user: string; project?: string };
  errors: string[];
  warnings: string[];
}

/** Project settings override user settings, field by field, over the bundled defaults. */
export function loadConfig(cwd: string, env: NodeJS.ProcessEnv = process.env): EffectiveConfig {
  const files = { user: userConfigPath(env), project: findProjectConfig(cwd) };
  const layers: [Scope, ConfigFile][] = [["user", readConfigFile(files.user)]];
  if (files.project) layers.push(["project", readConfigFile(files.project)]);
  const roles = {} as Record<RoleName, RoleConfig>;
  const sources = {} as Record<RoleName, Record<Field, Source>>;
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const name of ROLE_NAMES) {
    const role = { ...DEFAULT_ROLES[name], args: [...DEFAULT_ROLES[name].args] };
    const from = Object.fromEntries(FIELDS.map((field) => [field, "default"])) as Record<Field, Source>;
    for (const [scope, file] of layers) {
      const override = file.roles?.[name] ?? {};
      for (const field of FIELDS) {
        if (Object.hasOwn(override, field)) { (role as Record<Field, unknown>)[field] = override[field]; from[field] = scope; }
      }
    }
    roles[name] = role;
    sources[name] = from;
    errors.push(...roleErrors(name, role));
    if (role.fast && !FAST_SUPPORTED[role.runtime]) warnings.push(`${name}: ${role.runtime} has no Fast mode; it starts without it.`);
  }
  return { roles, sources, files, errors, warnings };
}

export interface EffectiveT3Config {
  roles: Record<RoleName, T3RoleConfig>;
  sources: Record<RoleName, Record<T3Field, Source>>;
  files: { user: string; project?: string };
  errors: string[];
  warnings: string[];
}

/**
 * Loads T3 Code role assignments (`t3.roles`), merging project over user over defaults.
 * Switching `provider` without specifying `options` or `driverKind` in the same layer
 * clears the earlier provider's values so incompatible option keys are not carried over.
 */
export function loadT3Config(cwd: string, env: NodeJS.ProcessEnv = process.env): EffectiveT3Config {
  const files = { user: userConfigPath(env), project: findProjectConfig(cwd) };
  const layers: [Scope, ConfigFile][] = [["user", readConfigFile(files.user)]];
  if (files.project) layers.push(["project", readConfigFile(files.project)]);
  const roles = {} as Record<RoleName, T3RoleConfig>;
  const sources = {} as Record<RoleName, Record<T3Field, Source>>;
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const name of ROLE_NAMES) {
    const base = DEFAULT_T3_ROLES[name];
    const role: T3RoleConfig = {
      provider: base.provider,
      ...(base.driverKind ? { driverKind: base.driverKind } : {}),
      model: base.model,
      options: { ...base.options },
    };
    const from = Object.fromEntries(T3_FIELDS.map((field) => [field, "default"])) as Record<T3Field, Source>;
    for (const [scope, file] of layers) {
      const override = file.t3?.roles?.[name];
      if (!override) continue;
      if (Object.hasOwn(override, "provider") && override.provider !== undefined) {
        const changed = override.provider !== role.provider;
        role.provider = override.provider;
        from.provider = scope;
        if (changed) {
          if (!Object.hasOwn(override, "options")) { role.options = {}; from.options = scope; }
          if (!Object.hasOwn(override, "driverKind")) { delete role.driverKind; from.driverKind = scope; }
        }
      }
      if (Object.hasOwn(override, "driverKind")) {
        if (override.driverKind === null || override.driverKind === undefined) delete role.driverKind;
        else role.driverKind = override.driverKind;
        from.driverKind = scope;
      }
      if (Object.hasOwn(override, "model") && override.model !== undefined) {
        role.model = override.model;
        from.model = scope;
      }
      if (Object.hasOwn(override, "options") && override.options !== undefined) {
        role.options = { ...override.options };
        from.options = scope;
      }
    }
    roles[name] = role;
    sources[name] = from;
    errors.push(...t3RoleErrors(name, role));
  }
  return { roles, sources, files, errors, warnings };
}

export function saveRole(cwd: string, scope: Scope, name: RoleName, role: RoleConfig, env: NodeJS.ProcessEnv = process.env): string {
  const errors = roleErrors(name, role);
  if (errors.length) throw new HyError("config_invalid", errors.join(" "));
  const file = configPath(scope, cwd, env);
  const data = readConfigFile(file);
  data.roles = { ...data.roles, [name]: { runtime: role.runtime, model: role.model, effort: role.effort, fast: role.fast, args: role.args } };
  writeJsonAtomic(file, data);
  return file;
}

export function resetRoles(cwd: string, scope: Scope, names: readonly RoleName[], env: NodeJS.ProcessEnv = process.env): string {
  let file = "";
  for (const name of names) file = saveRole(cwd, scope, name, DEFAULT_ROLES[name], env);
  return file;
}

export function saveT3Role(cwd: string, scope: Scope, name: RoleName, role: T3RoleConfig, env: NodeJS.ProcessEnv = process.env): string {
  const errors = t3RoleErrors(name, role);
  if (errors.length) throw new HyError("config_invalid", errors.join(" "));
  const file = configPath(scope, cwd, env);
  const data = readConfigFile(file);
  const entry: T3RoleConfig = {
    provider: role.provider,
    ...(role.driverKind ? { driverKind: role.driverKind } : {}),
    model: role.model,
    options: { ...role.options },
  };
  data.t3 = { ...data.t3, roles: { ...data.t3?.roles, [name]: entry } };
  writeJsonAtomic(file, data);
  return file;
}

export function resetT3Roles(cwd: string, scope: Scope, names: readonly RoleName[], env: NodeJS.ProcessEnv = process.env): string {
  let file = "";
  for (const name of names) file = saveT3Role(cwd, scope, name, DEFAULT_T3_ROLES[name], env);
  return file;
}
