'use strict';
/* 放課後魔法アリーナ ― 学校×魔法合体 FPS×格闘 共同制作試作 v1.2 全画面で縮まない固定サイズ版
   う × へろ HERO / CPU対戦＋オンライン対戦（WebSocket基本、使えなければP2P）。
   世界観切り替えは廃止し、校舎・黒板・机と魔法陣・浮遊結晶・塔を
   同じステージに同時に出す「放課後の魔法学校」1世界にした。 */
if (typeof THREE === 'undefined') {
  document.getElementById('loadFail').classList.remove('hidden');
  throw new Error('THREE not loaded');
}
const $ = id => document.getElementById(id);
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
/* フレームレート非依存の指数減衰補間（60fpsでも20fpsでも同じ速さで追従し、行き過ぎない） */
const dampK = (lambda,dt)=>1-Math.exp(-lambda*Math.max(dt,0));
const damp = (a,b,lambda,dt)=>a+(b-a)*dampK(lambda,dt);
const rand = (a,b)=>a+Math.random()*(b-a);
const V3 = (x,y,z)=>new THREE.Vector3(x,y,z);

/* ================= 状態 ================= */
const G = {
  world:'merged', mode:'title', time:0, timeLeft:120, kills:0, cpuKills:0,
  shots:0, hits:0, throws:0, meleeHits:0, ults:0, maxCombo:0,
  yaw:0, pitch:0, yawT:0, pitchT:0, gauge:0, view:(localStorage.getItem('hkView')==='tps'?'tps':'fps'), combo:0, comboTimer:0, throwAlt:0, throwCd:0,
  fireCd:0, meleeCd:0, shake:0, recoil:0, recoilSide:0, spread:0, landDip:0, coyote:0, jumpBuf:0, stepAcc:0, aimVelX:0, aimVelY:0, titleAngle:0, ended:false, startedAt:0, online:false,
};
const player = { pos:V3(0,0,24), vel:V3(0,0,0), hp:100, alive:true, respawn:0, onGround:true, radius:.45, eye:1.62 };
const ARENA = 30; // 半径(四角)
let enemies = [], projectiles = [], particles = [], covers = [], floaters = [];
let ult = null; // 必殺技演出
let hitStop=0, killStreak=0, streakTimer=0;

/* ================= レンダラー / シーン ================= */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({canvas, antialias:true});
/* スマホ向け: ピクセル比は最大1.5に抑える（高DPI端末で描画ピクセルが4倍になるのを防ぐ）。
   FPSが低い端末では自動で段階的に軽くする（解像度→影→粒子）。端末非対応ではなく、
   WebGLが動く端末なら遊べて、重ければ自動で軽くなる形。 */
const QUALITY={level:0,ema:16.7,cool:0,
  pr:[Math.min(devicePixelRatio||1,1.5),1.25,1,.85],
  shadow:[1536,1024,768,0], spark:[260,160,90,0], burst:[1,.7,.45,.25]};
renderer.setPixelRatio(QUALITY.pr[0]);
function applyQuality(){
  /* 描画解像度だけ変える。表示サイズは --appW/--appH(px) 固定なので画面は縮まない */
  renderer.setPixelRatio(QUALITY.pr[QUALITY.level]);
  renderer.setSize(viewW,viewH,false);
  const sh=QUALITY.shadow[QUALITY.level];
  if(sun){ sun.castShadow=sh>0;
    if(sh>0&&sun.shadow.mapSize.x!==sh){ sun.shadow.mapSize.set(sh,sh);
      if(sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; } } }
  if(worldGroup)worldGroup.traverse(o=>{
    if(o.isPoints&&o.geometry&&o.geometry.attributes.position&&o.geometry.attributes.position.count>=200)
      o.visible=QUALITY.spark[QUALITY.level]>0; });
}
function autoQuality(dtMs){
  QUALITY.ema=QUALITY.ema*.95+dtMs*.05; QUALITY.cool-=dtMs;
  if(QUALITY.cool>0||G.mode!=='play')return;
  /* v1.2: 対戦中は下げる方向だけ。死んだとき等に負荷が下がって画質が上がると
     setPixelRatio+setSizeのバッファ再確保で一瞬縮む/ちらつくのが元の症状と一致する。
     上げるのはタイトル/次戦開始時のみ（maybeRaiseQuality）で、クールダウンも長く。 */
  if(QUALITY.ema>26&&QUALITY.level<3){ QUALITY.level++; QUALITY.cool=4000; applyQuality(); }
}
function maybeRaiseQuality(){ // タイトル/次戦開始時だけ、余裕がある時だけ1段階上げる
  if(QUALITY.level>0&&QUALITY.ema<20){ QUALITY.level--; QUALITY.cool=4000; applyQuality(); }
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, 1, .08, 400);
scene.add(camera);
let sun, hemi, worldGroup=null, animProps=[];

/* 表示サイズの安定化(v1.2): v1.1でcanvas表示をCSSに固定したが、動的ビューポート
   単位を使っていたため、Android全画面でブラウザUI/ナビバーが出入りするたび
   高さが変わり画面が縮んで戻っていた（実機再報告）。今度は安定サイズを
   --appW/--appH(px)に固定し、canvas/HUD/各画面はその寸法で描く。
   対戦中/全画面中の一時的な小さい縮小（ツールバー分）は無視して最大サイズを保持し、
   拡大・回転（縦横入替）・大きく変わった時だけ追従する。全画面を抜けた時だけ
   少し待って実サイズへ強制的に合わせ直す（oversizeのまま残さない）。 */
let viewW=0, viewH=0, resizeQueued=false;
function setViewSize(w,h){
  viewW=w; viewH=h;
  const st=document.documentElement.style;
  st.setProperty('--appW',w+'px'); st.setProperty('--appH',h+'px');
  renderer.setSize(w,h,false);
  camera.aspect=w/h;
  camera.fov = w<h ? 68 : 58; // 広すぎるFOVは縦線が斜めに投影されるため狭める
  camera.updateProjectionMatrix();
}
function resize(force){
  const w=innerWidth, h=innerHeight;
  if(!w||!h)return;
  if(w===viewW&&h===viewH)return; // 同じサイズの多重発火は無視
  if(force||!viewW){ setViewSize(w,h); return; }
  const rotated=(w>=h)!==(viewW>=viewH);
  const big=Math.abs(w-viewW)>viewW*.22||Math.abs(h-viewH)>viewH*.22;
  const locked=!!document.fullscreenElement||G.mode==='play';
  if(rotated||big||!locked){ setViewSize(w,h); return; }
  /* 対戦中/全画面中の小さい変化: 縮小は無視して最大を保持、拡大だけ取り込む */
  const nw=Math.max(w,viewW), nh=Math.max(h,viewH);
  if(nw!==viewW||nh!==viewH)setViewSize(nw,nh);
}
function queueResize(force){ // 連続発火を1フレームにまとめる
  if(resizeQueued&&!force)return; resizeQueued=true;
  requestAnimationFrame(()=>{ resizeQueued=false; resize(force); syncOrientationClass(); });
}
addEventListener('resize', ()=>queueResize(false)); resize(true);
/* visualViewportのscrollではresizeしない(全画面中のツールバー/オーバーレイで
   見える範囲が揺れても画面を縮ませない)。resizeも上の安定化を通る。 */
if(window.visualViewport){ visualViewport.addEventListener('resize',()=>queueResize(false)); }

/* ================= 音 (WebAudioシンセ) ================= */
let AC=null, master=null;
function audio(){
  if (AC) { if (AC.state==='suspended') AC.resume(); return AC; }
  try{
    AC = new (window.AudioContext||window.webkitAudioContext)();
    const comp = AC.createDynamicsCompressor();
    comp.threshold.value=-18; comp.ratio.value=6;
    master = AC.createGain(); master.gain.value=.8;
    master.connect(comp); comp.connect(AC.destination);
  }catch(e){ AC=null; }
  return AC;
}
function tone(f0,f1,dur,type,vol,when){
  if(!audio())return; const t=AC.currentTime+(when||0);
  const o=AC.createOscillator(), g=AC.createGain();
  o.type=type||'sine'; o.frequency.setValueAtTime(f0,t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
  g.gain.setValueAtTime(vol||.2,t); g.gain.exponentialRampToValueAtTime(.0001,t+dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t+dur+.02);
}
function noise(dur,vol,freq,when){
  if(!audio())return; const t=AC.currentTime+(when||0);
  const len=Math.max(1,AC.sampleRate*dur|0), buf=AC.createBuffer(1,len,AC.sampleRate), d=buf.getChannelData(0);
  for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*(1-i/len);
  const src=AC.createBufferSource(); src.buffer=buf;
  const f=AC.createBiquadFilter(); f.type='bandpass'; f.frequency.value=freq||1200; f.Q.value=.8;
  const g=AC.createGain(); g.gain.setValueAtTime(vol||.25,t); g.gain.exponentialRampToValueAtTime(.0001,t+dur);
  src.connect(f); f.connect(g); g.connect(master); src.start(t);
}
const SFX = {
  click(){ tone(880,660,.07,'sine',.14); noise(.02,.04,2400); },
  shoot(){ // クラック+胴体+低音+魔法の尾（レイヤー合成）
    noise(.05,.30,2600); noise(.11,.16,900); tone(420,90,.13,'triangle',.30);
    tone(150,55,.16,'sine',.28); tone(2100,760,.16,'sine',.07); noise(.025,.08,5200); },
  enemyShoot(){ noise(.06,.07,1500); tone(620,220,.09,'triangle',.07); },
  step(run){ noise(.05,run?.10:.06,run?520:420); tone(run?95:82,55,.06,'sine',.05); },
  land(){ noise(.09,.14,380); tone(110,50,.12,'sine',.16); },
  throwIt(){ noise(.16,.10,900); tone(500,900,.14,'sine',.05); },
  swing(){ noise(.12,.14,700); },
  meleeHit(){ tone(180,60,.14,'sine',.35); noise(.08,.22,500); },
  hit(){ tone(1568,1568,.05,'sine',.12); tone(2093,2093,.045,'sine',.08,.012); noise(.03,.05,3600); },
  headshot(){ tone(2093,2093,.06,'sine',.14); tone(2637,2637,.07,'sine',.1,.02); noise(.04,.07,4400); },
  hurt(){ tone(220,90,.18,'sawtooth',.16); noise(.1,.12,600); },
  kill(){ tone(660,660,.09,'triangle',.18); tone(880,880,.11,'triangle',.18,.07); tone(1320,1320,.2,'triangle',.2,.15); noise(.12,.08,3000,.02); tone(180,60,.22,'sine',.2); },
  death(){ tone(400,60,.6,'sawtooth',.18); },
  jump(){ tone(300,520,.12,'sine',.07); },
  gaugeFull(){ tone(1046,1046,.12,'triangle',.15); tone(1568,1568,.22,'triangle',.15,.11); },
  ultCast(){ tone(80,420,1.6,'sawtooth',.10); tone(160,840,1.6,'sine',.12);
             for(let i=0;i<6;i++) tone(600+i*220,1200+i*300,.5,'sine',.05,i*.22); },
  ultBoom(){ noise(1.1,.6,160); tone(120,28,1.2,'sine',.65); tone(60,24,1.4,'triangle',.5,.05); },
  win(){ [523,659,784,1046].forEach((f,i)=>tone(f,f,.28,'triangle',.17,i*.16)); },
  lose(){ [392,330,262].forEach((f,i)=>tone(f,f,.32,'triangle',.15,i*.2)); },
};

/* ================= テクスチャ生成 ================= */
function canvasTex(w,h,draw){
  const c=document.createElement('canvas'); c.width=w; c.height=h;
  draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); t.encoding=THREE.sRGBEncoding; t.anisotropy=4;
  return t;
}
const dotTex = canvasTex(64,64,(x)=>{ const g=x.createRadialGradient(32,32,2,32,32,30);
  g.addColorStop(0,'rgba(255,255,255,1)'); g.addColorStop(.4,'rgba(255,255,255,.85)');
  g.addColorStop(1,'rgba(255,255,255,0)'); x.fillStyle=g; x.fillRect(0,0,64,64); });

function mergedGroundTex(){ return canvasTex(1024,1024,(x,w,h)=>{
  // 夕日に照らされる校庭の舗装タイル（紫一色をやめる）
  x.fillStyle='#5b6076'; x.fillRect(0,0,w,h);
  const tile=128;
  for(let ty=0;ty<h/tile;ty++)for(let tx=0;tx<w/tile;tx++){
    const v=((tx+ty)%2)?6:-4;
    x.fillStyle=`rgb(${92+v},${96+v},${118+v})`;
    x.fillRect(tx*tile,ty*tile,tile,tile);
    const g=x.createLinearGradient(tx*tile,ty*tile,tx*tile+tile,ty*tile+tile);
    g.addColorStop(0,'rgba(255,190,140,.13)'); g.addColorStop(1,'rgba(30,30,70,.14)');
    x.fillStyle=g; x.fillRect(tx*tile,ty*tile,tile,tile);
  }
  x.strokeStyle='rgba(28,30,52,.55)'; x.lineWidth=3;
  for(let i=0;i<=8;i++){ x.beginPath();x.moveTo(i*tile,0);x.lineTo(i*tile,h);x.stroke();
    x.beginPath();x.moveTo(0,i*tile);x.lineTo(w,i*tile);x.stroke(); }
  for(let i=0;i<7000;i++){ x.fillStyle=`rgba(255,230,200,${Math.random()*.10})`;
    x.fillRect(Math.random()*w,Math.random()*h,2,2); }
  for(let i=0;i<40;i++){ x.fillStyle=`rgba(20,18,40,${.05+Math.random()*.07})`;
    x.beginPath(); x.ellipse(Math.random()*w,Math.random()*h,rand(26,100),rand(10,44),rand(0,3),0,7); x.fill(); }
  // コートライン（白は控えめに）
  x.strokeStyle='rgba(255,255,255,.30)'; x.lineWidth=5;
  x.strokeRect(96,96,w-192,h-192);
  x.beginPath(); x.moveTo(96,h/2); x.lineTo(w-96,h/2); x.stroke();
  x.beginPath(); x.arc(w/2,h/2,120,0,7); x.stroke();
  // 魔法陣は中央に1つだけ、金と紫で細く光らせる
  drawMagicCircle(x,w/2,h/2,230,'rgba(251,191,36,.42)');
  drawMagicCircle(x,w/2,h/2,156,'rgba(216,180,254,.40)');
  // 四隅のスポーンパッド
  for(const [cx,cy] of [[150,150],[w-150,150],[150,h-150],[w-150,h-150]]){
    x.strokeStyle='rgba(125,211,252,.8)'; x.lineWidth=6;
    x.beginPath(); x.arc(cx,cy,58,0,7); x.stroke();
    x.strokeStyle='rgba(255,255,255,.5)'; x.lineWidth=3;
    x.beginPath(); x.arc(cx,cy,42,0,7); x.stroke();
  }
});}
function drawMagicCircle(x,cx,cy,r,color){
  x.save(); x.strokeStyle=color; x.shadowColor=color; x.shadowBlur=6;
  x.lineWidth=5; x.beginPath(); x.arc(cx,cy,r,0,Math.PI*2); x.stroke();
  x.lineWidth=2.5; x.beginPath(); x.arc(cx,cy,r*.9,0,Math.PI*2); x.stroke();
  x.beginPath();
  for(let i=0;i<=6;i++){ const a=i/6*Math.PI*2-Math.PI/2;
    const px=cx+Math.cos(a)*r*.9, py=cy+Math.sin(a)*r*.9;
    i?x.lineTo(px,py):x.moveTo(px,py); }
  x.stroke();
  x.beginPath();
  for(let i=0;i<=3;i++){ const a=i/3*Math.PI*2+Math.PI/2;
    const px=cx+Math.cos(a)*r*.9, py=cy+Math.sin(a)*r*.9;
    i?x.lineTo(px,py):x.moveTo(px,py); }
  x.stroke();
  for(let i=0;i<12;i++){ const a=i/12*Math.PI*2;
    x.save(); x.translate(cx+Math.cos(a)*r*.95,cy+Math.sin(a)*r*.95); x.rotate(a+Math.PI/2);
    x.fillStyle=color; x.fillRect(-2.5,-9,5,18); x.restore(); }
  x.restore();
}
function buildingTex(base,win){ return canvasTex(1024,512,(x,w,h)=>{
  x.fillStyle=base; x.fillRect(0,0,w,h);
  for(let i=0;i<5000;i++){ x.fillStyle=`rgba(0,0,0,${Math.random()*.07})`;
    x.fillRect(Math.random()*w,Math.random()*h,3,3); }
  x.fillStyle='rgba(0,0,0,.18)'; x.fillRect(0,h-46,w,46);
  for(let r=0;r<4;r++){ x.fillStyle='rgba(0,0,0,.14)'; x.fillRect(0,r*140+128,w,10);
    x.fillStyle='rgba(255,255,255,.20)'; x.fillRect(0,r*140+138,w,3); }
  for(let i=0;i<26;i++){ x.fillStyle=`rgba(60,45,30,${.05+Math.random()*.1})`;
    x.fillRect(Math.random()*w,Math.random()*h,rand(8,42),rand(30,150)); }
  for(let r=0;r<3;r++) for(let c=0;c<9;c++){
    const px=42+c*108, py=42+r*140;
    x.fillStyle='#f5f0e2'; x.fillRect(px-5,py-5,84,104);
    const lit=((r*7+c*3)%3!==0);
    const g=x.createLinearGradient(px,py,px+74,py+94);
    if(lit){ g.addColorStop(0,'#ffe9b0'); g.addColorStop(1,'#f5b95e'); }
    else{ g.addColorStop(0,win); g.addColorStop(.55,'#8fb8d9'); g.addColorStop(1,'#4a6f96'); }
    x.fillStyle=g; x.fillRect(px,py,74,94);
    x.strokeStyle='rgba(90,80,60,.8)'; x.lineWidth=3;
    x.beginPath(); x.moveTo(px+37,py); x.lineTo(px+37,py+94); x.stroke();
    x.beginPath(); x.moveTo(px,py+47); x.lineTo(px+74,py+47); x.stroke();
    x.fillStyle='rgba(255,255,255,.5)';
    x.beginPath(); x.moveTo(px+6,py+88); x.lineTo(px+34,py+6); x.lineTo(px+48,py+6); x.lineTo(px+20,py+88); x.fill();
  }
});}
function blackboardTex(){ return canvasTex(512,256,(x,w,h)=>{
  x.fillStyle='#1e4634'; x.fillRect(0,0,w,h);
  for(let i=0;i<1600;i++){ x.fillStyle=`rgba(255,255,255,${Math.random()*.06})`;
    x.fillRect(Math.random()*w,Math.random()*h,4,2); }
  x.strokeStyle='rgba(255,255,255,.85)'; x.lineWidth=3;
  x.font='bold 44px sans-serif'; x.fillStyle='rgba(255,255,255,.92)';
  x.fillText('放課後魔法アリーナ',36,70);
  x.font='26px sans-serif'; x.fillStyle='rgba(255,240,180,.9)';
  x.fillText('輪ゴム魔法銃で撃つ、近くは殴る',36,122);
  x.strokeStyle='rgba(255,180,200,.9)';
  x.beginPath(); x.arc(420,150,52,0,Math.PI*2); x.stroke();
  x.beginPath(); x.moveTo(420,98); x.lineTo(465,188); x.lineTo(375,188); x.closePath(); x.stroke();
  x.fillStyle='rgba(255,255,255,.75)'; x.font='22px sans-serif';
  x.fillText('消しゴム結晶 = 武器',36,182); x.fillText('輪ゴム + 魔法 = 弾',36,220);
});}
function faceTex(skin,hair,eye){ return canvasTex(256,256,(x,w,h)=>{
  x.fillStyle=skin; x.fillRect(0,0,w,h);
  x.fillStyle=hair; x.fillRect(0,0,w,64);
  x.beginPath(); x.moveTo(0,64); x.quadraticCurveTo(w/2,118,w,64); x.lineTo(w,0); x.lineTo(0,0); x.fill();
  x.fillRect(0,0,26,150); x.fillRect(w-26,0,26,150);
  // 目
  for(const ex of [76,180]){
    x.fillStyle='#fff'; x.beginPath(); x.ellipse(ex,140,21,26,0,0,7); x.fill();
    x.fillStyle=eye; x.beginPath(); x.ellipse(ex,144,12,19,0,0,7); x.fill();
    x.fillStyle='#1a1226'; x.beginPath(); x.ellipse(ex,146,6,11,0,0,7); x.fill();
    x.fillStyle='#fff'; x.beginPath(); x.arc(ex-4,136,4.5,0,7); x.fill();
    x.strokeStyle='#241a30'; x.lineWidth=6; x.beginPath();
    x.arc(ex,138,22,Math.PI*1.08,Math.PI*1.92); x.stroke();
  }
  x.fillStyle='rgba(255,140,160,.45)';
  x.beginPath(); x.ellipse(52,182,20,11,0,0,7); x.fill();
  x.beginPath(); x.ellipse(204,182,20,11,0,0,7); x.fill();
  x.strokeStyle='#b45a6a'; x.lineWidth=5; x.lineCap='round';
  x.beginPath(); x.arc(128,190,15,Math.PI*.15,Math.PI*.85); x.stroke();
});}
function nameTex(name,color){ return canvasTex(256,64,(x,w,h)=>{
  x.clearRect(0,0,w,h);
  x.font='900 36px sans-serif'; x.textAlign='center'; x.textBaseline='middle';
  x.shadowColor='rgba(0,0,0,.95)'; x.shadowBlur=7;
  x.fillStyle=color; x.fillText(name,w/2,h/2); x.fillText(name,w/2,h/2);
});}
function crackTex(){ return canvasTex(512,512,(x,w,h)=>{
  x.clearRect(0,0,w,h); x.strokeStyle='rgba(20,8,40,.95)'; x.lineCap='round';
  x.shadowColor='rgba(168,85,247,.9)'; x.shadowBlur=8;
  function branch(px,py,ang,len,wid,depth){
    if(depth<=0||len<8)return;
    const nx=px+Math.cos(ang)*len, ny=py+Math.sin(ang)*len;
    x.lineWidth=wid; x.beginPath(); x.moveTo(px,py); x.lineTo(nx,ny); x.stroke();
    branch(nx,ny,ang+rand(-.5,.5),len*.72,wid*.7,depth-1);
    if(Math.random()<.75) branch(nx,ny,ang+rand(.5,1.1)*(Math.random()<.5?-1:1),len*.55,wid*.55,depth-1);
  }
  for(let i=0;i<11;i++) branch(w/2,h/2,i/11*Math.PI*2+rand(-.2,.2),rand(70,110),7,4);
});}

/* ================= マテリアル補助 ================= */
const matCache={};
function mat(color,rough,metal,emissive,ei){
  const k=[color,rough,metal,emissive,ei].join('|');
  if(!matCache[k]) matCache[k]=new THREE.MeshStandardMaterial({
    color, roughness:rough==null?.75:rough, metalness:metal||0,
    emissive:emissive||0x000000, emissiveIntensity:ei||0});
  return matCache[k];
}
function box(w,h,d,m,x,y,z,shadow){
  const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
  o.position.set(x||0,y||0,z||0);
  if(shadow!==false){ o.castShadow=true; o.receiveShadow=true; }
  return o;
}
function addCover(cx,cz,hw,hd,h){ covers.push({minX:cx-hw,maxX:cx+hw,minZ:cz-hd,maxZ:cz+hd,h}); }

