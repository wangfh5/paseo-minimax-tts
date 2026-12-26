import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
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
  speechStatus,
  cancel,
  getCacheStats,
  clearCache,
  speechKind,
  type Mode,
} from "./shared/tts";
import { loadSettings, persistSettings, storageDir } from "./server/store";
import { audioCache } from "./server/cache";
import { turnReply } from "./server/final";
import { renderSpeech, speechParts } from "./server/minimax";
import { cleanFingerprint, cleanTextForSpeech, listMinimaxTextModels } from "./server/llm-clean";

type Settings = Awaited<ReturnType<typeof loadSettings>>;
type Speech = Awaited<ReturnType<typeof renderSpeech>>;
type Paseo = PluginHandlerContext["paseo"];

export default function contribute(server: PluginServerContext) {
  const replies: Array<{ id: string; agentId: string; title: string; text: string; createdAt: number; auto: Mode }> = [];
  // Keep LLM-cleaned text per (clean config, reply id) so TTS retries do not pay for LLM cleaning again.
  const cleanedTexts = new Map<string, string>();
  // Audio survives reloads and restarts; the key includes model, voice, and cleaning config so changes never replay stale audio.
  const cache = audioCache(join(storageDir, "audio"));
  const cacheKey = (settings: Settings, id: string) =>
    `${settings.model}\0${settings.voice}\0${cleanFingerprint(settings)}\0${id}`;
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
    for (const [key, job] of jobs) if (!id || key === id) job.controller.abort();
  };

  // One job per reply: manual Play, auto-synthesis and auto-play share the cached audio and the running job.
  // `wanted` lets automatic speech show as working while it waits to learn whether the chat still exists.
  const speak = (id: string, paseo: Paseo, wanted?: Promise<boolean>): Promise<Speech> => {
    const running = jobs.get(id);
    if (running) return running.done;
    const controller = new AbortController();
    const done = (async () => {
      if (wanted && !(await wanted)) throw new Error("This chat was archived or deleted");
      const settings = await loadSettings();
      const key = cacheKey(settings, id);
      const hit = await cache.get(key);
      if (hit) return { base64: hit, mimeType: "audio/mpeg" as const };
      const reply = replies.find((x) => x.id === id);
      if (!reply) throw new Error("Reply expired or unavailable; only live completed turns are collected");

      const cleanKey = `${cleanFingerprint(settings)}\0${id}`;
      let prepared = cleanedTexts.get(cleanKey);
      if (prepared === undefined) {
        prepared = await cleanTextForSpeech(reply.text, settings, paseo, controller.signal);
        cleanedTexts.set(cleanKey, prepared);
        while (cleanedTexts.size > 40) {
          const oldest = cleanedTexts.keys().next().value;
          if (oldest === undefined) break;
          cleanedTexts.delete(oldest);
        }
      }
      if (controller.signal.aborted) throw new Error("Synthesis canceled");

      const limit = cacheBytes(settings);
      const audio = await renderSpeech(prepared, settings, controller.signal, fetch, {
        get: (part) => cache.get(partKey(settings, part)),
        put: (part, base64) => cache.put(partKey(settings, part), base64, limit),
      });
      if (controller.signal.aborted) throw new Error("Synthesis canceled");
      await cache.put(key, audio.base64, limit);
      for (const part of speechParts(prepared)) await cache.remove(partKey(settings, part));
      return audio;
    })()
      .catch((error) => {
        throw controller.signal.aborted ? new Error("Synthesis canceled") : error;
      })
      .finally(() => {
        jobs.delete(id);
      });
    jobs.set(id, { done, controller });
    return done;
  };

  server.handle(getSettings, async () => {
    const { apiKey, chats, ...publicSettings } = await loadSettings();
    return { ...publicSettings, hasKey: !!apiKey };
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
  server.handle(synthesize, ({ id }, { paseo }) => speak(id, paseo));
  server.handle(speechStatus, async ({ id }) => ({
    state: (await cache.has(cacheKey(await loadSettings(), id)))
      ? ("ready" as const)
      : jobs.has(id)
        ? ("working" as const)
        : replies.some((x) => x.id === id)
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
    const id = randomUUID();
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
      void speak(id, paseo, wanted).catch(async (error) => {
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
