import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { chromium, webkit, devices } from 'playwright';

// Entire browser smoke is local and simulated. No emails, auth requests,
// Stripe charges, Supabase sessions or Neon writes can leave the browser.
const root=resolve('public');
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/auth-staging/jwt-verifier.js'){
   res.writeHead(200,{'Content-Type':'text/javascript'});
   res.end('export async function checkJwtLocally(){ return {audience:"https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech",expires:"2099-01-01T00:00:00.000Z"}; }');
   return;
  }
  const filepath=resolve(root,url.pathname.startsWith('/')?url.pathname.slice(1):url.pathname,url.pathname.endsWith('/')?'index.html':'');
  if(!filepath.startsWith(root+sep))throw Error('File outside public');
  const bytes=await readFile(filepath);
  const type=filepath.endsWith('.html')?'text/html':filepath.endsWith('.js')?'text/javascript':filepath.endsWith('.css')?'text/css':'application/octet-stream';
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(bytes);
 }catch{res.writeHead(404);res.end('Not found')}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port,origin='http://127.0.0.1:'+port;
const previewUrl=origin+'/self-love-gym/studio/';
const authUrl='https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const workerUrl='https://slg-api.thelaunchera.workers.dev';
const validOwner='11111111-1111-4111-8111-111111111111';
const validSession='22222222-2222-4222-8222-222222222222';

