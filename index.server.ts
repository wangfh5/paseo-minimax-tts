import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  getSettings,
  saveSettings,
  listProviders,
  listProviderModels,
  listMinimaxModels,
  getModes,
  setChatMode,
  listReplies,
  synthesize,
  speakText,
  speechStatus,
  cancel,
  getCacheStats,
  clearCache,
  speechKind,
  type Mode,
} from "./shared/tts";
import { withLastingPaseo } from "./server/lasting-paseo";
import { loadSettings, persistSettings, storageDir } from "./server/store";
import { audioCache } from "./server/cache";
import { turnReply } from "./server/final";
import { renderSpeech, speechParts } from "./server/minimax";
import { cleanFingerprint, cleanTextForSpeech, listMinimaxTextModels } from "./server/llm-clean";

type Settings = Awaited<ReturnType<typeof loadSettings>>;
type Speech = Awaited<ReturnType<typeof renderSpeech>>;
type Paseo = PluginHandlerContext["paseo"];

/** How long `speech.speak-text` waits before it answers "still working": well under Paseo's 30 second limit for an RPC. */
const speakWaitMs = 20_000;

// Audio belongs to a reply's text, so a reply that another plugin has spoken too is synthesized and billed once. The
// row's own part keeps two replies with the same text apart in the player. Older IDs have no text part.
const textKey = (text: string) => createHash("sha256").update(text).digest("hex");
const audioKey = (replyId: string) => replyId.split(".")[1] ?? replyId;

