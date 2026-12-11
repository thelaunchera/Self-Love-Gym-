import {useEffect,useRef,useState} from 'react';
import {neonAuthRequest,neonCoachAuth} from './neonCoachAuth';
type Item={id:string;kind:string;name:string;mime:string;size:number;sha256:string};
const ENDPOINT='https://slg-api.thelaunchera.workers.dev/coach/media/legacy-import';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const valid=(r:Item)=>uuid.test(r?.id??'')&&typeof r.name==='string'&&typeof r.mime==='string'&&Number.isSafeInteger(r.size)&&r.size>=12&&r.size<=15728640&&/^[0-9a-f]{64}$/.test(r.sha256??'');
export function matchOriginal(items:Item[],size:number,hash:string){const matches=items.filter(r=>r.size===size&&r.sha256===hash);return matches.length===1?matches[0]:null}
async function tokenForOwner(owner:string){
 const current=await neonCoachAuth.getUser();
 if(!current||current.userId!==owner||current.isAdmin!==true)throw Error('Verified administrator session required.');
 const response=await neonAuthRequest('/get-session');
 const session=await response.json(),token=response.headers.get('set-auth-jwt');
 if(!response.ok||!token||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token)||session?.user?.emailVerified!==true||session.session?.userId!==session.user.id||!(Date.parse(session.session?.expiresAt)>Date.now()))throw Error('Verified session required.');
 return token;
}
async function remaining(owner:string){
 const jwt=await tokenForOwner(owner);
 const response=await fetch(ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+jwt},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Private import is unavailable.');
 const data=await response.json();
 if(data.ok!==true||data.ownerId!==owner||!Array.isArray(data.items)||data.items.length>100||!data.items.every(valid)||new Set(data.items.map((r:Item)=>r.id)).size!==data.items.length)throw Error('Invalid import inventory');
 return data.items as Item[];
}
export default function LegacyMediaImport({ownerId,language,onImported}:{ownerId:string;language:'en'|'es';onImported:()=>void}){
 const es=language==='es',active=useRef(true),busyRef=useRef(false);
 const [items,setItems]=useState<Item[]|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 async function inspect(){
  if(busyRef.current)return;busyRef.current=true;setBusy(true);setNotice('');
  try{const rows=await remaining(ownerId);if(active.current)setItems(rows)}catch{if(active.current)setNotice(es?'Importación privada no disponible.':'Private import unavailable.')}finally{busyRef.current=false;if(active.current)setBusy(false)}
 }
 async function transfer(files:File[]){
  if(busyRef.current||!items||!files.length)return;
  if(!window.confirm(es?'¿Importar los originales seleccionados sin reemplazar los archivos existentes?':'Import the selected originals without replacing existing files?'))return;
  busyRef.current=true;setBusy(true);setNotice('');let done=0,skipped=0,review=0;
  try{
   let current=await remaining(ownerId);
   for(const file of files.slice(0,100)){
    if(!active.current)break;
    if(!current.some(r=>r.size===file.size)){skipped++;continue}
    try{
     const hash=hex(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),item=matchOriginal(current,file.size,hash);
     if(!item){skipped++;continue}
     const jwt=await tokenForOwner(ownerId);
     if(!active.current)break;
     const response=await fetch(ENDPOINT+'/'+item.id,{method:'PUT',headers:{Authorization:'Bearer '+jwt,'Content-Type':item.mime},body:file,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(60000)});
     const result=await response.json().catch(()=>null);
     if(!response.ok||result?.ok!==true||result.id!==item.id||result.verified!==true||result.storage!=='r2'){review++;continue}
     done++;current=current.filter(r=>r.id!==item.id);
     if(active.current)setItems(current);
    }catch{review++}
    if(active.current)setNotice(es?done+' importados · '+skipped+' omitidos · '+review+' por revisar':done+' imported · '+skipped+' skipped · '+review+' to review');
   }
   if(active.current){setItems(await remaining(ownerId));if(done>0)onImported()}
  }catch{review++}finally{busyRef.current=false;if(active.current){setBusy(false);setNotice(es?done+' importados · '+skipped+' omitidos · '+review+' por revisar':done+' imported · '+skipped+' skipped · '+review+' to review')}}
 }
 return <details className="coach-extra-card"><summary>{es?'Recuperar archivos históricos · Administración':'Recover historical files · Administration'}</summary><p>{es?'Solo originales exactos. Los archivos de Drive no se eliminan.':'Exact originals only. Drive files are not deleted.'}</p><button type="button" className="secondary-button" disabled={busy} onClick={()=>void inspect()}>{es?'Consultar archivos pendientes':'Check pending files'}</button>{items!==null&&<><p>{items.length} {es?'archivos pendientes':'pending files'}</p>{items.length>0&&<label>{es?'Seleccionar originales de Drive':'Select Drive originals'}<input type="file" multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,application/pdf" disabled={busy} onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';void transfer(files)}}/></label>}</>}{busy&&<p role="status">{es?'Verificando…':'Verifying…'}</p>}{notice&&<p role="status">{notice}</p>}</details>
}
