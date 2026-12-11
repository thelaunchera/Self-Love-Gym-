import test from "node:test";
import assert from "node:assert/strict";
import {handleCoachWorkoutRoute,workoutOwnerSql,workoutMediaSql,workoutReceiptsSql} from "./coach-workout-route.mjs";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222",receipt="33333333-3333-4333-8333-333333333333";
const env={SLG_APP_AUTH_RUNTIME:"production",ENABLE_COACH_WORKOUT_NATIVE_SEND:"true",SLG_COACH_WORKOUT_LEGACY_ISOLATED:"true",RESEND_API_KEY:"synthetic",COACH_MEDIA:{head:async()=>null,get:async()=>null}};
const body={expectedOwnerId:owner,workoutId:"w",revision:2,locale:"en",confirm:true};
const client=i=>({id:String(i),email:"client"+i+"@example.invalid",status:"Active"});
function fixture(n=1){
 let auth=0,db=0,send=0,rows=[];
 const workspace={revision:2,workouts:[{id:"w",title:"Routine",details:"QA",target:"group",media:[]}],clients:Array.from({length:n},(_,i)=>client(i))};
 const deps={authenticate:async req=>{auth++;return req.headers.get("authorization")==="Bearer valid"?other:null},query:async(q,p)=>{db++;if(q===workoutOwnerSql){assert.deepEqual(p,[other]);return [{ownerId:owner,replyTo:"coach@example.invalid",profile:{name:"QA"},workspace}]}
 if(q===workoutMediaSql){assert.deepEqual(p,[owner,"[]"]);return []}
 if(q===workoutReceiptsSql){assert.deepEqual(p,[owner,"w"]);return rows.slice()}throw Error("Unexpected SQL")},
 deliver:async(e,x)=>{send++;assert.equal(x.plan.coachId,owner);assert.equal(x.revision,2);rows.push({coach_id:owner,workout_id:"w",recipient:x.recipient,status:"sent",resend_id:receipt});return {status:"sent"}},now:()=>0};
 const call=(v=body,{e=env,method="POST",origin="https://gym.thelaunchera.com",token="Bearer valid"}={})=>handleCoachWorkoutRoute(new Request("https://qa.invalid/coach/workout/send",{method,headers:{origin,authorization:token,"content-type":"application/json"},...(method==="POST"?{body:JSON.stringify(v)}:{})}),e,deps);
 return {call,deps,rows,workspace,stats:()=>({auth,db,send})}
}
test("disabled, foreign origin and invalid token never send",async()=>{const f=fixture();assert.equal((await f.call(body,{e:{...env,ENABLE_COACH_WORKOUT_NATIVE_SEND:"false"}})).status,503);assert.equal((await f.call(body,{origin:"https://other.invalid"})).status,403);assert.equal((await f.call(body,{token:"Bearer invalid"})).status,401);assert.deepEqual(f.stats(),{auth:1,db:0,send:0})});
test("explicit confirmation, strict input, owner and revision",async()=>{const f=fixture();for(const v of [{...body,confirm:false},{...body,recipient:"injected@example.invalid"},{...body,subject:"changed"}])assert.equal((await f.call(v)).status,400);assert.equal((await f.call({...body,expectedOwnerId:other})).status,403);assert.equal((await f.call({...body,revision:1})).status,409);assert.equal(f.stats().send,0)});
test("bounded group; explicit next request skips prior recipients",async()=>{const f=fixture(7);let r=await f.call();assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,ownerId:owner,workoutId:"w",total:7,sent:5,pending:0,review:0,remaining:2,confirmed:false,blocked:null});r=await f.call();assert.equal((await r.json()).confirmed,true);assert.equal(f.stats().send,7);r=await f.call();assert.equal((await r.json()).confirmed,true);assert.equal(f.stats().send,7)});
test("historical failed receipt not replayed and not reported sent",async()=>{const f=fixture();f.rows.push({coach_id:owner,workout_id:"w",recipient:client(0).email,status:"failed",resend_id:null});const r=await f.call();const x=await r.json();assert.equal(x.review,1);assert.equal(x.confirmed,false);assert.equal(f.stats().send,0)});
test("paused clients, invalid media and no private binding do not dispatch",async()=>{const f=fixture();f.workspace.clients[0].status="Paused";assert.equal((await f.call()).status,409);f.workspace.clients[0].status="Active";f.workspace.workouts[0].media=[{request_id:"bad"}];assert.equal((await f.call()).status,409);assert.equal((await f.call(body,{e:{...env,COACH_MEDIA:undefined}})).status,503);assert.equal(f.stats().send,0)});
