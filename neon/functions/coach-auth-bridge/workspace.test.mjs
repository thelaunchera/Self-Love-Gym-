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
