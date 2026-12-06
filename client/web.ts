import { Platform } from "react-native";
interface AudioFile {currentTime:number;duration:number;paused:boolean;ended:boolean;src:string;play():Promise<void>;pause():void;load():void;ontimeupdate:(()=>void)|null;onloadedmetadata:(()=>void)|null;onended:(()=>void)|null;onerror:(()=>void)|null;}
declare const Audio: new (src:string)=>AudioFile;
type NativePlay=(source:{base64:string;mimeType:string})=>Promise<void>;
let audio:AudioFile|undefined,native:NativePlay|undefined,generation=0;
const listeners=new Set<()=>void>();
let state={id:"",agentId:"",position:0,duration:0,playing:false,ended:false,error:""};
function notify(){for(const fn of listeners)fn();}
const web=()=>Platform.OS==="web";
export function subscribe(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn);};}
export function snapshot(){return state;}
// iOS and Android play through Paseo's client.playAudio, set from the client entry.
export function setNativePlayer(fn:NativePlay|undefined){native=fn;}
export function supported(){return web()||!!native;}
// Only browser audio can pause, seek, stop and report its position; playAudio just plays to the end.
export function controllable(){return web();}
export function dispose(){generation++;if(audio){audio.ontimeupdate=audio.onloadedmetadata=audio.onended=audio.onerror=null;audio.pause();audio.src="";audio.load();audio=undefined;}state={id:"",agentId:"",position:0,duration:0,playing:false,ended:false,error:""};notify();}
// Native playback returns once started; the state stays playing until playAudio settles, unless newer audio replaced it.
function playNative(play:NativePlay,base64:string,id:string,agentId:string){
 dispose();const mine=generation;state={...state,id,agentId,playing:true};notify();
 const finish=(error:string)=>{if(mine!==generation)return;state={...state,playing:false,ended:true,error};notify();};
 play({base64,mimeType:"audio/mpeg"}).then(()=>finish(""),()=>finish("Playback failed"));
}
export async function play(base64:string,id="",agentId=""){
 if(!web()){if(!native)throw new Error("Playback is not available on this client");playNative(native,base64,id,agentId);return;}
 dispose();state={...state,id,agentId};audio=new Audio(`data:audio/mpeg;base64,${base64}`);const current=audio;
 const update=()=>{state={...state,position:current.currentTime,duration:Number.isFinite(current.duration)?current.duration:0,playing:!current.paused,ended:current.ended};notify();};
 current.ontimeupdate=update;current.onloadedmetadata=update;current.onended=update;current.onerror=()=>{state={...state,error:"Audio decode/playback failed"};notify();};
 try{await current.play();update();}catch{state={...state,error:"Autoplay blocked. Press Play to start playback."};notify();}
}
export async function toggle(){if(!audio)return;if(audio.paused){await audio.play();}else audio.pause();state={...state,playing:!audio.paused,ended:audio.ended,error:""};notify();}
export function seek(ratio:number){if(!audio||!Number.isFinite(audio.duration))return;audio.currentTime=Math.max(0,Math.min(1,ratio))*audio.duration;state={...state,position:audio.currentTime};notify();}
