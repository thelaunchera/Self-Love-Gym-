import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname;const files={'/workout/restore.html':'text/html','/workout/progress-import.mjs':'text/javascript'};if(!files[path]){res.writeHead(404);res.end();return;}try{const data=await readFile('dist'+path);res.writeHead(200,{'Content-Type':files[path]});res.end(data);}catch{res.writeHead(500);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/workout/restore.html';
const KEY='self-love-gym-v1',SESSION='self-love-gym-active-session-v1';
try{for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 const browser=await engine.launch({headless:true});try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const now=Date.now(),old={date:'2026-12-05',program:'energy',at:now-2000},incoming={date:'2026-12-06',program:'foundation',at:now-1000};
 const existing={started:true,lang:'en',logs:[old],favorites:['energy'],goal:'stronger'};
 await page.goto(url);await page.evaluate(([k,v])=>localStorage.setItem(k,JSON.stringify(v)),[KEY,existing]);
 const raw={format:'slg-workout-v1',progress:{started:true,lang:'es',logs:[incoming,incoming],favorites:['foundation'],token:'fictional-never-import'},session:{id:'foundation',index:1,remaining:25,savedAt:now}};
 const upload=async data=>{await page.locator('#file').setInputFiles({name:'fictional.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});};
 for(let i=0;i<2;i++){await upload(raw);await page.locator('#apply:enabled').waitFor();await page.locator('#apply').click();await page.getByText('Progress restored / Progreso recuperado.',{exact:true}).waitFor();}
 const stored=await page.evaluate(([k,s])=>[JSON.parse(localStorage.getItem(k)),JSON.parse(localStorage.getItem(s))],[KEY,SESSION]);
 assert.deepEqual(stored[0].logs,[old,incoming]);assert.deepEqual(stored[0].favorites,['energy','foundation']);assert.equal(stored[0].lang,'en');assert.equal(stored[0].goal,'stronger');assert.equal(stored[0].token,undefined);assert.equal(stored[1].id,'foundation');
 await upload({...raw,progress:{...raw.progress,favorites:['invalid']}});await page.getByText(/Invalid backup or unavailable storage/).waitFor();assert(await page.locator('#apply').isDisabled());assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),KEY),stored[0]);
 assert.deepEqual(errors,[]);console.log('PASS: '+name+' mobile viewport restore, repeat import, invalid backup and existing progress');
 }finally{await browser.close();}
}}finally{await new Promise(resolve=>server.close(resolve));}
