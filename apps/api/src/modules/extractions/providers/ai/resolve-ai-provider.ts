import { env } from "../../../../config";
import { resolveEffectiveOcrProvider } from "../../ocr/ocr-runtime-policy";
import { createMockAiProvider } from "./mock-ai";
import {
  createDisabledOpenAiProvider,
  createOpenAiCompatibleProvider,
} from "./openai-compatible";
import type { DocumentAIProvider } from "./types";

export function resolveConfiguredAiProvider(
  override?: DocumentAIProvider | null,
): DocumentAIProvider | null {
  if (override) {
    return override;
  }

  if (env.aiProvider === "mock_ai") {
    return createMockAiProvider();
  }

  if (!env.aiExtractionEnabled) {
    return createDisabledOpenAiProvider();
  }

  if (!env.aiApiKey) {
    return createDisabledOpenAiProvider();
  }

  return createOpenAiCompatibleProvider({
    apiKey: env.aiApiKey,
    baseUrl: env.aiApiBaseUrl,
    model: env.aiModel,
    timeoutMs: env.aiExtractionTimeoutMs,
  });
}

export function getAiSettingsPublic() {
  const effectiveOcr = resolveEffectiveOcrProvider();
  return {
    enabled: env.aiExtractionEnabled,
    provider: env.aiProvider,
    model: env.aiModel,
    apiKeyConfigured: Boolean(env.aiApiKey),
    maxPagesPerJob: env.aiMaxPagesPerJob,
    timeoutMs: env.aiExtractionTimeoutMs,
    maxAttempts: env.aiMaxAttempts,
    warning:
      "External AI processing may transmit commercial documents to the configured provider. Configure AI_API_KEY only on the backend and enable AI_EXTRACTION_ENABLED explicitly.",
    ocrProvider: effectiveOcr,
    ocrLanguage: env.ocrLanguage,
    ocrMaxPages: env.ocrMaxPages,
    browserOcrEnabled: env.ocrProvider !== "server",
  };
}
