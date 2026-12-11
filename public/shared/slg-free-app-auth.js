(() => {
  "use strict";
  const script=document.currentScript;
  const APP_ID=script?.dataset.appId||"";
  const APP_NAME=script?.dataset.appName||"Self Love Gym";
  const USE_NEON=script?.dataset.authProvider==="neon";
  const SUPABASE_URL="https://atrkarecooxkzmpkxrdu.supabase.co";
  const SUPABASE_KEY="sb_publishable_1gFrwfVfMlw1JkA1DRGb6g_eSLokc7H";
  const API=SUPABASE_URL+"/functions/v1/slg-app-email";
  const PENDING_KEY="slg-free-app-optin:"+APP_ID;
  const COOLDOWN_KEY="slg-free-app-auth-cooldown:"+APP_ID;
  function safeSessionGet(key){try{return window.sessionStorage.getItem(key)}catch{return null}}
  function safeSessionSet(key,value){try{window.sessionStorage.setItem(key,String(value));return true}catch{return false}}
  function safeSessionRemove(key){try{window.sessionStorage.removeItem(key)}catch{}}
  function safeLocalGet(key){try{return window.localStorage.getItem(key)}catch{return null}}
  const state={client:null,session:null,prefs:{marketingConsent:false},busy:false,email:"",verificationType:"",otpMode:false,cooldownUntil:Number(safeSessionGet(COOLDOWN_KEY)||0),cooldownTimer:null,accountOpen:false,root:null,account:null,handledUser:"",checking:false,restoring:true,paywall:false};
  const copy={
    en:{eyebrow:"WELCOME",title:"Welcome back",body:"Sign in with an email code.",fullName:"Full name",nameRequired:"Enter your full name.",nameSaved:"Your name has been saved.",saveName:"Save name",email:"Email address",consent:"Email me tips and updates (optional). Unsubscribe anytime.",button:"Send my sign-in code",sending:"Sending your code…",codeLabel:"Access code",verify:"Verify and continue",verifying:"Verifying…",changeEmail:"Use a different email",resend:"Send a new code",codeSent:"We sent a code to your email. Enter it below to continue.",invalidCode:"Enter the code from your email.",wait:"Please wait before requesting another link.",rateLimited:"Too many links were requested. Please wait 15 minutes before trying again.",sent:"Check your inbox. Open the sign-in link on this device to continue.",note:"Email updates are optional. You can use the app without subscribing.",local:"Your workout history and meal plan stay on this device for now.",paidTitle:"Your account is ready.",paidBody:"This app now requires an active purchase or subscription. You can unlock access securely with Stripe.",unlock:"Unlock access",signoutGate:"Sign out",account:"Account",signed:"Signed in as",updates:"Helpful tips and follow-up emails",save:"Save preferences",saved:"Your preferences have been saved.",signout:"Sign out",close:"Close",error:"We couldn’t sign you in just now. Please try again.",verified:"Your email is verified.",required:"Enter a valid email address."},
    es:{eyebrow:"BIENVENIDA",title:"Bienvenida",body:"Entra con tu código de acceso por correo.",fullName:"Nombre completo",nameRequired:"Escribe tu nombre completo.",nameSaved:"Tu nombre se guardó.",saveName:"Guardar nombre",email:"Correo electrónico",consent:"Recibir consejos y novedades (opcional). Cancela cuando quieras.",button:"Enviarme un código",sending:"Enviando tu código…",codeLabel:"Código de acceso",verify:"Verificar y continuar",verifying:"Verificando…",changeEmail:"Usar otro correo",resend:"Enviar otro código",codeSent:"Te enviamos un código de acceso. Escríbelo aquí para continuar.",invalidCode:"Escribe el código que recibiste por correo.",wait:"Espera un momento antes de solicitar otro enlace.",rateLimited:"Se solicitaron demasiados enlaces. Espera 15 minutos antes de intentarlo de nuevo.",sent:"Revisa tu correo. Abre el enlace de acceso en este dispositivo para continuar.",note:"Los correos son opcionales. Puedes usar la aplicación sin suscribirte.",local:"Por ahora, tu historial de entrenamientos y tu plan de comidas se guardan en este dispositivo.",paidTitle:"Tu cuenta está lista.",paidBody:"Esta aplicación ahora requiere una compra o suscripción activa. Puedes desbloquear el acceso de forma segura con Stripe.",unlock:"Desbloquear acceso",signoutGate:"Cerrar sesión",account:"Cuenta",signed:"Sesión iniciada como",updates:"Consejos y correos de seguimiento",save:"Guardar preferencias",saved:"Tus preferencias se guardaron.",signout:"Cerrar sesión",close:"Cerrar",error:"No pudimos iniciar tu sesión. Inténtalo de nuevo.",verified:"Tu correo quedó verificado.",required:"Escribe un correo válido."}
  };
  const locale=()=>document.documentElement.lang==="es"||safeLocalGet("better-eating-lang")==="es"||(()=>{try{return JSON.parse(safeLocalGet("self-love-gym-v1")||"{}").lang==="es"}catch{return false}})()?"es":"en";
  const t=k=>{if(k==="local"&&APP_ID==="self-love-gym-free")return locale()==="es"?"Por ahora, tu historial de entrenamientos se guarda en este dispositivo.":"Your workout history stays on this device for now.";return copy[locale()][k]||copy.en[k]||k;};
  let toastTimer=0;
  function showToast(message,kind="success"){
    if(!message)return;
    let toast=document.getElementById("slg-auth-toast");
    if(!toast){toast=document.createElement("div");toast.id="slg-auth-toast";toast.setAttribute("role","status");toast.setAttribute("aria-live","polite");document.body.append(toast);}
    if(document.activeElement?.matches("#slg-auth-card input"))document.activeElement.blur();
    toast.dataset.kind=kind;toast.textContent=message;toast.hidden=false;
    if(toastTimer)clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{toast.hidden=true;},5200);
  }
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function styles(){
    if(document.getElementById("slg-free-app-auth-style"))return;
    const style=document.createElement("style");style.id="slg-free-app-auth-style";
    style.textContent=`
      #slg-auth-overlay{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:18px;background:rgba(26,22,25,.72);backdrop-filter:blur(9px);-webkit-backdrop-filter:blur(9px)}
      #slg-auth-overlay[hidden],#slg-auth-card [hidden]{display:none!important}
      #slg-auth-card{--auth-accent:#a85e70;--auth-button:#242321;--auth-tint:#f4ece7;width:min(100%,470px);max-height:min(94dvh,820px);overflow:auto;background:#fffefa;color:#242321;border:1px solid #e8e0dc;border-radius:26px;padding:clamp(18px,4vw,28px);box-shadow:0 25px 80px rgba(0,0,0,.24);font:500 14px/1.55 system-ui,-apple-system,sans-serif}
      #slg-auth-card .slg-visual{position:relative;height:clamp(132px,23vw,174px);overflow:hidden;border-radius:18px;margin:0 0 22px;background:var(--auth-tint)}
      #slg-auth-card .slg-visual img{display:block;width:100%;height:100%;object-fit:cover;object-position:center 46%}
      #slg-auth-card .slg-visual:after{content:"";position:absolute;inset:35% 0 0;background:linear-gradient(180deg,transparent,rgba(22,18,20,.48))}
      #slg-auth-card .slg-visual-caption{position:absolute;z-index:1;left:15px;right:15px;bottom:13px;color:#fff;font:700 11px/1.3 system-ui,-apple-system,sans-serif;letter-spacing:.04em;text-shadow:0 1px 8px #0008}
      #slg-free-app-auth-root[data-app-id="self-love-gym-free"] #slg-auth-card{--auth-accent:#80658e;--auth-button:#342b3d;--auth-tint:#f0eaf2}
      #slg-free-app-auth-root[data-app-id="better-eating"] #slg-auth-card{--auth-accent:#a85e70;--auth-button:#242321;--auth-tint:#f4ece7}
      #slg-auth-card .slg-kicker{font-size:10px;font-weight:800;letter-spacing:2px;color:var(--auth-accent);margin:0 0 10px}
      #slg-auth-card h1{font-family:Georgia,serif;font-size:clamp(30px,8vw,40px);font-weight:500;line-height:1.08;letter-spacing:-.7px;margin:0 0 12px}
      #slg-auth-card p{color:#6e6863;margin:0 0 18px}
      #slg-auth-card label.slg-email-label{display:block;font-size:12px;font-weight:700;color:#4c4642;margin:18px 0 7px}
      #slg-auth-card input[type=email],#slg-auth-card input[type=text]{width:100%;min-height:52px;border:1px solid #d9d0ca;border-radius:12px;padding:12px 14px;font:600 18px/1.3 system-ui,-apple-system,sans-serif;color:#242321;background:white;box-sizing:border-box}#slg-auth-card #slg-auth-code{text-align:center;letter-spacing:.38em;font-variant-numeric:tabular-nums}#slg-auth-card .slg-code-destination{font-size:13px;margin:8px 0 14px}#slg-auth-card .slg-secondary{display:block;width:100%;min-height:42px;border:0;background:transparent;color:#6e6863;font:600 13px system-ui;margin-top:8px}
      #slg-auth-card .slg-consent{display:flex;align-items:flex-start;gap:10px;margin:16px 0 12px;color:#4e4944;font-size:12px;line-height:1.5}
      #slg-auth-card .slg-consent input{width:18px;height:18px;flex:0 0 18px;margin:1px 0 0;accent-color:var(--auth-accent)}
      #slg-auth-card .slg-primary{width:100%;min-height:49px;border:0;border-radius:14px;background:var(--auth-button);color:#fffefa;font:700 14px system-ui;letter-spacing:.3px;margin-top:8px;padding:12px 16px}
      #slg-auth-card .slg-primary:disabled{opacity:.55;cursor:wait}
      #slg-auth-card .slg-fine{font-size:11px;line-height:1.55;margin:14px 0 0;color:#827a74}
      #slg-auth-message{min-height:20px;margin:12px 0 0;font-size:12px;color:#7b5363}
      #slg-auth-toast{position:fixed;z-index:2147483600;top:max(14px,env(safe-area-inset-top));left:0;right:0;margin-inline:auto;box-sizing:border-box;width:calc(100% - 28px);max-width:560px;overflow-wrap:anywhere;pointer-events:none;padding:12px 14px;border:1px solid #d7e4d8;border-radius:15px;background:#f4fbf5;color:#23452d;box-shadow:0 12px 36px rgba(0,0,0,.18);font:600 13px/1.5 system-ui,-apple-system,sans-serif;text-align:center}
      #slg-auth-toast[data-kind="error"]{border-color:#ead0d0;background:#fff5f4;color:#873b3b}
      #slg-auth-toast[hidden]{display:none}
      #slg-account-button{position:static;flex:0 0 auto;border:1px solid rgba(36,35,33,.16);background:#fffefa;color:#242321;border-radius:999px;padding:10px 15px;font:700 12px system-ui;box-shadow:0 6px 24px rgba(0,0,0,.13)}
      #slg-account-panel{position:fixed;z-index:2147482500;right:max(14px,env(safe-area-inset-right));top:max(76px,calc(env(safe-area-inset-top) + 60px));max-height:calc(100dvh - 100px);overflow:auto;width:min(340px,calc(100vw - 28px));padding:18px;background:#fffefa;color:#242321;border:1px solid #e8e0dc;border-radius:18px;box-shadow:0 16px 48px rgba(0,0,0,.2);font:500 13px/1.5 system-ui,-apple-system,sans-serif}
      @media(max-width:600px){.top-right:has(#slg-account-button) .free-label{display:none}.top-right:has(#slg-account-button),.topbar-right:has(#slg-account-button){flex-wrap:wrap;justify-content:flex-end}#slg-account-button{padding:8px 10px;box-shadow:none;white-space:nowrap}}
      #slg-account-panel p{margin:0 0 10px;color:#6e6863;overflow-wrap:anywhere}
      #slg-account-panel .slg-profile-name{display:block;font-weight:700;font-size:12px;margin:12px 0 8px;color:#3e3935}
      #slg-account-panel .slg-profile-name input{display:block;width:100%;height:44px;margin-top:6px;padding:10px 12px;border:1px solid #d9d0ca;border-radius:10px;font:500 16px system-ui;color:#242321;background:white;box-sizing:border-box}
      #slg-account-panel label{display:flex;gap:10px;align-items:flex-start;margin:14px 0;color:#3e3935}
      #slg-account-panel input{width:18px;height:18px;flex:0 0 18px;accent-color:#8d596d}
      #slg-account-panel button{border:0;border-radius:999px;padding:10px 14px;font:700 12px system-ui;cursor:pointer}
      #slg-account-panel .slg-save{background:#242321;color:white;margin-right:6px}
      #slg-account-panel .slg-out{background:#eee9e5;color:#242321}
      #slg-account-panel .slg-close{float:right;background:transparent;color:#777;padding:3px 6px}
      @media(prefers-reduced-motion:no-preference){#slg-auth-card{animation:slgAuthIn .24s ease-out}@keyframes slgAuthIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}}
    
      #slg-auth-overlay{display:flex;align-items:flex-start;justify-content:center;overflow-y:auto;overscroll-behavior:contain;padding: max(12px,env(safe-area-inset-top)) 12px max(16px,env(safe-area-inset-bottom));background:#f5f0f3;backdrop-filter:none;-webkit-backdrop-filter:none}
      #slg-auth-card{margin:0 auto;max-height:none;overflow:visible;padding:18px;border-radius:22px;box-shadow:none;animation:none!important;min-width:0;box-sizing:border-box;max-width:100%;line-height:1.4}
      #slg-auth-card .slg-visual{height:104px;margin-bottom:12px;border-radius:14px}
      #slg-auth-card .slg-kicker{margin-bottom:4px;letter-spacing:1px}
      #slg-auth-card h1{font:700 25px/1.15 system-ui;margin:0 0 6px}
      #slg-auth-card p{margin-bottom:10px}
      #slg-auth-card label.slg-email-label{margin:10px 0 5px}
      #slg-auth-card input[type=email],#slg-auth-card input[type=text]{font-size:16px!important;min-height:46px;padding:10px 12px}
      #slg-auth-card .slg-consent{margin:10px 0 6px}
      #slg-auth-card .slg-primary{min-height:46px;margin-top:5px}
      #slg-auth-card .slg-fine{margin-top:7px;font-size:11px}
      #slg-auth-message:empty{display:none}
      #slg-auth-card button{touch-action:manipulation}
      @media(min-width:768px){#slg-auth-overlay{padding:clamp(28px,5vh,64px) 24px 32px}#slg-auth-card{box-sizing:border-box;width:min(100%,620px);padding:32px 36px;border-radius:28px;font-size:16px}#slg-auth-card .slg-visual{height:clamp(150px,20vh,200px);margin-bottom:20px}#slg-auth-card h1{font-size:34px}#slg-auth-card label.slg-email-label{font-size:15px;margin:14px 0 7px}#slg-auth-card input[type=email],#slg-auth-card input[type=text]{min-height:54px;font-size:18px}#slg-auth-card .slg-primary,#slg-auth-card .slg-secondary{min-height:52px;font-size:16px}#slg-auth-card .slg-consent,#slg-auth-card .slg-fine{font-size:13px}}
`;
    document.head.append(style);
  }
  function makeRoot(){
    if(state.root)return;styles();
    const root=document.createElement("div");root.id="slg-free-app-auth-root";root.dataset.appId=APP_ID;
    root.innerHTML='<div id="slg-auth-overlay" hidden role="dialog" aria-modal="true" aria-labelledby="slg-auth-title"><div id="slg-auth-card"><div class="slg-visual"><img id="slg-auth-visual" alt="" loading="eager"><span class="slg-visual-caption" id="slg-auth-visual-caption"></span></div><p class="slg-kicker" id="slg-auth-kicker"></p><h1 id="slg-auth-title"></h1><p id="slg-auth-body"></p><form id="slg-auth-form"><div id="slg-auth-email-step"><label class="slg-email-label" for="slg-auth-name" id="slg-auth-name-label"></label><input id="slg-auth-name" type="text" autocomplete="name" required maxlength="80" placeholder="Your first and last name"><label class="slg-email-label" for="slg-auth-email" id="slg-auth-email-label"></label><input id="slg-auth-email" type="email" autocomplete="email" required maxlength="180" placeholder="you@example.com"><label class="slg-consent"><input id="slg-auth-consent" type="checkbox"><span id="slg-auth-consent-copy"></span></label><button class="slg-primary" id="slg-auth-submit" type="button"></button><button class="slg-secondary" id="slg-auth-return" type="button"></button></div><div id="slg-auth-code-step" hidden><p id="slg-auth-code-destination" class="slg-code-destination"></p><label class="slg-email-label" for="slg-auth-code" id="slg-auth-code-label"></label><input id="slg-auth-code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" minlength="6" required disabled placeholder="123456"><button class="slg-primary" id="slg-auth-verify" type="button"></button><button class="slg-secondary" id="slg-auth-resend" type="button"></button><button class="slg-secondary" id="slg-auth-change" type="button"></button></div><p id="slg-auth-message" aria-live="polite"></p></form><button class="slg-primary" id="slg-auth-buy" type="button" hidden></button><button id="slg-auth-signout" type="button" hidden style="margin-top:10px;border:0;background:transparent;color:#6e6863;font:600 12px system-ui"></button><p class="slg-fine" id="slg-auth-note"></p><p class="slg-fine" id="slg-auth-local"></p></div></div>';
    const visual=APP_ID==="better-eating"
      ?{src:"https://images.unsplash.com/photo-1490645935967-10de6ba17061?auto=format&fit=crop&w=1200&q=85",alt:"Fresh, colorful ingredients ready for a balanced meal",caption:locale()==="es"?"Un plan sencillo. Una semana mejor.":"A little plan. A better week."}
      :{src:"https://images.unsplash.com/photo-1517836357463-d25dfeac3438?auto=format&fit=crop&w=1200&q=85",alt:"A woman enjoying an energizing workout",caption:locale()==="es"?"Muévete a tu ritmo.":"Move at your own pace."};
    root.querySelector("#slg-auth-visual").src=visual.src;root.querySelector("#slg-auth-visual").alt=visual.alt;root.querySelector("#slg-auth-visual-caption").textContent=visual.caption;
    document.body.append(root);state.root=root;root.querySelector("#slg-auth-form").addEventListener("submit",sendLink);root.querySelector("#slg-auth-submit").addEventListener("click",sendLink);root.querySelector("#slg-auth-verify").addEventListener("click",verifyCode);root.querySelector("#slg-auth-resend").addEventListener("click",resendCode);root.querySelector("#slg-auth-change").addEventListener("click",changeEmail);root.querySelector("#slg-auth-buy").addEventListener("click",startCheckout);root.querySelector("#slg-auth-signout").addEventListener("click",()=>state.client.auth.signOut());root.querySelector("#slg-auth-return").addEventListener("click",async()=>{if(state.busy)return;if(state.returning){state.returning=false;renderGate();root.querySelector("#slg-auth-name").focus();return;}state.returning=true;renderGate();const field=root.querySelector("#slg-auth-email"),msg=root.querySelector("#slg-auth-message");field.focus();try{const {data,error}=await state.client.auth.getSession();if(error)throw error;if(data?.session){await handleSession(data.session);return;}}catch(err){msg.textContent=err?.message||t("error");}});renderGate();
  }
  function renderGate(){
    if(!state.root)return;const q=id=>state.root.querySelector("#"+id);
    q("slg-auth-kicker").textContent=APP_ID==="better-eating"?"BETTER EATING":"SELF LOVE GYM";q("slg-auth-title").textContent=state.paywall?t("paidTitle"):t("title");q("slg-auth-body").textContent=state.paywall?t("paidBody"):t("body");
    const visualCaption=q("slg-auth-visual-caption");if(visualCaption)visualCaption.textContent=APP_ID==="better-eating"?(locale()==="es"?"Un plan sencillo. Una semana mejor.":"A little plan. A better week."):(locale()==="es"?"Muévete a tu ritmo.":"Move at your own pace.");
    q("slg-auth-form").hidden=state.paywall;q("slg-auth-buy").hidden=!state.paywall;q("slg-auth-buy").textContent=t("unlock");q("slg-auth-signout").hidden=!state.paywall;q("slg-auth-signout").textContent=t("signoutGate");q("slg-auth-name-label").textContent=t("fullName");q("slg-auth-name").hidden=!!state.returning;q("slg-auth-name").required=!state.returning;q("slg-auth-name-label").hidden=!!state.returning;if(!q("slg-auth-name").value)q("slg-auth-name").value=state.fullName||safeLocalGet("slg-coach-name")||"";q("slg-auth-email-label").textContent=t("email");q("slg-auth-consent-copy").textContent=t("consent");q("slg-auth-code-label").textContent=t("codeLabel");q("slg-auth-verify").textContent=state.busy?t("verifying"):t("verify");q("slg-auth-change").textContent=t("changeEmail");q("slg-auth-resend").textContent=t("resend");q("slg-auth-resend").disabled=state.busy||state.cooldownUntil>Date.now();q("slg-auth-email-step").hidden=state.otpMode;q("slg-auth-code-step").hidden=!state.otpMode;q("slg-auth-code").disabled=!state.otpMode;
    q("slg-auth-return").textContent=state.returning?(locale()==="es"?"Crear cuenta":"Sign up"):(locale()==="es"?"Volver a entrar":"Log back in");q("slg-auth-return").disabled=state.busy;
    const cooling=state.cooldownUntil>Date.now();q("slg-auth-submit").textContent=state.busy?t("sending"):(cooling?t("wait"):t("button"));q("slg-auth-submit").disabled=state.busy||cooling;
    q("slg-auth-note").textContent=t("note");q("slg-auth-local").textContent=t("local");
  }
  async function sendLink(e,resend=false){
    e.preventDefault();if(state.busy)return;
    if(state.otpMode&&!resend)return;const email=resend?state.email:state.root.querySelector("#slg-auth-email").value.trim().toLowerCase(),fullName=resend?state.fullName:state.root.querySelector("#slg-auth-name").value.trim().replace(/\s+/g," "),consent=state.root.querySelector("#slg-auth-consent").checked,msg=state.root.querySelector("#slg-auth-message");
    if((!fullName&&!state.returning)||fullName.length>80){msg.textContent=t("nameRequired");showToast(msg.textContent,"error");return;}state.fullName=fullName;if(fullName){try{localStorage.setItem("slg-coach-name",fullName)}catch{}}if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){msg.textContent=t("required");return;}
    if(state.cooldownUntil>Date.now()){msg.textContent=t("wait");showToast(msg.textContent,"error");return;}
    state.busy=true;state.cooldownUntil=Date.now()+60000;safeSessionSet(COOLDOWN_KEY,String(state.cooldownUntil));
    if(state.cooldownTimer)clearTimeout(state.cooldownTimer);
    state.cooldownTimer=setTimeout(()=>{state.cooldownUntil=0;safeSessionRemove(COOLDOWN_KEY);renderGate();},61000);
    renderGate();msg.textContent="";
    try{
      if(consent)safeSessionSet(PENDING_KEY,"1");else safeSessionRemove(PENDING_KEY);
      let verificationType="neon",sentMessage=t("codeSent");
      if(USE_NEON){
        const existing=await state.client.auth.getSession();
        if(existing.error)throw existing.error;
        if(existing.data?.session){
          safeSessionRemove(PENDING_KEY);
          state.otpMode=false;state.cooldownUntil=0;safeSessionRemove(COOLDOWN_KEY);
          if(state.cooldownTimer)clearTimeout(state.cooldownTimer);
          await handleSession(existing.data.session);
          return;
        }
        await state.client.auth.sendOtp(email);
      }else{
        const response=await fetch(SUPABASE_URL+"/functions/v1/slg-app-auth-link",{method:"POST",headers:{"Content-Type":"application/json",apikey:SUPABASE_KEY},body:JSON.stringify({appId:APP_ID,email,locale:locale()})});
        const result=await response.json().catch(()=>({}));
        if(!response.ok||result.ok!==true){
          if(response.status===429){
            state.cooldownUntil=Date.now()+15*60*1000;safeSessionSet(COOLDOWN_KEY,String(state.cooldownUntil));
            if(state.cooldownTimer)clearTimeout(state.cooldownTimer);
            state.cooldownTimer=setTimeout(()=>{state.cooldownUntil=0;safeSessionRemove(COOLDOWN_KEY);renderGate();},15*60*1000+500);
          }
          throw new Error(response.status===429?(result.error||t("rateLimited")):(result.error||t("error")));
        }
        verificationType=String(result.verificationType||"");
        sentMessage=result.message||t("codeSent");
      }
      state.email=email;state.verificationType=verificationType;
      if(!["signup","magiclink","neon"].includes(state.verificationType))throw new Error(t("error"));
      state.otpMode=true;state.root.querySelector("#slg-auth-code-destination").textContent=(locale()==="es"?"Código enviado a ":"Code sent to ")+email;state.root.querySelector("#slg-auth-code").value="";msg.textContent=sentMessage;showToast(msg.textContent,"success");
    }catch(err){safeSessionRemove(PENDING_KEY);msg.textContent=err?.message||t("error");showToast(msg.textContent,"error");}
    finally{state.busy=false;renderGate();}
  }
  async function verifyCode(){
    if(state.busy||!state.otpMode)return;
    const token=state.root.querySelector("#slg-auth-code").value.replace(/\D/g,"").slice(0,8),msg=state.root.querySelector("#slg-auth-message");
    if(!/^\d{6,8}$/.test(token)){msg.textContent=t("invalidCode");showToast(msg.textContent,"error");return;}
    state.busy=true;renderGate();msg.textContent="";
    try{const {data,error}=await state.client.auth.verifyOtp({email:state.email,token,type:state.verificationType});if(error)throw error;if(!data?.session)throw new Error(t("error"));state.session=data.session;await handleSession(data.session);if(state.root?.querySelector("#slg-auth-overlay")?.hidden)showToast(t("verified"),"success");}
    catch(err){msg.textContent=err?.message||t("error");showToast(msg.textContent,"error");}
    finally{state.busy=false;renderGate();}
  }
  async function resendCode(){if(state.busy||!state.email)return;await sendLink({preventDefault(){}},true);}
  function changeEmail(){state.otpMode=false;state.email="";state.verificationType="";state.root.querySelector("#slg-auth-code").value="";state.root.querySelector("#slg-auth-message").textContent="";renderGate();}
  async function callBilling(payload){
    if(USE_NEON){if(payload.action!=="access")throw Error("Checkout unavailable until commercial migration is complete");return state.client.callWorker("/apps/access",{appId:APP_ID});}
    const {data}=await state.client.auth.getSession(),session=data?.session;if(!session?.access_token)throw new Error(t("error"));
    const r=await fetch(SUPABASE_URL+"/functions/v1/slg-app-billing",{method:"POST",headers:{"Content-Type":"application/json",apikey:SUPABASE_KEY,Authorization:"Bearer "+session.access_token},body:JSON.stringify({...payload,appId:APP_ID})});
    const result=await r.json().catch(()=>({}));if(!r.ok)throw new Error(result.error||t("error"));return result;
  }
  async function startCheckout(){
    const button=state.root.querySelector("#slg-auth-buy");button.disabled=true;button.textContent=t("sending");
    try{const result=await callBilling({action:"checkout"});if(!result.url)throw new Error(t("error"));location.assign(result.url);}
    catch(err){const message=state.root.querySelector("#slg-auth-message");message.textContent=err?.message||t("error");button.disabled=false;button.textContent=t("unlock");}
  }
  async function callApi(payload){
    if(USE_NEON){if(!["register","preferences"].includes(payload.action))throw Error("Unsupported account operation");return state.client.callWorker("/apps/preferences",{...payload,appId:APP_ID,locale:locale()});}
    const {data}=await state.client.auth.getSession(),session=data?.session;if(!session?.access_token)throw new Error(t("error"));
    const r=await fetch(API,{method:"POST",headers:{"Content-Type":"application/json",apikey:SUPABASE_KEY,Authorization:"Bearer "+session.access_token},body:JSON.stringify({...payload,appId:APP_ID,locale:locale()})});
    const result=await r.json().catch(()=>({}));if(!r.ok)throw new Error(result.error||t("error"));return result;
  }
  async function handleSession(session){
    if(!session?.user){state.session=null;state.handledUser="";state.paywall=false;hideGate(false);return;}
    state.session=session;try{localStorage.setItem("slg-last-email",session.user.email||"")}catch{}const uid=session.user.id;if(state.handledUser===uid){if(!state.paywall)hideGate(true);return;}if(state.checking)return;state.checking=true;
    try{
      if(new URLSearchParams(location.search).get("studio")==="1"){if(USE_NEON)throw Error("Studio access must use the dedicated admin login");const {data:who,error:identityError}=await state.client.auth.getUser();if(identityError||!who?.user)throw new Error(t("error"));const {data:admin,error:adminError}=await state.client.from("app_admins").select("user_id").eq("user_id",who.user.id).maybeSingle();if(adminError||!admin)throw new Error("Studio administrator access required");state.paywall=false;state.handledUser=uid;hideGate(true);return;}
      const access=await callBilling({action:"access"});
      if(access.accessMode==="paid"&&!access.allowed){state.paywall=true;hideGate(false);renderGate();state.root.querySelector("#slg-auth-message").textContent=locale()==="es"?"Inicia el pago para activar tu acceso.":"Complete checkout to activate your access.";return;}
      state.paywall=false;
      const profileName=state.fullName||safeLocalGet("slg-coach-name")||session.user.user_metadata?.full_name||"";
      if(profileName&&profileName!==session.user.user_metadata?.full_name){const {data:updated,error:profileError}=await state.client.auth.updateUser({data:{full_name:profileName}});if(profileError)throw profileError;state.session={...session,user:updated.user};}
      const consent=safeSessionGet(PENDING_KEY)==="1";safeSessionRemove(PENDING_KEY);
      state.prefs=await callApi({action:"register",marketingConsent:consent});state.handledUser=uid;hideGate(true);renderAccount();
      if(USE_NEON&&APP_ID==="better-eating"&&new URLSearchParams(location.search).get("account")==="1"){
        const url=new URL(location.href);url.searchParams.delete("account");history.replaceState(history.state,"",url.pathname+url.search+url.hash);togglePanel(true);
      }
    }catch(err){state.handledUser="";const message=state.root?.querySelector("#slg-auth-message");if(message)message.textContent=err?.message||t("error");if(state.restoring){showRestoreError();}else{hideGate(false);}}finally{state.checking=false;}
  }
  function finishRestore(){state.restoring=false;document.getElementById("slg-startup")?.remove();}
  function hideGate(signedIn){const overlay=state.root?.querySelector("#slg-auth-overlay");if(overlay)overlay.hidden=!!signedIn;finishRestore();if(signedIn)renderAccount();else removeAccount();}
  function showRestoreError(){const splash=document.getElementById("slg-startup");if(!splash)return;const msg=splash.querySelector("[data-slg-loading]");if(msg)msg.textContent=locale()==="es"?"No pudimos comprobar tu sesión. Inténtalo de nuevo.":"We could not verify your session. Please try again.";const retry=splash.querySelector("button");if(retry)retry.hidden=false;}
  function removeAccount(){state.account?.remove();state.account=null;document.getElementById("slg-account-button")?.remove();document.getElementById("slg-account-panel")?.remove();}
  function renderAccount(){if(!state.session)return;if(!state.account){const btn=document.createElement("button");btn.id="slg-account-button";btn.type="button";btn.addEventListener("click",()=>togglePanel());state.account=btn;}const host=document.querySelector(".top-right,.topbar-right")||document.querySelector("main#app");if(host&&!host.contains(state.account)){host.append(state.account);}state.account.textContent=state.session.user.user_metadata?.full_name||t("account");if(state.accountOpen)togglePanel(true);}
  function togglePanel(force){
    if(!state.session)return;const existing=document.getElementById("slg-account-panel");if(existing&&!force){existing.remove();state.accountOpen=false;return;}existing?.remove();state.accountOpen=true;
    const panel=document.createElement("section");panel.id="slg-account-panel";const checked=!!state.prefs.marketingConsent;
    panel.innerHTML='<button type="button" class="slg-close" aria-label="'+esc(t("close"))+'">×</button><p><strong>'+esc(t("signed"))+'</strong><br>'+esc(state.session.user.email)+'</p><label class="slg-profile-name">'+esc(t("fullName"))+'<input id="slg-account-name" type="text" maxlength="80" autocomplete="name" required value="'+esc(state.session.user.user_metadata?.full_name||state.fullName||"")+'"></label><label><input id="slg-account-optin" type="checkbox" '+(checked?"checked":"")+'><span>'+esc(t("updates"))+'</span></label><p id="slg-account-message" aria-live="polite"></p><button type="button" class="slg-save-name">'+esc(t("saveName"))+'</button><button type="button" class="slg-save">'+esc(t("save"))+'</button><button type="button" class="slg-out">'+esc(t("signout"))+'</button>';
    document.body.append(panel);panel.querySelector(".slg-close").addEventListener("click",()=>togglePanel());panel.querySelector(".slg-save-name").addEventListener("click",async()=>{const input=panel.querySelector("#slg-account-name"),msg=panel.querySelector("#slg-account-message"),button=panel.querySelector(".slg-save-name"),name=input.value.trim().replace(/\s+/g," ");if(!name||name.length>80){msg.textContent=t("nameRequired");return;}button.disabled=true;try{const {data,error}=await state.client.auth.updateUser({data:{full_name:name}});if(error)throw error;state.session={...state.session,user:data.user};state.fullName=name;try{localStorage.setItem("slg-coach-name",name)}catch{}msg.textContent=t("nameSaved");renderAccount();}catch(err){msg.textContent=err?.message||t("error");}finally{button.disabled=false;}});
    panel.querySelector(".slg-save").addEventListener("click",async()=>{const enabled=panel.querySelector("#slg-account-optin").checked,msg=panel.querySelector("#slg-account-message"),save=panel.querySelector(".slg-save");save.disabled=true;try{state.prefs=await callApi({action:"preferences",marketingConsent:enabled});msg.textContent=t("saved");}catch(err){msg.textContent=err?.message||t("error");}finally{save.disabled=false;}});
    panel.querySelector(".slg-out").addEventListener("click",async()=>{await state.client.auth.signOut();});
  }
  async function start(){
    if(!APP_ID||(USE_NEON?(!window.SLGNeonFreeApp?.createClient||!script?.dataset.apiBase):!window.supabase?.createClient)){showRestoreError();return;}makeRoot();state.root.querySelector("#slg-auth-email").value=safeLocalGet("slg-last-email")||"";
    if(state.cooldownUntil>Date.now()){state.cooldownTimer=setTimeout(()=>{state.cooldownUntil=0;safeSessionRemove(COOLDOWN_KEY);renderGate();},state.cooldownUntil-Date.now()+100);}
    state.client=USE_NEON?window.SLGNeonFreeApp.createClient(script.dataset.apiBase):window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{...(new URLSearchParams(location.search).get("studio")==="1"?{storageKey:"slg-studio-owner-v1"}:{}),persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:"implicit"}});
    state.client.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT"){state.session=null;state.handledUser="";state.paywall=false;hideGate(false);return;}if(!state.restoring&&session&&(event==="SIGNED_IN"||event==="INITIAL_SESSION"))setTimeout(()=>handleSession(session),0);});
    try{const {data,error}=await state.client.auth.getSession();if(error)throw error;if(data?.session)await handleSession(data.session);else hideGate(false);}catch{showRestoreError();}
    new MutationObserver((records)=>{if(records.some(record=>record.type==="attributes"&&record.attributeName==="lang")&&state.root&&!state.session)renderGate();if(state.account&&state.session){const host=document.querySelector(".top-right,.topbar-right")||document.querySelector("main#app");if(host&&!host.contains(state.account))host.append(state.account);const label=state.session.user.user_metadata?.full_name||t("account");if(state.account.textContent!==label)state.account.textContent=label;}}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:["lang"]});
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();