/* ================= 世界構築 ================= */
function clearWorld(){
  if(worldGroup){ scene.remove(worldGroup);
    worldGroup.traverse(o=>{ if(o.geometry)o.geometry.dispose();
      if(o.material&&o.material.map&&o.material.map!==dotTex)o.material.map.dispose(); }); }
  worldGroup=new THREE.Group(); scene.add(worldGroup);
  covers=[]; animProps=[];
  if(sun)scene.remove(sun); if(hemi)scene.remove(hemi);
}
function skyDome(top,bottom,mid){
  const t=canvasTex(32,512,(x,w,h)=>{ const g=x.createLinearGradient(0,0,0,h);
    g.addColorStop(0,top); g.addColorStop(.34,mid||bottom); g.addColorStop(.5,'#b06a7d'); g.addColorStop(.58,bottom); g.addColorStop(.66,'#ffd9a0'); g.addColorStop(1,bottom);
    x.fillStyle=g; x.fillRect(0,0,w,h); });
  const m=new THREE.Mesh(new THREE.SphereGeometry(220,24,16),
    new THREE.MeshBasicMaterial({map:t,side:THREE.BackSide,fog:false}));
  worldGroup.add(m);
}
function buildMergedArena(){
  // 放課後の夕空: 上は星空の藍、水平線は夕焼け
  scene.fog=new THREE.Fog(0x6b5a6e,70,200);
  skyDome('#16224f','#ffb37a','#4a4470');
  const sunGlow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffb877,
    transparent:true,opacity:.7,depthWrite:false,fog:false,blending:THREE.AdditiveBlending}));
  sunGlow.scale.set(84,84,1); sunGlow.position.set(-150,42,-120); worldGroup.add(sunGlow);
  const sunCore=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xfff3d6,
    transparent:true,opacity:1,depthWrite:false,fog:false}));
  sunCore.scale.set(34,34,1); sunCore.position.copy(sunGlow.position); worldGroup.add(sunCore);
  hemi=new THREE.HemisphereLight(0xffe3c4,0x3a4058,.55); scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffd2a0,1.9);
  sun.position.set(-44,34,-20); sun.castShadow=true;
  sun.shadow.mapSize.set(QUALITY.shadow[QUALITY.level]||1024,QUALITY.shadow[QUALITY.level]||1024); sun.castShadow=QUALITY.shadow[QUALITY.level]>0;
  Object.assign(sun.shadow.camera,{left:-38,right:38,top:38,bottom:-38,near:5,far:130}); sun.shadow.normalBias=.03;
  sun.shadow.bias=-.0004; scene.add(sun);
  // 地面
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(ARENA*2+26,ARENA*2+26),
    new THREE.MeshStandardMaterial({map:mergedGroundTex(),roughness:.78,metalness:.08,
      emissive:0x000000,emissiveIntensity:0}));
  ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; worldGroup.add(ground);
  const grass=new THREE.Mesh(new THREE.PlaneGeometry(440,440),mat(0x3d6b52,.95));
  grass.rotation.x=-Math.PI/2; grass.position.y=-.06; grass.receiveShadow=true; worldGroup.add(grass);
  // 校舎(北)と街並み
  const schoolMat=new THREE.MeshStandardMaterial({map:buildingTex('#d9c29c','#9fd0ee'),roughness:.85});
  const school=box(76,17,8,schoolMat,0,8.5,-ARENA-7); worldGroup.add(school);
  worldGroup.add(box(78,1.2,10,mat(0x5b3a8e,.75,.05,0x4c1d95,.18),0,17.4,-ARENA-7));
  worldGroup.add(box(16,3.4,.6,mat(0x274b73,.6),0,14.6,-ARENA-2.8)); // 校名看板
  const sign=new THREE.Mesh(new THREE.PlaneGeometry(15,3),
    new THREE.MeshBasicMaterial({map:canvasTex(1024,192,(x,w,h)=>{ x.fillStyle='#274b73';x.fillRect(0,0,w,h);
      x.font='900 104px sans-serif';x.textAlign='center';x.textBaseline='middle';
      x.fillStyle='#fff';x.fillText('放課後魔法学園',w/2,h/2); })}));
  sign.position.set(0,14.6,-ARENA-2.45); worldGroup.add(sign);
  const townCols=['#d9c8a9','#c4d4e2','#e2c4b8','#cfe0c8','#e6ddc0'];
  for(let i=0;i<7;i++){ // 南・東西の建物
    const bx=-54+i*18, bh=rand(9,16);
    const b=box(15,bh,8,new THREE.MeshStandardMaterial(
      {map:buildingTex(townCols[i%5],'#a8cfe8'),roughness:.9}),bx,bh/2,ARENA+9);
    worldGroup.add(b); worldGroup.add(box(15.6,.8,8.6,mat(0x6b5a4a,.85),bx,bh+.4,ARENA+9));
  }
  for(const sx of [-1,1]) for(let i=0;i<4;i++){
    const bz=-36+i*24, bh=rand(8,14);
    const b=box(8,bh,16,new THREE.MeshStandardMaterial(
      {map:buildingTex(townCols[(i+2)%5],'#a8cfe8'),roughness:.9}),sx*(ARENA+9),bh/2,bz);
    worldGroup.add(b);
  }
  // 黒板(遮蔽)
  const bb=new THREE.Group();
  bb.add(box(7,3.4,.35,mat(0x9a6b42,.8),0,2.1,0));
  const board=new THREE.Mesh(new THREE.PlaneGeometry(6.6,3),
    new THREE.MeshStandardMaterial({map:blackboardTex(),roughness:.9}));
  board.position.set(0,2.1,.2); bb.add(board);
  const board2=board.clone(); board2.rotation.y=Math.PI; board2.position.z=-.2; bb.add(board2);
  bb.add(box(.28,1.2,.9,mat(0x6b4a2c,.85),-3,.6,0)); bb.add(box(.28,1.2,.9,mat(0x6b4a2c,.85),3,.6,0));
  bb.position.set(0,0,-6); worldGroup.add(bb); addCover(0,-6,3.6,.45,3.9);
  // 机と椅子クラスタ
  const deskAt=(x,z,ry)=>{ const g=new THREE.Group();
    g.add(box(1.7,.1,1.05,mat(0xd9b380,.65),0,.78,0));
    for(const [lx,lz] of [[-.75,-.42],[.75,-.42],[-.75,.42],[.75,.42]])
      g.add(box(.08,.78,.08,mat(0x707a88,.5,.6),lx,.39,lz));
    g.add(box(1.5,.5,.06,mat(0x8a97a8,.6,.3),0,.5,-.45));
    g.add(box(.62,.07,.55,mat(0x4a6fa5,.7),0,.46,1.05));
    g.add(box(.62,.6,.07,mat(0x4a6fa5,.7),0,.85,1.32));
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g);
    addCover(x,z,1.05,1.15,.9); };
  [[-11,-13,.3],[-8.6,-13.4,-.2],[11,-13,-.3],[8.6,-13.4,.2],[-15,4,1.2],[15,4,-1.2],
   [-6,12,.1],[6,12,-.1],[-19,-4,.7],[19,-4,-.7]].forEach(d=>deskAt(d[0],d[1],d[2]));
  // 下駄箱 / 自販機 / 街灯 / 木
  const locker=(x,z,ry)=>{ const g=new THREE.Group();
    g.add(box(4.4,2.2,.8,mat(0xb8c4d4,.55,.35),0,1.1,0));
    for(let r=0;r<3;r++)for(let c=0;c<6;c++)
      g.add(box(.62,.6,.05,mat(c%2?0x9fb2c8:0xaebfd4,.5,.35),-1.85+c*.74,.45+r*.68,.43));
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,2.3,.6,2.2); };
  locker(-20,-18,.5); locker(20,-18,-.5);
  const vend=(x,z,ry,col)=>{ const g=new THREE.Group();
    g.add(box(1.5,2.5,1,mat(col,.4,.25),0,1.25,0));
    g.add(box(1.05,1.5,.06,new THREE.MeshStandardMaterial({color:0xbfe6ff,roughness:.15,metalness:.1,
      emissive:0x88ccee,emissiveIntensity:.35}),-.12,1.55,.52));
    for(let i=0;i<8;i++) g.add(box(.18,.3,.04,mat([0xff5a5a,0xffb84d,0x5ad06e,0x5aa8ff][i%4],.5),
      -.45+(i%4)*.27,1.95-(i/4|0)*.62,.56));
    g.add(box(.3,.5,.05,mat(0x222a38,.5),.55,1.3,.52));
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,.9,.65,2.5); };
  vend(-24,10,.9,0xc93b3b); vend(24,10,-.9,0x2b6fc9);
  const lamp=(x,z)=>{ const g=new THREE.Group();
    g.add(box(.16,4.6,.16,mat(0x3c4656,.5,.6),0,2.3,0));
    g.add(box(1.1,.14,.14,mat(0x3c4656,.5,.6),.45,4.6,0));
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(.24,14,10),
      new THREE.MeshStandardMaterial({color:0xffe9c4,emissive:0xffc46b,emissiveIntensity:1.25}));
    bulb.position.set(.95,4.42,0); g.add(bulb);
    g.position.set(x,0,z); g.rotation.y=Math.atan2(-x,-z)+Math.PI/2; worldGroup.add(g);
    addCover(x,z,.3,.3,4.6); };
  [[-16,-22],[16,-22],[-16,20],[16,20],[-26,-2],[26,-2]].forEach(p=>lamp(p[0],p[1]));
  const tree=(x,z,s)=>{ const g=new THREE.Group();
    const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.22*s,.34*s,2.6*s,8),mat(0x6b4a2c,.95));
    trunk.position.y=1.3*s; trunk.castShadow=true; g.add(trunk);
    [[0,3.6,0,1.7],[-1,3,.3,1.2],[1,3.1,-.3,1.25],[.2,4.5,.2,1.15]].forEach(c=>{
      const m=new THREE.Mesh(new THREE.SphereGeometry(c[3]*s,14,10),mat([0xf2a7c3,0xe88bb0,0x5aa469,0x6fbf73][Math.random()*4|0],.95));
      m.position.set(c[0]*s,c[1]*s,c[2]*s); m.castShadow=true; g.add(m); });
    g.position.set(x,0,z); worldGroup.add(g); addCover(x,z,.45,.45,2.6); };
  [[-24,-24,1.1],[24,-24,1],[-25,22,1.15],[25,22,1.05],[-27,4,.9],[27,4,.95]].forEach(t=>tree(t[0],t[1],t[2]));
  // 雲
  for(let i=0;i<10;i++){ const g=new THREE.Group();
    for(let j=0;j<4;j++){ const m=new THREE.Mesh(new THREE.SphereGeometry(rand(2.4,4.4),12,8),
      new THREE.MeshStandardMaterial({color:0xf3d9e8,roughness:1,transparent:true,opacity:.88,emissive:0x8e5aa8,emissiveIntensity:.18}));
      m.position.set(j*3.2-4.8,rand(-.6,.6),rand(-1.4,1.4)); m.scale.y=.55; g.add(m); }
    g.position.set(rand(-110,110),rand(34,52),rand(-110,110));
    worldGroup.add(g); animProps.push({o:g,kind:'cloud',v:rand(.4,1)}); }

  /* ===== 魔法要素を同じステージに重ねる ===== */
  // 星空と月(夕空の上半分)
  const starGeo=new THREE.BufferGeometry(), sp=[];
  for(let i=0;i<700;i++){ const a=rand(0,Math.PI*2), e=rand(.3,1.45), r=205;
    sp.push(Math.cos(a)*Math.cos(e)*r, Math.sin(e)*r, Math.sin(a)*Math.cos(e)*r); }
  starGeo.setAttribute('position',new THREE.Float32BufferAttribute(sp,3));
  worldGroup.add(new THREE.Points(starGeo,new THREE.PointsMaterial({
    color:0xe9ddff,size:1.7,sizeAttenuation:false,map:dotTex,transparent:true,opacity:.9,depthWrite:false,fog:false})));
  const moon=new THREE.Mesh(new THREE.SphereGeometry(10,24,18),
    new THREE.MeshBasicMaterial({color:0xf6ecff,fog:false}));
  moon.position.set(-92,84,-148); worldGroup.add(moon);
  const moonGlow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xc084fc,
    transparent:true,opacity:.6,depthWrite:false,fog:false}));
  moonGlow.scale.set(40,40,1); moonGlow.position.copy(moon.position); worldGroup.add(moonGlow);
  // 校舎の屋根に浮かぶ魔法結晶と回転リング
  const roofCrystal=new THREE.Group();
  const rc=new THREE.Mesh(new THREE.OctahedronGeometry(1.5,0),
    new THREE.MeshStandardMaterial({color:0xc084fc,roughness:.15,metalness:.25,
      emissive:0x9333ea,emissiveIntensity:.85,transparent:true,opacity:.97}));
  rc.scale.y=1.9; rc.castShadow=true; roofCrystal.add(rc);
  const rcRing=new THREE.Mesh(new THREE.TorusGeometry(2.5,.07,8,48),
    new THREE.MeshBasicMaterial({color:0xfde68a,transparent:true,opacity:.9}));
  rcRing.rotation.x=Math.PI/2.35; roofCrystal.add(rcRing);
  roofCrystal.position.set(0,23.5,-ARENA-7); worldGroup.add(roofCrystal);
  animProps.push({o:roofCrystal,kind:'crystal',baseY:23.5,ph:0,ring:rcRing});
  // 魔法の塔(街並みの後ろに立つ)
  const tower=(x,z,h,r)=>{ const g=new THREE.Group();
    const body=new THREE.Mesh(new THREE.CylinderGeometry(r*.78,r,h,12),mat(0x4a3a72,.85));
    body.position.y=h/2; body.castShadow=true; body.receiveShadow=true; g.add(body);
    const roof=new THREE.Mesh(new THREE.ConeGeometry(r*1.25,h*.34,12),mat(0x7c3aed,.6,.1,0x5b21b6,.3));
    roof.position.y=h+h*.17; roof.castShadow=true; g.add(roof);
    for(let i=0;i<5;i++){ const a=i/5*Math.PI*2;
      const win=box(.5,.9,.1,new THREE.MeshStandardMaterial({color:0xffe9a8,
        emissive:0xffc95e,emissiveIntensity:1.5}),Math.cos(a)*r*.86,h*.62,Math.sin(a)*r*.86);
      win.lookAt(x+Math.cos(a)*10,h*.62,z+Math.sin(a)*10); g.add(win); }
    const tip=new THREE.Mesh(new THREE.OctahedronGeometry(.55,0),
      new THREE.MeshStandardMaterial({color:0xe9d5ff,emissive:0xa855f7,emissiveIntensity:1.4}));
    tip.scale.y=1.8; tip.position.y=h+h*.34+1; g.add(tip);
    animProps.push({o:tip,kind:'orb',baseY:tip.position.y,ph:rand(0,6)});
    g.position.set(x,0,z); worldGroup.add(g); };
  tower(-42,-40,25,5); tower(43,-36,20,4.2); tower(-46,30,18,4); tower(46,34,23,4.8);
  // 浮遊結晶(遮蔽) ― 机・黒板の合間に配置
  const crystal=(x,z,s,col)=>{ const g=new THREE.Group();
    const c=new THREE.Mesh(new THREE.OctahedronGeometry(s,0),
      new THREE.MeshStandardMaterial({color:col,roughness:.16,metalness:.25,
        emissive:col,emissiveIntensity:.38,transparent:true,opacity:.98}));
    c.scale.set(.44,.92,.44); c.castShadow=true; g.add(c);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(s*.85,.04,8,36),
      new THREE.MeshBasicMaterial({color:0xfde68a,transparent:true,opacity:.85}));
    ring.rotation.x=Math.PI/2.4; g.add(ring);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:col,
      transparent:true,opacity:.22,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(s*1.35,s*1.35,1); g.add(glow);
    const ped=new THREE.Mesh(new THREE.CylinderGeometry(s*.34,s*.52,s*1.15,8),mat(0x55467e,.9));
    ped.position.y=-s*1.05; ped.castShadow=true; ped.receiveShadow=true; g.add(ped);
    g.position.set(x,s*1.62,z); worldGroup.add(g);
    animProps.push({o:g,kind:'crystal',baseY:s*1.62,ph:rand(0,6),ring});
    addCover(x,z,s*.85,s*.85,s*3.4); };
  crystal(-14,-14,1.1,0x38bdf8); crystal(14,-14,1.1,0xf472b6);
  crystal(-18,6,1.2,0x818cf8); crystal(18,6,1.2,0x34d399);
  crystal(-7,15,.95,0xc084fc); crystal(7,15,.95,0xfbbf24);
  crystal(-24,-4,.9,0x67e8f9); crystal(24,-4,.9,0xe879f9);
  // 黒板の上に浮かぶ小結晶
  for(const bx of [-2.6,0,2.6]){
    const bc=new THREE.Mesh(new THREE.OctahedronGeometry(.34,0),
      new THREE.MeshStandardMaterial({color:0xd8b4fe,emissive:0xa855f7,emissiveIntensity:1.2,roughness:.2}));
    bc.scale.y=1.8; bc.position.set(bx,4.7,-6); worldGroup.add(bc);
    animProps.push({o:bc,kind:'orb',baseY:4.7,ph:bx});
  }
  // 中央の回転魔法陣リング(黒板を囲む)
  const centerRing=new THREE.Group();
  for(const [r,col,op] of [[5.4,0xc084fc,.85],[4.5,0xfbbf24,.7]]){
    const ring=new THREE.Mesh(new THREE.TorusGeometry(r,.055,8,72),
      new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:op,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    ring.rotation.x=Math.PI/2; ring.position.y=.07; centerRing.add(ring);
  }
  centerRing.position.set(0,0,-6); worldGroup.add(centerRing);
  animProps.push({o:centerRing,kind:'ring'});
  // 柱と魔法の光球
  const pillar=(x,z)=>{ const g=new THREE.Group();
    g.add(box(1.5,.7,1.5,mat(0x55467e,.8),0,.35,0));
    const col=new THREE.Mesh(new THREE.CylinderGeometry(.52,.62,3.6,10),mat(0x6a5896,.75));
    col.position.y=2.5; col.castShadow=true; g.add(col);
    g.add(box(1.5,.6,1.5,mat(0x55467e,.8),0,4.6,0));
    const orb=new THREE.Mesh(new THREE.SphereGeometry(.42,16,12),
      new THREE.MeshStandardMaterial({color:0xd8b4fe,emissive:0xa855f7,emissiveIntensity:1.7}));
    orb.position.y=5.45; g.add(orb);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xc084fc,
      transparent:true,opacity:.55,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(1.7,1.7,1); glow.position.y=5.45; g.add(glow);
    animProps.push({o:orb,kind:'orb',baseY:5.45,ph:rand(0,6)});
    g.position.set(x,0,z); worldGroup.add(g); addCover(x,z,.85,.85,4.9); };
  [[-11,-20],[11,-20],[-11,20],[11,20],[-26,14],[26,14]].forEach(p=>pillar(p[0],p[1]));
  /* 浮遊島は実機でUFOのように見えたため撤去（遠景は山並み・塔で構成） */
  // 前景小物と遮蔽（木箱・本棚・プランター・旗・ベンチ）で空っぽ感を消す
  const crate=(x,z,s,ry)=>{ const g=new THREE.Group();
    g.add(box(s,s,s,mat(0x9a7448,.85),0,s/2,0));
    g.add(box(s*1.04,s*.14,s*1.04,mat(0x7c5a36,.85),0,s*.92,0));
    g.add(box(s*1.04,s*.14,s*1.04,mat(0x7c5a36,.85),0,s*.12,0));
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(s*.16,0),
      new THREE.MeshStandardMaterial({color:0xc084fc,emissive:0x9333ea,emissiveIntensity:1.1,roughness:.2}));
    cry.scale.y=1.7; cry.position.y=s*1.22; g.add(cry);
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,s*.62,s*.62,s); };
  crate(-5,-16,1.5,.3); crate(-3.6,-16.4,1.1,-.2); crate(5,-16,1.5,-.3); crate(3.6,-16.4,1.1,.2);
  crate(-13,12,1.4,.5); crate(13,12,1.4,-.5); crate(-21,-10,1.3,.1); crate(21,-10,1.3,-.1);
  crate(-9,3,1.2,.8); crate(9,3,1.2,-.8);
  const shelf=(x,z,ry)=>{ const g=new THREE.Group();
    g.add(box(3.2,2.6,.55,mat(0x6e4f30,.85),0,1.3,0));
    for(let i=0;i<4;i++) g.add(box(3.24,.1,.06,mat(0x543d24,.9),0,.4+i*.62,-.3)); // 背面の板
    const cols=[0xc93b4a,0x2b6fc9,0x2f9e6e,0xf2b544,0x7c3aed,0xe8e2d2];
    for(let r=0;r<3;r++){ g.add(box(3,.08,.6,mat(0x8a6a42,.85),0,.55+r*.75,.02));
      for(let c=0;c<9;c++) g.add(box(.24,rand(.42,.6),.4,mat(cols[(r*3+c)%6],.8),-1.32+c*.33,.82+r*.75,.06)); }
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,1.7,.5,2.6); };
  shelf(-17,-2,1.25); shelf(17,-2,-1.25); shelf(-14,19,.55); shelf(14,19,-.55);
  const planter=(x,z)=>{ const g=new THREE.Group();
    g.add(box(2.4,.62,.9,mat(0x8a5a44,.9),0,.31,0));
    g.add(box(2.2,.16,.7,mat(0x3d2c1e,1),0,.66,0));
    for(let i=0;i<7;i++){ const f=new THREE.Mesh(new THREE.SphereGeometry(.17,10,8),
      mat([0xf472b6,0xfbbf24,0xc084fc,0xffffff][i%4],.7,0,[0xf472b6,0xfbbf24,0xc084fc,0xffffff][i%4],.25));
      f.position.set(-.95+i*.32,.92,(i%2?.16:-.16)); g.add(f);
      g.add(box(.05,.3,.05,mat(0x3e7a3a,.9),-.95+i*.32,.76,(i%2?.16:-.16))); }
    g.position.set(x,0,z); worldGroup.add(g); addCover(x,z,1.3,.55,.75); };
  planter(-7,-9); planter(7,-9); planter(-15,17); planter(15,17);
  const banner=(x,z,ry,col)=>{ const g=new THREE.Group();
    g.add(box(.14,5.4,.14,mat(0x4a3a2c,.85),0,2.7,0));
    const cloth=box(1.5,2.5,.06,mat(col,.85,0,col,.18),.82,3.9,0); g.add(cloth);
    const star=new THREE.Mesh(new THREE.OctahedronGeometry(.3,0),
      new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:1.2}));
    star.scale.set(1,1.5,.35); star.position.set(.82,4.25,.06); g.add(star);
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,.3,.3,5.4);
    animProps.push({o:cloth,kind:'banner',ph:rand(0,6)}); };
  banner(-12,-24,.4,0x5b21b6); banner(12,-24,-.4,0x1d4ed8); banner(-24,16,1.2,0xbe185d); banner(24,16,-1.2,0x047857);
  const bench=(x,z,ry)=>{ const g=new THREE.Group();
    for(let i=0;i<3;i++) g.add(box(2.6,.09,.32,mat(0xa87f4e,.8),0,.52,-.36+i*.36));
    for(let i=0;i<2;i++) g.add(box(2.6,.28,.08,mat(0x9a7448,.8),0,.92+i*.34,-.52));
    g.add(box(.12,.52,.8,mat(0x3c4656,.5,.6),-1.1,.26,0)); g.add(box(.12,.52,.8,mat(0x3c4656,.5,.6),1.1,.26,0));
    g.position.set(x,0,z); g.rotation.y=ry; worldGroup.add(g); addCover(x,z,1.4,.55,.95); };
  bench(-10,7,.6); bench(10,7,-.6); bench(0,-21,0);
  // 中央ステージ段（見た目の高低差。登れる高さにしない遮蔽として扱う）
  const stage=new THREE.Group();
  stage.add(box(9,.5,5,mat(0x4a4066,.85),0,.25,0));
  stage.add(box(9.4,.14,5.4,mat(0xfbbf24,.5,.3,0xf59e0b,.3),0,.55,0));
  stage.position.set(0,0,-11); worldGroup.add(stage); addCover(0,-11,4.7,2.7,.62);
  /* ===== v0.9 密度追加: 校舎の立体感・前景・遠景 ===== */
  { // 校舎ファサード: 柱・玄関・階段・時計・垂れ幕
    for(let i=-4;i<=4;i++){ if(i===0)continue;
      const col=new THREE.Mesh(new THREE.CylinderGeometry(.42,.5,13,10),mat(0xe6d7ba,.85));
      col.position.set(i*8,6.5,-ARENA-2.4); col.castShadow=true; col.receiveShadow=true; worldGroup.add(col);
      worldGroup.add(box(1.3,.8,1.3,mat(0xc9b48e,.85),i*8,.4,-ARENA-2.4));
      worldGroup.add(box(1.3,.8,1.3,mat(0xc9b48e,.85),i*8,13.2,-ARENA-2.4));
    }
    worldGroup.add(box(80,1.1,2.2,mat(0x8a5a44,.8),0,13.9,-ARENA-2.6)); // 軒
    // 玄関ポーチ
    worldGroup.add(box(12,.5,5,mat(0xb8a888,.9),0,.25,-ARENA+1.2));
    worldGroup.add(box(10,.5,3.6,mat(0xc4b494,.9),0,.7,-ARENA+.6));
    worldGroup.add(box(7,5.4,.5,mat(0x4a3220,.7),0,3.4,-ARENA-2.9));
    for(const dx of [-1.8,1.8]) worldGroup.add(box(3,4.6,.2,
      new THREE.MeshStandardMaterial({color:0x9fd8f2,roughness:.2,emissive:0xffc46b,emissiveIntensity:.35}),dx,3.2,-ARENA-2.6));
    const porchRoof=box(11,.5,4.6,mat(0x5b3a8e,.7,.05,0x4c1d95,.15),0,6.6,-ARENA-.8); worldGroup.add(porchRoof);
    // 時計塔（中央上部）
    worldGroup.add(box(5,6,3,mat(0xe8dcc4,.85),0,20,-ARENA-6));
    const clockFace=new THREE.Mesh(new THREE.CylinderGeometry(1.7,1.7,.25,28),mat(0xfff6e0,.5));
    clockFace.rotation.x=Math.PI/2; clockFace.position.set(0,20.6,-ARENA-4.4); worldGroup.add(clockFace);
    worldGroup.add(box(.16,1.3,.1,mat(0x2b2160,.6),0,21,-ARENA-4.2));
    const hand2=box(.16,1,.1,mat(0x2b2160,.6),.35,20.4,-ARENA-4.2); hand2.rotation.z=-1.1; worldGroup.add(hand2);
    const clockRoof=new THREE.Mesh(new THREE.ConeGeometry(3.6,3.4,4),mat(0x7c3aed,.6,.1,0x5b21b6,.3));
    clockRoof.rotation.y=Math.PI/4; clockRoof.position.set(0,24.6,-ARENA-6); clockRoof.castShadow=true; worldGroup.add(clockRoof);
    // 垂れ幕（校舎前面）
    for(const [bx,col] of [[-20,0x5b21b6],[-12,0xbe185d],[12,0x1d4ed8],[20,0x047857]]){
      const cloth=box(2.2,7,.12,mat(col,.85,0,col,.22),bx,9,-ARENA-2.2); worldGroup.add(cloth);
      const star=new THREE.Mesh(new THREE.OctahedronGeometry(.55,0),
        new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:1.2}));
      star.scale.set(1,1.5,.3); star.position.set(bx,11,-ARENA-2); worldGroup.add(star);
      animProps.push({o:cloth,kind:'banner',ph:bx});
    }
  }
  { // 前景: スポーン側ゲート（左右の柱+旗）で最初の画面に額縁を作る。正面は塞がない
    for(const sx of [-1,1]){
      const g=new THREE.Group();
      g.add(box(1.1,5.6,1.1,mat(0x55467e,.8),0,2.8,0));
      g.add(box(1.6,.6,1.6,mat(0xfbbf24,.5,.3,0xf59e0b,.35),0,5.9,0));
      const orb=new THREE.Mesh(new THREE.SphereGeometry(.5,16,12),
        new THREE.MeshStandardMaterial({color:0xffe9a8,emissive:0xffc46b,emissiveIntensity:1.8}));
      orb.position.y=6.8; g.add(orb);
      const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffc46b,
        transparent:true,opacity:.7,depthWrite:false,blending:THREE.AdditiveBlending}));
      glow.scale.set(3.2,3.2,1); glow.position.y=6.8; g.add(glow);
      const cloth=box(.08,3.4,1.6,mat(sx<0?0xbe185d:0x1d4ed8,.85,0,sx<0?0xbe185d:0x1d4ed8,.25),sx*.85,3.6,0);
      g.add(cloth); animProps.push({o:cloth,kind:'banner',ph:sx*2});
      g.scale.setScalar(.82); g.position.set(sx*10.5,0,19); worldGroup.add(g); addCover(sx*10.5,19,.6,.6,4.6);
    }
    // 生垣と柵（境界を読みやすく）
    for(let i=-5;i<=5;i++){ if(Math.abs(i)<2)continue;
      const hedge=new THREE.Mesh(new THREE.SphereGeometry(1.15,12,9),mat(0x3e7a4a,.95));
      hedge.scale.set(1.5,.75,1); hedge.position.set(i*5.6,.65,28.5); hedge.castShadow=true; worldGroup.add(hedge);
    }
    for(const sx of [-1,1]) for(let i=-4;i<=4;i++){
      const hedge=new THREE.Mesh(new THREE.SphereGeometry(1.15,12,9),mat(0x457f4e,.95));
      hedge.scale.set(1,.75,1.5); hedge.position.set(sx*28.5,.65,i*6.4); hedge.castShadow=true; worldGroup.add(hedge);
    }
  }
  { // 遠景: 山並みと街の塔（シルエット＋灯り）
    for(let i=0;i<9;i++){ const a=i/9*Math.PI*2+.3;
      const mtn=new THREE.Mesh(new THREE.ConeGeometry(rand(26,44),rand(20,38),6),mat(0x3d3266,1));
      mtn.position.set(Math.cos(a)*150,6,Math.sin(a)*150); worldGroup.add(mtn);
    }
    for(let i=0;i<14;i++){ const a=rand(0,Math.PI*2), r=rand(78,112), h=rand(14,34);
      if(Math.abs(Math.sin(a))<.25&&Math.cos(a)<0)continue;
      const tw=box(rand(8,13),h,rand(8,13),
        new THREE.MeshStandardMaterial({map:buildingTex('#8d84a8','#ffe2a8'),roughness:.95}),
        Math.cos(a)*r,h/2,Math.sin(a)*r);
      tw.rotation.y=rand(0,3); worldGroup.add(tw);
    }
  }
  // 空気中の魔法粒子(常時きらめく)
  const sparkGeo=new THREE.BufferGeometry(), sparkPos=[];
  for(let i=0;i<QUALITY.spark[QUALITY.level];i++) sparkPos.push(rand(-ARENA,ARENA),rand(.4,7),rand(-ARENA,ARENA));
  sparkGeo.setAttribute('position',new THREE.Float32BufferAttribute(sparkPos,3));
  const sparkles=new THREE.Points(sparkGeo,new THREE.PointsMaterial({
    color:0xe9d5ff,size:.17,map:dotTex,transparent:true,opacity:.75,
    depthWrite:false,blending:THREE.AdditiveBlending}));
  worldGroup.add(sparkles);
  animProps.push({o:sparkles,kind:'sparkles'});
}
function buildWorld(){
  clearWorld();
  buildMergedArena();
  buildViewModel();
  enemies.forEach(e=>{ scene.remove(e.group); });
  enemies=[]; spawnEnemies();
  document.body.classList.add('merged');
  $('weaponName').textContent='輪ゴム魔法銃';
  $('weaponSub').textContent='投げ: 消しゴム結晶 / 格闘: F / 必殺: Q';
}

