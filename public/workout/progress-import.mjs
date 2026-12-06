export const KEY='self-love-gym-v1';
export const SESSION='self-love-gym-active-session-v1';
const ids=new Set('foundation mobility energy core-start balance-start strength-flow mobility-flow cardio-flow core-flow balance-flow strength-expert mobility-expert cardio-expert core-expert balance-expert'.split(' '));
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export function prepare(raw,current,active,now=Date.now()){
 if(!obj(raw)||raw.format!=='slg-workout-v1'||!obj(raw.progress))throw Error('Invalid backup');
 const p=raw.progress;
 if(!Array.isArray(p.logs)||!Array.isArray(p.favorites)||p.logs.length>20000||p.favorites.length>100)throw Error('Invalid progress');
 const logs=p.logs.map(l=>{if(!obj(l)||!ids.has(l.program)||typeof l.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(l.date)||!Number.isSafeInteger(l.at)||l.at<=0||l.at>now+86400000)throw Error('Invalid history entry');return {date:l.date,program:l.program,at:l.at};});
 if(p.favorites.some(f=>!ids.has(f)))throw Error('Invalid favorite');
 if(current!==null&&(!obj(current)||!Array.isArray(current.logs)||!Array.isArray(current.favorites)))throw Error('Existing progress cannot be read safely');
 const out=current?{...current}:{started:false,name:'',lang:'en',page:'home',filter:'all',level:'all',logs:[],favorites:[],selectedDay:null,goal:'feelBetter',days:3,haptics:true,largeText:false,reduceMotion:false};
 if(!current){
  for(const [k,values] of Object.entries({lang:['en','es'],level:['all','beginner','intermediate','expert'],goal:['feelBetter','stronger','energy'],days:[2,3,4,5]}))if(values.includes(p[k]))out[k]=p[k];
  for(const k of ['started','haptics','largeText','reduceMotion'])if(typeof p[k]==='boolean')out[k]=p[k];
 }
 const seen=new Set(out.logs.map(l=>JSON.stringify([l.date,l.program,l.at])));
 out.logs=[...out.logs,...logs.filter(l=>{const k=JSON.stringify([l.date,l.program,l.at]);if(seen.has(k))return false;seen.add(k);return true;})].sort((a,b)=>a.at-b.at);
 out.favorites=[...new Set([...out.favorites,...p.favorites])];
 const s=raw.session;let session=null;
 if(!active&&out.started&&obj(s)&&ids.has(s.id)&&Number.isInteger(s.index)&&s.index>=0&&s.index<100&&Number.isFinite(s.remaining)&&s.remaining>=0&&s.remaining<=3600&&Number.isSafeInteger(s.savedAt)&&now>=s.savedAt&&now-s.savedAt<900000)session={id:s.id,index:s.index,remaining:s.remaining,gentle:s.gentle===true,savedAt:s.savedAt};
 return {progress:out,session};
}
export function apply(storage,raw){
 const before=storage.getItem(KEY),oldSession=storage.getItem(SESSION);
 const current=before===null?null:JSON.parse(before);
 const plan=prepare(raw,current,oldSession!==null);
 try{storage.setItem(KEY,JSON.stringify(plan.progress));if(plan.session)storage.setItem(SESSION,JSON.stringify(plan.session));}
 catch(e){if(before===null)storage.removeItem(KEY);else storage.setItem(KEY,before);if(oldSession===null)storage.removeItem(SESSION);else storage.setItem(SESSION,oldSession);throw e;}
 return plan;
}
