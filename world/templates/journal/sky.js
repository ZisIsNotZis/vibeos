// A deterministic night sky. Render only when the world changes, never per frame.
function drawSky(canvas, name, wide = false) {
  let seed = 2166136261;
  for (const ch of name) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619) >>> 0;
  const serial = seed.toString(16).padStart(8, '0').toUpperCase();
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const palettes = [
    ['#0a1026','#184565','#43b4bd','#efdfae','#ff946d'],
    ['#100e29','#573665','#b56786','#ffae83','#ffe2ab'],
    ['#070f28','#1e3675','#6a8fed','#d4beff','#ffae94'],
    ['#081822','#105061','#48a696','#cdde93','#ffd484'],
    ['#171029','#673b54','#c57451','#fac68e','#fff7cf']
  ];
  const colors = palettes[wide ? 0 : seed % palettes.length];
  const c = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const cx = w * (wide ? .737 : .5), cy = h * (wide ? .436 : .45);
  const radius = Math.min(w * (wide ? .165 : .288), h * (wide ? .29 : .232));
  const tilt = wide ? -.29 : -.45 + random() * .7;
  const noise = Float32Array.from({ length: 65536 }, random);
  function field(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    let a = x-i, b = y-j;
    a *= a*(3-2*a); b *= b*(3-2*b);
    const k = (i + j*256) & 65535;
    return (noise[k]*(1-a) + noise[(k+1)&65535]*a)*(1-b)
      + (noise[(k+256)&65535]*(1-a) + noise[(k+257)&65535]*a)*b;
  }
  function disc(x,y,r,paint) {
    c.fillStyle = paint;
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
  }
  function glow(x,y,r,color) {
    const g = c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00');
    disc(x,y,r,g);
  }
  const sky = c.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,'#060a19'); sky.addColorStop(.56,colors[0]);
  sky.addColorStop(.83,colors[1]); sky.addColorStop(1,colors[2]);
  c.fillStyle = sky; c.fillRect(0,0,w,h);
  glow(cx,cy,radius*2.6,colors[2]+'70');
  glow(cx-radius*.3,h*.92,w*.5,colors[4]+'99');
  // A faint band of dust runs behind the illuminated limb.
  for(let i=0;i<4600;i++){
    const x=random()*w, y=cy-(x-cx)*.54+(random()+random()+random()-1.5)*h*.36;
    disc(x,y,random()*w*.023,colors[3]+'03');
  }
  for(let i=0;i<w*h/540;i++){
    const x=random()*w, y=random()*h, s=random()**7;
    c.globalAlpha=.27+random()*.68;
    disc(x,y,.45+s*1.5, i%7 ? '#e6eeff' : '#ffcba2');
    if(s>.97){
      glow(x,y,13,'#a3e1ff80');
      c.fillStyle='#fff8ed'; c.fillRect(x-.5,y-5,1,10); c.fillRect(x-4,y-.5,8,1);
    }
  }
  c.globalAlpha=1;
  // Project the front hemisphere and warp each latitude with multiscale noise.
  const stops = colors.map(color=>[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)));
  const r=Math.ceil(radius), diameter=r*2;
  const globe=document.createElement('canvas');
  globe.width=globe.height=diameter;
  const g=globe.getContext('2d'), pixels=g.createImageData(diameter,diameter);
  const phase = random()*128;
  for(let j=0;j<diameter;j++) for(let i=0;i<diameter;i++){
    const x=(i-r)/r, y=(j-r)/r, d=1-x*x-y*y;
    if(d<0) continue;
    const z=Math.sqrt(d), u=Math.atan2(x,z), v=Math.asin(y*Math.sqrt(.91)+z*.3);
    const bend=field(u*2+phase,v*4)*.09+field(u*5,v*11)*.032+field(u*13,v*29)*.012;
    const t=v+bend;
    const bands=field(t*9,phase)*.5 + field(t*38,u*.85)*.32 + field(t*125,u*3)*.18;
    const tone=Math.min(3.999,Math.max(0,(bands-.26)*6.8+1.15-y*.7));
    const k=Math.floor(tone), f=tone-k, p=4*(j*diameter+i);
    const light=Math.max(0,Math.min(1,.48-x*.62-y*.86+z*.08));
    const rim=(1-z)**3;
    for(let channel=0;channel<3;channel++){
      const color=stops[k][channel]*(1-f)+stops[k+1][channel]*f;
      pixels.data[p+channel]=color*light+.65*stops[0][channel]*(1-light)
        + rim*(52+light*120) + (random()-.5)*8;
    }
    pixels.data[p+3]=Math.min(255,d*r*138);
  }
  g.putImageData(pixels,0,0);
  c.save(); c.translate(cx,cy); c.rotate(tilt);
  function rings(front) {
    for(let i=0;i<210;i++){
      const t=i/210;
      if((t>.45 && t<.5) || (t>.81 && t<.85)) continue;
      const a=radius*(1.24+t*.71);
      c.strokeStyle=i%5===0 ? colors[2] : colors[3];
      c.globalAlpha=(.1+random()*.6)*(t<.15 ? .25 : t>.85 ? .34 : 1);
      c.lineWidth=radius*.004;
      c.beginPath(); c.ellipse(0,0,a,a*.19,0,front ? 0 : Math.PI,front ? Math.PI : 2*Math.PI); c.stroke();
    }
    c.globalAlpha=1;
  }
  rings(false);
  c.drawImage(globe,-r,-r);
  rings(true);
  c.restore();
  const mx=cx-radius*1.23,my=cy-radius*1.16,mr=radius*.133;
  const moon=c.createRadialGradient(mx-mr*.84,my-mr*.7,0,mx,my,mr*1.1);
  moon.addColorStop(0,colors[3]); moon.addColorStop(.46,colors[1]); moon.addColorStop(1,colors[0]);
  disc(mx,my,mr,moon);
  // Each near ridge occludes the one behind it.
  for(let layer=0;layer<5;layer++){
    const y0=h*(.74+.054*layer);
    const color=[colors[1]+'ab',colors[0]+'aa','#10172c','#090f21','#050914'][layer];
    c.fillStyle=color; c.beginPath(); c.moveTo(0,h);
    for(let x=0;x<=w;x++){
      const t=x/w;
      const rough=.095*field(t*6,layer+20)+.033*field(t*23,layer+30)+.012*field(t*93,layer+34)+.004*random();
      c.lineTo(x,y0+h*(.074-rough+.052*Math.sin(4*t+layer*2)));
    }
    c.lineTo(w,h); c.closePath(); c.fill();
  }
  return serial;
}
