import {authorizeAutomation} from './automation-auth.js';
import {processApprovedEmails} from './email-processor.js';
import {eligibleEmail} from './email-eligibility.js';
import {renderCoachEmail} from './email-renderer.js';

// Server-only route. Readiness never mutates the queue or calls Resend.
export async function emailAutomationRoute(request,{sql,secret,apiKey,enabled=false,production=false,authConfigured=false,process=processApprovedEmails}){
 const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 const path=new URL(request.url).pathname;
 if(!['/automation/email/readiness','/automation/email/run'].includes(path))return reply(404,{ok:false});
 if(request.method!=='POST')return reply(405,{ok:false});
 if(request.headers.has('origin')||request.headers.has('cookie')||request.headers.has('authorization'))return reply(403,{ok:false});
 if(typeof secret!=='string'||secret.length<32||secret.length>512)return reply(503,{ok:false});
 if(!(await authorizeAutomation(request,secret)))return reply(401,{ok:false});
 const configured=!!sql&&authConfigured===true&&typeof apiKey==='string'&&!!apiKey.trim();
 const deliveryEnabled=configured&&production===true&&enabled===true;
 if(path.endsWith('/readiness'))return reply(200,{ok:true,databaseConfigured:!!sql,providerConfigured:typeof apiKey==='string'&&!!apiKey.trim(),deliveryEnabled});
 if(!deliveryEnabled)return reply(503,{ok:false,deliveryEnabled:false});
 // No caller-supplied recipients, content, credentials or batch size.
 if(request.body!==null)return reply(400,{ok:false});
 try{
  const result=await process({sql,apiKey,deliveryEnabled:true,render:renderCoachEmail,verifyConsent:eligibleEmail,limit:1});
  return reply(200,result);
 }catch{return reply(503,{ok:false,error:'automation_requires_review'});}
}
