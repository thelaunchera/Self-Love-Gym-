import {test} from "node:test";
import assert from "node:assert/strict";
import {normalizeDesign,emailDesignDefaults,renderInquiryEmail,studioEmailAsset,studioEmailDesignAction,studioEmailStatusAction,assetUrl} from "./studio-email-design.mjs";
const owner="11111111-1111-4111-8111-111111111111";
const inquiry="22222222-2222-4222-8222-222222222222";
const request=(path,body)=>new Request("https://slg-api.thelaunchera.workers.dev"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
test("Email design rejects HTML, unknown options and invalid asset ids",()=>{
 assert.throws(()=>normalizeDesign({accent:"red;display:none"}));
 assert.throws(()=>normalizeDesign({hero_asset_id:"https://untrusted.example/pixel"}));
 assert.throws(()=>normalizeDesign({logo_asset_id:"<img>"}));
 assert.throws(()=>normalizeDesign({randomOption:"ignored"}));
 assert.equal(normalizeDesign({accent:"#FFCCDD"}).accent,"#ffccdd");
});
test("Email HTML is table-based, escaped upstream, uses public trusted assets and never renders the historically broken logo",()=>{
 const html=renderInquiryEmail({design:emailDesignDefaults,mode:"reply",locale:"es",safeName:"Sali",safeMessage:"Hola"});
 assert.match(html,/SELF LOVE GYM/);assert.match(html,/Hola Sali/);
 assert.doesNotMatch(html,/self-love-gym-logo.png/);assert.match(html,/photos\/contact.png/);
 const custom=renderInquiryEmail({design:{...emailDesignDefaults,background:"#102030",hero_asset_id:inquiry,logo_asset_id:owner},mode:"follow_up",locale:"en",safeName:"Sali",safeMessage:"Hello"});
 assert.match(custom,/#102030/);assert.match(custom,new RegExp(assetUrl(owner)));assert.match(custom,new RegExp(assetUrl(inquiry)));
 assert.match(custom,/photos\/workouts.png|studio\/email\/asset/);
});
test("Asset endpoint never exposes a non-Studio R2 key",async()=>{
 let reads=0;const env={COACH_MEDIA:{get:async()=>{reads++;return {body:new Uint8Array([1,2,3])}}}};
 const denied=await studioEmailAsset(new Request(assetUrl(owner)),env,async()=>[{storage_key:"coaches/private.mp4",mime_type:"video/mp4"}]);
 assert.equal(denied.status,404);assert.equal(reads,0);
 const allowed=await studioEmailAsset(new Request(assetUrl(owner)),env,async()=>[{storage_key:"studio-email-assets/"+owner+"/"+inquiry,mime_type:"image/png"}]);
 assert.equal(allowed.status,200);assert.equal(reads,1);assert.equal(allowed.headers.get("content-type"),"image/png");
});
test("No unauthenticated or foreign image ids can be written as template settings",async()=>{
 let writes=0;
 const query=async(sql)=>{if(sql.startsWith("SELECT 1"))return [];writes++;return []};
 const bad=await studioEmailDesignAction({request:request("/studio/email/branding",{action:"save",template_key:"default",settings:{logo_asset_id:inquiry}}),env:{},query,ownerId:owner});
 assert.equal(bad.status,403);assert.equal(writes,0);
 const invalid=await studioEmailDesignAction({request:request("/studio/email/branding",{action:"save",template_key:"default",settings:{button:"javascript:"}}),env:{},query,ownerId:owner});
 assert.equal(invalid.status,422);
});
test("Resend delivery inspection is read-only and distinguishes opened from merely accepted",async()=>{
 const original=globalThis.fetch;let calls=0;
 try{
  globalThis.fetch=async(url,options)=>{calls++;assert.match(String(url),/api.resend.com\/emails\//);assert.equal(options.method,"GET");return Response.json({last_event:"opened"})};
  const result=await studioEmailStatusAction({request:request("/studio/email/status",{inquiry_id:inquiry}),env:{RESEND_API_KEY:"fixture"},ownerId:owner,query:async()=>[{provider_id:"receipt-123",accepted_at:"2026-12-13T19:34:52Z"}]});
  assert.equal(result.status,200);assert.deepEqual((await result.json()).status,"opened");assert.equal(calls,1);
 }finally{globalThis.fetch=original}
});
test("An unconfirmed attempt stays pending; missing Resend transport never triggers a resend",async()=>{
 const pending=await studioEmailStatusAction({request:request("/studio/email/status",{inquiry_id:inquiry}),env:{},ownerId:owner,query:async()=>[{provider_id:null}]});
 assert.equal((await pending.json()).status,"pending");
 const accepted=await studioEmailStatusAction({request:request("/studio/email/status",{inquiry_id:inquiry}),env:{},ownerId:owner,query:async()=>[{provider_id:"receipt"}]});
 const result=await accepted.json();assert.equal(result.status,"accepted");assert.equal(result.delivery_confirmed,false);
});
