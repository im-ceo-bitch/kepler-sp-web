// Render the line motif once at print-like density. No animation loop or network.
const inks = {
  Executive: ['#4b0c12','#ff3039','#ff716b','#ef1a29','#9b1421'],
  Obsidian: ['#414043','#a8a9ac','#e6e7e9','#868789','#48494b'],
  Pure: ['#e1dcda','#c4bdb8','#b7aba3','#d2cbc8','#f2eeeb'],
  Atmosphere: ['#e6e2fa','#edd5ff','#faf2ff','#f6d5f8','#fedbd8'],
  Corporate: ['#216393','#68b2eb','#c1eaff','#80c0ff','#2a6ce9'],
  Creator: ['#ffb572','#ffebaa','#fff1d8','#ffae84','#ef4854']
};
function strokeRibbon(ctx, colors, layer, variant) {
  const gradient = ctx.createLinearGradient(0,0,960,0);
  colors.forEach((color,i) => gradient.addColorStop([0,0.26,0.52,0.79,1][i],color));
  ctx.strokeStyle = gradient;
  const count = 52;
  for (let i=0; i<count; i++) {
    const u = i/(count-1);
    const phase = (u-.5) * Math.PI;
    ctx.beginPath();
    if (variant === 'fan') {
      ctx.moveTo(-30,240+u*120);
      ctx.bezierCurveTo(360,55+u*440,580,670-u*540,1030,15+u*300);
    } else if (variant === 'drape') {
      ctx.moveTo(-30,220+u*160);
      ctx.bezierCurveTo(250,540-u*160,580,-180+u*540,800,180+u*130);
      ctx.bezierCurveTo(970,400-u*90,980,450,1070,300+u*60);
    } else {
      ctx.moveTo(-30, layer ? 248+u*100 : 230+u*158);
      ctx.bezierCurveTo(230, layer ? 415+u*24 : 120+u*160, 322, layer ? 138+u*201 : 432+u*65, 533, 297+Math.sin(phase)*47);
      ctx.bezierCurveTo(710, layer ? 460-u*380 : 150+u*120, 775, layer ? 60+u*255 : -4+u*436, 1010, layer ? 286+u*15 : 210+u*180);
    }
    ctx.lineWidth = layer ? 1.1 : 1.65;
    ctx.globalAlpha = layer ? .48 : .94;
    ctx.stroke();
  }
}
export function drawArt(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const type = canvas.dataset.art;
  ctx.scale(canvas.width/960, canvas.height/604);
  if (type === 'Corporate') {
    for (let i=0; i<11;i++) {
      const g = ctx.createLinearGradient(290+i*51, 0, 413+i*51, 68);
      g.addColorStop(0,'rgba(186,233,255,0)');
      g.addColorStop(1,'rgba(186,233,255,.28)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(456+i*57,0); ctx.lineTo(643+i*57,0);ctx.lineTo(178+i*57,604);ctx.lineTo(-9+i*57,604);
      ctx.fill();
    }
  } else {
    const variant = {Obsidian:'fan', Creator:'drape', Atmosphere:'fan', Pure:'drape'}[type];
    strokeRibbon(ctx, inks[type], 0, variant);
    if (!variant) strokeRibbon(ctx, inks[type], 1);
  }
}
export function renderArt(root) {
  root.querySelectorAll('canvas[data-art]').forEach(drawArt);
}
