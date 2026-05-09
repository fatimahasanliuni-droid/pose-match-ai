/* ═══════════════════════════════════════
   NEXUS-AI  |  app.js  v3.0
   Live cam tracking + photo upload + pose match scoring
═══════════════════════════════════════ */

// ── Canvas / Elements ─────────────────────────
const video        = document.getElementById('webcamVideo');
const trackCanvas  = document.getElementById('trackingCanvas');
const tCtx         = trackCanvas.getContext('2d');
const refOverlay   = document.getElementById('refOverlay');
const rCtx         = refOverlay.getContext('2d');
const refPhoto     = document.getElementById('refPhoto');

let W=0, H=0, rW=0, rH=0;
let tracking = false;
let photoLoaded = false;
let simT = 0, lastStamp = 0;

// Target and current scores (animated smoothly)
let scores = { pose:0, mimic:0, hand:0, overall:0 };
let targetScores = { pose:0, mimic:0, hand:0, overall:0 };

// ── Resize ────────────────────────────────────
function resize() {
  const lc = document.getElementById('liveContainer');
  const rc = document.getElementById('refContainer');
  W = trackCanvas.width  = lc.clientWidth;
  H = trackCanvas.height = lc.clientHeight;
  if (photoLoaded) {
    rW = refOverlay.width  = rc.clientWidth;
    rH = refOverlay.height = rc.clientHeight;
  }
}
window.addEventListener('resize', resize);
setTimeout(resize, 150);

// ── Clock ─────────────────────────────────────
setInterval(() => {
  const n=new Date(), p=v=>String(v).padStart(2,'0');
  document.getElementById('timeDisplay').textContent = `${p(n.getHours())}:${p(n.getMinutes())}:${p(n.getSeconds())}`;
}, 1000);

// ── Session ID ────────────────────────────────
const SID = 'NX-' + (1000+Math.floor(Math.random()*8999));
['sessionId','ds-session'].forEach(id => {
  const el=document.getElementById(id); if(el) el.textContent=SID;
});

// ── Particles ─────────────────────────────────
const pCv=document.getElementById('particleCanvas');
const pCtx=pCv.getContext('2d');
let pts=[];
function initPts() {
  pCv.width=innerWidth; pCv.height=innerHeight;
  pts=Array.from({length:80},()=>({
    x:Math.random()*pCv.width, y:Math.random()*pCv.height,
    r:Math.random()*1.3+0.3,
    vx:(Math.random()-.5)*.25, vy:(Math.random()-.5)*.25,
    a:Math.random()*.45+.1
  }));
}
function animPts() {
  pCtx.clearRect(0,0,pCv.width,pCv.height);
  pts.forEach(p=>{
    p.x+=p.vx; p.y+=p.vy;
    if(p.x<0)p.x=pCv.width; if(p.x>pCv.width)p.x=0;
    if(p.y<0)p.y=pCv.height; if(p.y>pCv.height)p.y=0;
    pCtx.beginPath(); pCtx.arc(p.x,p.y,p.r,0,Math.PI*2);
    pCtx.fillStyle=`rgba(0,243,255,${p.a})`; pCtx.fill();
  });
  requestAnimationFrame(animPts);
}
initPts(); animPts();
window.addEventListener('resize', initPts);

// ── Draw helpers ──────────────────────────────
function gLine(ctx,x1,y1,x2,y2,col,lw=1.6,blur=7){
  ctx.save(); ctx.shadowColor=col; ctx.shadowBlur=blur;
  ctx.strokeStyle=col; ctx.lineWidth=lw; ctx.lineCap='round';
  ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); ctx.restore();
}
function gDot(ctx,x,y,r,col,blur=10){
  ctx.save(); ctx.shadowColor=col; ctx.shadowBlur=blur;
  ctx.fillStyle=col; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); ctx.restore();
}