/* ================= キャラクター ================= */
/* CPU対戦は1体だけ(v1.1、うの指定)。オンラインは2〜4人のまま変えない */
const CPU_DEFS=[
  {name:'へろ', hair:'#4a3a6e', eye:'#7c3aed', accent:0x7c3aed, skin:'#ffd9c0'},
];
function makeStudent(def){
  // v0.9: 箱の集合をやめ、丸みのあるパーツで顔・髪・制服・シルエットを作る
  const g=new THREE.Group();
  const skin=mat(new THREE.Color(def.skin).getHex(),.6);
  const hairM=mat(new THREE.Color(def.hair).getHex(),.9);
  const hairHi=mat(new THREE.Color(def.hair).lerp(new THREE.Color(0xffffff),.28).getHex(),.85);
  const jacket=mat(0x252b52,.72);
  const skirtM=mat(new THREE.Color(def.accent).multiplyScalar(.55).getHex(),.82);
  const accentM=mat(def.accent,.45,.1,def.accent,.35);
  const white=mat(0xf7f4ec,.8);
  const sph=(r,m,x,y,z,sx,sy,sz)=>{ const o=new THREE.Mesh(new THREE.SphereGeometry(r,18,14),m);
    o.position.set(x,y,z); o.scale.set(sx||1,sy||1,sz||1); o.castShadow=true; return o; };
  const cyl=(rt,rb,h,m,x,y,z)=>{ const o=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,14),m);
    o.position.set(x,y,z); o.castShadow=true; return o; };
  // 脚（肌＋ソックス＋丸い靴）
  const legL=new THREE.Group(), legR=new THREE.Group();
  for(const [leg,sx] of [[legL,-.16],[legR,.16]]){
    leg.position.set(sx,.98,0);
    leg.add(cyl(.105,.09,.52,skin,0,-.3,0));
    leg.add(cyl(.095,.085,.34,white,0,-.68,0));
    leg.add(cyl(.1,.1,.07,accentM,0,-.54,0));
    const shoe=sph(.13,mat(0x5a3049,.55),0,-.92,.07,1,.62,1.7); leg.add(shoe);
    leg.add(sph(.07,accentM,0,-.86,.2,1,.6,1));
    g.add(leg);
  }
  // スカート（円錐＋裾＋プリーツの陰影）
  const skirt=new THREE.Mesh(new THREE.CylinderGeometry(.3,.56,.46,20,1,true),
    new THREE.MeshStandardMaterial({color:skirtM.color,roughness:.82,side:THREE.DoubleSide}));
  skirt.position.y=1.08; skirt.castShadow=true; g.add(skirt);
  const hem=new THREE.Mesh(new THREE.TorusGeometry(.55,.035,8,28),accentM);
  hem.rotation.x=Math.PI/2; hem.position.y=.86; g.add(hem);
  for(let i=0;i<10;i++){ const a=i/10*Math.PI*2;
    const pl=cyl(.012,.03,.44,mat(0xffffff,.8),Math.sin(a)*.47,1.07,Math.cos(a)*.47);
    pl.material=skirtM; pl.rotation.z=Math.sin(a)*.5; pl.rotation.x=-Math.cos(a)*.5; g.add(pl); }
  // 胴（絞りのあるジャケット＋白シャツ＋リボン）
  const torso=new THREE.Group(); torso.position.y=.98; g.add(torso);
  torso.add(cyl(.27,.35,.66,jacket,0,.36,0));
  torso.add(sph(.27,jacket,0,.68,0,1.15,.55,.9)); // 肩
  const shirt=sph(.24,white,0,.42,.14,.72,1.15,.55); torso.add(shirt);
  torso.add(cyl(.36,.38,.1,accentM,0,.05,0)); // 帯
  const bow=new THREE.Group();
  bow.add(sph(.09,mat(0xc93b4a,.65),-.1,0,0,1.5,.8,.5));
  bow.add(sph(.09,mat(0xc93b4a,.65),.1,0,0,1.5,.8,.5));
  bow.add(sph(.055,mat(0xa82c3c,.65),0,0,.02)); bow.position.set(0,.62,.3); torso.add(bow);
  const gem=new THREE.Mesh(new THREE.OctahedronGeometry(.085,0),accentM);
  gem.scale.y=1.6; gem.position.set(0,.4,.32); torso.add(gem);
  const emblem=new THREE.Mesh(new THREE.OctahedronGeometry(.14,0),accentM);
  emblem.scale.set(1,1.6,.35); emblem.position.set(0,.44,-.3); torso.add(emblem);
  // マント（背面の円錐を潰した布）
  const cape=new THREE.Mesh(new THREE.CylinderGeometry(.26,.44,.82,16,1,true,Math.PI*.82,Math.PI*.36),
    new THREE.MeshStandardMaterial({color:new THREE.Color(def.accent).multiplyScalar(.34).getHex(),
      roughness:.85,side:THREE.DoubleSide}));
  cape.position.y=1.28; cape.castShadow=true; g.add(cape);
  // スカーフ
  const scarf=new THREE.Mesh(new THREE.TorusGeometry(.23,.085,10,22),accentM);
  scarf.rotation.x=Math.PI/2.1; scarf.position.y=1.66; scarf.castShadow=true; g.add(scarf);
  const scarfTail=box(.17,.5,.05,accentM,.2,1.32,-.3); scarfTail.rotation.x=.28; scarfTail.rotation.z=-.16; g.add(scarfTail);
  // 腕（肩の丸み＋袖＋手）
  const armL=new THREE.Group(), armR=new THREE.Group();
  for(const [arm,sx] of [[armL,-.36],[armR,.36]]){
    arm.position.set(sx,.62,0);
    arm.add(sph(.15,jacket,0,0,0));
    const upper=cyl(.1,.085,.5,jacket,0,-.27,0); arm.add(upper);
    arm.add(cyl(.09,.09,.1,white,0,-.53,0));
    arm.add(sph(.1,skin,0,-.66,0,1,1.15,1));
    arm.rotation.z=sx<0?.14:-.14;
    torso.add(arm);
  }
  // 武器（右手・大きめで見える輪ゴム魔法銃）
  const weapon=new THREE.Group(); weapon.position.set(.16,-.66,.1); armR.add(weapon);
  {
    weapon.add(box(.1,.16,.78,mat(0xd9a86a,.6),0,.06,.34));
    weapon.add(box(.09,.34,.14,mat(0xb07f4a,.65),0,-.16,.02));
    weapon.add(box(.08,.26,.08,mat(0x8a5f36,.65),0,.26,.66));
    weapon.add(box(.07,.18,.07,mat(0x8a5f36,.65),0,.2,.18));
    for(let i=0;i<2;i++){ const band=new THREE.Mesh(new THREE.TorusGeometry(.2,.03,8,26),
      new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:.7,roughness:.45}));
      band.position.set(0,.16,.36+i*.09); band.scale.set(.42,1,1.9); weapon.add(band); }
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(.16,0),
      new THREE.MeshStandardMaterial({color:def.accent,emissive:def.accent,emissiveIntensity:1.7,roughness:.15}));
    cry.scale.y=1.8; cry.position.set(0,.38,.72); weapon.add(cry);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:def.accent,
      transparent:true,opacity:.6,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(.8,.8,1); glow.position.copy(cry.position); weapon.add(glow);
  }
  armR.rotation.x=-1.25; armR.rotation.z=-.38;
  // 頭（丸い顔＋立体の目・頬・口）
  const headG=new THREE.Group(); headG.position.y=1.86; g.add(headG);
  headG.add(sph(.3,skin,0,0,0,.94,1.06,.92));
  headG.add(sph(.11,skin,0,-.2,.2,1,.8,.7)); // 顎の丸み
  for(const sx of [-1,1]){
    const eye=sph(.055,mat(new THREE.Color(def.eye).getHex(),.3,0,new THREE.Color(def.eye).getHex(),.35),
      sx*.115,.02,.26,.85,1.5,.45); headG.add(eye);
    headG.add(sph(.028,mat(0x1a1226,.3),sx*.115,.01,.29,.8,1.4,.4));
    headG.add(sph(.018,mat(0xffffff,.2,0,0xffffff,.8),sx*.1,.07,.3));
    const brow=box(.11,.022,.02,hairM,sx*.12,.15,.27); brow.rotation.z=sx*-.12; headG.add(brow);
    headG.add(sph(.07,mat(0xf6a8b8,.9),sx*.19,-.1,.22,1.2,.55,.35)); // 頬
    headG.add(sph(.06,skin,sx*.29,-.02,0,.45,1,.7)); // 耳
  }
  const mouth=new THREE.Mesh(new THREE.TorusGeometry(.045,.014,8,16,Math.PI),mat(0xb45a6a,.6));
  mouth.position.set(0,-.13,.27); mouth.rotation.z=Math.PI; headG.add(mouth);
  headG.add(sph(.02,skin,0,-.05,.29,.8,1,.6)); // 鼻
  // 髪（頭頂＋前髪＋横髪＋背中まで流れる後ろ髪＋ハイライト）
  headG.add(sph(.33,hairM,0,.1,-.06,1,.92,1));
  headG.add(sph(.3,hairM,0,-.28,-.2,.92,1.7,.55)); // 後ろ髪（腰まで）
  for(let i=0;i<6;i++){ const fx=-.22+i*.088;
    const fringe=sph(.085,hairM,fx,.24,.2,.95,1.35,.7); fringe.rotation.x=.35; headG.add(fringe); }
  for(const sx of [-1,1]){
    const lock=cyl(.075,.035,.78,hairM,sx*.3,-.34,.08); lock.rotation.z=sx*.1; headG.add(lock);
    const lockHi=cyl(.03,.015,.6,hairHi,sx*.33,-.3,.13); lockHi.rotation.z=sx*.1; headG.add(lockHi);
    headG.add(sph(.09,accentM,sx*.3,.14,.1)); // 髪飾り
  }
  headG.add(sph(.2,hairHi,0,.3,-.1,1.2,.4,.9)); // つや
  // 魔女帽（つば＋曲がった先端＋帯＋星）
  const hat=new THREE.Group(); hat.position.set(0,.3,0); hat.rotation.z=-.1; headG.add(hat);
  const brim=cyl(.5,.55,.05,mat(0x2a1854,.75),0,0,0); hat.add(brim);
  const cone1=new THREE.Mesh(new THREE.ConeGeometry(.32,.62,18),mat(0x35206b,.75));
  cone1.position.y=.32; cone1.castShadow=true; hat.add(cone1);
  const cone2=new THREE.Mesh(new THREE.ConeGeometry(.17,.5,14),mat(0x35206b,.75));
  cone2.position.set(.14,.72,0); cone2.rotation.z=-.55; cone2.castShadow=true; hat.add(cone2);
  const hatBand=new THREE.Mesh(new THREE.TorusGeometry(.31,.05,8,24),accentM);
  hatBand.rotation.x=Math.PI/2; hatBand.position.y=.08; hat.add(hatBand);
  const star=new THREE.Mesh(new THREE.OctahedronGeometry(.1,0),
    new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:1.5}));
  star.scale.y=1.6; star.position.set(.3,.92,0); hat.add(star);
  const ribbon=new THREE.Group();
  ribbon.add(sph(.09,mat(0xc93b4a,.65),-.1,0,0,1.6,.8,.5));
  ribbon.add(sph(.09,mat(0xc93b4a,.65),.1,0,0,1.6,.8,.5));
  ribbon.position.set(-.34,.06,.16); ribbon.rotation.z=.3; hat.add(ribbon);
  // 名前・HP・足元リング（敵の読みやすさ）
  const name=new THREE.Sprite(new THREE.SpriteMaterial({
    map:nameTex(def.name,'#ffffff'),transparent:true,depthWrite:false}));
  name.scale.set(1.7,.43,1); name.position.y=3.12; g.add(name);
  const hpBg=new THREE.Sprite(new THREE.SpriteMaterial({color:0x111827,transparent:true,opacity:.78,depthWrite:false}));
  hpBg.scale.set(1.6,.2,1); hpBg.position.y=2.8; g.add(hpBg);
  const hpFg=new THREE.Sprite(new THREE.SpriteMaterial({color:0x4ade80,transparent:true,depthWrite:false}));
  hpFg.scale.set(1.5,.14,1); hpFg.position.y=2.8; g.add(hpFg);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.52,.035,8,32),
    new THREE.MeshBasicMaterial({color:def.accent,transparent:true,opacity:.85,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  ring.rotation.x=Math.PI/2; ring.position.y=.04; g.add(ring);
  const shadow=new THREE.Mesh(new THREE.CircleGeometry(.55,20),
    new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.3,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2; shadow.position.y=.02; g.add(shadow);
  g.traverse(o=>{ if(o.isMesh&&o.material!==shadow.material) o.castShadow=true; });
  return {group:g,legL,legR,armL,armR,headG,torso,hpFg,name,skirt,cape,hat};
}
function spawnEnemies(){
  const spots=[[0,-17]];
  CPU_DEFS.forEach((def,i)=>{
    const m=makeStudent(def);
    m.group.position.set(spots[i][0],0,spots[i][1]);
    scene.add(m.group);
    enemies.push({def,...m,pos:m.group.position,vel:V3(0,0,0),hp:100,alive:true,respawn:0,
      yaw:0,walkPh:rand(0,6),shootCd:rand(1,2),throwCd:rand(3,6),meleeCd:0,strafe:1,strafeT:0,
      flash:0,skill:.75+i*.14});
  });
}

/* ================= ビューモデル(一人称の手元) ================= */
let vm=null, vmKick=0, vmSwing=0, vmThrow=0, muzzle=null, muzzleLight=null, muzzleFlashT=0;
function buildViewModel(){
  if(vm) camera.remove(vm);
  vm=new THREE.Group();
  const skin=mat(0xeebd96,.65);
  const sleeve=mat(0x2b2160,.78);
  // 右腕+武器
  const arm=new THREE.Group(); arm.position.set(.30,-.27,-.55); arm.rotation.set(.30,-.10,0);
  const fore=box(.13,.13,.5,sleeve,0,0,.12); arm.add(fore);
  const hand=new THREE.Mesh(new THREE.SphereGeometry(.085,12,10),skin);
  hand.position.set(0,.01,-.16); arm.add(hand);
  { // 輪ゴム魔法銃(一人称): 木の台+光る輪ゴム+先端結晶+魔法陣リング
    arm.add(box(.07,.11,.58,mat(0x8a5f36,.55),0,.06,-.4));
    arm.add(box(.06,.24,.1,mat(0xa87f4e,.7),0,-.08,-.16));
    arm.add(box(.055,.17,.055,mat(0x8a6a3e,.7),0,.17,-.64));
    arm.add(box(.05,.1,.05,mat(0x8a6a3e,.7),0,.12,-.2));
    for(let i=0;i<3;i++){ const band=new THREE.Mesh(new THREE.TorusGeometry(.13,.017,8,24),
      new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:.6,roughness:.5}));
      band.position.set(0,.1,-.42+i*.05); band.scale.set(.4,1,1.8); arm.add(band); }
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(.085,0),
      new THREE.MeshStandardMaterial({color:0xc084fc,emissive:0x9333ea,emissiveIntensity:1.5,roughness:.15}));
    cry.scale.y=1.8; cry.position.set(0,.2,-.66); arm.add(cry);
    vm.userData.crystal=cry;
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.06,.007,8,36),
      new THREE.MeshBasicMaterial({color:0xfde68a,transparent:true,opacity:.9,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    ring.position.copy(cry.position); arm.add(ring);
    vm.userData.ring=ring;
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xc084fc,
      transparent:true,opacity:.6,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(.11,.11,1); glow.material.opacity=.25; glow.position.copy(cry.position); arm.add(glow);
    muzzle=new THREE.Object3D(); muzzle.position.set(0,.2,-.78); arm.add(muzzle);
    muzzleLight=new THREE.PointLight(0xd8b4fe,0,7,2); muzzleLight.position.copy(muzzle.position); arm.add(muzzleLight);
  }
  vm.add(arm); vm.userData.arm=arm;
  // 左手(格闘・投げ用)
  const fist=new THREE.Group(); fist.position.set(-.40,-.44,-.55);
  fist.add(box(.12,.12,.42,sleeve,0,0,.1));
  const fh=new THREE.Mesh(new THREE.SphereGeometry(.078,12,10),skin);
  fh.scale.set(1,.9,1.15); fh.position.set(0,.02,-.16); fist.add(fh);
  vm.add(fist); vm.userData.fist=fist;
  vm.scale.setScalar(.78); vm.position.set(0,0,0);
  /* 壁にめり込んでも消えないよう最前面描画（近接クリップ・遮蔽で武器が消える事故防止） */
  vm.traverse(o=>{ o.renderOrder=999; if(o.material){ o.material=o.material.clone();
    o.material.depthTest=false; o.material.depthWrite=false; } });
  vm.visible=false;
  camera.add(vm);
}

