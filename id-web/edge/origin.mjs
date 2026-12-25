import {createServer,request} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const HOST='id-origin.spyder.ac';
const pathPattern=/^\/v1\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?:\?space=[a-z0-9-]+)?$/;
const reqNames=['accept','origin','content-type','content-length','x-csrf-token','if-match','cookie','authorization','x-spyder-client'];
const resNames=['content-type','content-length','content-disposition','etag','retry-after','x-request-id','set-cookie'];
export function originGateway({key,backendPort=4180}){
 if(!/^[a-f0-9]{64}$/.test(key||'')||!Number.isInteger(backendPort)||backendPort<1||backendPort>65535)throw Error('Invalid protected origin configuration');
 const expected=Buffer.from(key);
 return createServer({headersTimeout:10000,requestTimeout:16000},(req,res)=>{
  const reject=(status,code)=>{if(res.headersSent)return res.destroy();res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({code}));};
  const values=req.headersDistinct['x-spyder-edge-key'];const supplied=Buffer.from(values?.[0]||'');
  if(req.headersDistinct.host?.length!==1||req.headers.host!==HOST||values?.length!==1||supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return reject(403,'forbidden');
  if(!['GET','HEAD','POST','PUT','DELETE'].includes(req.method))return reject(405,'method_not_allowed');
  if(!pathPattern.test(req.url)&&!(req.url==='/health/ready'&&['GET','HEAD'].includes(req.method)))return reject(404,'not_found');
  const read=['GET','HEAD'].includes(req.method),headers={};
  for(const n of reqNames){const x=req.headersDistinct[n];if(x?.length>1)return reject(400,'invalid');if(x?.length)headers[n]=x[0];}
  if(headers.origin&&headers.origin!=='https://id.spyder.ac')return reject(403,'forbidden');
  if(!read&&!headers.origin&&headers['x-spyder-client']!=='ios')return reject(403,'forbidden');
  if(!pathPattern.test(req.url)||req.url.startsWith('/v1/public/')){delete headers.cookie;delete headers.authorization;delete headers['x-spyder-client'];}
  const len=Number(headers['content-length']||0);if(!Number.isFinite(len)||len>2097152||len<0)return reject(413,'too_large');
  // Rust receives its own loopback Host from Node; no public Host or edge secret is forwarded.
  const upstream=request({hostname:'127.0.0.1',port:backendPort,method:req.method,path:req.url,headers,agent:false},r=>{
   const out={'cache-control':'no-store'};for(const n of resNames)if(r.headers[n]!==undefined)out[n]=r.headers[n];
   res.writeHead(r.statusCode,out);r.on('error',()=>res.destroy());r.pipe(res);
  });
  upstream.setTimeout(22000,()=>upstream.destroy());upstream.on('error',()=>reject(503,'service_unavailable'));
  req.on('aborted',()=>upstream.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=originGateway({key:process.env.SPYDER_ID_ORIGIN_KEY,backendPort:Number(process.env.SPYDER_PORT||4180)});
 server.maxConnections=64;server.listen(Number(process.env.SPYDER_ID_GATEWAY_PORT||4181),'127.0.0.1',()=>console.log('Spyder ID protected origin ready'));
}