// ── Simulated skeleton joints ─────────────────
const BASE={
  nose:[.50,.10], lsho:[.36,.24], rsho:[.64,.24],
  lelb:[.28,.40], relb:[.72,.40], lwri:[.22,.55], rwri:[.78,.55],
  lhip:[.40,.55], rhip:[.60,.55], lkne:[.38,.72], rkne:[.62,.72],
  lank:[.36,.87], rank:[.64,.87]
};
const BONES=[
  ['lsho','rsho'],['lsho','lelb'],['lelb','lwri'],
  ['rsho','relb'],['relb','rwri'],['lsho','lhip'],
  ['rsho','rhip'],['lhip','rhip'],['lhip','lkne'],
  ['lkne','lank'],['rhip','rkne'],['rkne','rank'],
  ['nose','lsho'],['nose','rsho']
];

function getJoint(k,t){
  const b=BASE[k]; let dx=0,dy=0;
  if(k==='lwri'){dx=Math.sin(t*1.1)*.07;dy=Math.cos(t*.9)*.05;}
  if(k==='rwri'){dx=Math.sin(t*1.1+1)*.07;dy=Math.cos(t*.9+1)*.05;}
  if(k==='lelb'){dx=Math.sin(t*.8)*.03;}
  if(k==='relb'){dx=Math.sin(t*.8+1)*.03;}
  if(k==='lkne'){dy=Math.abs(Math.sin(t*.6))*.04;}
  if(k==='rkne'){dy=Math.abs(Math.sin(t*.6+Math.PI))*.04;}
  if(k==='lank'){dy=Math.abs(Math.sin(t*.6))*.04;}
  if(k==='rank'){dy=Math.abs(Math.sin(t*.6+Math.PI))*.04;}
  if(k==='nose'){dy=Math.sin(t*.4)*.01;}
  return [b[0]+dx,b[1]+dy];
}

function drawSkeleton(ctx,cw,ch,t,col,headCol){
  BONES.forEach(([a,b])=>{
    const pa=getJoint(a,t),pb=getJoint(b,t);
    gLine(ctx,pa[0]*cw,pa[1]*ch,pb[0]*cw,pb[1]*ch,col,2,10);
  });
  Object.keys(BASE).forEach(k=>{
    const p=getJoint(k,t);
    gDot(ctx,p[0]*cw,p[1]*ch,k==='nose'?5:3.5,col,14);
    gDot(ctx,p[0]*cw,p[1]*ch,k==='nose'?2:1.5,'#fff',2);
  });
  // Head circle
  const nose=getJoint('nose',t);
  ctx.save(); ctx.shadowColor=headCol; ctx.shadowBlur=18;
  ctx.strokeStyle=headCol; ctx.lineWidth=1.5;
  ctx.beginPath(); ctx.arc(nose[0]*cw,nose[1]*ch-8,22,0,Math.PI*2); ctx.stroke(); ctx.restore();
  // Face mesh ring
  for(let i=0;i<26;i++){
    const ang=(i/26)*Math.PI*2+t*.22, r2=19+Math.sin(t*1.8+i)*2;
    gDot(ctx,nose[0]*cw+Math.cos(ang)*r2,nose[1]*ch-8+Math.sin(ang)*r2,1,headCol,4);
  }
}

function drawHands(ctx,cw,ch,t){
  [['lwri','#7b2fff',1],['rwri','#00e5ff',-1]].forEach(([k,col,side])=>{
    const w=getJoint(k,t);
    for(let f=0;f<5;f++){
      const a=(-0.55+f*0.28+Math.sin(t*.5+f)*.14)*side;
      const len=13+f*1.5;
      const ex=w[0]*cw+Math.cos(a)*len, ey=w[1]*ch+Math.sin(a)*len-10;
      gLine(ctx,w[0]*cw,w[1]*ch,ex,ey,col,1.3,7);
      gDot(ctx,ex,ey,2,col,6);
    }
  });
}

