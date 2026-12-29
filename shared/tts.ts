import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
// Per reply: off = on demand only; synthesize = daemon renders it on arrival; play = also played on clients.
export const modeSchema = z.enum(["off","synthesize","play"]);
export type Mode = z.infer<typeof modeSchema>;
export const modeOptions = [{label:"Off",value:"off"},{label:"Synthesize",value:"synthesize"},{label:"Play",value:"play"}] as const;

export const cleanModeSchema = z.enum(["off","smart","always"]);
export type CleanMode = z.infer<typeof cleanModeSchema>;
export const cleanModeOptions = [{label:"Off",value:"off"},{label:"Smart",value:"smart"},{label:"Always",value:"always"}] as const;

export const cleanBackendSchema = z.enum(["minimax","paseo"]);
export type CleanBackend = z.infer<typeof cleanBackendSchema>;
export const cleanBackendOptions = [{label:"MiniMax",value:"minimax"},{label:"Paseo provider",value:"paseo"}] as const;

export const defaultCleanPrompt =
 "将下面这段回复改写为适合语音朗读的自然口语纯文本。保留原意、结论和语种，不要添加任何解释、前缀、引号或额外内容，不要调用任何工具。将 Markdown 格式、代码块、函数调用参数、长路径、URL 以及无意义的机器 ID 或哈希（如思源块 ID、UUID、commit hash）自然省略或概括为口语表达；保留关键版本号、名称和核心数据。";

export const chatsSchema = z.record(z.string(),modeSchema);
export const modesSchema = z.object({ auto:modeSchema, chats:chatsSchema });
export const settingsSchema = z.object({
 model:z.string().min(1).max(100),
 voice:z.string().min(1).max(200),
 region:z.enum(["cn","global"]),
 auto:modeSchema,
 cacheMb:z.number().int().min(1).max(100000).default(512),
 cleanMode:cleanModeSchema.default("off"),
 cleanBackend:cleanBackendSchema.default("minimax"),
 cleanMinimaxModel:z.string().max(120).default("MiniMax-M3.1-Flash"),
 cleanProvider:z.string().max(120).default(""),
 cleanModel:z.string().max(200).nullable().default(null),
 cleanThinking:z.string().max(120).nullable().default(null),
 cleanPrompt:z.string().max(4000).default(""),
});
export type PublicSettings = z.infer<typeof settingsSchema>;
export const defaults: PublicSettings = {
 model:"speech-2.8-hd",
 voice:"Chinese (Mandarin)_Warm_Girl",
 region:"cn",
 auto:"off",
 cacheMb:512,
 cleanMode:"off",
 cleanBackend:"minimax",
 cleanMinimaxModel:"MiniMax-M3.1-Flash",
 cleanProvider:"",
 cleanModel:null,
 cleanThinking:null,
 cleanPrompt:"",
};

export const providerItemSchema = z.object({ id:z.string(), label:z.string() });
export const providerModelSchema = z.object({
 id:z.string(),
 label:z.string(),
 isDefault:z.boolean(),
 legacy:z.boolean(),
 thinking:z.array(z.object({ id:z.string(), label:z.string() })),
 defaultThinking:z.string().nullable(),
});
export type ProviderModel = z.infer<typeof providerModelSchema>;

export const getSettings = defineRpc({ name:"settings.get", input:z.object({}), output:settingsSchema.extend({
 hasKey:z.boolean(),
 /** Tells other plugins that this version has `speech.speak-text`. */
 speaksText:z.literal(true),
}) });
export const saveSettings = defineRpc({name:"settings.save",input:settingsSchema.extend({apiKey:z.string().max(4096).optional(),clearKey:z.boolean().optional()}),output:z.object({ok:z.boolean()})});
export const listProviders = defineRpc({ name:"providers.list", input:z.object({}), output:z.array(providerItemSchema) });
export const listProviderModels = defineRpc({ name:"providers.models", input:z.object({ provider:z.string().min(1) }), output:z.array(providerModelSchema) });
export const listMinimaxModels = defineRpc({ name:"minimax.models", input:z.object({ region:z.enum(["cn","global"]).optional() }), output:z.object({ models:z.array(z.string()), error:z.string().nullable() }) });
export const cacheStatsSchema = z.object({ files:z.number(), bytes:z.number() });
export const getCacheStats = defineRpc({name:"cache.stats",input:z.object({}),output:cacheStatsSchema});
export const clearCache = defineRpc({name:"cache.clear",input:z.object({}),output:cacheStatsSchema});
export const getModes = defineRpc({name:"modes.get",input:z.object({}),output:modesSchema});
export const setChatMode = defineRpc({name:"modes.set-chat",input:z.object({agentId:z.string().min(1).max(200),mode:modeSchema}),output:modesSchema});
export const recordSchema=z.object({id:z.string(),agentId:z.string(),title:z.string(),text:z.string(),createdAt:z.number(),auto:modeSchema});
export const listReplies=defineRpc({name:"replies.list",input:z.object({}),output:z.object({items:z.array(recordSchema)})});
export const synthesize=defineRpc({name:"speech.synthesize",input:z.object({id:z.string()}),output:z.object({base64:z.string(),mimeType:z.literal("audio/mpeg")})});
/**
 * For other plugins: speech for any text. Paseo ends an RPC after 30 seconds and long speech takes longer, so `audio` is
 * null while the work goes on: call again with the same text until it is there. Calling again never starts or bills it twice.
 */
export const speakText=defineRpc({name:"speech.speak-text",input:z.object({text:z.string().trim().min(1).max(10_000)}),output:z.object({audio:synthesize.output.nullable()})});
export const speechStatus=defineRpc({name:"speech.status",input:z.object({id:z.string()}),output:z.object({state:z.enum(["idle","working","ready","expired"])})});
export const cancel=defineRpc({name:"speech.cancel",input:z.object({id:z.string().optional()}),output:z.object({ok:z.boolean()})});
export const speechKind="minimax-speech";
export const speechRow=z.object({replyId:z.string()});