/* ================= 一人称/三人称（フォートナイト風肩越し、素材はオリジナル） ================= */
let selfModel=null, selfWalkPh=0;
function ensureSelfModel(){
  if(selfModel)return selfModel;
  selfModel=makeStudent({name:'',hair:'#2e2438',eye:'#a855f7',accent:0xa855f7,skin:'#ffe3c8'});
  selfModel.name.visible=false; selfModel.hpFg.visible=false;
  selfModel.group.traverse(o=>{ if(o.isSprite)o.visible=false; });
  selfModel.group.visible=false; scene.add(selfModel.group);
  return selfModel;
}
function setView(v){
  G.view=v==='tps'?'tps':'fps';
  try{ localStorage.setItem('hkView',G.view); }catch(e){}
  const b=$('viewBtn'); if(b)b.textContent=G.view==='tps'?'一人称にする':'三人称にする';
  if(vm)vm.visible=G.mode==='play'&&G.view==='fps';
  ensureSelfModel().group.visible=G.mode==='play'&&G.view==='tps';
}
function toggleView(){ setView(G.view==='tps'?'fps':'tps'); SFX.click(); }
function updateSelfModel(dt){
  const m=ensureSelfModel();
  const show=G.mode==='play'&&G.view==='tps';
  m.group.visible=show; if(!show)return;
  m.group.position.copy(player.pos);
  m.group.rotation.x=player.alive?0:-Math.PI/2.15; // 死亡中は倒れて見える（消えない）
  if(!player.alive)m.group.position.y=player.pos.y+.25;
  m.group.rotation.y=G.yaw+Math.PI; // 照準方向を向く（モデル正面は+z）（移動と照準が連動）
  const sp=Math.hypot(player.vel.x,player.vel.z);
  selfWalkPh+=dt*(4+sp*1.7);
  const sw=Math.sin(selfWalkPh)*clamp(sp/6,0,1)*.8;
  const legT=player.onGround?[sw,-sw]:[.55,-.35]; // ジャンプ姿勢へも滑らかに遷移
  m.legL.rotation.x=damp(m.legL.rotation.x,legT[0],18,dt);
  m.legR.rotation.x=damp(m.legR.rotation.x,legT[1],18,dt);
  const dashing=(keys.ShiftLeft||keys.ShiftRight||dashHeld)&&sp>6;
  m.torso.rotation.x=damp(m.torso.rotation.x,dashing?.22:clamp(sp/40,0,.12),10,dt); // ダッシュ前傾（カメラは傾けない）
  m.torso.position.y=damp(m.torso.position.y,.92+Math.abs(Math.sin(selfWalkPh))*.05*clamp(sp/6,0,1),18,dt);
  m.armR.rotation.x=damp(m.armR.rotation.x,-1.25-G.pitch*.8,24,dt); // 武器は照準方向（速く追従）
  if(vmSwing>0){ const k=Math.sin(vmSwing*Math.PI); m.armL.rotation.x=-2.3*k; m.armL.rotation.z=.7*k; }
  else if(vmThrow>0){ const k=Math.sin(vmThrow*Math.PI); m.armL.rotation.x=-2.6*k; m.armL.rotation.z=0; }
  else if(ult){ m.armL.rotation.x=-2.9; m.armL.rotation.z=.5; }
  else{ m.armL.rotation.x=damp(m.armL.rotation.x,-sw*.8,14,dt); m.armL.rotation.z=damp(m.armL.rotation.z,0,14,dt); }
  m.headG.rotation.x=damp(m.headG.rotation.x,-G.pitch*.45,16,dt);
}
function tpsCameraPos(){
  const eye=eyePos();
  const back=V3(Math.sin(G.yaw),0,Math.cos(G.yaw)); // ピッチでカメラを高くしない（見下ろし傾き防止）
  const right=V3(Math.cos(G.yaw),0,-Math.sin(G.yaw));
  const dist=player.alive?4.6:6.4;
  const desired=eye.clone().addScaledVector(back,dist).addScaledVector(right,.85);
  desired.y=eye.y+(player.alive?.55-G.pitch*1.05:1.5);
  // 壁・遮蔽にめり込んだら距離を詰める
  let best=desired;
  for(let t=1;t>=.12;t-=.08){
    const p=eye.clone().lerp(desired,t);
    if(p.y<.45)p.y=.45;
    if(Math.abs(p.x)>ARENA+6||Math.abs(p.z)>ARENA+6)continue;
    if(pointInCover(p))continue;
    best=p; break;
  }
  if(best.y<.45)best.y=.45;
  return best;
}

/* ================= 入力 ================= */
const keys={}; let firing=false, dashHeld=false;
const stick={active:false,id:null,x:0,y:0,sx:0,sy:0};
const aimTouch={active:false,id:null,lx:0,ly:0};
/* 照準入力の集約先。目標角へ指数平滑(k=40: 75msで95%到達)で追従し、
   タッチの細かいジッターだけ消す。感度は従来どおり。弾は実際のG.yaw/pitch
   (=画面中央の照準)方向へ飛ぶので「照準の先に当たる」は壊れない。 */
function addAim(dyaw,dpitch){ G.yawT+=dyaw; G.pitchT+=dpitch; clampPitchT();
  G.aimVelX=clamp(G.aimVelX+dyaw*2.2,-1,1); G.aimVelY=clamp(G.aimVelY+dpitch*2.2,-1,1); }
function clampPitchT(){ const lim=G.view==='tps'?[-.42,.5]:[-.8,.55]; G.pitchT=clamp(G.pitchT,lim[0],lim[1]); }
function syncAim(){ G.yawT=G.yaw; G.pitchT=G.pitch; } // 開始/復活/死亡/権威同期で目標を合わせる
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
addEventListener('keydown',e=>{
  keys[e.code]=true;
  if(G.mode!=='play')return;
  if(e.code==='Space'){ e.preventDefault(); jump(); }
  if(e.code==='KeyE') throwItem();
  if(e.code==='KeyF') melee();
  if(e.code==='KeyQ') castUlt();
  if(e.code==='KeyV') toggleView();
});
addEventListener('keyup',e=>keys[e.code]=false);
canvas.addEventListener('mousedown',e=>{
  audio();
  if(G.mode!=='play')return;
  if(e.button===0){ firing=true;
    if(!isTouch && document.pointerLockElement!==canvas) try{ const r=canvas.requestPointerLock&&canvas.requestPointerLock(); if(r&&r.catch)r.catch(()=>{}); }catch(err){} }
  if(e.button===2) melee();
  if(e.button===1){ e.preventDefault(); throwItem(); }
});
addEventListener('mouseup',e=>{ if(e.button===0)firing=false; });
addEventListener('contextmenu',e=>e.preventDefault());
let mouseDrag=null;
canvas.addEventListener('mousemove',e=>{
  if(G.mode!=='play')return;
  if(document.pointerLockElement===canvas){
    addAim(-e.movementX*.0020,-e.movementY*.0014);
  }else if(mouseDrag){
    addAim(-(e.clientX-mouseDrag.x)*.0034,-(e.clientY-mouseDrag.y)*.0023);
    mouseDrag={x:e.clientX,y:e.clientY};
  }
  clampPitch();
});
canvas.addEventListener('mousedown',e=>{ mouseDrag={x:e.clientX,y:e.clientY}; });
addEventListener('mouseup',()=>mouseDrag=null);

/* タッチ: 左半分=スティック / 右半分=照準。指ごとに役割固定(ピンチ誤判定なし) */
function touchRole(t){
  if(t.clientX < viewW*.42 && t.clientY > viewH*.32) return 'stick';
  return 'aim';
}
canvas.addEventListener('touchstart',e=>{
  audio(); if(G.mode!=='play')return;
  for(const t of e.changedTouches){
    if(touchRole(t)==='stick' && !stick.active){
      stick.active=true; stick.id=t.identifier; stick.cx=t.clientX; stick.cy=t.clientY; stick.x=0; stick.y=0;
      const base=$('stickBase');
      base.style.left=(t.clientX-62)+'px'; base.style.bottom='auto'; base.style.top=(t.clientY-62)+'px';
    }else if(!aimTouch.active){
      aimTouch.active=true; aimTouch.id=t.identifier; aimTouch.lx=t.clientX; aimTouch.ly=t.clientY;
    }
  }
  e.preventDefault();
},{passive:false});
canvas.addEventListener('touchmove',e=>{
  if(G.mode!=='play')return;
  for(const t of e.changedTouches){
    if(stick.active && t.identifier===stick.id){
      let dx=(t.clientX-stick.cx)/48, dy=(t.clientY-stick.cy)/48;
      const len=Math.hypot(dx,dy);
      if(len>1){ dx/=len; dy/=len; }
      // デッドゾーン.14を再スケール（境界で急に動き出さず、倒し始めから滑らかに効く）
      const mag=len<=.14?0:Math.min(1,(len-.14)/.86);
      if(len>0){ dx=dx/len*mag; dy=dy/len*mag; }
      stick.x=dx; stick.y=dy;
      $('stickKnob').style.transform=`translate(calc(-50% + ${dx*36}px),calc(-50% + ${dy*36}px))`;
    }else if(aimTouch.active && t.identifier===aimTouch.id){
      // 右ドラッグで右を向く
      addAim(-(t.clientX-aimTouch.lx)*.0033,-(t.clientY-aimTouch.ly)*.0022);
      clampPitch();
      aimTouch.lx=t.clientX; aimTouch.ly=t.clientY;
    }
  }
  e.preventDefault();
},{passive:false});
function touchEnd(e){
  for(const t of e.changedTouches){
    if(stick.active && t.identifier===stick.id){
      stick.active=false; stick.x=0; stick.y=0;
      $('stickKnob').style.transform='translate(-50%,-50%)';
      const base=$('stickBase'); base.style.left=''; base.style.top=''; base.style.bottom='';
    }
    if(aimTouch.active && t.identifier===aimTouch.id) aimTouch.active=false;
  }
}
canvas.addEventListener('touchend',touchEnd); canvas.addEventListener('touchcancel',touchEnd);

function bindBtn(id,down,up){
  const el=$(id);
  const start=e=>{ e.preventDefault(); e.stopPropagation(); audio(); down(); };
  const end=e=>{ e.preventDefault(); if(up)up(); };
  el.addEventListener('touchstart',start,{passive:false});
  el.addEventListener('touchend',end,{passive:false});
  el.addEventListener('touchcancel',end,{passive:false});
  el.addEventListener('mousedown',start); el.addEventListener('mouseup',end);
}
// FIREを押したままドラッグでも照準が動く（撃ちながら画面を動かせる）
(function(){
  const el=$('btnFire'); let fid=null, lx=0, ly=0;
  el.addEventListener('touchstart',e=>{ e.preventDefault(); e.stopPropagation(); audio();
    const t=e.changedTouches[0]; fid=t.identifier; lx=t.clientX; ly=t.clientY; firing=true;
  },{passive:false});
  el.addEventListener('touchmove',e=>{ e.preventDefault(); e.stopPropagation();
    for(const t of e.changedTouches){ if(t.identifier!==fid)continue;
      if(G.mode==='play'){ addAim(-(t.clientX-lx)*.0033,-(t.clientY-ly)*.0022);
        clampPitch(); }
      lx=t.clientX; ly=t.clientY; }
  },{passive:false});
  const end=e=>{ e.preventDefault();
    for(const t of e.changedTouches) if(t.identifier===fid){ fid=null; firing=false; } };
  el.addEventListener('touchend',end,{passive:false});
  el.addEventListener('touchcancel',end,{passive:false});
  el.addEventListener('mousedown',e=>{ e.preventDefault(); audio(); firing=true; });
  el.addEventListener('mouseup',()=>firing=false);
})();
bindBtn('btnMelee',()=>melee());
bindBtn('btnThrow',()=>throwItem());
bindBtn('btnJump',()=>jump());
bindBtn('btnDash',()=>dashHeld=true,()=>dashHeld=false);
bindBtn('btnUlt',()=>castUlt());

/* ================= 衝突 ================= */
function collide(pos,radius){
  pos.x=clamp(pos.x,-ARENA+radius,ARENA-radius);
  pos.z=clamp(pos.z,-ARENA+radius,ARENA-radius);
  for(const c of covers){
    if(pos.y>c.h-.4) continue;
    const nx=clamp(pos.x,c.minX,c.maxX), nz=clamp(pos.z,c.minZ,c.maxZ);
    const dx=pos.x-nx, dz=pos.z-nz, d2=dx*dx+dz*dz;
    if(d2<radius*radius){
      if(d2<1e-6){ pos.x=c.maxX+radius; continue; }
      const d=Math.sqrt(d2);
      pos.x=nx+dx/d*radius; pos.z=nz+dz/d*radius;
    }
  }
}
function pointInCover(p){
  for(const c of covers)
    if(p.x>c.minX&&p.x<c.maxX&&p.z>c.minZ&&p.z<c.maxZ&&p.y<c.h) return true;
  return false;
}
function clampPitch(){ const lim=G.view==='tps'?[-.42,.5]:[-.8,.55]; G.pitch=clamp(G.pitch,lim[0],lim[1]); }
function forwardVec(){
  return V3(-Math.sin(G.yaw)*Math.cos(G.pitch),Math.sin(G.pitch),-Math.cos(G.yaw)*Math.cos(G.pitch));
}
function eyePos(){ return V3(player.pos.x,player.pos.y+player.eye,player.pos.z); }

/* ================= 粒子 ================= */
function burst(pos,color,n,speed,life,size,grav,up){ n=Math.max(2,Math.round(n*QUALITY.burst[QUALITY.level]));
  const geo=new THREE.BufferGeometry(), p=new Float32Array(n*3), v=[];
  for(let i=0;i<n;i++){ p.set([pos.x,pos.y,pos.z],i*3);
    const a=rand(0,Math.PI*2), e=rand(-1,1), s=speed*rand(.3,1);
    v.push([Math.cos(a)*s,e*s+(up||0),Math.sin(a)*s]); }
  geo.setAttribute('position',new THREE.BufferAttribute(p,3));
  const m=new THREE.PointsMaterial({color,size:size||.16,map:dotTex,transparent:true,
    depthWrite:false,blending:THREE.AdditiveBlending});
  const pts=new THREE.Points(geo,m); scene.add(pts);
  particles.push({pts,v,life:life||.6,max:life||.6,grav:grav==null?6:grav});
}
function updateParticles(dt){
  for(let i=particles.length-1;i>=0;i--){ const P=particles[i]; P.life-=dt;
    if(P.sprite){ P.pts.position.x+=P.v[0][0]*dt; P.pts.position.y+=P.v[0][1]*dt;
      P.pts.position.z+=P.v[0][2]*dt;
      P.pts.material.opacity=.3*clamp(P.life/P.max,0,1);
      const s=P.pts.scale.x+dt*2.2; P.pts.scale.set(s,s,1);
      if(P.life<=0){ scene.remove(P.pts); P.pts.material.dispose(); particles.splice(i,1); }
      continue; }
    const arr=P.pts.geometry.attributes.position.array;
    for(let j=0;j<P.v.length;j++){
      P.v[j][1]-=P.grav*dt;
      arr[j*3]+=P.v[j][0]*dt; arr[j*3+1]+=P.v[j][1]*dt; arr[j*3+2]+=P.v[j][2]*dt;
      if(arr[j*3+1]<.03){ arr[j*3+1]=.03; P.v[j][1]*=-.35; }
    }
    P.pts.geometry.attributes.position.needsUpdate=true;
    P.pts.material.opacity=clamp(P.life/P.max,0,1);
    if(P.life<=0){ scene.remove(P.pts); P.pts.geometry.dispose(); P.pts.material.dispose();
      particles.splice(i,1); }
  }
}
function floater(pos,text,color){
  const el=document.createElement('div');
  el.textContent=text;
  el.style.cssText=`position:fixed;z-index:22;pointer-events:none;font-weight:900;font-size:19px;
    color:${color};text-shadow:0 2px 6px rgba(0,0,0,.85);transform:translate(-50%,-50%)`;
  document.body.appendChild(el);
  floaters.push({el,pos:pos.clone(),life:.85});
}
function updateFloaters(dt){
  for(let i=floaters.length-1;i>=0;i--){ const f=floaters[i]; f.life-=dt; f.pos.y+=dt*1.5;
    const v=f.pos.clone().project(camera);
    if(v.z>1||f.life<=0){ f.el.remove(); floaters.splice(i,1); continue; }
    f.el.style.left=((v.x*.5+.5)*viewW)+'px';
    f.el.style.top=((-v.y*.5+.5)*viewH)+'px';
    f.el.style.opacity=clamp(f.life/.5,0,1);
  }
}

/* ================= 戦闘 ================= */
function addGauge(n){
  const was=G.gauge>=100;
  G.gauge=clamp(G.gauge+n,0,100);
  if(!was&&G.gauge>=100){ SFX.gaugeFull(); centerMsg('必殺技 READY','Qキー / 必殺ボタンで惑星魔法'); }
  updateHUD();
}
function centerMsg(big,small){
  const el=$('centerMsg'); el.querySelector('.big').textContent=big;
  el.querySelector('.small').textContent=small||'';
  el.style.opacity=1; clearTimeout(centerMsg._t);
  centerMsg._t=setTimeout(()=>el.style.opacity=0,1500);
}
function killFeed(text){
  const el=$('killFeed'); el.textContent=text; el.style.opacity=1;
  clearTimeout(killFeed._t); killFeed._t=setTimeout(()=>el.style.opacity=0,2200);
}
function hitmarker(kill){
  const el=$('hitmark'); el.style.opacity=1;
  el.style.transform=`translate(-50%,-50%) rotate(45deg) scale(${kill?1.5:1})`;
  clearTimeout(hitmarker._t); hitmarker._t=setTimeout(()=>el.style.opacity=0,110);
}
function jump(){
  if(G.mode!=='play'||!player.alive)return;
  G.jumpBuf=.14; // 入力バッファ（着地直前の押下を拾う）
  if(player.onGround||G.coyote>0){ player.vel.y=7.6; player.onGround=false; G.coyote=0; G.jumpBuf=0; SFX.jump(); }
}
/* 射線が通るか（遮蔽AABBと線分の交差） */
function losClear(ax,ay,az,bx,by,bz){
  for(const c of covers){
    const minx=c.x-c.hx,maxx=c.x+c.hx,minz=c.z-c.hz,maxz=c.z+c.hz;
    let t0=0,t1=1;
    for(const [o,d,mn,mx] of [[ax,bx-ax,minx,maxx],[az,bz-az,minz,maxz],[ay,by-ay,0,c.h]]){
      if(Math.abs(d)<1e-6){ if(o<mn||o>mx){t0=2;break;} }
      else{ let ta=(mn-o)/d,tb=(mx-o)/d; if(ta>tb)[ta,tb]=[tb,ta];
        t0=Math.max(t0,ta); t1=Math.min(t1,tb); if(t0>t1)break; }
    }
    if(t0<=t1&&t1>0.02&&t0<0.98)return false;
  }
  return true;
}
function aimPoint(){
  // 画面中央の照準が指す先（敵・遮蔽・地面）を求める。三人称の肩越しズレ補正用
  const origin=camera.position.clone(), dir=forwardVec();
  let best=55;
  const sphere=(c,r)=>{ const oc=origin.clone().sub(c); const b=oc.dot(dir);
    const disc=b*b-(oc.lengthSq()-r*r); if(disc<0)return;
    const t=-b-Math.sqrt(disc); if(t>1.2&&t<best)best=t; };
  if(!G.online)for(const e of enemies)if(e.alive)sphere(V3(e.pos.x,e.pos.y+1.25,e.pos.z),.8);
  else if(NET&&NET.remotes)for(const r of NET.remotes.values())if(r.alive)sphere(V3(r.tx,(r.ty||0)+1.25,r.tz),.8);
  for(const c of covers){ // AABBスラブ法
    let t0=0,t1=best,ok=true;
    const ax=[[origin.x,dir.x,c.minX,c.maxX],[origin.y,dir.y,0,c.h],[origin.z,dir.z,c.minZ,c.maxZ]];
    for(const [o,d,lo,hi] of ax){ if(Math.abs(d)<1e-6){ if(o<lo||o>hi){ok=false;break;} }
      else{ let ta=(lo-o)/d,tb=(hi-o)/d; if(ta>tb)[ta,tb]=[tb,ta];
        t0=Math.max(t0,ta); t1=Math.min(t1,tb); if(t0>t1){ok=false;break;} } }
    if(ok&&t0>1.2&&t0<best)best=t0;
  }
  if(dir.y<-.01){ const t=-origin.y/dir.y; if(t>1.2&&t<best)best=t; }
  return origin.addScaledVector(dir,best);
}
function aimDirFrom(from){ return aimPoint().sub(from).normalize(); }
function shoot(){
  if(G.fireCd>0||!player.alive)return;
  G.fireCd=.13; G.shots++; vmKick=1; SFX.shoot(); muzzleFlashT=1;
  G.recoil=Math.min(1,G.recoil+.34); G.spread=Math.min(1,G.spread+.42);
  const from=eyePos(); from.y-=.12;
  const dir=aimDirFrom(from);
  // 固定寄り反動: 跳ね上がり+左右の癖（学習可能）、回復はループ側
  const kick=.003+G.recoil*.004, side=Math.sin(G.shots*1.7)*.0016*G.recoil; G.recoilPitch=(G.recoilPitch||0)+kick;
  G.pitch+=kick; G.pitchT+=kick; G.yaw+=side; G.yawT+=side;
  if(G.online){ netSendAction('shoot',{dx:dir.x,dy:dir.y,dz:dir.z}); return; }
  const sp=.0012+G.spread*.006;
  dir.x+=rand(-sp,sp); dir.y+=rand(-sp,sp); dir.z+=rand(-sp,sp); dir.normalize();
  from.addScaledVector(dir,.6);
  spawnProjectile(from,dir.multiplyScalar(54),{owner:'player',dmg:12,kind:'shot',grav:0,life:1.6});
  const mp=new THREE.Vector3(); muzzle.getWorldPosition(mp);
  burst(mp,0xffd75e,5,2.2,.18,.13,0); burst(mp,0xd8b4fe,6,2.6,.22,.15,0);
}
function throwItem(){
  if(G.mode!=='play'||!player.alive||G.throwCd>0)return;
  G.throwCd=1.1; G.throws++; vmThrow=1; SFX.throwIt();
  if(G.online){ const kind=['eraser','chalk','magicOrb'][G.throwAlt++%3];
    const ad=aimDirFrom(eyePos());
    netSendAction('throw',{throwKind:kind,dx:ad.x,dy:ad.y,dz:ad.z});
    $('weaponSub').textContent=`次は${['消しゴム結晶','チョーク結晶','魔法結晶'][G.throwAlt%3]} / 格闘: F / 必殺: Q`;
    return; }
  const from=eyePos();
  const dir=aimDirFrom(from); dir.y+=.24; dir.normalize();
  from.addScaledVector(dir,.5);
  const kind=['eraser','chalk','magicOrb'][G.throwAlt++%3];
  spawnProjectile(from,dir.multiplyScalar(19),{owner:'player',dmg:26,kind,grav:17,life:3,aoe:2.1,spin:true});
  $('weaponSub').textContent=
    `次は${['消しゴム結晶','チョーク結晶','魔法結晶'][G.throwAlt%3]} / 格闘: F / 必殺: Q`;
}
function melee(){
  if(G.mode!=='play'||!player.alive||G.meleeCd>0)return;
  G.meleeCd=.34; vmSwing=1; SFX.swing();
  if(G.online){ netSendAction('melee'); return; }
  const fwd=V3(-Math.sin(G.yaw),0,-Math.cos(G.yaw));
  let hitAny=false;
  for(const e of enemies){
    if(!e.alive)continue;
    const to=V3(e.pos.x-player.pos.x,0,e.pos.z-player.pos.z);
    const d=to.length();
    if(d<2.7 && to.normalize().dot(fwd)>.45 && Math.abs(e.pos.y-player.pos.y)<2){
      G.combo = G.comboTimer>0 ? G.combo+1 : 1;
      G.comboTimer=1.4; G.maxCombo=Math.max(G.maxCombo,G.combo);
      const finisher=G.combo%3===0;
      damageEnemy(e,finisher?24:14,'melee');
      e.vel.add(fwd.clone().multiplyScalar(finisher?9:2.1)); e.vel.y=finisher?3.4:.7;
      hitAny=true;
    }
  }
  if(hitAny){ SFX.meleeHit(); G.shake=Math.max(G.shake,.05); if(G.combo%3===0)hitStop=.07; }
  updateCombo();
}
function updateCombo(){
  const el=$('comboBox');
  if(G.combo>=2&&G.comboTimer>0){ el.style.opacity=1; $('comboNum').textContent=G.combo; }
  else el.style.opacity=0;
}
function spawnProjectile(from,vel,opt){
  let mesh;
  if(opt.kind==='shot'){ // 輪ゴム+魔法結晶の合体弾
    mesh=new THREE.Group();
    const band=new THREE.Mesh(new THREE.TorusGeometry(.11,.03,8,20),
      new THREE.MeshStandardMaterial({color:0xfde68a,emissive:0xf59e0b,emissiveIntensity:.7,roughness:.5}));
    band.scale.set(.55,1,1.7); mesh.add(band);
    const core=new THREE.Mesh(new THREE.OctahedronGeometry(.1,0),
      new THREE.MeshStandardMaterial({color:0xe9d5ff,emissive:0xa855f7,emissiveIntensity:2.2}));
    core.scale.set(.7,.7,2.4); mesh.add(core);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xd8b4fe,
      transparent:true,opacity:.9,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(.46,.46,1); mesh.add(glow);
  }else if(opt.kind==='eraser'){ // 消しゴム+結晶
    mesh=new THREE.Group();
    mesh.add(box(.3,.16,.46,mat(0xf7f3ea,.8),0,0,0));
    mesh.add(box(.32,.18,.3,mat(0x2b5ea7,.7),0,0,0));
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(.13,0),
      new THREE.MeshStandardMaterial({color:0x93c5fd,emissive:0x3b82f6,emissiveIntensity:1.5,roughness:.2}));
    cry.scale.y=1.6; cry.position.y=.18; mesh.add(cry);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0x93c5fd,
      transparent:true,opacity:.75,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(.85,.85,1); mesh.add(glow);
  }else if(opt.kind==='chalk'){ // チョーク+結晶の穂先
    mesh=new THREE.Group();
    const stick=new THREE.Mesh(new THREE.CylinderGeometry(.055,.055,.5,10),mat(0xffffff,.9));
    mesh.add(stick);
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(.12,0),
      new THREE.MeshStandardMaterial({color:0xfbcfe8,emissive:0xec4899,emissiveIntensity:1.5,roughness:.2}));
    cry.scale.y=1.7; cry.position.y=.36; mesh.add(cry);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xf9a8d4,
      transparent:true,opacity:.75,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(.85,.85,1); mesh.add(glow);
  }else{ // magicOrb
    mesh=new THREE.Group();
    const c=new THREE.Mesh(new THREE.OctahedronGeometry(.2,0),
      new THREE.MeshStandardMaterial({color:0xd8b4fe,emissive:0xa855f7,emissiveIntensity:1.9,roughness:.2}));
    c.scale.y=1.6; mesh.add(c);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xc084fc,
      transparent:true,opacity:.95,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(1.15,1.15,1); mesh.add(glow);
  }
  mesh.position.copy(from); scene.add(mesh);
  projectiles.push({mesh,pos:mesh.position,vel:vel.clone(),...opt});
}
function damageEnemy(e,dmg,src,hs){
  if(!e.alive)return;
  e.hp-=dmg; e.flash=.14; G.hits++;
  hitmarker(e.hp<=0); SFX.hit();
  floater(V3(e.pos.x,e.pos.y+2.1,e.pos.z),(hs?'CRIT ':'')+'-'+dmg,hs?'#ff5e7a':'#ffd75e');
  e.lastHitT=G.time; if(e.hp>30&&Math.random()<.5)e.dodgeT=.3; // 被弾で回避を試みる
  burst(V3(e.pos.x,e.pos.y+1.3,e.pos.z),0xffd75e,7,3.4,.4,.14,5);
  burst(V3(e.pos.x,e.pos.y+1.3,e.pos.z),0xd8b4fe,9,3.8,.45,.16,4);
  addGauge(src==='melee'?7:4.5);
  if(e.hp<=0){
    e.alive=false; e.respawn=2.6; e.group.visible=false;
    G.kills++; addGauge(16); SFX.kill();
    killStreak=streakTimer>0?killStreak+1:1; streakTimer=6;
    if(killStreak>=2) centerMsg(killStreak+'連続キル!','その調子');
    killFeed(`${e.def.name} を倒した!  ${G.kills} キル`);
    burst(V3(e.pos.x,1.2,e.pos.z),e.def.accent,42,6,.9,.2,4,3);
    burst(V3(e.pos.x,1.2,e.pos.z),0xffffff,20,4,.7,.16,3,2);
    updateHUD();
    if(G.kills>=7) endGame(true);
  }
  updateEnemyHp(e);
}
function updateEnemyHp(e){
  const r=clamp(e.hp/100,0,1);
  e.hpFg.scale.x=1.5*r;
  e.hpFg.material.color.setHex(r>.5?0x4ade80:r>.25?0xfbbf24:0xef4444);
}
function damagePlayer(dmg,fromName,fromPos){
  if(fromPos){ const ang=Math.atan2(-(fromPos.x-player.pos.x),-(fromPos.z-player.pos.z));
    let rel=ang-G.yaw; const el=$('dmgDir');
    if(el){ el.style.transform=`rotate(${-rel}rad)`; el.style.opacity=1;
      clearTimeout(damagePlayer._dt); damagePlayer._dt=setTimeout(()=>el.style.opacity=0,650); } }
  if(!player.alive||G.mode!=='play')return;
  player.hp-=dmg; SFX.hurt(); addGauge(3);
  $('vignette').style.opacity=.95;
  clearTimeout(damagePlayer._t);
  damagePlayer._t=setTimeout(()=>$('vignette').style.opacity=player.hp<35?.55:0,180);
  G.shake=Math.max(G.shake,.06);
  if(player.hp<=0){
    player.alive=false; player.respawn=2.6; G.cpuKills++; SFX.death();
    killFeed(`${fromName||'CPU'} に倒された…`);
    $('respawnMsg').classList.remove('hidden');
    if(G.cpuKills>=7) endGame(false);
  }
  updateHUD();
}
function updateProjectiles(dt){
  for(let i=projectiles.length-1;i>=0;i--){ const p=projectiles[i];
    p.life-=dt;
    // 低FPSでも速い弾が敵を飛び越えないよう、移動を細かく分けて判定する
    const steps=clamp(Math.ceil(p.vel.length()*dt/.3),1,10), sdt=dt/steps;
    let dead=p.life<=0;
    for(let st=0;st<steps&&!dead;st++){
      p.vel.y-=p.grav*sdt;
      p.pos.addScaledVector(p.vel,sdt);
      if(p.pos.y<=.05||pointInCover(p.pos)){
        if(p.aoe) explodeThrow(p);
        else { burst(p.pos,0xffe9a8,6,2.4,.3,.12,4); burst(p.pos,0xc084fc,7,2.8,.34,.14,3); }
        dead=true; break;
      }
      if(p.owner==='visual'){ /* オンラインの見た目だけの弾（判定は権威側） */ }
      else if(p.owner==='player'){
        for(const e of enemies){ if(!e.alive)continue;
          const dx=p.pos.x-e.pos.x, dz=p.pos.z-e.pos.z;
          if(dx*dx+dz*dz<.42 && p.pos.y>e.pos.y&&p.pos.y<e.pos.y+2.05){
            if(p.aoe) explodeThrow(p);
            else { const hs=p.pos.y>e.pos.y+1.5;
              if(hs&&p.owner==='player'){ SFX.headshot(); }
              damageEnemy(e,hs?Math.round(p.dmg*1.6):p.dmg,p.kind,hs); }
            dead=true; break;
          } }
      }else if(player.alive){
        const dx=p.pos.x-player.pos.x, dz=p.pos.z-player.pos.z;
        if(dx*dx+dz*dz<.36 && p.pos.y>player.pos.y&&p.pos.y<player.pos.y+1.95){
          if(p.aoe) explodeThrow(p); else damagePlayer(p.dmg,p.fromName,p.pos);
          dead=true;
        }
      }
    }
    if(p.kind==='shot'){ p.mesh.lookAt(p.pos.clone().add(p.vel));
      burst(p.pos,p.owner==='cpu'?0xf9a8d4:0xc084fc,1,.12,.3,.13,0); }
    if(p.spin){ p.mesh.rotation.x+=dt*11; p.mesh.rotation.z+=dt*7; }
    if(dead){ scene.remove(p.mesh); projectiles.splice(i,1); }
  }
}
function explodeThrow(p){
  burst(p.pos,0xc084fc,36,5.4,.6,.18,6,2);
  burst(p.pos,0xffffff,20,4.4,.5,.15,5,1.6);
  burst(p.pos,0xf7c8d8,16,3.6,.65,.15,5,1.5);
  burst(p.pos,0x93c5fd,14,4.8,.55,.14,4,1.8);
  noise(.22,.2,700); tone(300,90,.2,'triangle',.14);
  if(p.owner==='player'){
    for(const e of enemies){ if(!e.alive)continue;
      const d=Math.hypot(e.pos.x-p.pos.x,e.pos.z-p.pos.z);
      if(d<p.aoe+.4) damageEnemy(e,Math.round(p.dmg*(d<1?1:.6)),'throw'); }
  }else if(player.alive){
    const d=Math.hypot(player.pos.x-p.pos.x,player.pos.z-p.pos.z);
    if(d<p.aoe+.4) damagePlayer(Math.round(p.dmg*(d<1?1:.6)),p.fromName);
  }
}

