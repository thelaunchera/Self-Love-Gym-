import { neonCoachAuth } from './neonCoachAuth';
import { createNeonWorkspaceClient } from './neonWorkspaceClient';
import { createNeonCoachDataClient } from './neonCoachDataClient';
// Bind every operation to the server-resolved canonical owner. Never fall back to Supabase.
export function createProductionCoachSession(ownerId:string){
 const workspace=createNeonWorkspaceClient(ownerId,fetch,'production');
 const data=createNeonCoachDataClient(ownerId,fetch,'production');
 async function guard<T>(operation:()=>Promise<T>):Promise<T>{
  const current=await neonCoachAuth.getUser();
  if(!current||current.userId!==ownerId)throw Error('Coach session changed. Sign in again.');
  return operation();
 }
 return {
  workspace:{get:()=>guard(()=>workspace.get()),put:(next:Record<string,unknown>)=>guard(()=>workspace.put(next))},
  profile:{get:()=>guard(()=>data.getBusinessProfile()),save:(value:Parameters<typeof data.saveBusinessProfile>[0])=>guard(()=>data.saveBusinessProfile(value))},
  templates:{get:()=>guard(()=>data.getCoachTemplates()),save:(value:Parameters<typeof data.saveCoachTemplates>[0])=>guard(()=>data.saveCoachTemplates(value))},
  preferences:{get:()=>guard(()=>data.getEmailPreferences()),save:(value:Record<string,boolean|string>)=>guard(()=>data.saveEmailPreferences(value))},
  queue:{list:()=>guard(()=>data.listEmailQueue()),edit:(value:Parameters<typeof data.editEmailDraft>[0])=>guard(()=>data.editEmailDraft(value)),approve:(value:Parameters<typeof data.approveEmailDraft>[0])=>guard(()=>data.approveEmailDraft(value)),cancel:(id:string)=>guard(()=>data.cancelEmailDraft(id))},
  visits:{list:()=>guard(()=>data.listVisits()),mark:(sessionId:string,status:'Scheduled'|'Attended'|'NoShow')=>guard(()=>data.markVisit(sessionId,status))},
  payments:{list:()=>guard(()=>data.listPayments()),status:()=>guard(()=>data.getPaymentStatus())}
 };
}
