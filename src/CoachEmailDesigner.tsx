import {useState,useEffect} from 'react';
import {coachSessionRequest} from './coachAuthTransport';
const base='https://slg-api.thelaunchera.workers.dev/coach/email/';
const defaults={background:'#faf9f7',card:'#ffffff',accent:'#9a6178',text:'#51494d',button:'#8c526b',logo_asset_id:null as string|null,hero_asset_id:null as string|null,logo_visible:true,hero_visible:true};
type Design=typeof defaults;
export default function CoachEmailDesigner({ownerId,language,brand}:{ownerId:string;language:string;brand:string}){
 const es=language==='es', [design,setDesign]=useState<Design>(defaults),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 async function call(body:Record<string,unknown>){
  const session=await coachSessionRequest();const token=session.headers.get('set-auth-jwt');if(!session.ok||!token)throw Error('Session unavailable');
  const response=await fetch(base+'branding',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...body,expectedOwnerId:ownerId}),cache:'no-store',redirect:'error'});
  const data=await response.json();if(!response.ok||data.ok!==true||data.ownerId!==ownerId)throw Error('Design unavailable');return data;
 }
 useEffect(()=>{let active=true;setReady(false);call({action:'read'}).then(data=>{if(active){setDesign(data.design);setReady(true);}}).catch(()=>{if(active)setNotice(es?'Diseño no disponible.':'Design unavailable.');});return()=>{active=false};},[ownerId]);
 async function upload(file:File,key:'logo_asset_id'|'hero_asset_id'){
  setBusy(true);setNotice('');try{if(file.size>1048576||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Invalid image');
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
  const data=await call({action:'upload',mime:file.type,data:btoa(binary)});setDesign(d=>({...d,[key]:data.asset_id}));}catch{setNotice(es?'Usa PNG, JPEG o WebP de hasta 1 MB.':'Use PNG, JPEG or WebP up to 1 MB.');}finally{setBusy(false);}
 }
 return <section className="email-preferences-card"><h3>{es?'Diseño de correo':'Email design'}</h3><p>{es?'Personaliza tu marca. Vista previa; no envía correos.':'Customize your brand. Preview only; no emails are sent.'}</p>
 <fieldset disabled={!ready||busy} style={{border:0,padding:0,minWidth:0}}>
 <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:12}}>{(['background','card','accent','text','button'] as const).map((key,i)=><label key={key}>{(es?['Fondo','Tarjeta','Acento','Texto','Botón']:['Background','Card','Accent','Text','Button'])[i]}<input type="color" value={design[key]} onChange={e=>setDesign(d=>({...d,[key]:e.target.value}))}/></label>)}</div>
 {(['logo_asset_id','hero_asset_id'] as const).map((key,i)=><div key={key}><label>{i===0?'Logo':es?'Fotografía':'Photo'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file,key);}}/></label><button type="button" onClick={()=>setDesign(d=>({...d,[key]:null}))}>{es?'Quitar':'Remove'}</button></div>)}
 <div style={{background:design.background,padding:16,borderRadius:12,margin:'16px 0'}}><div style={{background:design.card,color:design.text,padding:20,borderRadius:10,overflowWrap:'anywhere'}}>{design.logo_asset_id?<img alt={brand} src={base+'asset/'+design.logo_asset_id} style={{maxWidth:140,maxHeight:100,objectFit:'contain'}}/>:<strong style={{color:design.accent}}>{brand}</strong>}{design.hero_asset_id&&<img alt="" src={base+'asset/'+design.hero_asset_id} style={{width:'100%',height:'auto',display:'block',marginTop:12}}/>}<p>{es?'Hola, este es un ejemplo de tu correo personalizado.':'Hi, this is a sample of your personalized email.'}</p></div></div>
 <button className="primary-button" type="button" onClick={async()=>{setBusy(true);try{const data=await call({action:'save',settings:design});setDesign(data.design);setNotice(es?'Diseño guardado.':'Design saved.');}catch{setNotice(es?'No se pudo guardar.':'Could not save.');}finally{setBusy(false);}}}>{es?'Guardar diseño':'Save design'}</button></fieldset><p role="status">{notice}</p></section>;
}
