import type { Api, Model } from "@earendil-works/pi-ai";
import { getModels } from "@earendil-works/pi-ai/compat";
import { ROLES } from "../../src/models.ts";

/**
 * Live entries from ~/.pi/agent/models-store.json for the two opencode-go
 * models. Pi 1.10.0's static catalog does not include them, so offline tests
 * provide realistic copies through models.json and the mock registry.
 */
export const OPENCODE_GO_MODELS: Model<Api>[] = [
  {
    id: "deepseek-v4.1-flash-fast",
    name: "DeepSeek V4.1 Flash 1214 Fast",
    api: "openai-completions",
    provider: "opencode-go",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 },
    contextWindow: 1000000,
    maxTokens: 384000,
    compat: {
      supportsStore: false,
      supportsStrictMode: true,
      maxTokensField: "max_tokens",
      requiresReasoningContentOnAssistantMessages: true,
      thinkingFormat: "deepseek",
    },
    thinkingLevelMap: { minimal: null, low: null, medium: null, high: "high", max: "max" },
    inputLimits: { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } },
    type: "chat",
  },
  {
    id: "muse-ember-1.1",
    name: "Muse Ember 1.1",
    api: "openai-responses",
    provider: "opencode-go",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0.07, output: 0.35, cacheRead: 0.002, cacheWrite: 0 },
    contextWindow: 1048576,
    maxTokens: 270000,
    compat: { sessionAffinityFormat: "openai-nosession" },
    thinkingLevelMap: { off: null, minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
    inputLimits: { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } },
    type: "chat",
  },
];

/** models.json written to the isolated Pi agent directory by runtime tests. */
export const MODELS_JSON = {
  providers: {
    "opencode-go": {
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      api: "openai-completions",
      apiKey: "offline-fixture",
      models: OPENCODE_GO_MODELS,
    },
  },
};

/** Resolve one default role model from the static catalog, falling back to the opencode-go fixture. */
export function roleModel(provider: string, id: string): Model<Api> {
  const builtin = getModels(provider as Parameters<typeof getModels>[0]).find((model) => model.id === id);
  if (builtin) return builtin as Model<Api>;
  const fixture = OPENCODE_GO_MODELS.find((model) => model.provider === provider && model.id === id);
  if (fixture) return fixture;
  throw new Error(`No catalog entry or fixture for ${provider}/${id}`);
}

export function defaultRoleModels(): Model<Api>[] {
  return Object.values(ROLES).map(({ provider, id }) => roleModel(provider, id));
}
