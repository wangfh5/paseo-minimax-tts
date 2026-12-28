import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Settings live under the home directory, so point it at a temporary one before the plugin loads.
const home=mkdtempSync(join(tmpdir(),"minimax-archived-"));
process.env.HOME=process.env.USERPROFILE=home;
mkdirSync(join(home,".paseo-minimax-tts"));
writeFileSync(join(home,".paseo-minimax-tts","settings.json"),JSON.stringify({model:"m",voice:"v",region:"cn",auto:"synthesize",apiKey:"test"}));
test.after(()=>rmSync(home,{recursive:true,force:true}));
let turns=0;
// Finishes one turn against a fake daemon and reports the speech requests, logged errors and listed replies.
async function finishTurn(t:test.TestContext,append:()=>Promise<unknown>,refresh:()=>Promise<unknown>){
 const {default:contribute}=await import("../index.server");
 const errors:string[]=[];let requests=0;
 t.mock.method(console,"error",(...args:unknown[])=>{errors.push(args.map(String).join(" "));});
 t.mock.method(globalThis,"fetch",async()=>{requests++;return new Response(JSON.stringify({base_resp:{status_code:0},data:{audio:"00"}}));});
 const handlers=new Map<string,(input:unknown,context:unknown)=>any>();let hook:any;
 const dispose=contribute({handle:(contract:{name:string},handler:any)=>{handlers.set(contract.name,handler);},addHook:(_name:string,handler:any)=>{hook=handler;}} as any) as ()=>void;
 // A new text each time: the same one would come from the cache.
 const entries=[{turnId:"t",item:{type:"user_message",text:"hi"}},{turnId:"t",item:{type:"assistant_message",text:`hello ${++turns}`}}];
 const paseo={agents:{ref:()=>({timeline:{refetch:async()=>({entries}),append},refresh})}};
 await hook({agent:{id:"a",title:"A"},turnId:"t",outcome:{kind:"completed"}},{paseo});
 const {items}=handlers.get("replies.list")!({},{paseo});
 for(let i=0;i<200&&items.length&&(await handlers.get("speech.status")!({id:items[0].id},{paseo})).state==="working";i++)await new Promise(resolve=>setTimeout(resolve,5));
 await new Promise(resolve=>setTimeout(resolve,20));dispose();
 return {errors,requests,replies:items.length};
}
const refuse=async()=>{throw new Error("Unknown agent 'a'");};
test("a live chat gets its row and automatic speech",async t=>{
 assert.deepEqual(await finishTurn(t,async()=>({}),refuse),{errors:[],requests:1,replies:1});
});
test("an archived or deleted chat is skipped quietly, without paying for speech",async t=>{
 assert.deepEqual(await finishTurn(t,refuse,async()=>({agent:{archivedAt:"2026-12-26T00:00:00Z"}})),{errors:[],requests:0,replies:0});
 assert.deepEqual(await finishTurn(t,refuse,async()=>null),{errors:[],requests:0,replies:0});
});
test("any other row failure is still logged and does not block speech",async t=>{
 const expected={errors:["MiniMax timeline row failed Error: Unknown agent 'a'"],requests:1,replies:1};
 assert.deepEqual(await finishTurn(t,refuse,async()=>({agent:{archivedAt:null}})),expected);
 assert.deepEqual(await finishTurn(t,refuse,refuse),expected);
});
