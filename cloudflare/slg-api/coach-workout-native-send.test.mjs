import test from "node:test";
import assert from "node:assert/strict";
import {createWorkoutDeliveryStore,workoutClaimSql,workoutRevalidateSql,workoutFinishSql,workoutHoldExpiredSql} from "./coach-workout-delivery-store.mjs";
import {deliverNativeWorkout} from "./coach-workout-native-send.mjs";
const coachId="11111111-1111-4111-8111-111111111111",id="22222222-2222-4222-8222-222222222222",provider="33333333-3333-4333-8333-333333333333";
const claim={id,claimed_at:"2026-12-11T00:00:00Z",idempotency_key:"slg-native-workout-"+"a".repeat(64)};
const recipient="client@example.invalid",replyTo="coach@example.invalid";
const req={coachId,workoutId:"w",recipient,replyTo,revision:2,payloadSha256:"b".repeat(64)};
const env={ENABLE_COACH_WORKOUT_NATIVE_SEND:"true",SLG_COACH_WORKOUT_LEGACY_ISOLATED:"true",SLG_APP_AUTH_RUNTIME:"production",RESEND_API_KEY:"synthetic"};
const plan={ok:true,coachId,workoutId:"w",locale:"en",subject:"Workout",body:"<script>safe</script>",videoUrl:"https://www.youtube.com/watch?v=abcdefghijk",files:[],recipients:[recipient]};
test("store binds owner, revision, fingerprint and exact claim; cannot finish without receipt",async()=>{
 const calls=[];const store=createWorkoutDeliveryStore(async(q,args)=>{calls.push([q,args]);if(q===workoutClaimSql)return [claim];if(q===workoutRevalidateSql)return [{id}];if(q===workoutFinishSql)return [{id,status:"sent",resend_id:provider}];return []});
 assert.deepEqual(await store.claim(req),claim);
 assert.equal(await store.revalidate(req,claim),true);
 assert.deepEqual(await store.finish(req,claim,{state:"accepted",providerMessageId:provider}),{status:"sent"});
 await assert.rejects(store.finish(req,claim,{state:"accepted",providerMessageId:"bad"}));
 assert.deepEqual(calls[0][1],[coachId,"w",recipient,"2","b".repeat(64),replyTo]);
 assert.equal(calls[2][1][6],id);assert.equal(calls[2][1][8],provider);
 assert.match(workoutClaimSql,/ON CONFLICT\(coach_id,workout_id,recipient\) DO NOTHING/);
 assert.match(workoutRevalidateSql,/w.workspace->>'revision'=\$4/);
 assert.match(workoutHoldExpiredSql,/slg-native-workout-%/);
});
function fixture(){let sent=0,claims=0,finished=[];const store={claim:async()=>{claims++;return claim},revalidate:async()=>true,finish:async(r,c,o)=>{finished.push(o);return {status:o.state==="accepted"?"sent":"needs_review"}}};const deps={plan,recipient,replyTo,brand:"QA Coach",revision:2,store,head:async()=>null,get:async()=>null,send:async(url,options)=>{sent++;assert.equal(url,"https://api.resend.com/emails");assert.equal(options.headers["Idempotency-Key"],claim.idempotency_key);const payload=JSON.parse(options.body);assert.deepEqual(payload.to,[recipient]);assert.equal(payload.reply_to,replyTo);assert.match(payload.html,/&lt;script&gt;/);assert.ok(payload.html.includes("Watch full workout"));return new Response(JSON.stringify({id:provider}),{status:200})}};return {deps,store,counts:()=>({sent,claims,finished})}}
test("explicit release only, one recipient, valid provider receipt",async()=>{const f=fixture();assert.deepEqual(await deliverNativeWorkout({...env,ENABLE_COACH_WORKOUT_NATIVE_SEND:"false"},f.deps),{status:"blocked"});assert.equal(f.counts().claims,0);assert.deepEqual(await deliverNativeWorkout(env,f.deps),{status:"sent"});assert.equal(f.counts().sent,1);assert.deepEqual(f.counts().finished,[{state:"accepted",providerMessageId:provider}])});
test("no duplicate claim or changed eligibility sends",async()=>{const f=fixture();f.store.claim=async()=>null;assert.deepEqual(await deliverNativeWorkout(env,f.deps),{status:"not_claimed"});assert.equal(f.counts().sent,0);const g=fixture();g.store.revalidate=async()=>false;assert.deepEqual(await deliverNativeWorkout(env,g.deps),{status:"needs_review"});assert.equal(g.counts().sent,0)});
test("ambiguous provider response held, no retries",async()=>{for(const send of [async()=>{throw Error("timeout")},async()=>new Response("{}",{status:200}),async()=>new Response("{}",{status:503})]){const f=fixture();let n=0;f.deps.send=async()=>{n++;return send()};assert.deepEqual(await deliverNativeWorkout(env,f.deps),{status:"needs_review"});assert.equal(n,1)}});
test("private file mismatch or oversize blocks before claim",async()=>{const f=fixture();f.deps.plan={...plan,files:[{size:16*1024*1024}]};assert.deepEqual(await deliverNativeWorkout(env,f.deps),{status:"attachment_limit"});f.deps.plan={...plan,files:[{key:"private",size:50,mime:"application/pdf",sha256:"a".repeat(64)}]};assert.deepEqual(await deliverNativeWorkout(env,f.deps),{status:"media_unverified"});assert.equal(f.counts().claims,0)});

test("large verified video uses private capability and never buffers video or duplicates send",async()=>{const f=fixture();const sha="a".repeat(64),size=47542880;f.deps.plan={...plan,files:[{id,kind:"video",name:"clip.mov",key:"private",size,mime:"video/quicktime",sha256:sha}]};f.deps.head=async()=>({size,httpMetadata:{contentType:"video/quicktime"},checksums:{sha256:Uint8Array.from(Buffer.from(sha,"hex")).buffer}});f.deps.get=async()=>{throw Error("Large video must not be buffered")};let saved;f.deps.persistLinks=async(c,l)=>{assert.equal(c.id,id);saved=l;return true};f.deps.send=async(u,o)=>{const p=JSON.parse(o.body);assert.equal(p.attachments,undefined);assert.ok(p.html.includes(saved[0].url));assert.match(saved[0].tokenHash,/^[a-f0-9]{64}$/);assert.ok(!saved[0].url.includes(saved[0].tokenHash));return new Response(JSON.stringify({id:provider}),{status:200})};assert.deepEqual(await deliverNativeWorkout({...env,ENABLE_COACH_WORKOUT_LINKS:"true"},f.deps),{status:"sent"});});
