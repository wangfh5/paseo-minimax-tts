import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultCleanPrompt, type CleanBackend, type CleanMode } from "../shared/tts";
import { needsLlmClean, prepareSpeechText, stripThinkTags } from "./clean";

export type PaseoLike = Pick<PluginHandlerContext["paseo"], "agents">;

export interface CleanSettings {
  apiKey: string;
  region: "cn" | "global";
  cleanMode: CleanMode;
  cleanBackend: CleanBackend;
  cleanMinimaxModel: string;
  cleanProvider: string;
  cleanModel: string | null;
  cleanThinking: string | null;
  cleanPrompt: string;
}

const MINIMAX_CLEAN_TIMEOUT_MS = 25_000;
const PASEO_CLEAN_TIMEOUT_MS = 35_000;
const MODELS_TIMEOUT_MS = 15_000;

function minimaxHost(region: "cn" | "global"): string {
  return region === "global" ? "https://api.minimax.io" : "https://api.minimaxi.com";
}

function effectivePrompt(custom: string): string {
  const trimmed = custom.trim();
  return trimmed || defaultCleanPrompt;
}

export async function listMinimaxTextModels(
  settings: { apiKey: string; region: "cn" | "global" },
  request: typeof fetch = fetch,
): Promise<{ models: string[]; error: string | null }> {
  if (!settings.apiKey) return { models: [], error: "Save a MiniMax API key first" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);
  try {
    const response = await request(`${minimaxHost(settings.region)}/v1/models`, {
      method: "GET",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${settings.apiKey}` },
    });
    if (!response.ok) return { models: [], error: `MiniMax models HTTP ${response.status}` };
    const body = (await response.json()) as { data?: Array<{ id?: unknown }> };
    const models = (body.data ?? [])
      .map((item) => (typeof item?.id === "string" ? item.id.trim() : ""))
      .filter(Boolean);
    return { models, error: models.length ? null : "No text models returned by MiniMax" };
  } catch (error) {
    const message = controller.signal.aborted
      ? "Timed out fetching MiniMax models"
      : error instanceof Error
        ? error.message
        : String(error);
    return { models: [], error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function cleanWithMinimax(
  text: string,
  config: { apiKey: string; region: "cn" | "global"; model: string; prompt: string },
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!config.apiKey) throw new Error("MiniMax API key is not configured");
  const limited = new AbortController();
  const stop = () => limited.abort();
  const timer = setTimeout(stop, MINIMAX_CLEAN_TIMEOUT_MS);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const response = await request(`${minimaxHost(config.region)}/v1/chat/completions`, {
      method: "POST",
      signal: limited.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model.trim() || "MiniMax-M3.1-Flash",
        temperature: 0.2,
        messages: [
          { role: "system", content: effectivePrompt(config.prompt) },
          { role: "user", content: text },
        ],
      }),
    });
    if (!response.ok) throw new Error(`MiniMax clean HTTP ${response.status}`);
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      base_resp?: { status_code?: number; status_msg?: string };
    };
    if (body.base_resp?.status_code && body.base_resp.status_code !== 0) {
      throw new Error(`MiniMax clean error ${body.base_resp.status_code}: ${body.base_resp.status_msg ?? ""}`.trim());
    }
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("MiniMax clean returned empty content");
    const cleaned = stripThinkTags(content);
    if (!cleaned) throw new Error("MiniMax clean returned blank text");
    return cleaned;
  } catch (error) {
    if (signal.aborted) throw new Error("Synthesis canceled");
    if (limited.signal.aborted) throw new Error("MiniMax clean timed out");
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

export async function cleanWithPaseoProvider(
  text: string,
  config: { provider: string; model: string | null; thinking: string | null; prompt: string },
  paseo: PaseoLike,
  signal: AbortSignal,
): Promise<string> {
  const provider = config.provider.trim();
  if (!provider) throw new Error("No Paseo provider selected for speech cleaning");
  if (signal.aborted) throw new Error("Synthesis canceled");

  const cwd = await mkdtemp(join(tmpdir(), "paseo-minimax-clean-"));
  let handle: Awaited<ReturnType<PaseoLike["agents"]["create"]>> | null = null;
  const onAbort = () => {
    void handle?.archive().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    const providerSpec = config.model ? `${provider}/${config.model}` : provider;
    handle = await paseo.agents.create({
      background: true,
      autoArchive: true,
      cwd,
      title: "MiniMax speech cleaner",
      metadata: { "minimax-tts.cleaner": true },
      config: {
        provider: providerSpec,
        systemPrompt: effectivePrompt(config.prompt),
        ...(config.thinking ? { thinkingOptionId: config.thinking } : {}),
      },
      prompt: text,
    });
    if (signal.aborted) throw new Error("Synthesis canceled");
    const result = await handle.waitForFinish(PASEO_CLEAN_TIMEOUT_MS);
    if (signal.aborted) throw new Error("Synthesis canceled");
    if (result.status !== "idle") {
      throw new Error(result.error || `Paseo cleaner ended with status ${result.status}`);
    }
    const cleaned = stripThinkTags(result.lastMessage ?? "");
    if (!cleaned) throw new Error("Paseo cleaner returned empty text");
    return cleaned;
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (handle) await handle.archive().catch(() => {});
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export function cleanFingerprint(settings: CleanSettings): string {
  if (settings.cleanMode === "off") return "off";
  if (settings.cleanBackend === "minimax") {
    return `${settings.cleanMode}:minimax:${settings.region}:${settings.cleanMinimaxModel}:${settings.cleanPrompt}`;
  }
  return `${settings.cleanMode}:paseo:${settings.cleanProvider}:${settings.cleanModel ?? ""}:${settings.cleanThinking ?? ""}:${settings.cleanPrompt}`;
}

export async function cleanTextForSpeech(
  rawText: string,
  settings: CleanSettings,
  paseo: PaseoLike | null,
  signal: AbortSignal,
  deps?: {
    request?: typeof fetch;
    logError?: (message: string, error: unknown) => void;
  },
): Promise<string> {
  if (signal.aborted) throw new Error("Synthesis canceled");
  const shouldUseLlm =
    settings.cleanMode === "always" ||
    (settings.cleanMode === "smart" && needsLlmClean(rawText));

  if (!shouldUseLlm) return prepareSpeechText(rawText);

  try {
    const llmText =
      settings.cleanBackend === "minimax"
        ? await cleanWithMinimax(
            rawText,
            {
              apiKey: settings.apiKey,
              region: settings.region,
              model: settings.cleanMinimaxModel,
              prompt: settings.cleanPrompt,
            },
            signal,
            deps?.request ?? fetch,
          )
        : paseo
          ? await cleanWithPaseoProvider(
              rawText,
              {
                provider: settings.cleanProvider,
                model: settings.cleanModel,
                thinking: settings.cleanThinking,
                prompt: settings.cleanPrompt,
              },
              paseo,
              signal,
            )
          : (() => {
              throw new Error("Paseo client unavailable for provider cleaning");
            })();
    // Final rule pass strips any stray markdown emphasis or blank lines the LLM left behind.
    const final = prepareSpeechText(llmText);
    return final || prepareSpeechText(rawText);
  } catch (error) {
    if (signal.aborted) throw new Error("Synthesis canceled");
    const logError = deps?.logError ?? ((msg, err) => console.error(msg, String(err)));
    logError("MiniMax LLM clean failed, falling back to rule cleaner:", error);
    return prepareSpeechText(rawText);
  }
}
