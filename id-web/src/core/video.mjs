// Small self-contained container writers for silent WebCodecs output.
// Codecs are supplied by the browser; these writers do not implement compression.
const enc=new TextEncoder();
const text=s=>enc.encode(s);
const bytes=(...v)=>Uint8Array.from(v);
function concat(...parts){
  const flat=parts.flat(),out=new Uint8Array(flat.reduce((n,p)=>n+p.length,0));let pos=0;
  for(const p of flat){out.set(p,pos);pos+=p.length;}return out;
}
const uint=(value,count=4)=>{
  const b=new Uint8Array(count);
  for(let i=count-1;i>=0;i--){b[i]=value%256;value=Math.floor(value/256);}
  if(value)throw Error('Video container overflow');return b;
};
const u16=v=>uint(v,2),u32=v=>uint(v,4),zeros=n=>new Uint8Array(n);
const f64=v=>{const a=new Uint8Array(8);new DataView(a.buffer).setFloat64(0,v);return a;};
const atom=(name,...payload)=>{const p=concat(...payload);return concat(u32(p.length+8),text(name),p);};
const full=(name,version,flags,...payload)=>atom(name,bytes(version),uint(flags,3),...payload);
const fixed=v=>u32(Math.round(v*65536));
const matrix=()=>concat(u32(0x10000),u32(0),u32(0),u32(0),u32(0x10000),u32(0),u32(0),u32(0),u32(0x40000000));
function validate(samples,w,h,fps){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>1920||h>1920||fps!==24||samples.length!==96||!samples[0]?.key||
    samples.some((s,i)=>!(s.data instanceof Uint8Array)||!s.data.length||s.timestamp!==Math.round(i*1_000_000/fps))||
    samples.reduce((n,s)=>n+s.data.length,0)>30_000_000)throw Error('Invalid video samples');
}
// All samples are in presentation order and use constant durations (realtime, no B frames).
// One chunk, one video track, no sound, no external URLs or metadata.
export function muxMP4(samples,w,h,fps,avcConfig){
  validate(samples,w,h,fps);
  if(!(avcConfig instanceof Uint8Array)||avcConfig[0]!==1||avcConfig.length<7||avcConfig.length>65536)throw Error('Missing AVC decoder configuration');
  const scale=24000,delta=1000,duration=samples.length*delta;
  const ftyp=atom('ftyp',text('isom'),u32(512),text('isomiso2avc1mp41'));
  const mdat=atom('mdat',...samples.map(s=>s.data));
  const offset=ftyp.length+8;
  const mvhd=full('mvhd',0,0,u32(0),u32(0),u32(scale),u32(duration),fixed(1),u16(0x100),zeros(10),matrix(),zeros(24),u32(2));
  const tkhd=full('tkhd',0,7,u32(0),u32(0),u32(1),u32(0),u32(duration),zeros(8),u16(0),u16(0),u16(0),u16(0),matrix(),fixed(w),fixed(h));
  const mdhd=full('mdhd',0,0,u32(0),u32(0),u32(scale),u32(duration),u16(0x55c4),u16(0));
  const hdlr=full('hdlr',0,0,u32(0),text('vide'),zeros(12),text('VideoHandler\0'));
  const vmhd=full('vmhd',0,1,zeros(8));
  const dinf=atom('dinf',full('dref',0,0,u32(1),full('url ',0,1)));
  const compressor=new Uint8Array(32);const label=text('Spyder Card');compressor[0]=label.length;compressor.set(label,1);
  const avc1=atom('avc1',zeros(6),u16(1),zeros(16),u16(w),u16(h),fixed(72),fixed(72),u32(0),u16(1),compressor,u16(24),u16(65535),atom('avcC',avcConfig));
  const keyframes=samples.flatMap((s,i)=>s.key?[u32(i+1)]:[]);
  const stbl=atom('stbl',full('stsd',0,0,u32(1),avc1),full('stts',0,0,u32(1),u32(samples.length),u32(delta)),
    full('stsc',0,0,u32(1),u32(1),u32(samples.length),u32(1)),
    full('stsz',0,0,u32(0),u32(samples.length),...samples.map(s=>u32(s.data.length))),
    full('stco',0,0,u32(1),u32(offset)),full('stss',0,0,u32(keyframes.length),...keyframes));
  const moov=atom('moov',mvhd,atom('trak',tkhd,atom('mdia',mdhd,hdlr,atom('minf',vmhd,dinf,stbl))));
  return new Blob([ftyp,mdat,moov],{type:'video/mp4'});
}
function eid(hex){return Uint8Array.from(hex.match(/../g).map(x=>parseInt(x,16)));}
function vint(value){
  for(let count=1;count<=4;count++)if(value<2**(count*7)-1){
    const v=uint(value,count);v[0]|=1<<(8-count);return v;
  }
  throw Error('EBML size');
}
const el=(id,...data)=>{const d=concat(...data);return concat(eid(id),vint(d.length),d);};
const num=(id,n)=>el(id,uint(n,n<256?1:n<65536?2:4));
export function muxWebM(samples,w,h,fps){
  validate(samples,w,h,fps);
  const header=el('1a45dfa3',num('4286',1),num('42f7',1),num('42f2',4),num('42f3',8),el('4282',text('webm')),num('4287',2),num('4285',2));
  const info=el('1549a966',num('2ad7b1',1000000),el('4489',f64(4000)),el('4d80',text('Spyder')),el('5741',text('Spyder')));
  const track=el('1654ae6b',el('ae',num('d7',1),num('73c5',1),num('83',1),num('23e383',Math.round(1e9/fps)),el('86',text('V_VP8')),el('e0',num('b0',w),num('ba',h))));
  const groups=[];
  for(let i=0;i<samples.length;i+=24){
    const start=Math.round(samples[i].timestamp/1000);
    const blocks=samples.slice(i,i+24).map(s=>el('a3',bytes(0x81),u16(Math.round(s.timestamp/1000)-start),bytes(s.key?0x80:0),s.data));
    groups.push(el('1f43b675',num('e7',start),...blocks));
  }
  return new Blob([header,el('18538067',info,track,...groups)],{type:'video/webm'});
}
export function webCodecsAvailable(){return typeof VideoEncoder==='function'&&typeof VideoFrame==='function';}
async function bounded(promise){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Encoding timeout')),4000);})]);}
  finally{clearTimeout(timer);}
}
export async function encodeAnimation(canvas,draw,signal){
  if(!webCodecsAvailable())throw Error('WebCodecs unavailable');
  const w=canvas.width,h=canvas.height,fps=24;
  // Prefer widely accepted H.264 MP4, then standard VP8 WebM. No audio track.
  for(const codec of ['avc1.420033','vp8']){
    const avc=codec.startsWith('avc');
    const requested={codec,width:w,height:h,bitrate:4_500_000,framerate:fps,latencyMode:'realtime',hardwareAcceleration:'prefer-software',...(avc?{avc:{format:'avc'}}:{})};
    let encoder,samples=[],configData=null,error=null;
    try{
      if(signal?.aborted)throw Error('Cancelled');
      const supported=await bounded(VideoEncoder.isConfigSupported(requested));
      if(!supported.supported)continue;
      encoder=new VideoEncoder({
        output:(chunk,meta)=>{
          const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
          samples.push({data,key:chunk.type==='key',timestamp:chunk.timestamp});
          if(meta?.decoderConfig?.description)configData=new Uint8Array(meta.decoderConfig.description);
        },error:e=>{error=e;}
      });
      encoder.configure(requested);
      for(let i=0;i<96;i++){
        if(signal?.aborted||error)throw error||Error('Cancelled');
        draw(Math.min(1,i/fps/1.3));
        const timestamp=Math.round(i*1_000_000/fps);
        const frame=new VideoFrame(canvas,{timestamp,duration:Math.round((i+1)*1_000_000/fps)-timestamp});
        try{encoder.encode(frame,{keyFrame:i%24===0});}finally{frame.close();}
        // Bounded queue, let the browser service rendering and cancellation.
        if(i%12===11){await bounded(encoder.flush());await new Promise(resolve=>setTimeout(resolve,0));}
      }
      await bounded(encoder.flush());
      if(error)throw error;
      // No reordering: muxMP4 requires CFR in presentation order.
      if(samples.length!==96)throw Error('Incomplete video');
      return avc?muxMP4(samples,w,h,fps,configData):muxWebM(samples,w,h,fps);
    }catch(e){if(signal?.aborted)throw e;}
    finally{if(encoder&&encoder.state!=='closed')encoder.close();}
  }
  throw Error('No video encoder');
}
// Lossy WebP images contain standard intra-coded VP8 frames. This provides a
// browser-only animated WebM fallback even when video encoders return no data.
export function webpVP8(raw,width,height){
  if(!(raw instanceof Uint8Array)||raw.length<20||raw.length>2_000_000)throw Error('Invalid WebP');
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  const str=(i,n)=>String.fromCharCode(...raw.subarray(i,i+n));
  if(str(0,4)!=='RIFF'||str(8,4)!=='WEBP'||view.getUint32(4,true)+8!==raw.length)throw Error('Invalid WebP container');
  for(let i=12;i+8<=raw.length;){
    const kind=str(i,4),length=view.getUint32(i+4,true),start=i+8,end=start+length;
    if(end>raw.length)throw Error('Invalid WebP chunk');
    if(kind==='VP8 '&&length>=10){
      const frame=raw.slice(start,end);
      if((frame[0]&1)!==0||frame[3]!==0x9d||frame[4]!==0x01||frame[5]!==0x2a||
        ((frame[6]|frame[7]<<8)&0x3fff)!==width||((frame[8]|frame[9]<<8)&0x3fff)!==height)throw Error('Invalid VP8 keyframe');
      return frame;
    }
    i=end+(length%2);
  }
  throw Error('Browser does not encode lossy WebP');
}
export async function encodeWebPAnimation(canvas,draw,signal){
  const w=canvas.width,h=canvas.height,fps=24,samples=[];
  let data;
  for(let i=0;i<96;i++){
    if(signal?.aborted)throw Error('Cancelled');
    const progress=Math.min(1,i/fps/1.3);
    if(i<=32){
      draw(progress);
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?.type==='image/webp'?resolve(b):reject(Error('WebP unavailable')),'image/webp',.74));
      data=webpVP8(new Uint8Array(await blob.arrayBuffer()),w,h);
    }
    samples.push({data,key:true,timestamp:Math.round(i*1_000_000/fps)});
  }
  return muxWebM(samples,w,h,fps);
}
