import { randomToken } from "@/server/crypto";
import { env } from "@/server/env";
import { widgetAgent, type WidgetTheme } from "@/server/widget";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Black or white, whichever reads better on the brand colour. */
function ink(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#111" : "#fff";
}

/**
 * The chat window: one small self-contained page (no framework, no web fonts) because many
 * visitors are on metered mobile data. All message text is written with textContent.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const agent = await widgetAgent((await params).key);
  if (!agent) return new Response("Chat not found", { status: 404 });
  const theme = agent.widget as WidgetTheme;
  const color = /^#[0-9a-f]{6}$/i.test(theme.color ?? "") ? theme.color! : "#0b6b4f";
  const nonce = randomToken(16);
  const ancestors = agent.allowedDomains.length ? agent.allowedDomains.flatMap((d) => [`https://${d}`, `https://*.${d}`]).concat(env.APP_URL).join(" ") : "*";
  const config = JSON.stringify({ api: `/api/widget/${agent.publicKey}`, store: `asa:${agent.publicKey}` }).replace(/</g, "\\u003c");

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(theme.title || agent.name)}</title>
<style nonce="${nonce}">
:root{--c:${color};--ci:${ink(color)};--bg:#fff;--fg:#17211d;--mut:#5c6963;--line:#dfe6e2;--bub:#eff3f1}
@media(prefers-color-scheme:dark){:root{--bg:#131917;--fg:#ecf1ee;--mut:#9daaa4;--line:#2a3430;--bub:#1f2825}}
*{box-sizing:border-box}html,body{height:100%;margin:0}body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg);display:flex;flex-direction:column}
header{background:var(--c);color:var(--ci);padding:14px 16px;display:flex;align-items:center;gap:12px}header div{flex:1;min-width:0}h1{font-size:16px;line-height:1.3;margin:0}header p{margin:0;font-size:13px;opacity:.88}
button{font:inherit;cursor:pointer}#x{background:none;border:0;color:inherit;width:36px;height:36px;border-radius:8px;font-size:22px;line-height:1}
#log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}
.m{max-width:84%;padding:9px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bub);align-self:flex-start;border-bottom-left-radius:4px}.m a{color:inherit}
.m.you{background:var(--c);color:var(--ci);align-self:flex-end;border-radius:14px 14px 4px 14px}.who{display:block;font-size:12px;color:var(--mut);margin-bottom:2px}
.note{align-self:center;font-size:13px;color:var(--mut);text-align:center}.note button{background:none;border:0;color:inherit;text-decoration:underline}
#t{display:none;gap:4px;padding:13px}#t.on{display:flex}#t i{width:7px;height:7px;border-radius:50%;background:var(--mut);animation:b 1.2s infinite}#t i:nth-child(2){animation-delay:.15s}#t i:nth-child(3){animation-delay:.3s}
@keyframes b{0%,60%,100%{opacity:.35}30%{opacity:1}}@media(prefers-reduced-motion:reduce){#t i{animation:none}}
form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--line)}textarea{flex:1;resize:none;border:1px solid var(--line);border-radius:10px;padding:9px 12px;font:inherit;font-size:16px;background:var(--bg);color:var(--fg);max-height:110px}
textarea:focus-visible,button:focus-visible{outline:2px solid var(--c);outline-offset:2px}form button{border:0;border-radius:10px;background:var(--c);color:var(--ci);padding:0 16px;font-weight:600}form button:disabled{opacity:.5}
footer{font-size:12px;color:var(--mut);text-align:center;padding:0 12px 10px}
</style></head><body>
<header><div><h1>${esc(theme.title || agent.name)}</h1><p>${esc(theme.subtitle || `AI assistant for ${agent.workspace.name}`)}</p></div><button id="x" type="button" aria-label="Close chat">&times;</button></header>
<main id="log" role="log" aria-live="polite" aria-label="Conversation"><div id="t" class="m" role="status" aria-label="Typing"><i></i><i></i><i></i></div></main>
<form id="f"><textarea id="i" rows="1" maxlength="2000" placeholder="Type a message" aria-label="Message" required></textarea><button id="s">Send</button></form>
<footer>${agent.workspace.isDemo ? "Demo shop: its products and orders are sample data. " : ""}Replies are written by AI and can be wrong. Please don't share passwords or card details.</footer>
<script nonce="${nonce}">(function(){
var C=${config},$=function(i){return document.getElementById(i)},log=$("log"),typing=$("t"),input=$("i"),send=$("s"),seen={},last="",mem=null,busy=false,rated=false,status="AI",ok=false,opening=null,queued=null;
function token(v){try{if(v)localStorage.setItem(C.store,v);return localStorage.getItem(C.store)||mem}catch(e){if(v)mem=v;return mem}}
function api(path,opt){opt=opt||{};opt.headers={"content-type":"application/json"};if(token())opt.headers["x-visitor"]=token();return fetch(C.api+path,opt).then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok){var e=new Error(d.error||"Something went wrong. Please try again.");e.status=r.status;throw e}return d})})}
function bottom(){log.scrollTop=log.scrollHeight}
function fill(el,text){text.split(/(https?:\\/\\/[^\\s]+)/).forEach(function(p,i){if(i%2){var a=document.createElement("a");a.href=p;a.target="_blank";a.rel="noopener noreferrer";a.textContent=p;el.appendChild(a)}else el.appendChild(document.createTextNode(p))})}
function add(m,first){if(m.id){if(seen[m.id])return;seen[m.id]=1}if(m.at&&m.at>last)last=m.at;var d=document.createElement("div");d.className="m "+m.from;if(m.from==="staff"){var w=document.createElement("span");w.className="who";w.textContent="Team member";d.appendChild(w)}fill(d,m.text);log.insertBefore(d,first||typing);bottom();return d}
function note(text,label,fn){var d=document.createElement("div");d.className="note";d.setAttribute("role","status");d.textContent=text+" ";if(label){var b=document.createElement("button");b.type="button";b.textContent=label;b.onclick=function(){d.remove();fn()};d.appendChild(b)}log.insertBefore(d,typing);bottom()}
function setStatus(s){if(s==="RESOLVED"&&status!=="RESOLVED"&&!rated){rate()}status=s}
function rate(){var d=document.createElement("div");d.className="note";d.appendChild(document.createTextNode("How did we do? "));for(var n=1;n<=5;n++)(function(n){var b=document.createElement("button");b.type="button";b.textContent=n;b.setAttribute("aria-label",n+" out of 5");b.onclick=function(){rated=true;api("/messages",{method:"POST",body:JSON.stringify({rating:n})}).then(function(){d.textContent="Thank you for your feedback."})};d.appendChild(b)})(n);log.insertBefore(d,typing);bottom()}
function start(){return opening=opening||api("/session",{method:"POST"}).then(function(d){ok=true;opening=null;if(d.token)token(d.token);d.messages.forEach(function(m){add(m,queued)});queued=null;setStatus(d.status)},function(e){opening=null;throw e})}
function open(){return start().catch(function(e){if(!busy)note(e.message,"Try again",open)})}
function deliver(text,id,again){return(ok?Promise.resolve():start()).then(function(){return api("/messages",{method:"POST",body:JSON.stringify({text:text,id:id})})}).catch(function(e){if(e.status!==401||again)throw e;ok=false;return deliver(text,id,true)})}
function post(text,id){busy=true;send.disabled=true;typing.className="m on";bottom();return deliver(text,id).then(function(d){d.messages.forEach(function(m){add(m)});setStatus(d.status)}).catch(function(e){note(e.message,"Send again",function(){post(text,id)})}).then(function(){busy=false;send.disabled=false;typing.className="m"})}
function uuid(){return crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,function(c){return(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16)})}
$("f").onsubmit=function(e){e.preventDefault();var t=input.value.trim();if(!t||busy)return;input.value="";input.style.height="auto";var el=add({from:"you",text:t});if(!ok)queued=el;post(t,uuid());input.focus()};
input.oninput=function(){input.style.height="auto";input.style.height=input.scrollHeight+"px"};
input.onkeydown=function(e){if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("f").requestSubmit()}};
$("x").onclick=function(){parent.postMessage("asa:close","*")};document.onkeydown=function(e){if(e.key==="Escape")parent.postMessage("asa:close","*")};if(parent===window)$("x").style.display="none";
setInterval(function(){if(busy||document.hidden||!token()||!last)return;api("/messages?after="+encodeURIComponent(last)).then(function(d){d.messages.forEach(function(m){if(m.from!=="you")add(m);else seen[m.id]=1});setStatus(d.status)}).catch(function(){})},5000);
open().then(function(){input.focus()});
})();</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors}`,
    },
  });
}