/* ================= 必殺技: 惑星魔法 ================= */
const PLANETS=[
  {r:.85,c:0x38bdf8,c2:0x1d4ed8},{r:.62,c:0xf472b6,c2:0xbe185d},
  {r:.72,c:0xfbbf24,c2:0xd97706},{r:.55,c:0x34d399,c2:0x047857},
  {r:.95,c:0xa78bfa,c2:0x6d28d9},{r:.5,c:0xf8fafc,c2:0x94a3b8},
];
function castUlt(){
  if(G.mode!=='play'||!player.alive||ult)return;
  if(G.gauge<100){ if(G.gauge>0) killFeed(`必殺ゲージ ${Math.floor(G.gauge)}% ― 満タンで発動`); return; }
  if(G.online){ G.ults++; netSendAction('ult'); return; }
  G.gauge=0; G.ults++; updateHUD();
  // 照準先を中心にする(最大26m)
  const dir=forwardVec(), eye=eyePos();
  let center=eye.clone().add(dir.clone().multiplyScalar(20));
  if(dir.y<-.02){ const t=(eye.y-.2)/(-dir.y); if(t<26) center=eye.clone().add(dir.clone().multiplyScalar(t)); }
  center.x=clamp(center.x,-ARENA+3,ARENA-3); center.z=clamp(center.z,-ARENA+3,ARENA-3); center.y=0;
  startUltVisual(center);
}
function startUltVisual(center){
  if(ult) scene.remove(ult.group);
  SFX.ultCast();
  const group=new THREE.Group(); group.position.copy(center); scene.add(group);
  // 魔法陣(地面+空中)
  const circleTex=canvasTex(1024,1024,(x,w,h)=>{ x.clearRect(0,0,w,h);
    drawMagicCircle(x,w/2,h/2,470,'rgba(233,213,255,1)');
    drawMagicCircle(x,w/2,h/2,320,'rgba(192,132,252,.95)');
    drawMagicCircle(x,w/2,h/2,180,'rgba(251,191,36,.9)'); });
  const mkCircle=(y,size,op)=>{ const m=new THREE.Mesh(new THREE.PlaneGeometry(size,size),
    new THREE.MeshBasicMaterial({map:circleTex,transparent:true,opacity:op,depthWrite:false,
      blending:THREE.AdditiveBlending,side:THREE.DoubleSide}));
    m.rotation.x=-Math.PI/2; m.position.y=y; group.add(m); return m; };
  const groundCircle=mkCircle(.06,17,.95);
  const skyCircle=mkCircle(7.5,13,.8);
  // 光の柱
  const pillar=new THREE.Mesh(new THREE.CylinderGeometry(2.2,3.1,15,24,1,true),
    new THREE.MeshBasicMaterial({color:0x9333ea,transparent:true,opacity:.07,depthWrite:false,
      blending:THREE.AdditiveBlending,side:THREE.DoubleSide}));
  pillar.position.y=7.5; group.add(pillar);
  // 惑星
  const planets=PLANETS.map((def,i)=>{
    const g=new THREE.Group();
    const body=new THREE.Mesh(new THREE.SphereGeometry(def.r,26,18),
      new THREE.MeshStandardMaterial({color:def.c,roughness:.45,
        emissive:def.c2,emissiveIntensity:.45}));
    body.castShadow=true; g.add(body);
    const band=new THREE.Mesh(new THREE.TorusGeometry(def.r*1.02,def.r*.16,8,32),
      new THREE.MeshStandardMaterial({color:def.c2,roughness:.6,emissive:def.c2,emissiveIntensity:.3}));
    band.rotation.x=Math.PI/2.25; g.add(band);
    if(i%2===0){ const ring=new THREE.Mesh(new THREE.TorusGeometry(def.r*1.55,.05,8,44),
      new THREE.MeshBasicMaterial({color:0xe9d5ff,transparent:true,opacity:.8}));
      ring.rotation.x=Math.PI/2.6; g.add(ring); }
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:def.c,
      transparent:true,opacity:.8,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(def.r*5.4,def.r*5.4,1); g.add(glow);
    group.add(g);
    return {g,def,ang:i/PLANETS.length*Math.PI*2,orbit:6.4-(i%3)*.8,h:3.4+(i%3)*1.15,speed:2.1+i*.24};
  });
  // 地面のひび割れ(爆発時に出す)
  const cracks=new THREE.Mesh(new THREE.PlaneGeometry(19,19),
    new THREE.MeshBasicMaterial({map:crackTex(),transparent:true,opacity:0,depthWrite:false}));
  cracks.rotation.x=-Math.PI/2; cracks.position.y=.045; group.add(cracks);
  const light=new THREE.PointLight(0xc084fc,1.6,34); light.position.y=5; group.add(light);
  ult={t:0,phase:'orbit',center,group,planets,groundCircle,skyCircle,pillar,cracks,light,damaged:false};
  centerMsg('惑星魔法','プラネット・コリジョン');
  G.shake=Math.max(G.shake,.08);
}
function updateUlt(dt){
  if(!ult)return;
  ult.t+=dt; const t=ult.t;
  ult.groundCircle.rotation.z+=dt*.7;
  ult.skyCircle.rotation.z-=dt*1.15;
  const converge=clamp((t-1.25)/.85,0,1);
  const ease=converge*converge*(3-2*converge);
  for(const p of ult.planets){
    p.ang+=dt*p.speed*(1+converge*2.6);
    const r=lerp(p.orbit,.25,ease), h=lerp(p.h,3.1,ease)+Math.sin(t*2.4+p.ang)*.22*(1-ease);
    p.g.position.set(Math.cos(p.ang)*r,h,Math.sin(p.ang)*r);
    p.g.rotation.y+=dt*2.2;
    const s=1+converge*.25; p.g.scale.set(s,s,s);
    if(t>.25&&Math.random()<.92)
      burst(ult.center.clone().add(p.g.position),p.def.c,2,.5,.55,.2,0);
  }
  ult.light.intensity=1.6+converge*2.4+Math.sin(t*14)*.35;
  ult.pillar.material.opacity=.06+converge*.1;
  if(t>=2.12&&!ult.damaged){
    ult.damaged=true; SFX.ultBoom();
    $('ultFlash').style.opacity=.95;
    setTimeout(()=>$('ultFlash').style.opacity=0,130);
    G.shake=.3;
    const c=ult.center.clone(); c.y=3.1;
    burst(c,0xffffff,92,14,1,.32,2);
    burst(c,0xc084fc,118,11,1.5,.37,1.5);
    burst(c,0x7c3aed,92,7.5,1.9,.44,.8);
    burst(c,0xfbbf24,58,16,.85,.26,3);
    burst(c,0x67e8f9,52,12,1.1,.28,1.6);
    // 紫の星雲
    for(let i=0;i<34;i++){
      const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,
        color:[0xa855f7,0x7c3aed,0xe879f9,0x6366f1][i%4],transparent:true,opacity:.3,
        depthWrite:false,blending:THREE.AdditiveBlending}));
      sp.position.copy(c).add(V3(rand(-4,4),rand(-1.6,2.6),rand(-4,4)));
      const s=rand(3,6.5); sp.scale.set(s,s,1); scene.add(sp);
      particles.push({pts:sp,v:[[rand(-.7,.7),rand(.2,.9),rand(-.7,.7)]],
        life:rand(1.6,2.6),max:2.6,grav:-.25,sprite:true});
    }
    ult.planets.forEach(p=>p.g.visible=false);
    ult.cracks.material.opacity=.96;
    if(G.online){ /* ダメージはサーバー/ホスト権威が計算する */ }
    else {
    // ダメージ(半径8)
    for(const e of enemies){ if(!e.alive)continue;
      const d=Math.hypot(e.pos.x-ult.center.x,e.pos.z-ult.center.z);
      if(d<8.2){ damageEnemy(e,d<4?85:52,'ult');
        const away=V3(e.pos.x-ult.center.x,0,e.pos.z-ult.center.z).normalize();
        e.vel.add(away.multiplyScalar(11)); e.vel.y=5; } }
    const pd=Math.hypot(player.pos.x-ult.center.x,player.pos.z-ult.center.z);
    if(pd<5) damagePlayer(10,'惑星魔法の余波');
    }
  }
  if(t>2.12){
    const f=clamp(1-(t-2.12)/1.5,0,1);
    ult.groundCircle.material.opacity=.95*f;
    ult.skyCircle.material.opacity=.8*f;
    ult.pillar.material.opacity=.16*f;
    ult.light.intensity=4*f;
    ult.cracks.material.opacity=.96*clamp(1-(t-3.1)/1.6,0,1);
  }
  if(t>4.8){ scene.remove(ult.group); ult=null; }
}

/* ================= CPU ================= */
function updateEnemy(e,dt){
  if(!e.alive){ e.respawn-=dt;
    if(e.respawn<=0&&G.mode==='play'){ e.alive=true; e.hp=100; updateEnemyHp(e);
      const spots=[[-16,-18],[16,-18],[0,-23],[-20,0],[20,0]];
      const s=spots[Math.random()*spots.length|0];
      e.pos.set(s[0],0,s[1]); e.group.visible=true;
      burst(V3(e.pos.x,1.2,e.pos.z),e.def.accent,26,4,.7,.18,3,2); }
    return; }
  const toP=V3(player.pos.x-e.pos.x,0,player.pos.z-e.pos.z);
  const dist=toP.length(); toP.normalize();
  const targetYaw=Math.atan2(toP.x,toP.z);
  let dy=targetYaw-e.yaw;
  while(dy>Math.PI)dy-=Math.PI*2; while(dy<-Math.PI)dy+=Math.PI*2;
  e.yaw+=clamp(dy,-dt*5,dt*5);
  e.group.rotation.y=e.yaw;
  // 移動: 距離を保ちつつ横移動、たまに詰める
  e.strafeT-=dt;
  if(e.strafeT<=0){ e.strafeT=rand(.6,1.6); e.strafe=Math.random()<.5?-1:1;
      e.flankWant=rand(6.5,11); if(Math.random()<.3)e.dodgeT=.32; }
  // 役割分担: 0=詰める 1=距離を保つ 2=回り込む。HPが減ると遮蔽へ退く
  if(e.role===undefined){ e.role=enemies.indexOf(e)%3; e.reactT=0; e.burst=0; e.coverT=0; e.lastHitT=-9; }
  const eyeE=V3(e.pos.x,e.pos.y+1.45,e.pos.z), eyeP=eyePos();
  const seen=player.alive&&losClear(eyeE.x,eyeE.y,eyeE.z,eyeP.x,eyeP.y,eyeP.z);
  e.reactT=seen?e.reactT+dt:0; // 反応時間（見えてから撃つまで）
  const hurt=e.hp<38||G.time-(e.lastHitT||-9)<1.2;
  let mv=V3(0,0,0);
  const want = !player.alive ? 10 : (e.meleeRush>0 ? 1.6 :
    (e.role===0?6.5:e.role===1?11:9)+(e.flankWant?e.flankWant-8.5:0));
  if(hurt&&player.alive&&e.meleeRush<=0){
    // 一番近い遮蔽の裏（プレイヤー反対側）へ退いて回復を待つ
    let best=null,bd=1e9;
    for(const c of covers){ if(c.h<1.1)continue;
      const d=Math.hypot(c.x-e.pos.x,c.z-e.pos.z); if(d<bd){bd=d;best=c;} }
    if(best){ const away=V3(best.x-player.pos.x,0,best.z-player.pos.z).normalize();
      const tx=best.x+away.x*(Math.max(best.hx,best.hz)+1.1), tz=best.z+away.z*(Math.max(best.hx,best.hz)+1.1);
      mv.set(tx-e.pos.x,0,tz-e.pos.z);
      if(mv.length()<.8)mv.set(-toP.z*e.strafe*.5,0,toP.x*e.strafe*.5); // 覗きの横移動
    }
  }else{
    if(dist>want+1.5||!seen) mv.add(toP);
    else if(dist<want-2.5) mv.add(toP.clone().multiplyScalar(-1));
    const side=e.role===2?e.strafe*1.15:e.strafe*.75; // 回り込み役は横移動が大きい
    mv.add(V3(-toP.z,0,toP.x).multiplyScalar(side));
  }
  // 味方と重ならない（分離）
  for(const o of enemies){ if(o===e||!o.alive)continue;
    const dx=e.pos.x-o.pos.x,dz=e.pos.z-o.pos.z,d2=dx*dx+dz*dz;
    if(d2<6.25&&d2>.001){ const d=Math.sqrt(d2); mv.x+=dx/d*.9; mv.z+=dz/d*.9; } }
  e._seen=seen;
  if(Math.random()<dt*.06) e.meleeRush=2.2;         // たまに格闘で詰める
  if(e.meleeRush>0)e.meleeRush-=dt;
  if(e.dodgeT>0)e.dodgeT-=dt;
  const speed=(!player.alive?7.5:(e.meleeRush>0?6.8:e.dodgeT>0?9.5:5.1))*e.skill;
  if(mv.lengthSq()>0) mv.normalize().multiplyScalar(speed);
  e.vel.x=damp(e.vel.x,mv.x,7,dt); e.vel.z=damp(e.vel.z,mv.z,7,dt);
  e.vel.y-=22*dt;
  e.pos.addScaledVector(e.vel,dt);
  if(e.pos.y<=0){ e.pos.y=0; e.vel.y=0;
    if(player.alive&&Math.random()<dt*.25) e.vel.y=6.8; } // ジャンプ
  collide(e.pos,.45);
  // 歩行アニメ
  const moving=Math.hypot(e.vel.x,e.vel.z);
  e.walkPh+=dt*(4+moving*1.7);
  const sw=Math.sin(e.walkPh)*clamp(moving/5,0,1)*.75;
  e.legL.rotation.x=damp(e.legL.rotation.x,sw,18,dt); e.legR.rotation.x=damp(e.legR.rotation.x,-sw,18,dt);
  e.armL.rotation.x=damp(e.armL.rotation.x,-sw*.8,14,dt);
  e.armR.rotation.x=damp(e.armR.rotation.x,-1.25+Math.sin(e.walkPh*2)*.05,14,dt);
  e.torso.position.y=damp(e.torso.position.y,.92+Math.abs(Math.sin(e.walkPh))*.05*clamp(moving/5,0,1),18,dt);
  e.headG.rotation.x=damp(e.headG.rotation.x,clamp((player.pos.y-e.pos.y)*.04,-.2,.2),10,dt);
  if(e.flash>0){ e.flash-=dt; e.group.scale.setScalar(1.06); }
  else e.group.scale.setScalar(1);
  if(!player.alive||G.mode!=='play')return;
  // 射撃
  e.shootCd-=dt;
  // 同時に撃ってくるのは最大2体まで（読める戦闘にする）
  const shooters=enemies.filter(o=>o.alive&&o._seen&&o.reactT>.35).length;
  if(e.shootCd<=0&&dist>3&&dist<34&&e._seen&&e.reactT>.38&&shooters<=3){
    e.burst=(e.burst||0)+1;
    e.shootCd=e.burst>=3?(e.burst=0,rand(.9,1.5)/e.skill):rand(.16,.24); // 3発バースト+間
    const from=V3(e.pos.x,e.pos.y+1.45,e.pos.z);
    const aim=eyePos().add(V3(rand(-1,1),rand(-.5,.4),rand(-1,1)).multiplyScalar(1.5-e.skill));
    const dir=aim.sub(from).normalize();
    spawnProjectile(from.add(dir.clone().multiplyScalar(.7)),dir.multiplyScalar(38),
      {owner:'cpu',dmg:8,kind:'shot',grav:0,life:1.6,fromName:e.def.name});
    SFX.enemyShoot();
    burst(from,e.def.accent,4,1.8,.16,.12,0);
  }
  // 投げ物
  e.throwCd-=dt;
  if(e.throwCd<=0&&dist>7&&dist<24){
    e.throwCd=rand(4,7.5);
    const from=V3(e.pos.x,e.pos.y+1.7,e.pos.z);
    const target=V3(player.pos.x+rand(-1.6,1.6),0,player.pos.z+rand(-1.6,1.6));
    const flight=dist/16;
    const vel=V3((target.x-from.x)/flight, 17*flight/2+1.2, (target.z-from.z)/flight);
    spawnProjectile(from,vel,{owner:'cpu',dmg:20,
      kind:['eraser','chalk','magicOrb'][Math.random()*3|0],
      grav:17,life:3,aoe:2,spin:true,fromName:e.def.name});
  }
  // 格闘
  e.meleeCd-=dt;
  if(dist<2.3&&e.meleeCd<=0){
    e.meleeCd=.85; e.armL.rotation.x=-2.4;
    damagePlayer(13,e.def.name,e.pos);
    const push=toP.clone().multiplyScalar(4); player.vel.add(push);
  }
}