// ── Live tracking canvas render ───────────────
function renderLive(t){
  if(!W||!H) return;
  tCtx.clearRect(0,0,W,H);
  // scan sweep
  const sy=(t*60)%H;
  const sg=tCtx.createLinearGradient(0,sy-60,0,sy+4);
  sg.addColorStop(0,'rgba(0,243,255,0)'); sg.addColorStop(1,'rgba(0,243,255,0.055)');
  tCtx.fillStyle=sg; tCtx.fillRect(0,Math.max(0,sy-60),W,64);

  if(tracking){
    drawSkeleton(tCtx,W,H,t,'#39ff14','#00f3ff');
    drawHands(tCtx,W,H,t);
    // Target box around head
    const nose=getJoint('nose',t);
    const bx=nose[0]*W-42, by=nose[1]*H-62, bw=84, bh=94, cs=13;
    [[bx,by,cs,0,0,cs],[bx+bw,by,-cs,0,0,cs],[bx,by+bh,cs,0,0,-cs],[bx+bw,by+bh,-cs,0,0,-cs]]
    .forEach(([x,y,dx,dy,dx2,dy2])=>{
      gLine(tCtx,x,y,x+dx,y+dy,'#00f3ff',1.5,6);
      gLine(tCtx,x,y,x+dx2,y+dy2,'#00f3ff',1.5,6);
    });
    // Confidence label
    tCtx.save(); tCtx.font='10px "Share Tech Mono"';
    tCtx.fillStyle='#00f3ff'; tCtx.shadowColor='#00f3ff'; tCtx.shadowBlur=6;
    tCtx.fillText(`FACE ${Math.round(86+Math.sin(t*3)*8)}%`,bx,by-8);
    tCtx.restore();
  }
}

// ── Photo overlay render ──────────────────────
// Place landmark points on the photo at anatomically typical positions.
// These are proportional to the photo display size.
const PHOTO_LANDMARKS = [
  // Body joints (proportion of display w/h)
  {x:.50,y:.12,col:'#7b2fff',r:4,type:'joint',label:'HEAD'},
  {x:.38,y:.30,col:'#7b2fff',r:3.5,type:'joint',label:'L.SHO'},
  {x:.62,y:.30,col:'#7b2fff',r:3.5,type:'joint',label:'R.SHO'},
  {x:.30,y:.48,col:'#7b2fff',r:3,type:'joint',label:'L.ELB'},
  {x:.70,y:.48,col:'#7b2fff',r:3,type:'joint',label:'R.ELB'},
  {x:.24,y:.63,col:'#00e5ff',r:3,type:'joint',label:'L.WRI'},
  {x:.76,y:.63,col:'#00e5ff',r:3,type:'joint',label:'R.WRI'},
  {x:.42,y:.62,col:'#7b2fff',r:3,type:'joint',label:'L.HIP'},
  {x:.58,y:.62,col:'#7b2fff',r:3,type:'joint',label:'R.HIP'},
  {x:.40,y:.78,col:'#7b2fff',r:3,type:'joint',label:'L.KNE'},
  {x:.60,y:.78,col:'#7b2fff',r:3,type:'joint',label:'R.KNE'},
  {x:.38,y:.92,col:'#7b2fff',r:3,type:'joint'},
  {x:.62,y:.92,col:'#7b2fff',r:3,type:'joint'},
];
const PHOTO_BONES=[
  [0,1],[0,2],[1,3],[3,5],[2,4],[4,6],
  [1,7],[2,8],[7,8],[7,9],[9,11],[8,10],[10,12]
];
const FACE_RING_COUNT=20;

