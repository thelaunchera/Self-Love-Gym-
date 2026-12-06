import assert from 'node:assert/strict';
import {prepare,apply,KEY,SESSION} from '../public/workout/progress-import.mjs';
const now=Date.now(),log={date:'2026-12-06',program:'foundation',at:now-1000};
const raw={format:'slg-workout-v1',progress:{started:true,lang:'es',logs:[log,log],favorites:['foundation'],token:'never-copy'},session:{id:'foundation',index:1,remaining:30,savedAt:now-1000}};
const p=prepare(raw,null,false,now);assert.equal(p.progress.logs.length,1);assert.equal(p.progress.lang,'es');assert.equal(p.progress.token,undefined);assert.equal(p.session.id,'foundation');
const current={...p.progress,lang:'en',favorites:['energy']};const m=prepare(raw,current,true,now);assert.equal(m.progress.lang,'en');assert.equal(m.progress.logs.length,1);assert.deepEqual(m.progress.favorites,['energy','foundation']);assert.equal(m.session,null);
assert.equal(prepare({...raw,session:{...raw.session,savedAt:now-900001}},null,false,now).session,null);
assert.throws(()=>prepare({...raw,progress:{...raw.progress,favorites:['<script>']}},null,false,now));
const map=new Map();const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};apply(storage,raw);apply(storage,raw);assert.equal(JSON.parse(map.get(KEY)).logs.length,1);assert.ok(map.has(SESSION));console.log('Workout migration QA passed');
