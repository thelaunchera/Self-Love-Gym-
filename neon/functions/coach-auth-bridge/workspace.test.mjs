import assert from 'node:assert/strict';
import {workspaceAction} from './workspace.js';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const store=new Map();
const sql=async (strings,...args)=>{
 const query=strings.join('?');
 if(query.startsWith('select'))return store.has(args[0])?[{workspace:store.get(args[0])}]:[];
 if(query.startsWith('insert')){const [id,json]=args;if(store.has(id))return [];const w=JSON.parse(json);store.set(id,w);return [{workspace:w}];}
 if(query.startsWith('update')){const [json,id,rev]=args;if(String(store.get(id)?.revision)!==rev)return [];const w=JSON.parse(json);store.set(id,w);return [{workspace:w}];}
 throw Error('Unexpected SQL');
};
const [,initial]=await workspaceAction(sql,a,'workspace-read');
const draft={...initial.data,clients:[{id:'synthetic-a'}]};
assert.equal((await workspaceAction(sql,a,'workspace-write',draft))[0],200);
assert.equal((await workspaceAction(sql,a,'workspace-write',draft))[0],409);
assert.deepEqual((await workspaceAction(sql,b,'workspace-read'))[1].data.clients,[]);
assert.equal((await workspaceAction(sql,b,'workspace-write',{...draft,revision:1}))[0],409);
assert.equal((await workspaceAction(sql,a,'workspace-write',{...draft,revision:1}))[0],200);
assert.equal((await workspaceAction(sql,a,'workspace-write',{revision:-1}))[0],400);
assert.equal((await workspaceAction(sql,a,'other'))[0],400);
console.log('Synthetic workspace isolation and revision tests passed');

const existing=(await workspaceAction(sql,a,'workspace-read'))[1].data;
const stamp=existing.clients[0].created_at;
assert.ok(Number.isFinite(Date.parse(stamp)));
assert.ok(Math.abs(Date.now()-Date.parse(stamp))<60000);
const updated=(await workspaceAction(sql,a,'workspace-write',{...existing,clients:[{...existing.clients[0],created_at:'2000-01-01T00:00:00Z'},{id:'synthetic-new',created_at:'2000-01-01T00:00:00Z',status:'Active',name:'QA Client',email:'client@example.invalid'}]}))[1].data;
assert.equal(updated.clients[0].created_at,stamp);
assert.ok(Math.abs(Date.now()-Date.parse(updated.clients[1].created_at))<60000);
assert.notEqual(updated.clients[1].created_at,'2000-01-01T00:00:00Z');
assert.equal((await workspaceAction(sql,a,'workspace-write',{...updated,clients:[updated.clients[0],updated.clients[0]]}))[0],400);
const legacy={...updated,clients:[{id:'old-without-date'}]};
store.set(a,legacy);
const result=await workspaceAction(sql,a,'workspace-write',{...legacy,clients:[{id:'old-without-date',created_at:new Date().toISOString()}]});
assert.equal(result[0],200);
assert.equal(Object.hasOwn(result[1].data.clients[0],'created_at'),false);
console.log('New clients use server timestamps, edits preserve them, legacy dates remain unknown and duplicate identities are denied.');