async function run(engine,options,label){
 const browser=await engine.launch({headless:true});
 const context=await browser.newContext(options);
 const page=await context.newPage(),errors=[],unintended=[];
 let loggedIn=false,adminAllowed=true,financeAllowed=true,financeUnavailable=false,logouts=0,studioCalls=0,financeCalls=0,analyticsCalls=0,otpRequests=0;
 const financeSummary={currency:'USD',grossCents:'998',refundCents:'150',netCents:'848',activeSubscriptions:1,paidInvoices:2,pendingAttribution:1};
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{
  if(r.url().includes('supabase.co')||r.url().includes('api.stripe.com')||r.url().includes('api.resend.com'))unintended.push(r.url());
 });
 const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true','Access-Control-Expose-Headers':'set-auth-jwt','Content-Type':'application/json'};
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm',r=>r.fulfill({status:200,contentType:'text/javascript',body:'export function createClient(){throw Error("Supabase used in Neon mode")};'}));
 await page.route(authUrl+'/**',async r=>{
  unintended.push('Unexpected direct production Neon Auth request');
  return r.abort();
 });
 await page.route(origin+'/studio-auth/**',async r=>{
  const u=new URL(r.request().url()),route=u.pathname.replace('/studio-auth','');
  assert.equal(r.request().headers()['x-slg-studio-auth'],'1','Same-origin Auth requires CSRF guard');
  assert.equal(r.request().method(),route==='/get-session'?'GET':'POST','Auth method must match route');
  if(route==='/get-session'){
   return r.fulfill({status:loggedIn?200:401,headers:{...cors,'set-auth-jwt':'mocked.jwt.token'},body:JSON.stringify(loggedIn?{user:{id:validSession,email:'owner@example.invalid',emailVerified:true},session:{userId:validSession,expiresAt:'2099-01-01T00:00:00.000Z'}}:{error:'No session'})});
  }
  if(route==='/email-otp/send-verification-otp'){otpRequests++;return r.fulfill({status:200,headers:cors,body:'{"ok":true}'})}
  if(route==='/sign-in/email-otp'){assert.equal(JSON.parse(r.request().postData()||'{}').otp,'123456');loggedIn=true;return r.fulfill({status:200,headers:cors,body:'{"ok":true}'})}
  if(route==='/sign-out'){logouts++;loggedIn=false;return r.fulfill({status:200,headers:cors,body:'{"ok":true}'})}
  return r.fulfill({status:404,headers:cors,body:'{"error":"Not mocked"}'});
 });
 await page.route(workerUrl+'/**',async r=>{
  const pathname=new URL(r.request().url()).pathname;
  studioCalls++;
  assert.equal(r.request().headers().authorization,'Bearer mocked.jwt.token','Worker requests must carry a JWT');
  const data={ok:true};
  if(pathname==='/studio/session'){if(!adminAllowed)return r.fulfill({status:403,headers:cors,body:'{"error":"Forbidden"}'});data.ownerId=validOwner}
  else if(pathname==='/studio/commercial-finance'){
   financeCalls++;
   assert.equal(r.request().method(),'POST');
   assert.deepEqual(JSON.parse(r.request().postData()||'{}'),{});
   if(!adminAllowed||!financeAllowed)return r.fulfill({status:403,headers:cors,body:'{"error":"Forbidden"}'});
   if(financeUnavailable)return r.fulfill({status:503,headers:cors,body:'{"error":"Unavailable"}'});
   data.summary={...financeSummary};
  }
  else if(pathname==='/studio/analytics'){
   analyticsCalls++;
   assert.equal(r.request().method(),'POST');
   const {days}=JSON.parse(r.request().postData()||'{}');
   assert([7,30,90,365].includes(days));
   if(!adminAllowed)return r.fulfill({status:403,headers:cors,body:'{"error":"Forbidden"}'});
   data.data={range_days:days,totals:{visitors_all_time:0,visitors_7d:0,visitors_period:0,page_views_period:0,sessions_period:0},daily:[],pages:[],sources:[],devices:[],languages:[],events:[]};
  }
  else if(pathname==='/studio/inquiries')data.inquiries=[];
  else if(pathname==='/studio/freebies')data.freebies=[];
  else if(pathname==='/studio/notifications')data.notifications=[];
  else if(pathname==='/studio/editorial')data.editorial={posts:[],refreshed_at:new Date().toISOString()};
  else if(pathname==='/studio/products') {
   const body=JSON.parse(r.request().postData()||'{}');
   if(body.action==='read')data.product={id:body.productId,name:body.productId,price_usd:body.productId==='self-love-gym-coach-desk'?'4.99':'0.00',access_mode:body.productId==='self-love-gym-coach-desk'?'paid':'free',billing_period:'month',public_status:'draft'};
   else data.draft=null;
  } else if(pathname==='/studio/push'){
   const body=JSON.parse(r.request().postData()||'{}');
   if(body.action==='status'){data.ready=false;data.vapid={configured:false};data.publicKey=null;data.registeredDevices=2;}
   else throw Error('No push sends or device mutation may run in browser smoke');
  } else if(pathname==='/studio/overview')data.overview={};
  else throw Error('Unexpected Worker path: '+pathname);
  return r.fulfill({status:200,headers:cors,body:JSON.stringify(data)});
 });
 try{
  await page.goto(previewUrl,{waitUntil:'domcontentloaded'});
  await page.locator('#login-email').waitFor();
  assert.equal(await page.locator('#app').isVisible(),false,'admin UI hidden before auth');
  await page.locator('#login-email').fill('owner@example.invalid');
  await page.locator('#login-submit').click();
  await page.locator('#login-otp').waitFor({state:'visible'});
  await page.locator('#login-otp').fill('123456');
  await page.locator('#login-submit').click();
  await page.waitForFunction(()=>document.querySelector('#app')?.hidden===false,{timeout:10000});
  assert.equal(otpRequests,1,'First sign-in requires exactly one OTP request');
  assert.equal(await page.locator('#admin-email').textContent(),'owner@example.invalid');
  assert.equal(await page.locator('#studio-neon-mode').count(),1,'original UI production mode banner');
  assert.equal(await page.locator('#neon-preview-products').count(),0,'no temporary panel');
  assert.equal(await page.locator('#page-integrations').count(),1,'original Integrations panel preserved');
  assert.equal(await page.locator('#push-diagnostic').isVisible(),true,'Neon push diagnostic visible after owner sign-in');
  await page.locator('#push-test').click();
  await page.waitForFunction(()=>/pending production certification|pendiente de certificación/i.test(document.querySelector('#push-diagnostic-status')?.textContent||''));

  for(const section of ['inquiries','products','freebies','notifications','editorial','analytics','integrations']){
   await page.evaluate(name=>document.querySelector('button[data-page="'+name+'"]').click(),section);
   await page.waitForFunction(name=>document.querySelector('#page-'+name)?.hidden===false,section);
   if(section==='analytics'){
    await page.waitForFunction(()=>document.querySelector('#analytics-summary .metric strong')?.textContent==='0');
    assert(analyticsCalls>0,'Analytics must call the authenticated Worker');
    const previous=analyticsCalls;
    await page.locator('#analytics-range').selectOption('7');
    await page.waitForFunction(()=>/Updated|Actualizado/.test(document.querySelector('#analytics-updated')?.textContent||''));
    assert(analyticsCalls>previous,'Period selection must query Neon again');
   }
  }
  await page.evaluate(()=>document.querySelector('button[data-page="products"]').click());
  await page.waitForFunction(()=>document.querySelector('#commercial-net')?.textContent?.includes('8.48'));
  for(const [id,expected] of [['gross','9.98'],['refund','1.50'],['net','8.48']])assert((await page.locator('#commercial-'+id).textContent()).includes(expected),'Finance '+id+' must display recorded cents as USD');
  for(const [id,expected] of [['active','1'],['invoices','2'],['pending','1']])assert.equal(await page.locator('#commercial-'+id).textContent(),expected);
  assert(financeCalls>0,'Finance must call authenticated Worker');
  financeUnavailable=true;
  await page.locator('#commercial-finance-refresh').click();
  await page.waitForFunction(()=>/unavailable|no disponibles/i.test(document.querySelector('#commercial-finance-status')?.textContent||''));
  for(const id of ['gross','refund','net','active','invoices','pending'])assert.equal(await page.locator('#commercial-'+id).textContent(),'—','Unavailable finance must not show false zero or stale values');
  financeUnavailable=false;
  Object.assign(financeSummary,{grossCents:'0',refundCents:'0',netCents:'0',activeSubscriptions:0,paidInvoices:0,pendingAttribution:0});
  await page.locator('#commercial-finance-refresh').click();
  await page.waitForFunction(()=>document.querySelector('#commercial-net')?.textContent?.includes('0.00'));
  for(const id of ['gross','refund','net'])assert((await page.locator('#commercial-'+id).textContent()).includes('0.00'),'Verified empty ledger must display zero');
  await page.waitForTimeout(200);
  assert.deepEqual(unintended,[],'Every Studio section must avoid Supabase/Stripe/Resend requests');
  await page.evaluate(()=>document.querySelector('button[data-page="integrations"]').click());
  assert.equal(await page.locator('#page-integrations').isVisible(),true,'Integrations navigation');
  await page.locator('#system-health-check').click();
  await page.waitForFunction(()=>/Last checked|Última comprobación/.test(document.querySelector('#system-health-time')?.textContent||''));
  const health=await page.locator('#system-health-results').textContent();
  assert.match(health,/Neon \/ Worker/);
  assert.match(health,/Verified|Verificado/);
  assert.match(health,/Not ready|No preparada/,'Unconfigured mock push must not report healthy');
  assert.match(health,/Open provider to verify|Verificar en proveedor/,'Unmeasured providers must not be reported healthy');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await page.locator('#page-integrations').isVisible(),true,'Returning to the active tab must preserve the current section');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#app')?.hidden===false,{timeout:10000});
  assert.equal(await page.locator('#page-integrations').isVisible(),true,'last page restored after refresh');
  assert.equal(otpRequests,1,'Refresh must restore the verified session without another OTP');
  assert(studioCalls>=3,'signed-in navigation must call protected Worker');
  const logoutButton=label==='webkit-iphone'?'#mobile-logout':'#signout';
  await page.locator(logoutButton).click();
  await page.waitForFunction(()=>document.querySelector('#signin')?.hidden===false,{timeout:10000});
  assert.equal(await page.locator('#app').isVisible(),false,'UI closed on logout');
  assert.equal(logouts,1);
  await page.locator('#login-email').fill('owner@example.invalid');
  await page.locator('#login-submit').click();
  await page.locator('#login-otp').fill('123456');
  await page.locator('#login-submit').click();
  await page.waitForFunction(()=>document.querySelector('#app')?.hidden===false);
  assert.equal(otpRequests,2,'Explicit logout requires a fresh OTP');
  financeAllowed=false;
  await page.evaluate(()=>document.querySelector('button[data-page="products"]').click());
  await page.waitForFunction(()=>document.querySelector('#app')?.hidden===true);
  assert.equal(await page.locator('#commercial-finance').isVisible(),false,'Finance 403 must close owner workspace');
  for(const id of ['gross','refund','net'])assert.equal(await page.locator('#commercial-'+id).textContent(),'—','Forbidden finance cannot expose amounts');
  adminAllowed=false;
  await page.locator('#login-email').fill('owner@example.invalid');
  await page.locator('#login-submit').click();
  await page.waitForFunction(()=>document.querySelector('#login-error')?.textContent?.includes('administrator'),null,{timeout:10000});
  assert.equal(otpRequests,2,'An existing authenticated session denied admin access must not request another OTP');
  assert.equal(await page.locator('#login-otp').isVisible(),false,'Authorization denial is not an OTP challenge');
  assert.equal(await page.locator('#app').isVisible(),false,'403 must never display admin workspace');
  assert.deepEqual(unintended,[],'No data calls to Supabase/Stripe/Resend');
  assert.deepEqual(errors,[],'No unhandled JavaScript errors');
  console.log(label+': authenticated original UI, logout, 403 rejection, restored navigation, and zero Supabase calls verified under mocks.');
 }finally{await context.close();await browser.close();}
}
async function liveUnauthenticatedSmoke(engine,options,label){
 const browser=await engine.launch({headless:true});
 const context=await browser.newContext(options);
 const page=await context.newPage(),errors=[],forbidden=[];
 let stagingSessionRequests=0;
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(r.url().includes('supabase.co')||r.url().includes('api.stripe.com')||r.url().includes('api.resend.com')||r.url().startsWith(authUrl)||r.url().startsWith(workerUrl))forbidden.push(r.url());if(r.url().startsWith('https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth/get-session'))stagingSessionRequests++;if(r.url().includes('/email-otp/')||r.url().includes('/sign-in/email-otp'))forbidden.push('Unexpected OTP request');});
 try{
  const response=await page.goto('https://slg-api-oauth-staging.thelaunchera.workers.dev/studio-preview/',{waitUntil:'domcontentloaded',timeout:30000});
  assert.equal(response?.status(),200,'Published isolated Studio must respond HTTP 200');
  await page.locator('#login-form').waitFor({state:'visible',timeout:15000});
  assert.equal(await page.locator('#app').isVisible(),false,'No admin interface for unauthenticated browser');
  assert.equal(await page.locator('#page-integrations').count(),1,'Original Studio Integrations remains present');
  assert.equal(await page.locator('#studio-back').count(),1,'Mobile back navigation remains present');
  await page.waitForFunction(()=>document.querySelector('#login-error')?.textContent?.trim().length>0,null,{timeout:15000});
  const notice=await page.locator('#login-error').textContent();
  assert(!/Failed to fetch|NetworkError|CORS/i.test(notice||''),'Neon Auth bootstrap is reachable from isolated preview');
  assert(stagingSessionRequests>0,'Preview must restore session against isolated Neon staging Auth');
  assert.deepEqual(forbidden,[],'Unauthenticated staging Studio must not call production Auth, production Worker, Supabase, Stripe, Resend or OTP endpoints');
  assert.deepEqual(errors,[],'Live Studio bootstrap must not have uncaught JS errors');
  console.log(label+': real staging URL HTTP 200, original Studio rendered, auth gate visible, zero Supabase or Stripe calls; no OTP sent.');
 }finally{await context.close();await browser.close()}
}
try{
 if(process.argv.includes('--live-staging')){
  await liveUnauthenticatedSmoke(chromium,{viewport:{width:1350,height:900}},'live-chromium');
  await liveUnauthenticatedSmoke(webkit,{...devices['iPhone 13']},'live-webkit-iphone');
 }else{
  // Production UI contract: do not depend on a concurrent staging deployment.
  const html=await readFile(join(root,'self-love-gym/studio/index.html'),'utf8');
  const stagingEntry=await readFile('cloudflare/slg-api/staging-entry.mjs','utf8');
  const marker='const STUDIO_STAGING=location.pathname.startsWith("/studio-preview/");';
  assert.equal(html.split(marker).length,2,'Exactly one shared environment selector');
  assert(stagingEntry.includes(marker)&&stagingEntry.includes('const STUDIO_STAGING=true;'),'Isolated staging wrapper matches current Studio selector');
  await run(chromium,{viewport:{width:1350,height:900}},'chromium-desktop');
  await run(webkit,{...devices['iPhone 13']},'webkit-iphone');
 }
}finally{await new Promise(resolve=>server.close(resolve))}
