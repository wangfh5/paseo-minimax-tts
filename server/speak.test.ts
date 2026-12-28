import test,{mock} from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// The whole server side against a fake daemon and a fake MiniMax, in a home folder of its own.
const home=mkdtempSync(join(tmpdir(),"minimax-speak-"));
process.env.HOME=process.env.USERPROFILE=home;
const handlers=new Map<string,(input:any,context:any)=>any>();
let turnAfter:(event:any,context:any)=>Promise<void>=async()=>{};
let cleanup=()=>{},save:(change:object)=>Promise<void>;
test.before(async()=>{
 const {default:contribute}=await import("../index.server");
 const {persistSettings}=await import("./store");
 const {defaults}=await import("../shared/tts");
 cleanup=contribute({handle:(rpc:{name:string},fn:any)=>handlers.set(rpc.name,fn),addHook:(_name:string,fn:any)=>{turnAfter=fn;}} as any) as ()=>void;
 save=change=>persistSettings({...defaults,apiKey:"k",chats:{},...change});
});
const timeline={
 text:"",rows:[] as any[],
 refetch:async()=>({entries:[{turnId:"t",item:{type:"user_message",text:"q"}},{turnId:"t",item:{type:"assistant_message",text:timeline.text}}]}),
 append:async(row:any)=>{timeline.rows.push(row);},
};
const paseo={agents:{ref:()=>({timeline,refresh:async()=>null})}};
const call=(name:string,input:object={})=>handlers.get(name)!(input,{paseo});
const reply=async(text:string)=>{timeline.text=text;await turnAfter({agent:{id:"a",title:"A"},turnId:"t",outcome:{kind:"completed"}},{paseo});return timeline.rows.at(-1).data.replyId as string;};
let requests:string[]=[],gate:Promise<void>|null=null,status=200;
globalThis.fetch=(async(_url:string,init:any)=>{
 requests.push(JSON.parse(init.body).text);await gate;
 return new Response(JSON.stringify({base_resp:{status_code:0},data:{audio:Buffer.from(`audio of ${requests.at(-1)}`).toString("hex")}}),{status});
}) as typeof fetch;
const spoken=(audio:{base64:string}|null)=>Buffer.from(audio!.base64,"base64").toString();
test.after(()=>{cleanup();rmSync(home,{recursive:true,force:true});});
test.beforeEach(()=>{requests=[];gate=null;status=200;});

test("other plugins see whether speech is ready, never the key",async()=>{
 await save({apiKey:""});
 const {hasKey,speaksText}=await call("settings.get");assert.deepEqual([hasKey,speaksText],[false,true]);
 await assert.rejects(call("speech.speak-text",{text:"No key"}),/API key/);
 await save({apiKey:"secret-key"});
 const settings=await call("settings.get");assert.equal(settings.hasKey,true);assert.ok(!JSON.stringify(settings).includes("secret-key"));
});
test("any text is cleaned, spoken once and then served from the cache",async()=>{
 await save({});
 const {audio}=await call("speech.speak-text",{text:"**Hello** there"});
 assert.equal(audio.mimeType,"audio/mpeg");assert.equal(spoken(audio),"audio of Hello there");
 await call("speech.speak-text",{text:"**Hello** there"});assert.deepEqual(requests,["Hello there"]);
});
test("long work answers null in time; calling again joins it",async()=>{
 await save({});let open=()=>{};gate=new Promise(resolve=>{open=resolve;});
 mock.timers.enable({apis:["setTimeout"]});
 const first=call("speech.speak-text",{text:"Slow one"});mock.timers.tick(20_000);
 assert.deepEqual(await first,{audio:null});mock.timers.reset();
 const second=call("speech.speak-text",{text:"Slow one"});
 while(!requests.length)await new Promise(resolve=>setImmediate(resolve));
 open();assert.equal(spoken((await second).audio),"audio of Slow one");assert.equal(requests.length,1);
});
test("a reply that is synthesized automatically and spoken by another plugin is billed once",async()=>{
 await save({auto:"synthesize"});
 const [id,{audio}]=await Promise.all([reply("Both want this"),call("speech.speak-text",{text:"Both want this"})]);
 assert.equal(spoken(audio),"audio of Both want this");
 assert.equal(spoken(await call("speech.synthesize",{id})),"audio of Both want this");
 assert.deepEqual(requests,["Both want this"]);
 assert.equal((await call("speech.status",{id})).state,"ready");
});
test("two replies with the same text stay two rows in the player",async()=>{
 await save({});const [a,b]=[await reply("Done."),await reply("Done.")];
 assert.notEqual(a,b);assert.equal((await call("speech.status",{id:a})).state,"idle");
 assert.equal((await call("speech.status",{id:"0b0c-made-before-this-version"})).state,"expired");
});
test("a failure reaches the caller, and the next call tries again",async()=>{
 await save({});status=500;await assert.rejects(call("speech.speak-text",{text:"Flaky"}),/HTTP 500/);
 status=200;assert.equal(spoken((await call("speech.speak-text",{text:"Flaky"})).audio),"audio of Flaky");
});
