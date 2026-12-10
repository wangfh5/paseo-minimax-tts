import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { needsLlmClean, prepareSpeechText, stripThinkTags } from "./clean";
import {
  cleanFingerprint,
  cleanTextForSpeech,
  cleanWithMinimax,
  cleanWithPaseoProvider,
  listMinimaxTextModels,
  type CleanSettings,
  type PaseoLike,
} from "./llm-clean";

const baseSettings: CleanSettings = {
  apiKey: "FAKE",
  region: "cn",
  cleanMode: "smart",
  cleanBackend: "minimax",
  cleanMinimaxModel: "MiniMax-M3.1-Flash",
  cleanProvider: "antigravity",
  cleanModel: "gemini-3.5-flash-lite",
  cleanThinking: null,
  cleanPrompt: "",
};

test("prepareSpeechText drops SiYuan machine IDs and think tags", () => {
  const raw = [
    "<think>internal reasoning</think>",
    "- `Research`（`20221101152752-y8r45r9`）",
    "- `Physics` (20210810155022-1kx6j1q)",
  ].join("\n");
  assert.equal(prepareSpeechText(raw), "Research\nPhysics");
  assert.equal(stripThinkTags("<think>abc</think>你好"), "你好");
  assert.equal(stripThinkTags("你好<think>unclosed"), "你好");
});

test("needsLlmClean detects technical replies and skips plain prose", () => {
  const siyuanReply = `刚现场调了两个只读工具做验收，一次过：
- \`system(action="version")\` -> \`3.9.0\`
- \`notebook(action="list")\` -> 正常列出你当前的 5 个笔记本：
  - \`Research\`（\`20221101152752-y8r45r9\`）
  - \`Physics\`（\`20210810155022-1kx6j1q\`）`;
  assert.equal(needsLlmClean(siyuanReply), true);
  assert.equal(needsLlmClean("```ts\nconst x = 1;\n```"), true);
  assert.equal(needsLlmClean("| A | B |\n|---|---|\n| 1 | 2 |"), true);
  assert.equal(needsLlmClean("The energy is $\\chi_\\mu = 1$."), true);
  assert.equal(needsLlmClean("Check 550e8400-e29b-41d4-a716-446655440000 now."), true);

  assert.equal(needsLlmClean("好的，已经帮你改好了，主要修了两个小问题：第一是缓存没清，第二是版本号没更新。"), false);
  assert.equal(needsLlmClean("没问题，明天早上 8 点准时发。"), false);
  assert.equal(needsLlmClean("Price is $10 to $20 for version 3.9.0."), false);
});

test("listMinimaxTextModels fetches and parses /v1/models", async () => {
  assert.deepEqual(await listMinimaxTextModels({ apiKey: "", region: "cn" }), {
    models: [],
    error: "Save a MiniMax API key first",
  });
  const req: typeof fetch = async (url, init) => {
    assert.equal(url, "https://api.minimaxi.com/v1/models");
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer FAKE");
    return new Response(JSON.stringify({ data: [{ id: "MiniMax-M4" }, { id: "MiniMax-M3.1-Flash" }] }));
  };
  assert.deepEqual(await listMinimaxTextModels({ apiKey: "FAKE", region: "cn" }, req), {
    models: ["MiniMax-M4", "MiniMax-M3.1-Flash"],
    error: null,
  });
});

test("cleanWithMinimax calls chat completions and strips think tags", async () => {
  let sentBody: { model?: string; messages?: Array<{ role: string; content: string }> } = {};
  const req: typeof fetch = async (url, init) => {
    assert.equal(url, "https://api.minimaxi.com/v1/chat/completions");
    sentBody = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "<think>plan</think>已列出你的 5 个思源笔记本。" } }],
      }),
    );
  };
  const out = await cleanWithMinimax(
    "`notebook(action=\"list\")` -> `Research (20221101152752-y8r45r9)`",
    { apiKey: "FAKE", region: "cn", model: "MiniMax-M3.1-Flash", prompt: "" },
    new AbortController().signal,
    req,
  );
  assert.equal(sentBody.model, "MiniMax-M3.1-Flash");
  assert.equal(sentBody.messages?.[0]?.role, "system");
  assert.equal(out, "已列出你的 5 个思源笔记本。");
});

