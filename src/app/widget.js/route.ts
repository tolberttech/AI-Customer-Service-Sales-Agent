import { env } from "@/server/env";

/** The one-line embed. It only creates a launcher and an iframe, so the host page's data stays out of reach. */
export function GET() {
  const js = `(function(){
var s=document.currentScript,k=s&&s.getAttribute("data-agent");if(!k||window.__asaWidget)return;window.__asaWidget=1;
var o=${JSON.stringify(env.APP_URL)},side=s.getAttribute("data-position")==="left"?"left":"right",color=/^#[0-9a-f]{6}$/i.test(s.getAttribute("data-color")||"")?s.getAttribute("data-color"):"#0b6b4f";
var b=document.createElement("button"),f=null,open=false;
b.type="button";b.setAttribute("aria-label","Open chat");b.setAttribute("aria-expanded","false");
b.style.cssText="all:initial;position:fixed;bottom:20px;"+side+":20px;width:58px;height:58px;border-radius:50%;cursor:pointer;z-index:2147483000;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 24px rgba(0,0,0,.22);background:"+color;
b.innerHTML='<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2.2-2.9A8 8 0 1 1 21 12z"/></svg>';
function layout(){if(!f)return;var m=window.innerWidth<520;f.style.cssText="position:fixed;border:0;z-index:2147483001;background:#fff;color-scheme:normal;"+(open?"display:block;":"display:none;")+(m?"inset:0;width:100%;height:100%;":"bottom:92px;"+side+":20px;width:384px;height:min(620px,calc(100vh - 112px));border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.24);")}
function toggle(v){open=v;if(!f){f=document.createElement("iframe");f.title="Chat";f.src=o+"/embed/"+encodeURIComponent(k);document.body.appendChild(f)}layout();b.setAttribute("aria-expanded",String(open));if(open)f.focus();else b.focus()}
b.onclick=function(){toggle(!open)};window.addEventListener("resize",layout);
window.addEventListener("message",function(e){if(f&&e.source===f.contentWindow&&e.origin===o&&e.data==="asa:close")toggle(false)});
function mount(){document.body.appendChild(b)}document.body?mount():document.addEventListener("DOMContentLoaded",mount);
})();`;
  return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
}
