type CronEnv={SLG_NEON_AUTOMATION_TOKEN?:string;SLG_NEON_EMAIL_CRON_ENABLED?:string};
const base="https://br-round-fog-beqd3h4i-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech";
export async function runEmailCron(env:CronEnv,transport:typeof fetch=fetch){
 if(env.SLG_NEON_EMAIL_CRON_ENABLED!=="true")return {state:"disabled"};
 const token=env.SLG_NEON_AUTOMATION_TOKEN;
 if(!token||token.length<32||token.length>512)throw Error("email_cron_not_configured");
 const request=(path:string)=>transport(base+path,{method:"POST",headers:{"x-slg-automation-token":token},redirect:"error",credentials:"omit",signal:AbortSignal.timeout(30000)});
 const readiness=await request("/automation/email/readiness");
 if(!readiness.ok)throw Error("email_cron_readiness_failed");
 const state=await readiness.json() as {ok?:boolean;deliveryEnabled?:boolean};
 if(state.ok!==true)throw Error("email_cron_readiness_failed");
 if(state.deliveryEnabled!==true)return {state:"delivery_disabled"};
 const response=await request("/automation/email/run");
 if(!response.ok)throw Error("email_cron_run_failed");
 const result=await response.json() as {ok?:boolean;claimed?:number;accepted?:number;needsReview?:number};
 if(result.ok!==true)throw Error("email_cron_run_failed");
 return {state:"completed",claimed:result.claimed,accepted:result.accepted,needsReview:result.needsReview};
}
