// Public capability endpoint: existing database functions validate the hashed token,
 // current workspace, date, and row lock. No coach identity supplied by the caller.
export async function publicVisitAction(sql,body){
 const fail=(status,error)=>[status,{ok:false,error}];
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','token','choice'].includes(k))||typeof body.token!=='string'||!/^[a-f0-9]{64}$/.test(body.token))return fail(400,'invalid_invitation');
 if(body.action==='get'&&body.choice===undefined){
  const rows=await sql`select public.get_coach_visit(${body.token}::text) as visit`;
  const v=rows[0]?.visit;
  if(!v||typeof v.firstName!=='string'||typeof v.type!=='string'||typeof v.date!=='string'||typeof v.startTime!=='string'||typeof v.minutes!=='number'||!['Pending','Confirmed','CannotAttend'].includes(v.status))return fail(404,'invitation_unavailable');
  const {firstName,type,date,startTime,minutes,status}=v;
  return [200,{ok:true,visit:{firstName,type,date,startTime,minutes,status}}];
 }
 if(body.action==='respond'&&['Confirmed','CannotAttend'].includes(body.choice)){
  try{
   const rows=await sql`select public.respond_coach_visit(${body.token}::text,${body.choice}::text) as status`;
   return rows[0]?.status===body.choice?[200,{ok:true,status:body.choice}]:fail(404,'invitation_unavailable');
  }catch(e){if(e?.code==='P0001')return fail(404,'invitation_unavailable');throw e;}
 }
 return fail(400,'invalid_action');
}