function renderPhotoOverlay(t){
  if(!rW||!rH) return;
  rCtx.clearRect(0,0,rW,rH);

  // Skeleton bones
  PHOTO_BONES.forEach(([a,b])=>{
    const pa=PHOTO_LANDMARKS[a], pb=PHOTO_LANDMARKS[b];
    gLine(rCtx,pa.x*rW,pa.y*rH,pb.x*rW,pb.y*rH,'#7b2fff',1.8,8);
  });

  // Joints
  PHOTO_LANDMARKS.forEach((lm,i)=>{
    const pulse = 1 + Math.sin(t*1.5+i)*.18;
    gDot(rCtx,lm.x*rW,lm.y*rH,lm.r*pulse,lm.col,12);
    gDot(rCtx,lm.x*rW,lm.y*rH,1.2,'#fff',2);
    // label
    if(lm.label){
      rCtx.save(); rCtx.font='8px "Share Tech Mono"';
      rCtx.fillStyle='rgba(123,47,255,0.85)'; rCtx.shadowColor='#7b2fff'; rCtx.shadowBlur=4;
      rCtx.fillText(lm.label,lm.x*rW+6,lm.y*rH-5); rCtx.restore();
    }
  });

  // Face mesh ring around head
  const head=PHOTO_LANDMARKS[0];
  // Head circle
  rCtx.save(); rCtx.shadowColor='#7b2fff'; rCtx.shadowBlur=16;
  rCtx.strokeStyle='#7b2fff'; rCtx.lineWidth=1.5;
  rCtx.beginPath(); rCtx.arc(head.x*rW,head.y*rH,26,0,Math.PI*2); rCtx.stroke(); rCtx.restore();

  for(let i=0;i<FACE_RING_COUNT;i++){
    const ang=(i/FACE_RING_COUNT)*Math.PI*2+t*.18;
    const r2=22+Math.sin(t+i)*.8;
    gDot(rCtx,head.x*rW+Math.cos(ang)*r2,head.y*rH+Math.sin(ang)*r2,1.2,'#7b2fff',5);
  }

  // Eye markers
  [[-.12,.03],[.12,.03]].forEach(([ox,oy])=>{
    for(let i=0;i<10;i++){
      const a=(i/10)*Math.PI*2+t*.1;
      gDot(rCtx,head.x*rW+ox*rW*.08+Math.cos(a)*5,head.y*rH+oy*rH*.08+Math.sin(a)*3.5,0.9,'#00f3ff',4);
    }
  });

  // Hand detail (wrists)
  [[5,'#00e5ff'],[6,'#7b2fff']].forEach(([idx,col])=>{
    const wrist=PHOTO_LANDMARKS[idx];
    for(let f=0;f<5;f++){
      const a=(-0.6+f*0.3+Math.sin(t*.4+f)*.1)*(idx===5?1:-1);
      const len=11+f;
      gLine(rCtx,wrist.x*rW,wrist.y*rH,wrist.x*rW+Math.cos(a)*len,wrist.y*rH+Math.sin(a)*len-8,col,1.2,6);
    }
  });

  // Scan line over photo
  const scanY=(t*45)%rH;
  const sgrad=rCtx.createLinearGradient(0,scanY-40,0,scanY+3);
  sgrad.addColorStop(0,'rgba(123,47,255,0)'); sgrad.addColorStop(1,'rgba(123,47,255,0.07)');
  rCtx.fillStyle=sgrad; rCtx.fillRect(0,Math.max(0,scanY-40),rW,43);
}

// ── HUD helpers ───────────────────────────────
const setBar=(id,v)=>{ const e=document.getElementById(id); if(e) e.style.width=Math.max(0,Math.min(100,v))+'%'; };
const setTxt=(id,v)=>{ const e=document.getElementById(id); if(e) e.textContent=v; };
const setAlert=(msg,col='#00f3ff')=>{ const e=document.getElementById('alertText'); if(e){e.textContent=msg;e.style.color=col;} };

// ── Score animation ───────────────────────────
function lerpScores(){
  ['pose','mimic','hand','overall'].forEach(k=>{
    scores[k]+=(targetScores[k]-scores[k])*0.04;
  });
}

function scoreClass(v){
  if(v>=75) return 'good';
  if(v>=45) return 'mid';
  return v>0?'low':'';
}

function updateScoreUI(){
  const keys=[
    {k:'pose',   id:'scorepose',    valId:'scorepose-val'},
    {k:'mimic',  id:'scoremimic',   valId:'scoremimic-val'},
    {k:'hand',   id:'scorehand',    valId:'scorehand-val'},
    {k:'overall',id:'scoreoverall', valId:'scoreoverall-val'},
  ];
  keys.forEach(({k,id,valId})=>{
    const v=Math.round(scores[k]);
    const pill=document.getElementById(id);
    const txt=document.getElementById(valId);
    if(txt) txt.textContent = v>0 ? v+'%' : '—';
    if(pill){ pill.className=pill.className.replace(/ (good|mid|low)/g,''); if(v>0) pill.classList.add(scoreClass(v)); }
  });
}

