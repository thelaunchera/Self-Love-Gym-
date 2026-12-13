import {normalizeDesign,emailDesignDefaults} from "./studio-email-design.mjs";
const assetUrl=id=>id?"https://slg-api.thelaunchera.workers.dev/coach/email/asset/"+id:null;
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Design must be supplied from an authenticated coach-scoped registry, never from recipient input.
export function renderCoachEmail(row,design){
 const cfg={...emailDesignDefaults,...normalizeDesign(design)};
 const logo=cfg.logo_visible&&assetUrl(cfg.logo_asset_id);
 const photo=cfg.hero_visible&&assetUrl(cfg.hero_asset_id);
 const heading=logo?'<img src="'+esc(logo)+'" alt="'+esc(row.brand)+'" width="140" style="display:block;max-width:100%;height:auto;border:0">':'<strong style="color:'+cfg.accent+'">'+esc(row.brand)+'</strong>';
 return '<table role="presentation" lang="'+esc(row.locale)+'" width="100%" style="background:'+cfg.background+';font-family:Arial,sans-serif"><tr><td align="center" style="padding:20px"><table role="presentation" width="580" style="max-width:100%;width:100%;background:'+cfg.card+';color:'+cfg.text+'"><tr><td align="center" style="padding:24px">'+heading+'</td></tr>'+(photo?'<tr><td><img src="'+esc(photo)+'" alt="" width="580" style="display:block;width:100%;height:auto;border:0"></td></tr>':'')+'<tr><td style="padding:24px;line-height:1.7;overflow-wrap:anywhere">'+esc(row.body).replace(/\r?\n/g,"<br>")+'</td></tr></table></td></tr></table>';
}
