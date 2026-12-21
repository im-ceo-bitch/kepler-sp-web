// Preview composition; the real backend handler and durable object exports are
// supplied by its own repository. This module never changes live bindings.
export const PREFIX='/__spyder_combined_assets/';
const hosts=new Set(['spyder.ac','ceo.spyder.ac']);
const blocked=p=>/^\/(?:api|v1|admin|internal|oauth)(?:\/|$)/i.test(p);
const failure=(status,error)=>Response.json({error},{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
function decodePath(p){
 if(p.startsWith('//')||/%(?:2f|5c|00)/i.test(p))return null;
 try {const d=decodeURIComponent(p);if(/[\\\x00-\x1f]/u.test(d)||/%(?:2f|5c|00)/i.test(d)||d.includes('%')||d.includes('?')||d.includes('#')||d.split('/').some(x=>x==='.'||x==='..'))return null;return d;}catch{return null;}
}
export function createSpyderUnifiedWorker({backend,manifest,backendHosts,assetBinding='ASSETS'}){
 if(typeof backend?.fetch!=='function'||!Array.isArray(backendHosts)||!backendHosts.length)throw new Error('Real backend and exact existing native host list are required');
 const native=new Set(backendHosts);
 if([...native].some(h=>hosts.has(h)||typeof h!=='string'||!h||!/^[-.a-z0-9]+$/.test(h)))throw new Error('Native/public host conflict');
 const maps=new Map();
 for(const h of hosts){
  const r=manifest?.hosts?.[h];if(!r||typeof r!=='object'||Array.isArray(r)||!Object.hasOwn(r,'/'))throw new Error('Missing verified public host manifest '+h);
  const m=new Map(Object.entries(r));for(const [p,entry] of m){
   if(decodePath(p)!==p||blocked(p)||p.toLowerCase().startsWith(PREFIX)||typeof entry!=='string'||!entry.startsWith(PREFIX)||decodePath(entry)!==entry||!new RegExp('^'+PREFIX+'(?:network|ceo)/').test(entry))throw new Error('Invalid public route '+p);
   if(h==='ceo.spyder.ac'&&!entry.startsWith(PREFIX+'ceo/'))throw new Error('CEO route escapes its asset tree');
   if(h==='spyder.ac'&&entry.startsWith(PREFIX+'ceo/')&&p!=='/ceo'&&!p.startsWith('/ceo/'))throw new Error('Network route escapes its asset tree');
  }maps.set(h,m);
 }
 async function serve(request,env,target,notFound=false){
  const headers=new Headers();
  for(const key of (notFound?['accept','accept-encoding']:['accept','accept-encoding','if-none-match','if-modified-since','if-range','range']))if(request.headers.has(key))headers.set(key,request.headers.get(key));
  const url=new URL(request.url);url.pathname=target.split('/').map((x,i)=>i===0?'':encodeURIComponent(x)).join('/');url.search='';
  if(!env[assetBinding]?.fetch)return failure(503,'ASSETS_UNAVAILABLE');
  try{return await env[assetBinding].fetch(new Request(url,{method:request.method,headers,redirect:'manual'}));}catch{return failure(502,'ASSET_FETCH_FAILED');}
 }
 return {async fetch(request,env,ctx){
  const url=new URL(request.url),p=decodePath(url.pathname);if(p===null)return failure(400,'INVALID_PATH');
  if(p.toLowerCase().startsWith(PREFIX)||p.toLowerCase()===PREFIX.slice(0,-1))return failure(404,'NOT_FOUND');
  if(native.has(url.hostname))return backend.fetch(request,env,ctx);
  if(!maps.has(url.hostname))return failure(421,'WRONG_HOST');
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD','cache-control':'no-store'}});
  if(blocked(p))return failure(404,'NOT_FOUND');
  const routes=maps.get(url.hostname),target=routes.get(p);
  let r;let custom404=false;
  if(target)r=await serve(request,env,target);
  else if(url.hostname==='spyder.ac'&&routes.has('/404.html')){r=await serve(request,env,routes.get('/404.html'),true);custom404=r.ok;}
  else return failure(404,'NOT_FOUND');
  // Internal asset paths must be fetched with html_handling=none; never leak a redirect.
  if(r.status>=300&&r.status<400&&r.status!==304)return failure(502,'ASSET_REDIRECT_REQUIRES_REVIEW');
  if(!r.ok&&r.status!==304)return failure(r.status===404?404:502,'ASSET_UNAVAILABLE');
  const h=new Headers(r.headers);h.delete('set-cookie');h.delete('location');h.set('x-content-type-options','nosniff');
  // Mirror the checked-in network _headers policy, not the asset namespace.
  if(url.hostname==='spyder.ac'){
   h.set('referrer-policy','strict-origin-when-cross-origin');
   h.set('x-frame-options','DENY');
   h.set('permissions-policy','camera=(), microphone=(), geolocation=(), payment=()');
   h.set('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'; upgrade-insecure-requests");
   if(p.startsWith('/assets/')&&!custom404)h.set('cache-control','public, max-age=300, must-revalidate');
  }
  if(custom404)h.set('cache-control','no-store');
  return new Response(request.method==='HEAD'||[204,205,304].includes(r.status)?null:r.body,{status:custom404?404:r.status,headers:h});
 }};
}