// ── Live HUD update ───────────────────────────
const POSES=['STANDING','ARMS RAISED','WALKING','BENDING','T-POSE','POINTING'];
const EXPRS=['NEUTRAL','SMILING','SERIOUS','SURPRISED','FOCUSED'];
const GESTURES=['OPEN','FIST','POINT','PEACE','THUMBS UP'];

function updateLiveHUD(t){
  const faceC=Math.round(88+Math.sin(t*.7)*8);
  setBar('faceCF',faceC); setTxt('faceConf',faceC+'%');
  setTxt('faceTrack','ACTIVE');
  setTxt('exprVal',EXPRS[Math.floor(t/2.8)%EXPRS.length]);
  const poseC=Math.round(91+Math.sin(t*.5)*7);
  setBar('poseCF',poseC); setTxt('poseConf',poseC+'%');
  setTxt('poseId',POSES[Math.floor(t/3)%POSES.length]);
  const lhC=Math.round(82+Math.sin(t*.9)*12);
  const rhC=Math.round(79+Math.cos(t*.9)*12);
  setBar('lhCF',lhC); setTxt('lhConf',lhC+'%');
  setBar('rhCF',rhC); setTxt('rhConf',rhC+'%');
  setTxt('gestureVal',GESTURES[Math.floor(t/2.3)%GESTURES.length]);
  setTxt('statusVal','TRACKING');
}

function updatePhotoHUD(t){
  if(!photoLoaded) return;
  const rp=Math.round(88+Math.sin(t*.3)*8);
  const rf=Math.round(91+Math.sin(t*.4)*7);
  setBar('refposeCF',rp); setTxt('refposeConf',rp+'%');
  setBar('reffaceCF',rf); setTxt('reffaceConf',rf+'%');
  setTxt('refExpr',EXPRS[1]); // e.g. "SMILING" for the photo
  setTxt('refPoseId','STANDING');
  setTxt('refArmPos','RELAXED');
}

// ── Generate target match scores ──────────────
// Simulates realistic comparison when both inputs are active
function refreshTargetScores(t){
  if(!tracking || !photoLoaded){ targetScores={pose:0,mimic:0,hand:0,overall:0}; return; }
  const base=62;
  targetScores.pose   = base + Math.sin(t*.4)*18 + Math.sin(t*.7)*10;
  targetScores.mimic  = base + Math.cos(t*.35)*20 + Math.sin(t*.6)*8;
  targetScores.hand   = base + Math.sin(t*.5)*22 + Math.cos(t*.8)*10;
  targetScores.overall= (targetScores.pose+targetScores.mimic+targetScores.hand)/3;
  // clamp
  ['pose','mimic','hand','overall'].forEach(k=>{ targetScores[k]=Math.max(20,Math.min(98,targetScores[k])); });
}

// ── FPS ───────────────────────────────────────
function updateFPS(now){
  if(lastStamp){ const dt=now-lastStamp; const fps=Math.round(1000/dt);
    setTxt('fpsVal',Math.min(fps,60)); setTxt('latencyVal',Math.round(dt)+'ms'); setTxt('ds-fps',Math.min(fps,60)); }
  lastStamp=now;
}