/* ================= プレイヤー ================= */
let bobPh=0;
function updatePlayer(dt){
  if(!player.alive&&G.online){ $('respawnMsg').textContent=`リスポーンまで ${Math.ceil(Math.max(0,NET.respawnLeft))}`;
    $('respawnMsg').classList.remove('hidden'); return; }
  if(!player.alive){ player.respawn-=dt;
    $('respawnMsg').textContent=`リスポーンまで ${Math.ceil(player.respawn)}`;
    if(player.respawn<=0&&G.mode==='play'){
      player.alive=true; player.hp=100; player.pos.set(0,0,24); player.vel.set(0,0,0);
      G.yaw=0; G.pitch=0; syncAim(); camSmooth=null; $('respawnMsg').classList.add('hidden');
      $('vignette').style.opacity=0; updateHUD();
      burst(V3(0,1.2,24),0x6fd3ff,30,4.5,.7,.18,3,2);
    }
    return; }
  let ix=0,iz=0;
  if(keys.KeyW||keys.ArrowUp)iz+=1;
  if(keys.KeyS||keys.ArrowDown)iz-=1;
  if(keys.KeyA||keys.ArrowLeft)ix-=1;
  if(keys.KeyD||keys.ArrowRight)ix+=1;
  // スティック入力平滑(k=25)。離したら即0に戻して止まりの遅延を作らない
  if(stick.active){ stick.sx=damp(stick.sx,stick.x,25,dt); stick.sy=damp(stick.sy,stick.y,25,dt); }
  else{ stick.sx=0; stick.sy=0; }
  if(stick.active){ ix+=stick.sx; iz+=-stick.sy; }
  const len=Math.hypot(ix,iz);
  if(len>1){ ix/=len; iz/=len; }
  const dash=(keys.ShiftLeft||keys.ShiftRight||dashHeld)?1.55:1;
  const speed=7.9*dash;
  const sin=Math.sin(G.yaw), cos=Math.cos(G.yaw);
  // 画面基準: 前 = (-sin,-cos) / 右 = (cos,-sin)
  const wx=-sin*iz+cos*ix, wz=-cos*iz-sin*ix;
  if(player.onGround){ // 地上: 加速は速く、止まるのも速い（摩擦と加速を分離）
    const k=(ix||iz)?16:20;
    player.vel.x=damp(player.vel.x,wx*speed,k,dt);
    player.vel.z=damp(player.vel.z,wz*speed,k,dt);
  }else{ // 空中: wish方向成分の不足分だけ弱く足して慣性を残す
    const cur=player.vel.x*wx+player.vel.z*wz, add=speed-cur;
    if(add>0){ const a=Math.min(add,26*dt); player.vel.x+=wx*a; player.vel.z+=wz*a; }
  }
  G.coyote=player.onGround?.12:Math.max(0,G.coyote-dt);
  G.jumpBuf=Math.max(0,G.jumpBuf-dt);
  if(G.jumpBuf>0&&G.coyote>0){ player.vel.y=7.6; player.onGround=false; G.coyote=0; G.jumpBuf=0; }
  const wasAir=!player.onGround, fallV=player.vel.y;
  player.vel.y-=22*dt;
  player.pos.addScaledVector(player.vel,dt);
  if(player.pos.y<=0){ if(wasAir){ if(fallV<-5){ G.landDip=Math.min(1,-fallV/16); SFX.land(); }
      if(fallV<-10)G.shake=Math.max(G.shake,.04); burst(V3(player.pos.x,.15,player.pos.z),0xd8c8b0,10,2.6,.45,.16,2); }
    player.pos.y=0; player.vel.y=0; player.onGround=true; }
  else if(player.pos.y>.02) player.onGround=false;
  // 足音: 移動距離で刻む
  const hsp=Math.hypot(player.vel.x,player.vel.z);
  if(player.onGround&&hsp>2.2){ G.stepAcc+=hsp*dt;
    if(G.stepAcc>(dash>1?3.4:2.7)){ G.stepAcc=0; SFX.step(dash>1); burst(V3(player.pos.x,.1,player.pos.z),0xcfc4ae,dash>1?5:2,1.4,.35,.13,1); } }
  collide(player.pos,player.radius);
  bobPh+=dt*Math.hypot(player.vel.x,player.vel.z)*1.35;
  G.fireCd-=dt; G.throwCd-=dt; G.meleeCd-=dt;
  if(firing) shoot();
  if(G.comboTimer>0){ G.comboTimer-=dt; if(G.comboTimer<=0){ G.combo=0; updateCombo(); } }
  if(streakTimer>0)streakTimer-=dt;
  // ビューモデル演出
  vmKick=Math.max(0,vmKick-dt*7); vmSwing=Math.max(0,vmSwing-dt*4.2); vmThrow=Math.max(0,vmThrow-dt*3.4);
  if(vm){
    const bobAmt=clamp(Math.hypot(player.vel.x,player.vel.z)/7,0,1);
    const bobY=Math.sin(bobPh*2)*.014*bobAmt, bobX=Math.cos(bobPh)*.01*bobAmt;
    G.aimVelX=damp(G.aimVelX,0,9,dt); G.aimVelY=damp(G.aimVelY,0,9,dt);
    G.recoil=damp(G.recoil,0,5.5,dt); G.spread=damp(G.spread,0,4.5,dt);
    muzzleFlashT=Math.max(0,muzzleFlashT-dt*14);
    if(muzzleLight)muzzleLight.intensity=muzzleFlashT*2.6;
    vm.position.x=viewW<viewH?-.16:0;
    const arm=vm.userData.arm, fist=vm.userData.fist;
    arm.position.set(.30+bobX+G.aimVelX*.04,-.27+bobY-G.aimVelY*.03-G.landDip*.04,-.55+vmKick*.09);
    arm.rotation.x=.30+vmKick*.3+G.recoil*.12;
    arm.rotation.y=-.12-G.aimVelX*.14;
    const sw=Math.sin(vmSwing*Math.PI);
    fist.position.set(-.40+sw*.46,-.44+sw*.26+bobY,-.55-sw*.26);
    fist.rotation.y=-sw*.9;
    if(vmThrow>0){ const th=Math.sin(vmThrow*Math.PI);
      fist.position.set(-.34+th*.16,-.34+th*.34,-.56-th*.16); }
    if(vm.userData.crystal){ vm.userData.crystal.rotation.y+=dt*3.4;
      vm.userData.crystal.position.y=.2+Math.sin(G.time*3.2)*.018; }
    if(vm.userData.ring){ vm.userData.ring.rotation.z+=dt*2.6;
      vm.userData.ring.position.y=.2+Math.sin(G.time*3.2)*.018; }
  }
}

/* ================= HUD / 進行 ================= */
function updateHUD(){
  $('scoreMe').textContent=G.kills; $('scoreCpu').textContent=G.cpuKills;
  const hp=clamp(Math.ceil(player.hp),0,100);
  $('hpNum').textContent=hp;
  $('hpFill').style.width=hp+'%';
  $('hpFill').className=hp<35?'low':'';
  $('hpFill').id='hpFill';
  $('gaugeFill').style.width=G.gauge+'%';
  $('gaugeNum').textContent=G.gauge>=100?'MAX!':Math.floor(G.gauge)+'%';
  $('gaugeWrap').className=G.gauge>=100?'full':'';
  $('gaugeWrap').id='gaugeWrap';
  $('btnUlt').className='tbtn'+(G.gauge>=100?' ready':'');
  $('btnUlt').id='btnUlt';
}
function fmtTime(s){ s=Math.max(0,Math.ceil(s)); return (s/60|0)+':'+String(s%60).padStart(2,'0'); }
function startGame(){
  audio(); SFX.click();
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  maybeRaiseQuality();
  G.online=false;
  $('leaveBtn').classList.add('hidden'); $('netMode').classList.add('hidden');
  $('labelMe').textContent='YOU'; $('labelCpu').textContent='CPU';
  G.mode='play'; G.kills=0; G.cpuKills=0; G.timeLeft=120; G.gauge=0; G.combo=0;
  G.shots=0; G.hits=0; G.throws=0; G.meleeHits=0; G.ults=0; G.maxCombo=0; G.ended=false;
  player.hp=100; player.alive=true; player.pos.set(0,0,24); player.vel.set(0,0,0);
  G.yaw=0; G.pitch=0; syncAim(); camSmooth=null;
  projectiles.forEach(p=>scene.remove(p.mesh)); projectiles=[];
  particles.forEach(P=>{ scene.remove(P.pts); if(P.pts.material)P.pts.material.dispose(); });
  particles=[]; floaters.forEach(f=>f.el.remove()); floaters=[];
  if(ult){ scene.remove(ult.group); ult=null; }
  buildWorld();
  $('title').classList.add('hidden'); $('result').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if(isTouch) $('touchUI').classList.remove('hidden');
  if(vm)vm.visible=G.view==='fps'; ensureSelfModel(); setView(G.view);
  $('vignette').style.opacity=0;
  updateHUD(); updateCombo();
  centerMsg('対戦開始','先に7キル、または2分でキル数が多い方の勝ち');
}
function endGame(win){
  if(G.ended)return; G.ended=true; G.mode='result'; firing=false;
  if(document.exitPointerLock)document.exitPointerLock();
  $('hud').classList.add('hidden'); $('touchUI').classList.add('hidden');
  if(vm)vm.visible=false;
  const t=$('resultTitle');
  t.textContent=win?'勝利':'敗北'; t.className=win?'win':'lose'; t.id='resultTitle';
  $('resultScore').textContent=`YOU ${G.kills} ― ${G.cpuKills} CPU`;
  const acc=G.shots?Math.round(G.hits/Math.max(1,G.shots+G.throws)*100):0;
  $('resultStats').innerHTML=
    `世界観: 学校×魔法 合体アリーナ<br>`+
    `命中率 ${acc}% / 投げた回数 ${G.throws} / 最大コンボ ${G.maxCombo}<br>`+
    `必殺技 ${G.ults}回 ― ${win?'放課後の王者だ。':'次は勝てる。もう一回いこう。'}`;
  $('result').classList.remove('hidden');
  if(win)SFX.win(); else SFX.lose();
}
function toTitle(){
  SFX.click(); maybeRaiseQuality();
  if(G.online||NET.phase!=='off'){ netLeave(); }
  G.online=false; G.mode='title'; firing=false;
  $('leaveBtn').classList.add('hidden'); $('netMode').classList.add('hidden'); $('lobby').classList.add('hidden');
  $('result').classList.add('hidden'); $('hud').classList.add('hidden');
  $('touchUI').classList.add('hidden'); $('title').classList.remove('hidden');
  if(vm)vm.visible=false;
  buildWorld();
}
/* スタート時は全画面+横画面ロックを試行するが、失敗しても開始は止めない（tryLandscapeFullscreenは後方で定義、関数宣言のため参照可） */
$('startBtn').addEventListener('click',()=>{ tryLandscapeFullscreen(); startGame(); });
$('rematchBtn').addEventListener('click',()=>{ if(G.online){ netShowLobby(); } else { tryLandscapeFullscreen(); startGame(); } });
$('toTitleBtn').addEventListener('click',toTitle);

/* ================= メインループ ================= */
let lastT=performance.now();
let camSmooth=null; // 三人称カメラ追従補間用
function loop(now){
  requestAnimationFrame(loop);
  const rawMs=now-lastT; let dt=clamp(rawMs/1000,0,.05); lastT=now; G.time+=dt; if(rawMs>0&&rawMs<250)autoQuality(rawMs);
  if(hitStop>0){ hitStop-=dt; dt*=.12; } // 格闘フィニッシャーのヒットストップ（画面は傾けない）
  // 背景アニメ
  for(const a of animProps){
    if(a.kind==='cloud'){ a.o.position.x+=a.v*dt; if(a.o.position.x>130)a.o.position.x=-130; }
    else if(a.kind==='crystal'){ a.o.position.y=a.baseY+Math.sin(G.time*1.3+a.ph)*.22;
      a.o.rotation.y+=dt*.7; if(a.ring)a.ring.rotation.z+=dt*1.4; }
    else if(a.kind==='orb'){ a.o.position.y=a.baseY+Math.sin(G.time*2+a.ph)*.14; }
    else if(a.kind==='island'){ a.o.position.y=a.baseY+Math.sin(G.time*.6+a.ph)*.8; }
    else if(a.kind==='ring'){ a.o.rotation.y+=dt*.55; }
    else if(a.kind==='banner'){ a.o.rotation.y=Math.sin(G.time*1.6+a.ph)*.16; }
    else if(a.kind==='sparkles'){ a.o.rotation.y+=dt*.03;
      a.o.position.y=Math.sin(G.time*.8)*.35;
      a.o.material.opacity=.55+Math.sin(G.time*2.2)*.25; }
  }
  if(G.mode==='title'||G.mode==='result'||G.mode==='lobby'){
    G.titleAngle+=dt*.1;
    const r=19;
    camera.position.set(Math.sin(G.titleAngle)*r,4.6+Math.sin(G.time*.4)*.8,Math.cos(G.titleAngle)*r);
    camera.lookAt(0,2.6,-3);
    enemies.forEach((e,i)=>{ e.walkPh+=dt*5;
      e.legL.rotation.x=Math.sin(e.walkPh)*.5; e.legR.rotation.x=-Math.sin(e.walkPh)*.5;
      e.armL.rotation.x=-Math.sin(e.walkPh)*.4;
      e.group.rotation.y=Math.sin(G.time*.5+i*2)*.6; });
  }else if(G.mode==='play'){
    if(!G.online){ G.timeLeft-=dt;
      $('timer').textContent=fmtTime(G.timeLeft);
      if(G.timeLeft<=0) endGame(G.kills>G.cpuKills); }
    // 物理を最大1/120秒刻みに分割（低fpsでも衝突・弾道が安定。dt上限.05で最大6分割）
    const steps=clamp(Math.ceil(dt/(1/120)),1,6), sdt=dt/steps;
    for(let i=0;i<steps;i++){
      updatePlayer(sdt);
      if(G.online) netTick(sdt); else enemies.forEach(e=>updateEnemy(e,sdt));
      updateProjectiles(sdt);
      updateUlt(sdt);
    }
    // カメラ
    G.shake=Math.max(0,G.shake-dt*4.5);
    // 揺れは乱数ジッターではなく滑らかな波形で（照準は即時反映のまま）
    const shx=Math.sin(G.time*47)*G.shake*.010, shy=Math.cos(G.time*39)*G.shake*.010;
    if(player.alive){ // 照準平滑: 目標角へk=40で追従（75msで95%、遅延体感なし）
      G.yaw=damp(G.yaw,G.yawT,40,dt); G.pitch=damp(G.pitch,G.pitchT,40,dt);
    }else{ G.pitch=clamp(lerp(G.pitch,-.12,clamp(dt*8,0,1)),-.3,.3); syncAim(); } // 死亡中は水平に戻す
    clampPitch(); clampPitchT();
    if(!firing&&G.recoilPitch>0){ const rec=Math.min(G.recoilPitch,dt*.35);
      G.pitch-=rec; G.pitchT-=rec; G.recoilPitch-=rec; clampPitch(); clampPitchT(); }
    if(G.view==='tps'){
      const want=tpsCameraPos();
      // 三人称カメラだけ速い追従補間（λ=20: 遅延は約50ms以内、壁回避の詰めは即時）
      if(!camSmooth||camSmooth.distanceTo(want)>6)camSmooth=want.clone();
      else camSmooth.lerp(want,dampK(20,dt));
      if(pointInCover(camSmooth))camSmooth.copy(want);
      camera.position.copy(camSmooth);
    }
    else if(player.alive){ camera.position.copy(eyePos()); camSmooth=null; }
    else camera.position.copy(eyePos()).add(V3(Math.sin(G.yaw)*3,1.6,Math.cos(G.yaw)*3));
    if(vm)vm.visible=G.view==='fps'&&player.alive&&!(G.online&&NET.spectator); updateSelfModel(dt);
    G.landDip=damp(G.landDip,0,7,dt);
    const dashing=(keys.ShiftLeft||keys.ShiftRight||dashHeld)&&player.alive&&
      Math.hypot(player.vel.x,player.vel.z)>8;
    const baseFov=viewW>viewH?58:68; // 安定サイズ基準(ツールバーの出入りでFOVを揺らさない)
    const wantFov=baseFov+(dashing?4:0);
    if(Math.abs(camera.fov-wantFov)>.05){ camera.fov=damp(camera.fov,wantFov,6,dt); camera.updateProjectionMatrix(); }
    if(G.view==='fps'&&player.alive)camera.position.y-=G.landDip*.16;
    const ch=$('cross');
    if(ch)ch.style.setProperty('--sp',(5+G.spread*15+clamp(Math.hypot(player.vel.x,player.vel.z)-3,0,6)*1.1)+'px');
    camera.rotation.order='YXZ';
    camera.rotation.y=G.yaw+shx; camera.rotation.x=G.pitch+shy;
    camera.rotation.z=0; // 画面ロールなし（酔い防止）
  }
  updateParticles(dt);
  updateFloaters(dt);
  renderer.render(scene,camera);
}

buildWorld();
updateHUD();
setView(G.view);
(function(){ const b=$('viewBtn'); if(!b)return;
  const go=e=>{ e.preventDefault(); e.stopPropagation(); audio(); toggleView(); };
  b.addEventListener('touchstart',go,{passive:false});
  b.addEventListener('mousedown',go);
})();
/* 全画面切替（ホーム画面ボタン＋対戦中ボタン、Apps Script iframeで拒否されたら案内を出す） */
function fsMsg(t){ const el=$('fsMsg'); if(el)el.textContent=t;
  if(G.mode==='play')centerMsg(t,''); }
async function toggleFullscreen(){
  try{
    if(document.fullscreenElement){ await document.exitFullscreen(); return; }
    const el=document.documentElement;
    if(!el.requestFullscreen)throw new Error('unsupported');
    try{ await el.requestFullscreen({navigationUI:'hide'}); }
    catch(e){ await el.requestFullscreen(); }
  }catch(e){
    fsMsg('この画面では全画面にできませんでした。ブラウザのメニューから「全画面」か、横画面で遊んでみてね。');
  }
}
/* 横画面対応: 向きクラス同期（縦画面タッチ端末への案内表示などに使う） */
function syncOrientationClass(){
  const landscape=(viewW||innerWidth)>(viewH||innerHeight); // 安定サイズ基準
  document.body.classList.toggle('landscape',landscape);
  document.body.classList.toggle('touch-landscape',!!isTouch&&landscape);
  document.body.classList.toggle('touch-portrait',!!isTouch&&!landscape);
}
addEventListener('orientationchange',()=>{
  /* 回転でスティック土台が画面外に残らないようタッチ状態をリセット（FIRE保持は継続） */
  stick.active=false; stick.x=0; stick.y=0; aimTouch.active=false;
  const base=$('stickBase'); if(base){ base.style.left=''; base.style.top=''; base.style.bottom=''; }
  const knob=$('stickKnob'); if(knob)knob.style.transform='translate(-50%,-50%)';
  setTimeout(()=>{ queueResize(false); syncOrientationClass(); },60);
});
syncOrientationClass();
/* スタート時: タッチ端末だけ全画面→screen.orientation.lock('landscape')を試行。
   呼び出し側はawaitしないので、拒否・未対応（iPhone Safari / Apps Script iframe等）でも開始は止まらない。 */
let landscapeFsInFlight=false;
async function tryLandscapeFullscreen(){
  if(!isTouch||landscapeFsInFlight)return false;
  landscapeFsInFlight=true;
  try{
    if(!document.fullscreenElement){
      const el=document.documentElement;
      if(el.requestFullscreen){
        try{ await el.requestFullscreen({navigationUI:'hide'}); }
        catch(e){ try{ await el.requestFullscreen(); }catch(e2){ /* 開始は止めない */ } }
      }
    }
    if(document.fullscreenElement&&screen.orientation&&screen.orientation.lock){
      try{ await screen.orientation.lock('landscape'); }catch(e){ /* ロック不可でもそのまま遊べる */ }
    }
    return !!document.fullscreenElement;
  }catch(e){ return false; }
  finally{ landscapeFsInFlight=false; syncFsLabels(); }
}
function syncFsLabels(){
  const on=!!document.fullscreenElement;
  const t=$('fsBtn'); if(t)t.textContent=on?'全画面をやめる':'全画面で遊ぶ';
  const h=$('fsHudBtn'); if(h)h.textContent=on?'全画面解除':'全画面';
  queueResize(false);
  /* 全画面を抜けたら、寸法が落ち着いた頃に実サイズへ強制的に合わせ直す。
     入る時は拡大だけ取り込む（途中の小さい寸法を固定しない）。 */
  if(!on)setTimeout(()=>{ if(!document.fullscreenElement)queueResize(true); },400);
}
document.addEventListener('fullscreenchange',syncFsLabels);
(function(){ for(const id of ['fsBtn','fsHudBtn']){ const b=$(id); if(!b)continue;
  const go=e=>{ e.preventDefault(); e.stopPropagation(); audio(); SFX.click(); toggleFullscreen(); };
  b.addEventListener('touchstart',go,{passive:false});
  b.addEventListener('mousedown',go);
} syncFsLabels(); })();

/* BGM: 放課後シンセ（キック+ハット+ベース+アルペジオ、外部音源なし） */
let bgmStep=0, bgmNext=0;
setInterval(()=>{ if(!AC||G.mode!=='play')return;
  const spb=60/132/2; // 8分音符
  if(bgmNext<AC.currentTime)bgmNext=AC.currentTime+.05;
  while(bgmNext<AC.currentTime+.18){
    const st=bgmStep%32, when=bgmNext-AC.currentTime;
    if(st%4===0)tone(120,42,.16,'sine',.32,when);
    if(st%4===2)noise(.04,.07,6500,when);
    const bass=[110,87.3,130.8,98][(st/8)|0];
    if(st%2===0)tone(bass,bass,.16,'triangle',.13,when);
    const arpBase=[[440,523.3,659.3,880],[349.2,440,523.3,698.5],[523.3,659.3,784,1046.5],[392,493.9,587.3,784]][(st/8)|0];
    const arp=arpBase[st%4]*(st%8>=4?1:0.5)*2;
    tone(arp,arp,.14,'sine',.045,when);
    bgmStep++; bgmNext+=spb;
  }
},90);
/* 検証用フック(画面には出ない) */
window.__game={G,player,camera,enemies:()=>enemies,aimPoint,projectiles:()=>projectiles,setView,toggleView,toggleFullscreen,tryLandscapeFullscreen,syncOrientationClass,isTouch:()=>isTouch,selfModel:()=>selfModel,vm:()=>vm,QUALITY,applyQuality,autoQuality,maybeRaiseQuality,resize,viewSize:()=>({w:viewW,h:viewH}),forwardVec,firing:()=>firing,startGame,castUlt,melee,throwItem,jump,shoot,
  enemies:()=>enemies,addGauge,endGame,setFiring:v=>{firing=!!v;},addAim,syncAim,stick:()=>stick,
  state:()=>({mode:G.mode,world:G.world,kills:G.kills,cpuKills:G.cpuKills,gauge:G.gauge,
    hp:player.hp,pos:{x:player.pos.x,y:player.pos.y,z:player.pos.z},yaw:G.yaw,pitch:G.pitch,
    shots:G.shots,throws:G.throws,view:G.view,combo:G.combo,ult:!!ult,ultT:ult?+ult.t.toFixed(2):0,
    enemyHp:enemies.map(e=>Math.round(e.hp))})};

/* ================= オンライン対戦（WebSocket基本 / 5秒で使えなければP2P移行） =================
   基本はNEONのRailway Socket.IO（namespace /houkago、サーバー権威）。
   どちらか一方が5秒以内にWebSocketを使えない（接続できない/対戦中に切れて
   5秒で戻れない）場合、対戦全体をPeerJS(WebRTC)へ移行し、ホスト権威で
   試合状態（位置/HP/キル/タイマー/ゲージ）を引き継いで継続する。
   ルームコードからホストのPeerJS IDが決まるので、同じコードで合流できる。
   ホストはWebSocket接続中もP2P待受を並行して持つ。 */
const NET_PARAMS = new URLSearchParams(location.search);
const NET_SERVER = NET_PARAMS.get('hkServer') || 'https://web-toilet-td-production.up.railway.app';
const NET_WS_TIMEOUT = 5000;
const NET = {
  phase:'off',        // off | connecting | lobby | playing | ended | migrating
  transport:null,     // 'ws' | 'p2p'
  socket:null, peer:null, hostConn:null, // hostConn: ゲスト→ホストのDataConnection
  code:null, playerId:null, name:'', host:false, spectator:false,
  state:null,         // 最新スナップショット
  remotes:new Map(),  // playerId -> {model..., tx,ty,tz,tyaw, walkPh, hp, alive}
  respawnLeft:0, moveTimer:0, migratedAt:0, migrationReason:'',
  disconnectWatch:new Map(), // playerId -> 切断を観測した時刻
  authority:null,     // ホスト権威（P2P時）
  pendingPeerConns:[], wsJoinResolve:null, log:[],
};
function netLog(m){NET.log.push(new Date().toISOString().slice(11,19)+' '+m);if(NET.log.length>60)NET.log.shift();}
function netStatus(msg){ const el=$('onlineStatus'); if(el)el.textContent=msg||'';
  const lb=$('lobbyStatus'); if(lb&&msg)lb.textContent=msg; }
