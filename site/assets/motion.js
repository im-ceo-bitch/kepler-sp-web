(()=>{'use strict';const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const chart=document.querySelector('#chart');if(chart){const bars=[...chart.querySelectorAll('button')];const read=document.querySelector('#chartread');let active=null;const show=()=>{if(!active)return;const lang=document.documentElement.lang;const label=({en:'Year',ru:'Год',uz:'Yil'})[lang]||'Year';read.textContent=`${label} ${active.dataset.year} · ${active.dataset.amount} SPD`;};bars.forEach(b=>{const pick=()=>{active=b;bars.forEach(x=>x.setAttribute('aria-pressed',String(x===b)));show()};b.addEventListener('click',pick);b.addEventListener('focus',pick);b.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')pick()})});document.querySelector('#language')?.addEventListener('change',show)}
if(!reduced.matches&&'IntersectionObserver'in window){const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('visible');io.unobserve(e.target)}}),{threshold:.06});document.body.classList.add('motion');document.querySelectorAll('.reveal').forEach(e=>io.observe(e))}
// Each canvas owns an independent renderer. No external resources or timers.
function createWave(canvas){
  const ctx=canvas.getContext('2d'); if(!ctx)return;
  const closing=canvas.dataset.wave==='closing';
  let w=0,h=0,visible=false,frame=0,last=null,elapsed=0;
  const loop=12; // seamless twelve-second cycle
  function draw(seconds){
    if(!w||!h)return;
    ctx.clearRect(0,0,w,h);
    const t=seconds*Math.PI*2/loop;
    const pinch=.67+.048*Math.sin(t), mid=.64+.035*Math.sin(t+.6);
    const count=closing?20:24;
    const gradient=ctx.createLinearGradient(0,0,w,0);
    gradient.addColorStop(0,'rgba(234,50,50,.36)');
    gradient.addColorStop(.30,'rgba(241,44,44,.24)');
    gradient.addColorStop(pinch,'rgba(255,71,71,.43)');
    gradient.addColorStop(1,'rgba(234,50,50,.28)');
    ctx.strokeStyle=gradient; ctx.lineWidth=closing?.85:1;
    for(let i=0;i<count;i++){
      const q=i/(count-1)-.5;
      const sy=h*(.58+q*.69+.045*Math.sin(t+.35));
      const ey=h*(.50+q*.50+.075*Math.sin(t+1.4));
      const py=h*(mid+q*.013);
      ctx.beginPath();ctx.moveTo(-w*.06,sy);
      ctx.bezierCurveTo(w*.18,h*(.13+q*.82+.075*Math.sin(t)),w*(pinch-.18),py,w*pinch,py);
      ctx.bezierCurveTo(w*(pinch+.18),py,w*.93,h*(.66+q*.45+.08*Math.sin(t+.8)),w*1.06,ey);
      ctx.stroke();
    }
  }
  function resize(){
    const r=canvas.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2);
    w=r.width;h=r.height;canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
    ctx.setTransform(d,0,0,d,0,0);draw(reduced.matches?0:elapsed);
  }
  function tick(now){
    frame=0;
    if(!visible||document.hidden||reduced.matches){last=null;return;}
    if(last!==null)elapsed=(elapsed+Math.min((now-last)/1000,.05))%loop;
    last=now;draw(elapsed);frame=requestAnimationFrame(tick);
  }
  function sync(){
    if(frame)cancelAnimationFrame(frame);frame=0;last=null;
    if(reduced.matches)draw(0);
    else if(visible&&!document.hidden)frame=requestAnimationFrame(tick);
  }
  resize();
  if('ResizeObserver'in window)new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize',resize,{passive:true});
  if('IntersectionObserver'in window)new IntersectionObserver(([e])=>{visible=e.isIntersecting;sync();}).observe(canvas);
  else visible=true;
  document.addEventListener('visibilitychange',sync);
  if(reduced.addEventListener)reduced.addEventListener('change',sync);else reduced.addListener(sync);
  sync();
}
document.querySelectorAll('.wave-canvas').forEach(createWave);
})();