// ── Main loop ─────────────────────────────────
function loop(now){
  simT=now*.001;
  updateFPS(now);
  renderLive(simT);
  if(photoLoaded) renderPhotoOverlay(simT);
  if(tracking) updateLiveHUD(simT);
  updatePhotoHUD(simT);
  refreshTargetScores(simT);
  lerpScores();
  updateScoreUI();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════════
// CAMERA
// ═══════════════════════════════════════════════
document.getElementById('startBtn').addEventListener('click', async()=>{
  setTxt('startNote','');
  if(!navigator.mediaDevices?.getUserMedia){
    setTxt('startNote','Camera API unavailable — use Chrome/Edge');
    return;
  }
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720},facingMode:'user'}});
    video.srcObject=stream; await video.play();
    document.getElementById('startOverlay').style.display='none';
    tracking=true;
    document.querySelector('.badge-dot').style.background='#39ff14';
    document.querySelector('.badge-dot').style.boxShadow='0 0 8px #39ff14';
    const msg=photoLoaded?'TRACKING ACTIVE — POSE MATCH RUNNING':'TRACKING ACTIVE — UPLOAD A REFERENCE PHOTO';
    setAlert(msg,'#39ff14');
  } catch(err){
    const msg=err.name==='NotAllowedError'?'Camera permission denied. Please allow and retry.':'Camera error: '+err.message;
    setTxt('startNote',msg);
    setAlert('CAMERA UNAVAILABLE — SIMULATION MODE ACTIVE','#ffaa00');
    tracking=true; // sim mode
  }
});

// ── Mirror ────────────────────────────────────
let mirror=true;
document.getElementById('mirrorBtn').addEventListener('click',()=>{
  mirror=!mirror; video.style.transform=mirror?'scaleX(-1)':'scaleX(1)';
});

// ── REC ───────────────────────────────────────
let recOn=false;
document.getElementById('recBtn').addEventListener('click',()=>{
  recOn=!recOn;
  const btn=document.getElementById('recBtn');
  btn.style.borderColor=recOn?'#ff4444':'';
  btn.style.background=recOn?'rgba(255,0,0,0.18)':'';
});

// ═══════════════════════════════════════════════
// PHOTO UPLOAD
// ═══════════════════════════════════════════════
function handlePhoto(file){
  if(!file||!file.type.startsWith('image/')) return;
  const reader=new FileReader();
  reader.onload=e=>{
    refPhoto.src=e.target.result;
    refPhoto.onload=()=>{
      document.getElementById('uploadZone').style.display='none';
      document.getElementById('photoDisplay').style.display='block';
      document.getElementById('clearPhotoBtn').style.display='flex';
      // Resize overlay canvas to match container
      const rc=document.getElementById('refContainer');
      rW=refOverlay.width=rc.clientWidth;
      rH=refOverlay.height=rc.clientHeight;
      photoLoaded=true;
      const msg=tracking?'POSE MATCH ACTIVE — BOTH INPUTS READY':'PHOTO LOADED — ACTIVATE CAMERA TO BEGIN MATCHING';
      setAlert(msg,'#39ff14');
      // Start "analysis" animation on photo HUD
      setTimeout(()=>{ setTxt('refPoseId','STANDING'); setTxt('refArmPos','RELAXED'); },1200);
    };
  };
  reader.readAsDataURL(file);
}

document.getElementById('photoInput').addEventListener('change',e=>{ handlePhoto(e.target.files[0]); });

// Drag and drop
const uploadZone=document.getElementById('uploadZone');
uploadZone.addEventListener('dragover',e=>{ e.preventDefault(); uploadZone.classList.add('drag-over'); });
uploadZone.addEventListener('dragleave',()=>{ uploadZone.classList.remove('drag-over'); });
uploadZone.addEventListener('drop',e=>{
  e.preventDefault(); uploadZone.classList.remove('drag-over');
  handlePhoto(e.dataTransfer.files[0]);
});
// Click anywhere on upload zone also triggers file picker
uploadZone.addEventListener('click',e=>{
  if(e.target===uploadZone||e.target.classList.contains('upload-inner')||e.target.classList.contains('upload-title')||e.target.classList.contains('upload-sub'))
    document.getElementById('photoInput').click();
});

// Clear photo
document.getElementById('clearPhotoBtn').addEventListener('click',()=>{
  photoLoaded=false;
  document.getElementById('photoDisplay').style.display='none';
  document.getElementById('uploadZone').style.display='flex';
  document.getElementById('clearPhotoBtn').style.display='none';
  document.getElementById('photoInput').value='';
  rCtx.clearRect(0,0,rW,rH);
  setAlert('PHOTO CLEARED — UPLOAD A NEW REFERENCE PHOTO','#00f3ff');
});
