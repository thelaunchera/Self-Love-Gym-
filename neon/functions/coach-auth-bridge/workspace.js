export async function workspaceAction(sql, ownerId, action, next) {
 const empty = () => ({revision:0,clients:[],sessions:[],payments:[],checkins:[],memberships:[],reminders:[]});
 if(action==='workspace-read'){
  const rows=await sql`select workspace from public.coach_workspaces where user_id=${ownerId}::uuid`;
  return [200,{ok:true,data:rows[0]?.workspace??empty()}];
 }
 if(action!=='workspace-write')return [400,{ok:false,error:'invalid_action'}];
 if(!next||typeof next!=='object'||Array.isArray(next)||!Number.isSafeInteger(next.revision)||next.revision<0||next.revision>=Number.MAX_SAFE_INTEGER||['clients','sessions','payments','checkins','memberships','reminders'].some(k=>!Array.isArray(next[k])))return [400,{ok:false,error:'invalid_workspace'}];
 const revision=next.revision;
 // Never trust browser-supplied enrollment timestamps. Preserve the existing
 // server-side record exactly; do not reclassify legacy clients as new.
 // The final revision compare-and-swap protects this read from stale writes.
 const current=await sql`select workspace from public.coach_workspaces where user_id=${ownerId}::uuid`;
 if(current.length>1||(current.length===1&&(revision===0||current[0].workspace?.revision!==revision))||(current.length===0&&revision!==0))return [409,{ok:false,error:'revision_conflict'}];
 const prior=Array.isArray(current[0]?.workspace?.clients)?current[0].workspace.clients:[];
 const seen=new Set(),oldById=new Map();
 for(const client of prior){
  if(typeof client?.id!=='string'||!client.id.trim()||oldById.has(client.id))return [409,{ok:false,error:'ambiguous_client_identity'}];
  oldById.set(client.id,client);
 }
 const createdAt=new Date().toISOString();
 const clients=[];
 for(const client of next.clients){
  if(!client||typeof client!=='object'||Array.isArray(client)||typeof client.id!=='string'||!client.id.trim()||client.id.length>180||client.id!==client.id.trim()||seen.has(client.id))return [400,{ok:false,error:'invalid_client_identity'}];
  seen.add(client.id);
  const copy={...client};
  delete copy.created_at;
  const previous=oldById.get(client.id);
  if(!previous)copy.created_at=createdAt;
  else if(typeof previous.created_at==='string'&&Number.isFinite(Date.parse(previous.created_at)))copy.created_at=previous.created_at;
  clients.push(copy);
 }
 const workspace={...next,clients,revision:revision+1};
 const encoded=JSON.stringify(workspace);
 if(new TextEncoder().encode(encoded).length>2*1024*1024)return [413,{ok:false,error:'workspace_too_large'}];
 const rows=revision===0
  ?await sql`insert into public.coach_workspaces(user_id,workspace) values(${ownerId}::uuid,${encoded}::jsonb) on conflict(user_id) do nothing returning workspace`
  :await sql`update public.coach_workspaces set workspace=${encoded}::jsonb,updated_at=now() where user_id=${ownerId}::uuid and workspace->>'revision'=${String(revision)} returning workspace`;
 return rows.length===1?[200,{ok:true,data:rows[0].workspace}]:[409,{ok:false,error:'revision_conflict'}];
}