function netModeLabel(){
  const el=$('netMode');
  if(!NET.transport){ el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.textContent = NET.phase==='migrating' ? 'P2Pに移行中…'
    : '接続方式: '+(NET.transport==='ws'?'WebSocket':'P2P')+(NET.code?' / コード '+NET.code:'');
}
function loadScriptOnce(srcs){
  return new Promise((resolve,reject)=>{
    let i=0;
    const tryNext=()=>{
      if(i>=srcs.length) return reject(new Error('load failed'));
      const s=document.createElement('script'); s.src=srcs[i++];
      s.onload=()=>resolve(); s.onerror=tryNext;
      document.head.appendChild(s);
    };
    tryNext();
  });
}
async function ensureSocketIo(){
  if(window.io) return;
  await loadScriptOnce([NET_SERVER+'/socket.io/socket.io.js',
    'https://cdn.socket.io/4.7.5/socket.io.min.js',
    'https://cdn.jsdelivr.net/npm/socket.io-client@4.7.5/dist/socket.io.min.js']);
  if(!window.io) throw new Error('socket.io load failed');
}
async function ensurePeerJs(){
  if(window.Peer) return;
  await loadScriptOnce(['https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js']);
  if(!window.Peer) throw new Error('peerjs load failed');
}
function peerIdForCode(code){ return 'houkago-magic-arena-'+String(code).toUpperCase(); }
function peerOptions(){
  // 既定はPeerJS無料公開クラウド（仲介のみ）。hkPeerHost指定時のみ差し替え（検証用）
  const host=NET_PARAMS.get('hkPeerHost');
  if(!host)return{debug:0};
  return{debug:0,host,port:+(NET_PARAMS.get('hkPeerPort')||9000),path:'/peerjs',secure:false};
}
function myName(){
  const v=($('nameInput').value||'').trim().slice(0,12);
  return v||'ななし';
}

/* ---- トランスポート送信（同じメッセージがWSでもP2Pでも流れる） ---- */
function netSend(event,payload){
  if(NET.transport==='ws'&&NET.socket&&NET.socket.connected) NET.socket.emit(event,payload);
  else if(NET.transport==='p2p'){
    if(NET.host&&NET.authority) NET.authority.handle(NET.playerId,event,payload);
    else if(NET.hostConn&&NET.hostConn.open) NET.hostConn.send({event,payload});
  }
}
function netSendAction(kind,extra){
  netSend('hkAction',Object.assign({kind,yaw:G.yaw,pitch:G.pitch},extra||{}));
}

/* ---- 受信メッセージ（WS/P2P共通） ---- */
function netOnMessage(event,data){
  if(event==='hkRoom') netOnState(data);
  else if(event==='hkStarted'){ const was=NET.phase; netOnState(data); if(was==='playing'||G.mode!=='play')netEnterPlay(data); }
  else if(event==='hkEnded'){ netOnState(data); netOnEnded(data); }
  else if(event==='hkNotice'){ killFeed(data.msg); if(NET.phase==='lobby')netStatus(data.msg); }
  else if(event==='hkAction') netOnAction(data);
  else if(event==='hkHit') netOnHit(data);
  else if(event==='hkKill'){
    killFeed(data.attackerId===NET.playerId?`${data.targetName} を倒した!  ${data.kills} キル`
      : data.targetId===NET.playerId?`${data.attackerName} に倒された…`
      : `${data.attackerName} が ${data.targetName} を倒した`);
    if(data.attackerId===NET.playerId)SFX.kill();
    if(data.targetId===NET.playerId)SFX.death();
  }
  else if(event==='hkExplode'){
    burst(V3(data.x,data.y,data.z),0xc084fc,36,5.4,.6,.18,6,2);
    burst(V3(data.x,data.y,data.z),0xffffff,20,4.4,.5,.15,5,1.6);
    noise(.22,.2,700);
  }
  else if(event==='hkMigrate'){ if(!NET.host) netMigrateToP2p('ホストがP2Pへ移行した'); }
}
function netOnState(state){
  if(!state)return;
  NET.state=state;
  if(NET.phase==='connecting')return; // ack前（playerId未確定）は描画しない
  if(NET.phase==='lobby'||state.phase==='lobby'||state.phase==='ended') netRenderLobby(state);
  const me=state.players.find(p=>p.id===NET.playerId);
  if(me){ NET.host=me.host; NET.spectator=me.spectator; }
  if(state.phase==='playing'){
    if(NET.phase!=='playing'&&NET.phase!=='migrating') netEnterPlay(state);
    NET.phase='playing';
    netSyncPlayState(state,me);
  }
  // 対戦中の切断監視: 誰かが切れて5秒戻らなければ全体をP2Pへ
  if(NET.transport==='ws'&&state.phase==='playing'){
    const now=Date.now();
    for(const p of state.players){
      if(!p.connected){
        if(!NET.disconnectWatch.has(p.id))NET.disconnectWatch.set(p.id,now);
        else if(now-NET.disconnectWatch.get(p.id)>NET_WS_TIMEOUT){
          NET.disconnectWatch.clear();
          if(NET.host) netHostInitiateMigration(p.name+' がWebSocketに戻れなかった');
          else netMigrateToP2p(p.name+' がWebSocketに戻れなかった');
          break;
        }
      } else NET.disconnectWatch.delete(p.id);
    }
  }
  netModeLabel();
}
function netRenderLobby(state){
  $('lobbyCode').textContent=state.code||NET.code||'-----';
  const box=$('lobbyPlayers'); box.innerHTML='';
  for(const p of state.players){
    const row=document.createElement('div'); row.className='lobbyPlayer';
    const left=document.createElement('span');
    left.textContent=p.name+(p.id===NET.playerId?'（あなた）':'');
    const right=document.createElement('small');
    right.textContent=(p.host?'ホスト ':'')+(p.spectator?'観戦 ':'')+(p.connected?'接続中':'切断中')+
      (state.phase!=='lobby'?' / '+p.kills+'キル':'');
    row.appendChild(left); row.appendChild(right); box.appendChild(row);
  }
  const startBtn=$('lobbyStartBtn');
  const connected=state.players.filter(p=>p.connected&&!p.spectator).length;
  if(NET.host){
    startBtn.disabled=connected<2;
    netStatus(connected<2?'友達がコードで入るのを待っているよ（2人以上で開始）'
      :'そろった！対戦スタートを押してね');
  }else{
    startBtn.disabled=true;
    netStatus('ホストの開始を待っているよ');
  }
  netModeLabel();
}
function netShowLobby(){
  G.mode='lobby'; NET.phase='lobby';
  $('title').classList.add('hidden'); $('result').classList.add('hidden');
  $('hud').classList.add('hidden'); $('touchUI').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  if(vm)vm.visible=false;
  firing=false;
  if(document.exitPointerLock)document.exitPointerLock();
  if(NET.state)netRenderLobby(NET.state);
  netModeLabel();
}
function netEnterPlay(state){
  audio(); maybeRaiseQuality();
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  G.online=true; G.mode='play'; G.ended=false; G.combo=0; G.throwAlt=0;
  G.shots=0; G.hits=0; G.throws=0; G.ults=0; G.maxCombo=0;
  buildWorld();
  enemies.forEach(e=>scene.remove(e.group)); enemies=[];
  NET.remotes.forEach(r=>scene.remove(r.group)); NET.remotes.clear();
  projectiles.forEach(p=>scene.remove(p.mesh)); projectiles=[];
  if(ult){ scene.remove(ult.group); ult=null; }
  const me=state.players.find(p=>p.id===NET.playerId);
  if(me){ player.pos.set(me.x,me.y,me.z); G.yaw=me.yaw; G.pitch=me.pitch||0; syncAim(); camSmooth=null; }
  player.vel.set(0,0,0); player.hp=me?me.hp:100; player.alive=me?me.alive:true;
  $('title').classList.add('hidden'); $('lobby').classList.add('hidden'); $('result').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if(isTouch)$('touchUI').classList.remove('hidden');
  $('leaveBtn').classList.remove('hidden');
  $('labelMe').textContent=NET.name||'YOU'; $('labelCpu').textContent='相手';
  if(vm)vm.visible=!NET.spectator&&G.view==='fps'; ensureSelfModel(); setView(G.view);
  $('vignette').style.opacity=0;
  centerMsg(NET.spectator?'観戦中':'対戦開始',NET.spectator?'次の試合から参加できるよ':'先に7キル、または2分でキル数が多い人の勝ち');
  netSyncPlayState(state,me);
  netModeLabel();
}
const REMOTE_DEFS=[
  {hair:'#2b2b3a',eye:'#38bdf8',skin:'#ffd9c0'},
  {hair:'#3b2a1e',eye:'#f472b6',skin:'#ffe3c8'},
  {hair:'#173d2a',eye:'#fbbf24',skin:'#ffd9c0'},
  {hair:'#1e2a3b',eye:'#34d399',skin:'#ffe3c8'},
];
function netSyncPlayState(state,me){
  $('timer').textContent=fmtTime(state.timeLeft);
  G.timeLeft=state.timeLeft;
  if(me){
    player.hp=me.hp; G.kills=me.kills; G.gauge=me.gauge;
    NET.respawnLeft=me.respawn||0;
    const wasAlive=player.alive;
    player.alive=me.alive;
    if(me.alive&&!wasAlive){ // リスポーン位置へ
      player.pos.set(me.x,me.y,me.z); player.vel.set(0,0,0);
      $('respawnMsg').classList.add('hidden'); $('vignette').style.opacity=0;
      burst(V3(me.x,1.2,me.z),0x6fd3ff,30,4.5,.7,.18,3,2);
    }
    if(!me.alive)$('respawnMsg').classList.remove('hidden');
    // 大きくずれていたら権威側へ寄せる（通常は自分の予測を優先）
    const d=Math.hypot(player.pos.x-me.x,player.pos.z-me.z);
    if(me.alive&&d>5)player.pos.set(me.x,me.y,me.z);
  }
  const others=state.players.filter(p=>p.id!==NET.playerId&&!p.spectator)
    .sort((a,b)=>b.kills-a.kills);
  G.cpuKills=others.length?others[0].kills:0;
  $('labelCpu').textContent=others.length?others[0].name:'相手';
  updateHUD();
  // リモートプレイヤーのモデル同期
  const seen=new Set();
  state.players.forEach((p,i)=>{
    if(p.id===NET.playerId||p.spectator)return;
    seen.add(p.id);
    let r=NET.remotes.get(p.id);
    if(!r){
      const def=Object.assign({name:p.name,accent:p.color},REMOTE_DEFS[i%4]);
      const m=makeStudent(def);
      m.group.position.set(p.x,p.y,p.z); scene.add(m.group);
      r=Object.assign(m,{tx:p.x,ty:p.y,tz:p.z,tyaw:p.yaw,vx:0,vy:0,vz:0,snapAt:performance.now(),walkPh:rand(0,6),hp:p.hp,alive:p.alive});
      NET.remotes.set(p.id,r);
    }
    { // スナップショット間速度推定（外挿用。プロトコル不変）
      const nowMs=performance.now(), sdt2=clamp((nowMs-(r.snapAt||nowMs))/1000,.01,.5);
      r.vx=clamp((p.x-r.tx)/sdt2,-14,14); r.vy=clamp((p.y-r.ty)/sdt2,-14,14); r.vz=clamp((p.z-r.tz)/sdt2,-14,14);
      r.snapAt=nowMs;
    }
    r.tx=p.x; r.ty=p.y; r.tz=p.z; r.tyaw=p.yaw; r.hp=p.hp; r.alive=p.alive;
    r.group.visible=p.alive;
    const ratio=clamp(p.hp/100,0,1);
    r.hpFg.scale.x=1.5*ratio;
    r.hpFg.material.color.setHex(ratio>.5?0x4ade80:ratio>.25?0xfbbf24:0xef4444);
  });
  for(const [id,r] of [...NET.remotes]) if(!seen.has(id)){ scene.remove(r.group); NET.remotes.delete(id); }
}
function netOnAction(a){
  const mine=a.playerId===NET.playerId;
  if(a.kind==='shoot'){
    spawnProjectile(V3(a.x,a.y,a.z),V3(a.dx,a.dy,a.dz).multiplyScalar(46),
      {owner:'visual',dmg:0,kind:'shot',grav:0,life:1.6});
    if(!mine)SFX.enemyShoot();
    burst(V3(a.x,a.y,a.z),0xd8b4fe,5,2.4,.2,.14,0);
  }else if(a.kind==='throw'){
    spawnProjectile(V3(a.x,a.y,a.z),V3(a.vx,a.vy,a.vz),
      {owner:'visual',dmg:0,kind:a.throwKind||'eraser',grav:17,life:3,spin:true});
    if(!mine)SFX.throwIt();
  }else if(a.kind==='melee'){
    if(mine){
      G.combo=a.combo||G.combo; G.comboTimer=1.4; G.maxCombo=Math.max(G.maxCombo,G.combo);
      if(a.hit){ SFX.meleeHit(); G.shake=Math.max(G.shake,.05); }
      updateCombo();
    }else{
      const r=NET.remotes.get(a.playerId);
      if(r)r.armL.rotation.x=-2.4;
      SFX.swing();
    }
  }else if(a.kind==='ult'){
    startUltVisual(V3(a.x,0,a.z));
    centerMsg('惑星魔法','プラネット・コリジョン');
  }
}
function netOnHit(h){
  burst(V3(h.x,h.y,h.z),0xffd75e,7,3.4,.4,.14,5);
  burst(V3(h.x,h.y,h.z),0xd8b4fe,9,3.8,.45,.16,4);
  if(h.attackerId===NET.playerId){
    G.hits++; hitmarker(h.hp<=0); SFX.hit();
    floater(V3(h.x,h.y+.8,h.z),'-'+h.dmg,'#ffd75e');
  }
  if(h.targetId===NET.playerId){
    SFX.hurt(); G.shake=Math.max(G.shake,.06);
    $('vignette').style.opacity=.95;
    clearTimeout(netOnHit._t);
    netOnHit._t=setTimeout(()=>$('vignette').style.opacity=player.hp<35?.55:0,180);
  }
  const r=NET.remotes.get(h.targetId);
  if(r)r.group.scale.setScalar(1.06);
}
function netOnEnded(data){
  NET.phase='ended'; G.mode='result'; firing=false;
  if(document.exitPointerLock)document.exitPointerLock();
  $('hud').classList.add('hidden'); $('touchUI').classList.add('hidden');
  $('leaveBtn').classList.add('hidden');
  if(vm)vm.visible=false;
  const rows=data.players.filter(p=>!p.spectator).slice().sort((a,b)=>b.kills-a.kills||a.deaths-b.deaths);
  const me=rows.find(p=>p.id===NET.playerId);
  const win=data.winnerId&&data.winnerId===NET.playerId;
  const draw=!data.winnerId;
  const t=$('resultTitle');
  t.textContent=draw?'引き分け':win?'勝利':'敗北';
  t.className=win?'win':'lose'; t.id='resultTitle';
  $('resultScore').textContent=rows.map(p=>p.name+' '+p.kills).join(' ― ');
  $('resultStats').innerHTML=
    '接続方式: '+(NET.transport==='ws'?'WebSocket':'P2P')+' / コード '+NET.code+'<br>'+
    rows.map((p,i)=>(i+1)+'位 '+p.name+'（'+p.kills+'キル / '+p.deaths+'デス）').join('<br>')+
    '<br>もう一回はロビーに戻って、ホストが開始するよ。';
  $('rematchBtn').textContent='ロビーへ';
  $('result').classList.remove('hidden');
  if(win)SFX.win(); else if(!draw)SFX.lose();
  netModeLabel();
}
function netTick(dt){
  // 自分の位置を20Hzで送る
  NET.moveTimer-=dt;
  if(NET.moveTimer<=0&&!NET.spectator){
    NET.moveTimer=.05;
    netSend('hkMove',{x:+player.pos.x.toFixed(2),y:+player.pos.y.toFixed(2),z:+player.pos.z.toFixed(2),
      yaw:+G.yaw.toFixed(3),pitch:+G.pitch.toFixed(3)});
  }
  // リモート補間＋歩行アニメ
  for(const r of NET.remotes.values()){
    const px=r.group.position.x,pz=r.group.position.z;
    const k=dampK(14,dt); // 20Hz受信を滑らかに補間（低fpsでも行き過ぎない）
    // 最大120ms外挿: 次スナップショット待ちの間も速度推定で進め、カクつきを消す
    const ex=clamp((performance.now()-(r.snapAt||0))/1000,0,.12);
    const gx=r.tx+(r.vx||0)*ex, gy=r.ty+(r.vy||0)*ex, gz=r.tz+(r.vz||0)*ex;
    if(Math.hypot(r.group.position.x-gx,r.group.position.z-gz)>6){
      r.group.position.set(gx,gy,gz); // 6m以上ずれは即時同期（リスポーン等）
    }else{
      r.group.position.x=lerp(r.group.position.x,gx,k);
      r.group.position.y=lerp(r.group.position.y,gy,k);
      r.group.position.z=lerp(r.group.position.z,gz,k);
    }
    let dy=(r.tyaw+Math.PI)-r.group.rotation.y;
    while(dy>Math.PI)dy-=Math.PI*2; while(dy<-Math.PI)dy+=Math.PI*2;
    r.group.rotation.y+=dy*k;
    const moving=Math.hypot(r.group.position.x-px,r.group.position.z-pz)/Math.max(dt,.001);
    r.walkPh+=dt*(4+moving*1.7);
    const sw=Math.sin(r.walkPh)*clamp(moving/5,0,1)*.75;
    r.legL.rotation.x=damp(r.legL.rotation.x,sw,18,dt); r.legR.rotation.x=damp(r.legR.rotation.x,-sw,18,dt);
    r.armL.rotation.x=damp(r.armL.rotation.x,-sw*.8,14,dt);
    r.armR.rotation.x=damp(r.armR.rotation.x,-1.25,14,dt);
    if(r.group.scale.x>1)r.group.scale.setScalar(Math.max(1,r.group.scale.x-dt*.5));
  }
}

/* ---- ホスト権威（P2P時。サーバー版と同じルール/検証） ---- */
function createAuthority(code,initialState){
  const SPAWNS=[[0,24],[0,-24],[-24,0],[24,0]];
  const COLORS=[0x38bdf8,0xf472b6,0xfbbf24,0x34d399];
  const auth={code,phase:'lobby',timeLeft:120,winnerId:null,players:new Map(),
    projectiles:[],ults:[],conns:new Map(),timer:null,endedAt:0};
  function pub(p){return{id:p.id,name:p.name,color:p.color,host:p.host,connected:p.connected,
    spectator:p.spectator,x:+p.x.toFixed(2),y:+p.y.toFixed(2),z:+p.z.toFixed(2),
    yaw:+p.yaw.toFixed(3),pitch:+p.pitch.toFixed(3),hp:Math.max(0,Math.ceil(p.hp)),
    alive:p.alive,kills:p.kills,deaths:p.deaths,gauge:Math.floor(p.gauge),
    respawn:p.alive?0:+Math.max(0,p.respawn).toFixed(1)};}
  function snapshot(){return{code:auth.code,phase:auth.phase,
    timeLeft:Math.max(0,Math.ceil(auth.timeLeft)),
    players:[...auth.players.values()].map(pub),winnerId:auth.winnerId,serverNow:Date.now()};}
  function broadcast(event,data){
    for(const conn of auth.conns.values()) if(conn.open)conn.send({event,payload:data});
    netOnMessage(event,data); // ホスト自身
  }
  function emitRoom(){broadcast('hkRoom',snapshot());}
  function active(){return[...auth.players.values()].filter(p=>!p.spectator);}
  function addGauge(p,n){p.gauge=clamp(p.gauge+n,0,100);}
  function damage(target,attacker,dmg,kind){
    if(!target||!target.alive||auth.phase!=='playing')return;
    dmg=clamp(Math.round(dmg),1,90);
    target.hp-=dmg; addGauge(target,3);
    if(attacker&&attacker!==target)addGauge(attacker,kind==='melee'?7:4.5);
    broadcast('hkHit',{targetId:target.id,attackerId:attacker?attacker.id:null,dmg,kind:kind||'shot',
      x:target.x,y:target.y+1.3,z:target.z,hp:Math.max(0,Math.ceil(target.hp))});
    if(target.hp<=0){
      target.hp=0;target.alive=false;target.respawn=2.6;target.deaths++;
      if(attacker&&attacker!==target){attacker.kills++;addGauge(attacker,16);}
      broadcast('hkKill',{targetId:target.id,targetName:target.name,
        attackerId:attacker?attacker.id:null,attackerName:attacker?attacker.name:'惑星魔法',
        kills:attacker?attacker.kills:0});
      if(attacker&&attacker.kills>=7)endMatch('kills');
    }
    emitRoom();
  }
  function explode(pr){
    broadcast('hkExplode',{x:pr.x,y:pr.y,z:pr.z,kind:pr.kind});
    for(const p of active()){
      if(!p.alive||p.id===pr.ownerId)continue;
      const d=Math.hypot(p.x-pr.x,p.z-pr.z);
      if(d<2.5)damage(p,auth.players.get(pr.ownerId),Math.round(26*(d<1?1:.6)),'throw');
    }
  }
  function startMatch(){
    auth.phase='playing';auth.timeLeft=120;auth.winnerId=null;auth.projectiles=[];auth.ults=[];
    active().forEach((p,i)=>{const s=SPAWNS[i%4];p.slot=i;p.x=s[0];p.y=0;p.z=s[1];
      p.yaw=i===1?Math.PI:i===2?-Math.PI/2:i===3?Math.PI/2:0;p.pitch=0;p.hp=100;p.alive=true;
      p.kills=0;p.deaths=0;p.gauge=0;p.respawn=0;p.lastMoveAt=Date.now();});
    broadcast('hkStarted',snapshot());emitRoom();
  }
  function endMatch(reason){
    if(auth.phase==='ended')return;
    auth.phase='ended';auth.endedAt=Date.now();
    const ps=active().slice().sort((a,b)=>b.kills-a.kills||a.deaths-b.deaths);
    auth.winnerId=ps.length&&(ps.length===1||ps[0].kills!==ps[1].kills)?ps[0].id:null;
    broadcast('hkEnded',Object.assign(snapshot(),{reason:reason||'time'}));emitRoom();
  }
  function newPlayer(name,host){
    const idx=active().length;const s=SPAWNS[idx%4];
    return{id:'p'+Math.random().toString(36).slice(2,10),name,color:COLORS[idx%4],host:!!host,
      connected:true,spectator:false,slot:idx,x:s[0],y:0,z:s[1],
      yaw:idx===1?Math.PI:idx===2?-Math.PI/2:idx===3?Math.PI/2:0,pitch:0,hp:100,alive:true,
      kills:0,deaths:0,gauge:0,respawn:0,lastMoveAt:Date.now(),lastShotAt:0,lastThrowAt:0,
      lastMeleeAt:0,combo:0,comboUntil:0};
  }
  if(initialState){ // WebSocketから状態を引き継ぐ（リセットしない）
    auth.phase=initialState.phase;auth.timeLeft=initialState.timeLeft;auth.winnerId=initialState.winnerId||null;
    for(const sp of initialState.players){
      const p=newPlayer(sp.name,sp.host);
      Object.assign(p,{id:sp.id,color:sp.color,connected:sp.connected,spectator:sp.spectator,
        x:sp.x,y:sp.y,z:sp.z,yaw:sp.yaw,pitch:sp.pitch,hp:sp.hp,alive:sp.alive,
        kills:sp.kills,deaths:sp.deaths,gauge:sp.gauge,respawn:sp.respawn||0});
      auth.players.set(p.id,p);
    }
  }
  auth.snapshot=snapshot;auth.emitRoom=emitRoom;auth.broadcast=broadcast;
  auth.addHostPlayer=(name)=>{
    let p=[...auth.players.values()].find(x=>x.host);
    if(!p){p=newPlayer(name,true);auth.players.set(p.id,p);}
    p.connected=true;
    return p;
  };
  auth.acceptHello=(conn,hello)=>{
    // playerId一致→名前一致（切断中）→新規、の順で合流
    let p=hello.playerId?auth.players.get(hello.playerId):null;
    if(!p)p=[...auth.players.values()].find(x=>!x.connected&&x.name===hello.name);
    if(!p){
      if(active().length>=4){conn.send({event:'hkError',payload:{error:'ルームが満員だ（最大4人）'}});return null;}
      p=newPlayer(String(hello.name||'ななし').slice(0,12),false);
      if(auth.phase==='playing')p.spectator=true;
      auth.players.set(p.id,p);
    }
    p.connected=true;
    auth.conns.set(p.id,conn);
    conn.send({event:'hkWelcome',payload:{code:auth.code,playerId:p.id,host:p.host,
      spectator:p.spectator,state:snapshot()}});
    broadcast('hkNotice',{msg:p.name+' がP2Pで合流した'});
    emitRoom();
    return p;
  };
  auth.handle=(playerId,event,payload)=>{
    const p=auth.players.get(playerId);
    if(!p)return;
    payload=payload||{};
    if(event==='hkStart'){
      if(!p.host||auth.phase==='playing')return;
      if(active().filter(x=>x.connected).length<2)return;
      for(const x of auth.players.values())
        if(x.spectator&&active().length<4)x.spectator=false;
      startMatch();
    }else if(event==='hkLeave'){
      auth.players.delete(p.id);auth.conns.delete(p.id);
      broadcast('hkNotice',{msg:p.name+' が退出した'});
      if(auth.phase==='playing'&&active().filter(x=>x.connected).length<2)endMatch('leave');
      emitRoom();
    }else if(event==='hkMove'){
      if(p.spectator||auth.phase!=='playing'||!p.alive)return;
      const now=Date.now();const dt=clamp((now-p.lastMoveAt)/1000,0,.5);p.lastMoveAt=now;
      const nx=clamp(+payload.x||p.x,-ARENA+.45,ARENA-.45);
      const nz=clamp(+payload.z||p.z,-ARENA+.45,ARENA-.45);
      const maxDist=16*dt+.35;const dx=nx-p.x,dz=nz-p.z,d=Math.hypot(dx,dz);
      if(d>maxDist&&d>0){p.x+=dx/d*maxDist;p.z+=dz/d*maxDist;}else{p.x=nx;p.z=nz;}
      p.y=clamp(+payload.y||0,0,4.5);
      p.yaw=+payload.yaw||p.yaw;p.pitch=clamp(+payload.pitch||0,-1.35,1.35);
    }else if(event==='hkAction'){
      if(p.spectator||auth.phase!=='playing'||!p.alive)return;
      const now=Date.now();const yaw=+payload.yaw||p.yaw;
      const pitch=clamp(+payload.pitch||0,-1.35,1.35);
      let dir={x:-Math.sin(yaw)*Math.cos(pitch),y:Math.sin(pitch),z:-Math.cos(yaw)*Math.cos(pitch)};
      if(isFinite(payload.dx)&&isFinite(payload.dy)&&isFinite(payload.dz)){
        const l=Math.hypot(payload.dx,payload.dy,payload.dz);
        if(l>.5&&l<1.5){ const cand={x:payload.dx/l,y:payload.dy/l,z:payload.dz/l};
          if(cand.x*dir.x+cand.y*dir.y+cand.z*dir.z>.9)dir=cand; } // 照準方向と大きく違う申告は無視
      }
      if(payload.kind==='shoot'){
        if(now-p.lastShotAt<140)return;p.lastShotAt=now;
        const from={x:p.x+dir.x*.6,y:p.y+1.5,z:p.z+dir.z*.6};
        auth.projectiles.push({ownerId:p.id,kind:'shot',dmg:12,grav:0,life:1.6,aoe:false,
          x:from.x,y:from.y,z:from.z,vx:dir.x*46,vy:dir.y*46,vz:dir.z*46});
        broadcast('hkAction',{playerId:p.id,kind:'shoot',x:from.x,y:from.y,z:from.z,dx:dir.x,dy:dir.y,dz:dir.z});
      }else if(payload.kind==='throw'){
        if(now-p.lastThrowAt<1000)return;p.lastThrowAt=now;
        const tk=['eraser','chalk','magicOrb'].includes(payload.throwKind)?payload.throwKind:'eraser';
        const dy=dir.y+.24;const len=Math.hypot(dir.x,dy,dir.z)||1;
        const v={x:dir.x/len*19,y:dy/len*19,z:dir.z/len*19};
        const from={x:p.x+dir.x*.5,y:p.y+1.62,z:p.z+dir.z*.5};
        auth.projectiles.push({ownerId:p.id,kind:tk,dmg:26,grav:17,life:3,aoe:true,
          x:from.x,y:from.y,z:from.z,vx:v.x,vy:v.y,vz:v.z});
        broadcast('hkAction',{playerId:p.id,kind:'throw',throwKind:tk,x:from.x,y:from.y,z:from.z,vx:v.x,vy:v.y,vz:v.z});
      }else if(payload.kind==='melee'){
        if(now-p.lastMeleeAt<300)return;p.lastMeleeAt=now;
        p.combo=now<p.comboUntil?p.combo+1:1;p.comboUntil=now+1400;
        const finisher=p.combo%3===0;const fwd={x:-Math.sin(yaw),z:-Math.cos(yaw)};let hit=false;
        for(const t of active()){
          if(!t.alive||t.id===p.id)continue;
          const tx=t.x-p.x,tz=t.z-p.z,d=Math.hypot(tx,tz);
          if(d<2.7&&d>0&&(tx/d)*fwd.x+(tz/d)*fwd.z>.45&&Math.abs(t.y-p.y)<2){
            damage(t,p,finisher?24:14,'melee');hit=true;}
        }
        broadcast('hkAction',{playerId:p.id,kind:'melee',combo:p.combo,hit,x:p.x,y:p.y,z:p.z,yaw});
      }else if(payload.kind==='ult'){
        if(p.gauge<100)return;p.gauge=0;
        let cx=p.x+dir.x*20,cz=p.z+dir.z*20;
        if(dir.y<-.02){const t=(p.y+1.62-.2)/(-dir.y);
          if(t<26){cx=p.x+dir.x*t;cz=p.z+dir.z*t;}}
        cx=clamp(cx,-ARENA+3,ARENA-3);cz=clamp(cz,-ARENA+3,ARENA-3);
        auth.ults.push({ownerId:p.id,x:cx,z:cz,boomAt:now+2120});
        broadcast('hkAction',{playerId:p.id,kind:'ult',x:cx,z:cz});emitRoom();
      }
    }
  };
  auth.disconnect=(playerId)=>{
    const p=auth.players.get(playerId);
    if(!p)return;
    p.connected=false;auth.conns.delete(playerId);
    broadcast('hkNotice',{msg:p.name+' の接続が切れた（同じ名前とコードで戻れる）'});
    emitRoom();
  };
  auth.timer=setInterval(()=>{
    if(auth.phase!=='playing')return;
    auth.timeLeft-=.05;
    const now=Date.now();
    for(const p of active()) if(!p.alive){
      p.respawn-=.05;
      if(p.respawn<=0){const s=SPAWNS[p.slot%4];p.x=s[0];p.y=0;p.z=s[1];p.hp=100;p.alive=true;p.lastMoveAt=now;}
    }
    for(let i=auth.projectiles.length-1;i>=0;i--){
      const pr=auth.projectiles[i];pr.life-=.05;let dead=pr.life<=0;
      const steps=6,sdt=.05/steps;
      for(let st=0;st<steps&&!dead;st++){
        pr.vy-=pr.grav*sdt;pr.x+=pr.vx*sdt;pr.y+=pr.vy*sdt;pr.z+=pr.vz*sdt;
        if(pr.y<=.05||Math.abs(pr.x)>ARENA+2||Math.abs(pr.z)>ARENA+2){
          if(pr.aoe)explode(pr);dead=true;break;}
        for(const p of active()){
          if(!p.alive||p.id===pr.ownerId)continue;
          const dx=pr.x-p.x,dz=pr.z-p.z;
          if(dx*dx+dz*dz<.45&&pr.y>p.y&&pr.y<p.y+2.05){
            if(pr.aoe)explode(pr);else damage(p,auth.players.get(pr.ownerId),pr.dmg,pr.kind);
            dead=true;break;}
        }
      }
      if(dead)auth.projectiles.splice(i,1);
    }
    for(let i=auth.ults.length-1;i>=0;i--){
      const u=auth.ults[i];
      if(now>=u.boomAt){
        auth.ults.splice(i,1);
        const caster=auth.players.get(u.ownerId);
        for(const p of active()){
          if(!p.alive)continue;
          const d=Math.hypot(p.x-u.x,p.z-u.z);
          if(p.id===u.ownerId){if(d<5)damage(p,null,10,'ult');}
          else if(d<8.2)damage(p,caster,d<4?85:52,'ult');
        }
      }
    }
    if(auth.timeLeft<=0)endMatch('time');else emitRoom();
  },50);
  auth.stop=()=>clearInterval(auth.timer);
  return auth;
}

/* ---- PeerJS待受（ホスト） ---- */
async function netStartPeerListening(code){
  await ensurePeerJs();
  if(NET.peer&&!NET.peer.destroyed)return NET.peer;
  return new Promise((resolve,reject)=>{
    const peer=new Peer(peerIdForCode(code),peerOptions());
    NET.peer=peer;
    const to=setTimeout(()=>reject(new Error('P2P待受の開始が時間切れ')),10000);
    peer.on('open',()=>{clearTimeout(to);resolve(peer);});
    peer.on('error',err=>{
      clearTimeout(to);
      if(err&&err.type==='unavailable-id')reject(new Error('このコードは使用中だ。もう一度作り直してね'));
      else reject(err||new Error('P2Pエラー'));
    });
    peer.on('connection',conn=>{
      const setupConn=()=>{
        conn.on('data',msg=>{
          if(!msg||!msg.event)return;
          if(msg.event==='hkHello'){
            if(NET.transport==='ws'&&NET.host){
              // WebSocket不可の相手がP2Pで来た → 全体をP2Pへ移行
              NET.pendingPeerConns.push({conn,hello:msg.payload});
              netHostInitiateMigration('相手がWebSocketを使えなかった');
            }else if(NET.authority){
              const p=NET.authority.acceptHello(conn,msg.payload||{});
              if(p)conn._hkPlayerId=p.id;
            }
          }else if(NET.authority&&conn._hkPlayerId){
            NET.authority.handle(conn._hkPlayerId,msg.event,msg.payload);
          }
        });
        conn.on('close',()=>{
          if(NET.authority&&conn._hkPlayerId)NET.authority.disconnect(conn._hkPlayerId);
        });
      };
      if(conn.open)setupConn();else conn.on('open',setupConn);
    });
  });
}
async function netConnectPeer(code,hello){
  await ensurePeerJs();
  if(!NET.peer||NET.peer.destroyed){
    NET.peer=new Peer('houkago-guest-'+Math.random().toString(36).slice(2,10),peerOptions());
    await new Promise((resolve,reject)=>{
      const to=setTimeout(()=>reject(new Error('P2P仲介サーバーに繋がらなかった')),10000);
      NET.peer.on('open',()=>{clearTimeout(to);resolve();});
      NET.peer.on('error',e=>{clearTimeout(to);reject(new Error('P2P仲介エラー: '+((e&&(e.type||e.message))||e)));});
    });
  }
  return new Promise((resolve,reject)=>{
    const conn=NET.peer.connect(peerIdForCode(code),{reliable:true});
    NET.hostConn=conn;
    let settled=false;
    const to=setTimeout(()=>{if(!settled){settled=true;
      reject(new Error('P2Pでホストに繋がらなかった。コードを確認してね'));}},12000);
    conn.on('open',()=>conn.send({event:'hkHello',payload:hello}));
    conn.on('data',msg=>{
      if(!msg||!msg.event)return;
      if(msg.event==='hkWelcome'){
        if(!settled){settled=true;clearTimeout(to);resolve(msg.payload);}
      }else if(msg.event==='hkError'){
        if(!settled){settled=true;clearTimeout(to);reject(new Error(msg.payload.error));}
      }else netOnMessage(msg.event,msg.payload);
    });
    conn.on('close',()=>{
      if(NET.transport==='p2p'&&!NET.host&&NET.phase!=='off'){
        netStatus('ホストとのP2P接続が切れた。タイトルに戻るよ');
        setTimeout(()=>toTitle(),1200);
      }
    });
    conn.on('error',e=>{if(!settled){settled=true;clearTimeout(to);reject(new Error('P2P接続エラー: '+((e&&(e.type||e.message))||e)));}});
  });
}

/* ---- 移行 ---- */
function netHostInitiateMigration(reason){
  if(NET.transport!=='ws'||!NET.host||NET.phase==='migrating')return;
  NET.phase='migrating';NET.migrationReason=reason;NET.migratedAt=Date.now();
  netStatus('P2Pに移行中…（'+reason+'）');netModeLabel();
  const finish=()=>{
    // サーバー側の最新状態を引き継いでホスト権威へ
    NET.authority=createAuthority(NET.code,NET.state);
    NET.transport='p2p';
    NET.phase=NET.state&&NET.state.phase==='playing'?'playing':'lobby';
    if(NET.socket){NET.socket.disconnect();NET.socket=null;}
    for(const pend of NET.pendingPeerConns){
      const p=NET.authority.acceptHello(pend.conn,pend.hello||{});
      if(p)pend.conn._hkPlayerId=p.id;
    }
    NET.pendingPeerConns=[];
    NET.authority.emitRoom();
    netStatus('P2Pに移行した。試合はそのまま続くよ');
    killFeed('接続方式: P2P に移行した');
    netModeLabel();
  };
  // 他のWebSocket参加者へ移行を伝え、少し待ってから権威を切り替える
  if(NET.socket&&NET.socket.connected){
    NET.socket.emit('hkMigrate',{reason},()=>setTimeout(finish,350));
    setTimeout(()=>{if(NET.phase==='migrating')finish();},1500);
  }else finish();
}
async function netMigrateToP2p(reason){
  if(NET.transport==='p2p'||NET.phase==='migrating')return;
  NET.phase='migrating';NET.migrationReason=reason;NET.migratedAt=Date.now();
  netStatus('P2Pに移行中…（'+reason+'）');netModeLabel();
  try{
    const welcome=await netConnectPeer(NET.code,{name:NET.name,playerId:NET.playerId});
    NET.transport='p2p';NET.playerId=welcome.playerId;NET.host=welcome.host;NET.spectator=welcome.spectator;
    if(NET.socket){NET.socket.disconnect();NET.socket=null;}
    NET.phase=welcome.state.phase==='playing'?'playing':'lobby';
    netOnState(welcome.state);
    if(welcome.state.phase==='playing'&&G.mode!=='play')netEnterPlay(welcome.state);
    if(welcome.state.phase!=='playing')netShowLobby();
    netStatus('P2Pに移行した。試合はそのまま続くよ');
    killFeed('接続方式: P2P に移行した');
  }catch(e){
    netStatus('P2P移行に失敗した: '+(e&&e.message||e)+'。CPU対戦は遊べるよ');
    NET.phase='off';NET.transport=null;
    setTimeout(()=>toTitle(),1500);
  }
  netModeLabel();
}

/* ---- WebSocket接続（5秒以内に使えなければP2P） ---- */
function netWsConnect(){
  return new Promise(async(resolve,reject)=>{
    if(NET_PARAMS.get('hkBlockWs')==='1'||localStorage.getItem('hkBlockWs')==='1'){
      // 検証用: WebSocketが使えない環境を再現する
      setTimeout(()=>reject(new Error('WebSocket接続が時間切れ（検証用ブロック）')),NET_WS_TIMEOUT);
      return;
    }
    try{await ensureSocketIo();}catch(e){return reject(new Error('通信ライブラリの読み込みに失敗した'));}
    const socket=io(NET_SERVER+'/houkago',{transports:['websocket','polling'],
      reconnection:false,timeout:NET_WS_TIMEOUT,forceNew:true});
    NET.socket=socket;
    let settled=false;
    const to=setTimeout(()=>{if(!settled){settled=true;
      try{socket.disconnect();}catch(e){}
      reject(new Error('WebSocket接続が5秒以内に完了しなかった'));}},NET_WS_TIMEOUT);
    socket.on('connect',()=>{netLog('ws connect');if(!settled){settled=true;clearTimeout(to);resolve(socket);}});
    socket.on('connect_error',()=>{/* timeoutまで待つ */});
    for(const ev of ['hkRoom','hkStarted','hkEnded','hkNotice','hkAction','hkHit','hkKill','hkExplode','hkMigrate'])
      socket.on(ev,data=>netOnMessage(ev,data));
    socket.on('disconnect',()=>{netLog('ws disconnect phase='+NET.phase+' transport='+NET.transport);
      if(NET.transport!=='ws'||NET.phase==='off'||NET.phase==='migrating')return;
      // 対戦中/ロビー中に切れたら5秒だけ再接続を試し、駄目ならP2Pへ
      netStatus('WebSocketが切れた。再接続を試している…');
      const code=NET.code,name=NET.name;
      const started=Date.now();
      const retry=async()=>{
        if(NET.phase==='off'||NET.transport!=='ws')return;
        if(Date.now()-started>NET_WS_TIMEOUT){
          if(NET.host){
            // ホストはP2P待受で待つ。他の参加者は切断監視で移行してくる
            NET.phase='migrating';NET.migratedAt=Date.now();
            netStatus('P2Pに移行中…（自分のWebSocketが戻らなかった）');netModeLabel();
            try{await netStartPeerListening(code);}catch(e){}
            NET.authority=createAuthority(code,NET.state);
            NET.transport='p2p';
            NET.phase=NET.state&&NET.state.phase==='playing'?'playing':'lobby';
            NET.authority.emitRoom();
            netStatus('P2Pに移行した。相手の合流を待っているよ');
            netModeLabel();
          }else netMigrateToP2p('自分のWebSocketが戻らなかった');
          return;
        }
        try{
          const s2=await netWsConnectOnce();
          NET.socket=s2;
          s2.emit('hkJoin',{name,code},res=>{
            if(res&&res.ok){
              NET.playerId=res.playerId;NET.host=res.host;NET.spectator=res.spectator;
              netStatus('WebSocketに再接続した');
              netOnState(res.state);
              if(res.state.phase==='playing'&&G.mode!=='play')netEnterPlay(res.state);
            }else setTimeout(retry,700);
          });
        }catch(e){setTimeout(retry,700);}
      };
      setTimeout(retry,600);
    });
  });
}
function netWsConnectOnce(){
  return new Promise((resolve,reject)=>{
    if(NET_PARAMS.get('hkBlockWs')==='1'||localStorage.getItem('hkBlockWs')==='1')
      return setTimeout(()=>reject(new Error('blocked')),900);
    const socket=io(NET_SERVER+'/houkago',{transports:['websocket','polling'],
      reconnection:false,timeout:2500,forceNew:true});
    const to=setTimeout(()=>{try{socket.disconnect();}catch(e){}reject(new Error('timeout'));},2500);
    socket.on('connect',()=>{clearTimeout(to);resolve(socket);});
    for(const ev of ['hkRoom','hkStarted','hkEnded','hkNotice','hkAction','hkHit','hkKill','hkExplode','hkMigrate'])
      socket.on(ev,data=>netOnMessage(ev,data));
  });
}
function wsEmitAck(socket,event,payload,timeoutMs){
  return new Promise((resolve,reject)=>{
    const to=setTimeout(()=>reject(new Error('サーバーの返事が時間切れ')),timeoutMs||NET_WS_TIMEOUT);
    socket.emit(event,payload,res=>{clearTimeout(to);resolve(res);});
  });
}

/* ---- ルーム作成 / 参加 ---- */
async function netCreateRoom(){
  audio();SFX.click();netLog('create start');
  NET.name=myName();NET.phase='connecting';
  netStatus('WebSocketで接続中…（5秒で駄目ならP2P）');
  try{
    const socket=await netWsConnect();
    netLog('ws connected, hkCreate');
    const res=await wsEmitAck(socket,'hkCreate',{name:NET.name});
    netLog('hkCreate ack '+(res&&res.code));
    if(!res||!res.ok)throw new Error((res&&res.error)||'ルーム作成に失敗した');
    NET.transport='ws';NET.code=res.code;NET.playerId=res.playerId;NET.host=true;NET.spectator=false;
    NET.state=res.state;
    netShowLobby();netOnState(res.state);
    netStatus('ルームを作った。コード '+res.code+' を友達に教えてね');
    // P2P待受を並行して持つ（相手がWebSocket不可でも合流できる）
    netStartPeerListening(res.code).catch(()=>{});
  }catch(e){
    netLog('create ws failed: '+(e&&e.message));
    // WebSocketが5秒で使えない → P2Pでルームを作る
    netStatus('WebSocketを使えなかったのでP2Pでルームを作るよ');
    try{
      const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let code='';
      for(let i=0;i<5;i++)code+=chars[Math.random()*chars.length|0];
      await netStartPeerListening(code);
      NET.transport='p2p';NET.code=code;NET.host=true;NET.spectator=false;
      NET.authority=createAuthority(code,null);
      const me=NET.authority.addHostPlayer(NET.name);
      NET.playerId=me.id;NET.state=NET.authority.snapshot();
      NET.migratedAt=Date.now();NET.migrationReason='作成時にWebSocket不可';
      netShowLobby();netOnState(NET.state);
      netStatus('P2Pでルームを作った。コード '+code+' を友達に教えてね');
    }catch(e2){
      NET.phase='off';NET.transport=null;
      netStatus('オンラインに繋がらなかった: '+(e2&&e2.message||e2)+'。CPU対戦は遊べるよ');
    }
  }
  netModeLabel();
}
async function netJoinRoom(){
  audio();SFX.click();
  const code=($('codeInput').value||'').trim().toUpperCase();
  if(!code){netStatus('ルームコードを入れてね');return;}
  NET.name=myName();NET.code=code;NET.phase='connecting';
  netStatus('WebSocketで接続中…（5秒で駄目ならP2P）');
  let wsError=null;
  try{
    const socket=await netWsConnect();
    const res=await wsEmitAck(socket,'hkJoin',{name:NET.name,code});
    if(res&&res.ok){
      NET.transport='ws';NET.playerId=res.playerId;NET.host=res.host;NET.spectator=res.spectator;
      NET.state=res.state;
      if(res.state.phase==='playing'){netEnterPlay(res.state);netOnState(res.state);}
      else{netShowLobby();netOnState(res.state);}
      netStatus('ルーム '+code+' に入った');
      netModeLabel();
      return;
    }
    wsError=(res&&res.error)||'参加に失敗した';
    if(NET.socket){NET.socket.disconnect();NET.socket=null;}
    // ルームがWebSocket側に無い = ホストがP2Pで作った可能性 → P2Pで合流を試す
    netStatus(wsError+'。P2Pでも探してみるよ');
  }catch(e){
    wsError=e&&e.message||String(e);
    netStatus('WebSocketを使えなかったのでP2Pで合流するよ');
  }
  try{
    NET.phase='migrating';NET.migratedAt=Date.now();NET.migrationReason=wsError||'';
    netModeLabel();
    const welcome=await netConnectPeer(code,{name:NET.name,playerId:null});
    NET.transport='p2p';NET.playerId=welcome.playerId;NET.host=welcome.host;NET.spectator=welcome.spectator;
    NET.state=welcome.state;
    if(welcome.state.phase==='playing'){netEnterPlay(welcome.state);netOnState(welcome.state);}
    else{netShowLobby();netOnState(welcome.state);}
    netStatus('P2Pでルーム '+code+' に入った');
  }catch(e){
    NET.phase='off';NET.transport=null;
    netStatus('参加できなかった: '+((e&&e.message)||wsError||e)+'。コードを確認してね。CPU対戦は遊べるよ');
  }
  netModeLabel();
}
function netLeave(){
  try{netSend('hkLeave',{});}catch(e){}
  if(NET.authority){NET.authority.stop();NET.authority=null;}
  if(NET.hostConn){try{NET.hostConn.close();}catch(e){}NET.hostConn=null;}
  if(NET.peer){try{NET.peer.destroy();}catch(e){}NET.peer=null;}
  if(NET.socket){try{NET.socket.disconnect();}catch(e){}NET.socket=null;}
  NET.remotes.forEach(r=>scene.remove(r.group));NET.remotes.clear();
  NET.phase='off';NET.transport=null;NET.code=null;NET.playerId=null;NET.state=null;
  NET.host=false;NET.spectator=false;NET.disconnectWatch.clear();NET.pendingPeerConns=[];
  $('rematchBtn').textContent='もう一回';
  netModeLabel();
}
$('createRoomBtn').addEventListener('click',netCreateRoom);
$('joinRoomBtn').addEventListener('click',netJoinRoom);
$('codeInput').addEventListener('keydown',e=>{if(e.key==='Enter')netJoinRoom();});
$('lobbyStartBtn').addEventListener('click',()=>{
  audio();SFX.click(); tryLandscapeFullscreen(); // 失敗しても開始は止めない
  if(NET.transport==='ws'&&NET.socket){
    NET.socket.emit('hkStart',{},res=>{
      if(res&&!res.ok)netStatus(res.error);
    });
  }else netSend('hkStart',{});
});
$('lobbyLeaveBtn').addEventListener('click',()=>{SFX.click();toTitle();});
$('leaveBtn').addEventListener('click',()=>{SFX.click();toTitle();});
if(window.__game)window.__game.net={NET,netCreateRoom,netJoinRoom,netLeave,
  state:()=>({phase:NET.phase,transport:NET.transport,code:NET.code,host:NET.host,
    playerId:NET.playerId,spectator:NET.spectator,migratedAt:NET.migratedAt,
    migrationReason:NET.migrationReason,
    log:NET.log.slice(),players:NET.state?NET.state.players.map(p=>({name:p.name,kills:p.kills,hp:p.hp,connected:p.connected,x:p.x,z:p.z,alive:p.alive})):[],
    timeLeft:NET.state?NET.state.timeLeft:null})};

requestAnimationFrame(loop);
