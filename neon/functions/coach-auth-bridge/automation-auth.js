// Server-to-server authorization independent of coach JWTs and Supabase Vault.
// A dedicated high-entropy secret is supplied only through the runtime environment.
export async function authorizeAutomation(request,secret){
 if(typeof secret!=='string'||secret.length<32||secret.length>512)return false;
 if(request.method!=='POST'||request.headers.has('origin')||request.headers.has('cookie')||request.headers.has('authorization'))return false;
 const supplied=request.headers.get('x-slg-automation-token')||'';
 if(supplied.length<32||supplied.length>512)return false;
 const enc=new TextEncoder();
 const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(secret)));
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(supplied)));
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
 return diff===0;
}
