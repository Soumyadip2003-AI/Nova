import "server-only";

import { anthropic, gemini, openai } from "@inngest/agent-kit";
import { agentParameters, getModelInfo, type ModelProvider } from "@/lib/models";
import { SITE } from "@/lib/site";

export type ConfiguredProviders = Record<ModelProvider, boolean>;

/** Reports which AI model providers have an API key configured on the server. */
export function configuredProviders(): ConfiguredProviders {
  return {
    openai: !!process.env.OPENAI_API_KEY,
    anthropic: !!process.env.ANTHROPIC_API_KEY,
    google: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY),
  };
}

/** True when `modelId` belongs to a known model whose provider has an API key configured. */
export function isProviderConfigured(modelId: string): boolean {
  const info = getModelInfo(modelId);
  if (!info) return false;
  return configuredProviders()[info.provider];
}

/** Builds the `@inngest/agent-kit` model adapter for the given model ID. */
export function buildAgentModel(modelId: string, effort?: string) {
  const provider = getModelInfo(modelId)?.provider ?? "openai";

  if (provider === "anthropic") {
    return anthropic({
      model: modelId,
      apiKey: process.env.ANTHROPIC_API_KEY,
      defaultParameters: { max_tokens: 16000 },
    });
  }

  if (provider === "google") {
    return gemini({
      model: modelId,
      apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    });
  }

  return openai({
    model: modelId,
    // Through Nova's pass-through so OpenAI's error text is logged.
    baseUrl: `${SITE.url}/api/ai/openai/`,
    // Reasoning-era models (o1, GPT-5 and later) reject a custom temperature.
    // Per-model parameters: GPT-5/6 need reasoning_effort "none" to use tools.
    defaultParameters: agentParameters(modelId, effort),
  });
}
