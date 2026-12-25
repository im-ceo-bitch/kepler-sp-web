// Dedicated Spyder ID Worker. The old Network, API, CEO and Root hosts are never routed here.
import { resolveRoute } from '../src/core/routes.mjs';

export const HOST='id.spyder.ac';
export const ORIGIN='https://id-origin.spyder.ac';
export const RELEASE='08.0';
export const CLOUD_RELEASE='1.0';
const shellRoutes=new Set(['home','signIn','onboarding','dashboard','spaces','studio','cards','print','share','business','people','settings','profile','signature','document','requests','verify']);
const aliases=new Set(['/register','/recover','/legacy/login','/auth/callback','/app/settings/security']);
const staticPath=/^\/(?:[a-z0-9-]+\.css|connected\.mjs|core\/[a-z0-9-]+\.mjs|ui\/[a-z0-9-]+\.mjs|vendor\/qr\.mjs|assets\/(?:SpyderSignature-v1\.svg|favicon-48\.png|founder\.webp|spyder-symbol-(?:black|white)\.png))$/;
const apiPath=/^\/v1\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*(?:\?space=[a-z0-9-]+)?$/;
export const policy={
  'cache-control':'no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
  'x-frame-options':'DENY',
  'x-robots-tag':'noindex, nofollow',
  'cross-origin-resource-policy':'same-origin',
  'strict-transport-security':'max-age=31536000',
  'permissions-policy':'camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  'content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; object-src 'none'"
};
const json=(status,code,extra={})=>Response.json({code,...extra},{status,headers:{...policy,'retry-after':status===503?'60':'0'}});
const read=m=>m==='GET'||m==='HEAD';
const enabled=env=>env.ID_LAUNCH_ENABLED==='1'&&typeof env.ID_ORIGIN_KEY==='string'&&/^[a-f0-9]{64}$/.test(env.ID_ORIGIN_KEY);
const cloud=env=>env.ID_EDGE_AUTH_ENABLED==='1';
const cloudEnabled=env=>env.ID_LAUNCH_ENABLED==='1'&&!!env.ID_ACCOUNTS&&!!env.ID_SPYDER_BACKEND;
const safePath=p=>!p.includes('//')&&!/[\\%\x00-\x1f]/.test(p);
const shell=p=>aliases.has(p)||shellRoutes.has(resolveRoute('https://'+HOST+p)?.key)||/^\/c\/[0-9a-f]{32}$/.test(p);
const safeRequestHeaders=['accept','content-type','origin','x-csrf-token','if-match'];
const safeResponseHeaders=['content-type','content-length','content-disposition','etag','retry-after','x-request-id','set-cookie'];
function response(r,head=false,status=r.status){
  const h=new Headers(policy);
  for(const k of safeResponseHeaders)if(r.headers.has(k)&&k!=='set-cookie')h.set(k,r.headers.get(k));
  for(const c of r.headers.getSetCookie?.()||[])h.append('set-cookie',c);
  // Workers exposes getSetCookie; a single cookie is also supported by fetch-compatible test runtimes.
  if(!h.has('set-cookie')&&r.headers.has('set-cookie'))h.set('set-cookie',r.headers.get('set-cookie'));
  return new Response(head||[204,205,304].includes(status)?null:r.body,{status,headers:h});
}
async function asset(req,env,p,status){
  const u=new URL(req.url);u.pathname=p;u.search='';
  const r=await env.ASSETS.fetch(new Request(u,{method:req.method,redirect:'manual'}));
  if(r.status!==200)return json(r.status===404?404:502,'asset_unavailable');
  return response(r,req.method==='HEAD',status??200);
}
function forwardHeaders(req,env,p,useCloud=false){
  const h=new Headers();
  for(const n of safeRequestHeaders)if(req.headers.has(n))h.set(n,req.headers.get(n));
  const pub=p.startsWith('/v1/public/');
  const auth=req.headers.get('authorization'),client=req.headers.get('x-spyder-client'),origin=req.headers.get('origin');
  if(!pub){
    const cookies=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-spyder_session='));
    if(cookies.length>1)return null;
    if(cookies.length===1)h.set('cookie',cookies[0]);
    if(client||auth){
      if(useCloud||env.ID_NATIVE_ENABLED!=='1'||client!=='ios'||origin||cookies.length)return null;
      if(auth&&!/^Bearer [a-f0-9]{64}$/.test(auth))return null;
      h.set('x-spyder-client','ios');if(auth)h.set('authorization',auth);
    }
    if(!read(req.method)&&!origin&&client!=='ios')return null;
  }else if(!read(req.method))return null;
  if(origin&&origin!=='https://'+HOST)return null;
  if(req.headers.get('sec-fetch-site')==='cross-site'&&!read(req.method))return null;
  if(useCloud){
    const ip=req.headers.get('cf-connecting-ip');
    if(ip)h.set('x-spyder-edge-ip',ip);
  }else h.set('x-spyder-edge-key',env.ID_ORIGIN_KEY);
  return h;
}
async function cloudReady(env){
  const [runtime,backend]=await Promise.all([
    env.ID_ACCOUNTS.getByName('web-identity-v1').fetch('https://'+HOST+'/health/ready'),
    env.ID_SPYDER_BACKEND.fetch('https://api.spyder.ac/health',{redirect:'manual'})
  ]);
  await backend.body?.cancel();
  return backend.ok&&runtime.ok&&(await runtime.json()).status==='ok';
}
export function createWorker(upstream=globalThis.fetch.bind(globalThis)){
  return {async fetch(req,env){
    const u=new URL(req.url),p=u.pathname;
    if(u.hostname!==HOST||u.protocol!=='https:'||u.port)return json(421,'wrong_host');
    if(!safePath(p))return json(400,'invalid_path');
    const useCloud=cloud(env), live=useCloud?cloudEnabled(env):enabled(env);
    if(p==='/status'){
      if(!read(req.method))return json(405,'method_not_allowed');
      let ready=false;
      if(live){
        try{
          if(useCloud)ready=await cloudReady(env);
          else{
            const r=await upstream(ORIGIN+'/health/ready',{headers:{'x-spyder-edge-key':env.ID_ORIGIN_KEY},redirect:'manual',signal:AbortSignal.timeout(5000)});
            ready=r.status===200&&(await r.json()).status==='ok';
          }
        }catch{}
      }
      const r=Response.json({service:'spyder-id',release:useCloud?CLOUD_RELEASE:RELEASE,mode:ready?'connected':'prelaunch',api:ready?'ready':'unavailable'},{status:ready?200:503,headers:policy});
      return req.method==='HEAD'?new Response(null,{status:r.status,headers:r.headers}):r;
    }
    if(p==='/v1'||p.startsWith('/v1/')){
      if(!apiPath.test(p+u.search))return json(404,'not_found');
      if(!['GET','HEAD','POST','PUT','DELETE'].includes(req.method))return json(405,'method_not_allowed');
      if(!live)return json(503,'service_unavailable');
      const headers=forwardHeaders(req,env,p,useCloud);
      if(!headers)return json(403,'forbidden');
      const size=Number(req.headers.get('content-length')||0);
      if(!Number.isFinite(size)||size<0||size>2097152)return json(413,'too_large');
      try{
        // A fixed HTTPS origin prevents arbitrary proxying or forwarding credentials to redirects.
        const r=useCloud
          ?await env.ID_ACCOUNTS.getByName('web-identity-v1').fetch(new Request(u,{method:req.method,headers,body:read(req.method)?undefined:req.body,duplex:'half'}))
          :await upstream(ORIGIN+p+u.search,{method:req.method,headers,body:read(req.method)?undefined:req.body,redirect:'manual',signal:AbortSignal.timeout(25000)});
        if(r.status>=300&&r.status<400&&r.status!==304)return json(502,'origin_redirect');
        if(r.status>=500&&!useCloud)return json(503,'service_unavailable');
        return response(r,req.method==='HEAD');
      }catch{return json(503,'service_unavailable');}
    }
    if(!read(req.method))return json(405,'method_not_allowed');
    if(staticPath.test(p))return asset(req,env,p);
    if(p==='/robots.txt')return new Response(req.method==='HEAD'?null:'User-agent: *\nDisallow: /\n',{headers:{...policy,'content-type':'text/plain; charset=utf-8'}});
    // Direct private/control file paths, test registration, /health and unknown routes are never served.
    if(!shell(p))return json(404,'not_found');
    if(!live)return asset(req,env,'/launch.html',p==='/'?200:503);
    return asset(req,env,'/connected.html');
  }};
}
export default createWorker();