export default function contribute(host: PluginServerContext) {
  const server = withLastingPaseo(host);
  const replies: Array<{ id: string; agentId: string; title: string; text: string; createdAt: number; auto: Mode }> = [];
  // Keep LLM-cleaned text per (clean config, audio key) so TTS retries do not pay for LLM cleaning again.
  const cleanedTexts = new Map<string, string>();
  // Audio survives reloads and restarts; the key includes model, voice, and cleaning config so changes never replay stale audio.
  const cache = audioCache(join(storageDir, "audio"));
  const cacheKey = (settings: Settings, audio: string) =>
    `${settings.model}\0${settings.voice}\0${cleanFingerprint(settings)}\0${audio}`;
  const partKey = ({ model, voice }: Settings, part: string) => `${model}\0${voice}\0part\0${part}`;
  const cacheBytes = ({ cacheMb }: Settings) => cacheMb * 1024 * 1024;
  const jobs = new Map<string, { done: Promise<Speech>; controller: AbortController }>();
  let saving: Promise<unknown> = Promise.resolve();
  const change = (edit: (old: Settings) => Settings) => {
    const run = saving
      .catch(() => {})
      .then(async () => {
        const next = edit(await loadSettings());
        await persistSettings(next);
        return next;
      });
    saving = run;
    return run;
  };
  const modes = ({ auto, chats }: Settings) => ({ auto, chats });
  const stop = (id?: string) => {
    for (const [key, job] of jobs) if (!id || key === audioKey(id)) job.controller.abort();
  };

  // One job per text: manual Play, auto-synthesis, auto-play and other plugins share the cached audio and the running job.
  // `text` is null when only the cache can still have the audio.
  // `wanted` lets automatic speech show as working while it waits to learn whether the chat still exists.
  const speak = (audio: string, text: string | null, paseo: Paseo, wanted?: Promise<boolean>): Promise<Speech> => {
    const running = jobs.get(audio);
    if (running) return running.done;
    const controller = new AbortController();
    const done = (async () => {
      if (wanted && !(await wanted)) throw new Error("This chat was archived or deleted");
      const settings = await loadSettings();
      const key = cacheKey(settings, audio);
      const hit = await cache.get(key);
      if (hit) return { base64: hit, mimeType: "audio/mpeg" as const };
      if (text === null) throw new Error("Reply expired or unavailable; only live completed turns are collected");

      const cleanKey = `${cleanFingerprint(settings)}\0${audio}`;
      let prepared = cleanedTexts.get(cleanKey);
      if (prepared === undefined) {
        prepared = await cleanTextForSpeech(text, settings, paseo, controller.signal);
        cleanedTexts.set(cleanKey, prepared);
        while (cleanedTexts.size > 40) {
          const oldest = cleanedTexts.keys().next().value;
          if (oldest === undefined) break;
          cleanedTexts.delete(oldest);
        }
      }
      if (controller.signal.aborted) throw new Error("Synthesis canceled");

      const limit = cacheBytes(settings);
      const speech = await renderSpeech(prepared, settings, controller.signal, fetch, {
        get: (part) => cache.get(partKey(settings, part)),
        put: (part, base64) => cache.put(partKey(settings, part), base64, limit),
      });
      if (controller.signal.aborted) throw new Error("Synthesis canceled");
      await cache.put(key, speech.base64, limit);
      for (const part of speechParts(prepared)) await cache.remove(partKey(settings, part));
      return speech;
    })()
      .catch((error) => {
        throw controller.signal.aborted ? new Error("Synthesis canceled") : error;
      })
      .finally(() => {
        jobs.delete(audio);
      });
    jobs.set(audio, { done, controller });
    return done;
  };

  server.handle(getSettings, async () => {
    const { apiKey, chats, ...publicSettings } = await loadSettings();
    return { ...publicSettings, hasKey: !!apiKey, speaksText: true as const };
  });
  server.handle(saveSettings, async (input) => {
    const { apiKey, clearKey, ...settings } = input;
    stop();
    const next = await change((old) => ({
      ...old,
      ...settings,
      apiKey: clearKey ? "" : apiKey?.trim() || old.apiKey,
    }));
    await cache.trim(cacheBytes(next));
    return { ok: true };
  });
  server.handle(listProviders, async (_input, { paseo }) => {
    const { entries } = await paseo.providers.snapshot();
    return entries
      .filter((e) => e.enabled !== false && (e.status === "ready" || e.status === "loading"))
      .map((e) => ({ id: e.provider, label: e.label ?? e.provider }));
  });
  server.handle(listProviderModels, async ({ provider }, { paseo }) => {
    const { models, error } = await paseo.providers.listModels(provider);
    if (!models?.length) throw new Error(error || `No ${provider} model on this host`);
    return models.map((m) => ({
      id: m.id,
      label: m.label ?? m.id,
      isDefault: !!m.isDefault,
      legacy: !!m.legacy,
      thinking: (m.thinkingOptions ?? []).map((t) => ({ id: t.id, label: t.label ?? t.id })),
      defaultThinking: m.defaultThinkingOptionId ?? m.thinkingOptions?.find((t) => t.isDefault)?.id ?? null,
    }));
  });
  server.handle(listMinimaxModels, async ({ region }) => {
    const settings = await loadSettings();
    return listMinimaxTextModels({ apiKey: settings.apiKey, region: region ?? settings.region });
  });
  server.handle(getCacheStats, () => cache.stats());
  server.handle(clearCache, () => cache.clear());
  server.handle(getModes, async () => modes(await loadSettings()));
  server.handle(setChatMode, async ({ agentId, mode }) =>
    modes(await change((old) => ({ ...old, chats: { ...old.chats, [agentId]: mode } }))),
  );
  server.handle(listReplies, () => ({ items: [...replies].reverse() }));
  server.handle(cancel, ({ id }) => {
    stop(id);
    return { ok: true };
  });
  const textOf = (id: string) => replies.find((x) => x.id === id)?.text ?? null;
  server.handle(synthesize, ({ id }, { paseo }) => speak(audioKey(id), textOf(id), paseo));
  server.handle(speakText, async ({ text }, { paseo }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), speakWaitMs)));
    const audio = await Promise.race([speak(textKey(text), text, paseo), later]).finally(() => clearTimeout(timer));
    return { audio };
  });
  server.handle(speechStatus, async ({ id }) => ({
    state: (await cache.has(cacheKey(await loadSettings(), audioKey(id))))
      ? ("ready" as const)
      : jobs.has(audioKey(id))
        ? ("working" as const)
        : textOf(id) !== null
          ? ("idle" as const)
          : ("expired" as const),
  }));

  // No history subscription or reconnect replay. Only live completed interactive turns.
  server.addHook("agent.turn.after", async (event, { paseo }) => {
    // Never synthesize replies from background helper agents (including our own cleaner).
    if (event.agent.background || event.agent.metadata?.["minimax-tts.cleaner"] === true) return;
    const agent = paseo.agents.ref(event.agent.id);
    const text = await turnReply(agent.timeline, event.outcome.kind, event.turnId);
    if (!text) return;
    const settings = await loadSettings().catch(() => null);
    const audio = textKey(text);
    const id = `${randomUUID()}.${audio}`;
    const auto: Mode = settings ? (settings.chats[event.agent.id] ?? settings.auto) : "off";
    replies.push({ id, agentId: event.agent.id, title: event.agent.title || event.agent.id, text, createdAt: Date.now(), auto });
    while (replies.length > 20) replies.shift();
    // The inline player row under the reply. Resolves to false when the chat is gone, true otherwise.
    const wanted = agent.timeline
      .append({ type: "plugin", id, kind: speechKind, version: 1, data: { replyId: id } })
      .then(
        () => true,
        async (error) => {
          // Scheduled runs are archived as soon as they finish, and Paseo refuses rows for archived agents.
          const gone = await agent.refresh().then((found) => !found || !!found.agent.archivedAt, () => false);
          if (!gone) console.error("MiniMax timeline row failed", error);
          return !gone;
        },
      );
    if (auto !== "off") {
      void speak(audio, text, paseo, wanted).catch(async (error) => {
        if (await wanted) console.error("MiniMax auto synthesis failed:", String(error));
      });
    }
    if (!(await wanted)) replies.splice(0, replies.length, ...replies.filter((x) => x.id !== id));
  });

  return () => {
    stop();
    replies.length = 0;
    cleanedTexts.clear();
  };
}