test("cleanWithPaseoProvider creates a background autoArchive agent and cleans up temp cwd", async () => {
  let capturedOpts: Record<string, unknown> = {};
  let archived = false;
  const fakePaseo = {
    agents: {
      create: async (opts: Record<string, unknown>) => {
        capturedOpts = opts;
        return {
          waitForFinish: async () => ({
            status: "idle" as const,
            final: null,
            error: null,
            lastMessage: "<think>hmm</think>版本检查通过，当前版本 3.9.0。",
          }),
          archive: async () => {
            archived = true;
            return { archivedAt: new Date().toISOString() };
          },
        };
      },
    },
  } as unknown as PaseoLike;

  const out = await cleanWithPaseoProvider(
    'system(action="version") -> 3.9.0',
    { provider: "antigravity", model: "gemini-3.5-flash-lite", thinking: "low", prompt: "只输出口语" },
    fakePaseo,
    new AbortController().signal,
  );
  assert.equal(out, "版本检查通过，当前版本 3.9.0。");
  assert.equal(archived, true);
  assert.equal(capturedOpts.background, true);
  assert.equal(capturedOpts.autoArchive, true);
  assert.deepEqual(capturedOpts.metadata, { "minimax-tts.cleaner": true });
  assert.deepEqual(capturedOpts.config, {
    provider: "antigravity/gemini-3.5-flash-lite",
    systemPrompt: "只输出口语",
    thinkingOptionId: "low",
  });
  assert.equal(existsSync(String(capturedOpts.cwd)), false, "temp cwd is removed after run");
});

test("cleanTextForSpeech respects off/smart/always and falls back to rules on LLM failure", async () => {
  let calls = 0;
  const okFetch: typeof fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: "口语改写结果" } }] }));
  };

  // off: never calls LLM
  const offOut = await cleanTextForSpeech("`system(action=\"v\")`", { ...baseSettings, cleanMode: "off" }, null, new AbortController().signal, { request: okFetch });
  assert.equal(calls, 0);
  assert.equal(offOut, 'system(action="v")');

  // smart + plain prose: skips LLM
  const smartPlain = await cleanTextForSpeech("好的，已经帮你搞定了。", { ...baseSettings, cleanMode: "smart" }, null, new AbortController().signal, { request: okFetch });
  assert.equal(calls, 0);
  assert.equal(smartPlain, "好的，已经帮你搞定了。");

  // smart + complex text: calls LLM with raw text
  const smartComplex = await cleanTextForSpeech("Research (20221101152752-y8r45r9)", { ...baseSettings, cleanMode: "smart" }, null, new AbortController().signal, { request: okFetch });
  assert.equal(calls, 1);
  assert.equal(smartComplex, "口语改写结果");

  // always + plain prose: calls LLM
  const alwaysPlain = await cleanTextForSpeech("好的。", { ...baseSettings, cleanMode: "always" }, null, new AbortController().signal, { request: okFetch });
  assert.equal(calls, 2);
  assert.equal(alwaysPlain, "口语改写结果");

  // LLM error: gracefully falls back to enhanced rule cleaner
  let logged = false;
  const failFetch: typeof fetch = async () => new Response("", { status: 500 });
  const fallback = await cleanTextForSpeech("Research (20221101152752-y8r45r9)", { ...baseSettings, cleanMode: "always" }, null, new AbortController().signal, {
    request: failFetch,
    logError: () => {
      logged = true;
    },
  });
  assert.equal(logged, true);
  assert.equal(fallback, "Research");

  // Fingerprint changes when cleaning config changes
  assert.notEqual(
    cleanFingerprint({ ...baseSettings, cleanMode: "off" }),
    cleanFingerprint({ ...baseSettings, cleanMode: "smart" }),
  );
  assert.notEqual(
    cleanFingerprint({ ...baseSettings, cleanBackend: "minimax" }),
    cleanFingerprint({ ...baseSettings, cleanBackend: "paseo" }),
  );
});
