import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync('neon/functions/coach-auth-bridge/index.js','utf8');
const start=source.indexOf("if((body.action==='workspace-write'");
const end=source.indexOf('const [status,result]=await workspaceAction',start);
assert.ok(start>0&&end>start,'Actual bridge ownership guard must precede workspace dispatch');
const guard=source.slice(start,end);
const evaluate=vm.runInNewContext('(body,identity)=>{const request={};const response=(_r,status,data)=>({status,data});'+guard+'return {status:200};}');
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
for(const [own,other] of [[a,b],[b,a]]){
 for(const action of ['workspace-read','workspace-write']){
  const denied=evaluate({action,expectedLegacyId:other},{legacy_user_id:own});
  assert.equal(denied.status,403);assert.equal(denied.data.error,'workspace_identity_mismatch');assert.equal(denied.data.data,undefined);
  assert.equal(evaluate({action,expectedLegacyId:own},{legacy_user_id:own}).status,200);
 }
 assert.equal(evaluate({action:'workspace-write'},{legacy_user_id:own}).status,403);
}
console.log('Actual bridge guard: both cross-owner read/write directions denied, missing write owner denied. No database writes.');
