export async function workspaceAction(sql, ownerId, action, next) {
 const empty = () => ({revision:0,clients:[],sessions:[],payments:[],checkins:[],memberships:[],reminders:[]});
 if(action==='workspace-read'){
  const rows=await sql`select workspace from public.coach_workspaces where user_id=${ownerId}::uuid`;
  return [200,{ok:true,data:rows[0]?.workspace??empty()}];
 }
 if(action!=='workspace-write')return [400,{ok:false,error:'invalid_action'}];
 if(!next||typeof next!=='object'||Array.isArray(next)||!Number.isSafeInteger(next.revision)||next.revision<0||next.revision>=Number.MAX_SAFE_INTEGER||['clients','sessions','payments','checkins','memberships','reminders'].some(k=>!Array.isArray(next[k])))return [400,{ok:false,error:'invalid_workspace'}];
 const revision=next.revision;
 const workspace={...next,revision:revision+1};
 const encoded=JSON.stringify(workspace);
 if(new TextEncoder().encode(encoded).length>2*1024*1024)return [413,{ok:false,error:'workspace_too_large'}];
 const rows=revision===0
  ?await sql`insert into public.coach_workspaces(user_id,workspace) values(${ownerId}::uuid,${encoded}::jsonb) on conflict(user_id) do nothing returning workspace`
  :await sql`update public.coach_workspaces set workspace=${encoded}::jsonb,updated_at=now() where user_id=${ownerId}::uuid and workspace->>'revision'=${String(revision)} returning workspace`;
 return rows.length===1?[200,{ok:true,data:rows[0].workspace}]:[409,{ok:false,error:'revision_conflict'}];
}
