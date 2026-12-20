import {Relay,goal,nameOf} from './game.js';
import {distanceSquared} from './lasers.js';
import {enterRoom} from './quest.js';
const el=id=>document.getElementById(id);
const speaker=el('speaker'),modal=el('modal'),confirmButton=el('confirm'),secondary=el('secondary');
const play=el('play'),home=el('home'),enter=el('enterRoom');
let ctx,silent=false,inRoom=false;
try{silent=localStorage.getItem('wr-sound')==='off'}catch{}
function drawAudio(){
  const label=silent?'Enable sound':'Mute sound';
  speaker.title=label;speaker.setAttribute('aria-label',label);
  speaker.querySelector('use').setAttribute('href',silent?'#muted':'#audible');
}
function audioInit(){
  try{
    if(silent)return;
    ctx??=new AudioContext();
    if(ctx.state==='suspended')ctx.resume().catch(()=>{});
  }catch{}
}
function sound(note){
  if(silent||!ctx)return;
  if(note==='alarm'){
    // Two short downward sweeps stand apart from successful taps.
    for(const offset of [0,.23]){
      const t=ctx.currentTime+offset;
      const osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.type='triangle';
      osc.frequency.setValueAtTime(820,t);
      osc.frequency.exponentialRampToValueAtTime(280,t+.19);
      gain.gain.setValueAtTime(.001,t);
      gain.gain.linearRampToValueAtTime(.23,t+.014);
      gain.gain.exponentialRampToValueAtTime(.001,t+.21);
      osc.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+.22);
    }
    return;
  }
  const notes={A:[392,587],B:[523.25,784],win:[523,659,784,1046],reset:[392,294],start:[330,440],off:[170]}[note]||[480];
  notes.forEach((freq,i)=>{
    const t=ctx.currentTime+i*(note==='win' ? .096 : .048);
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.type='sine';osc.frequency.setValueAtTime(freq,t);
    gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(.16,t+.008);
    gain.gain.exponentialRampToValueAtTime(.001,t+.22);
    osc.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+.24);
  });
}
drawAudio();
speaker.onclick=()=>{
  silent=!silent;
  try{localStorage.setItem('wr-sound',silent?'off':'on')}catch{}
  drawAudio();audioInit();sound('A');
};
function closeDialog(){if(modal.open)modal.close()}
el('dismiss').onclick=closeDialog;
modal.addEventListener('click',e=>{
  if(e.target!==modal)return;
  const r=modal.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog();
});
function dialog(title,lines,label,action=closeDialog,other='',second=closeDialog){
  el('modalTitle').textContent=title;
  el('message').replaceChildren(...lines.map(line=>{
    const row=document.createElement('div');row.textContent=line;return row;
  }));
  confirmButton.textContent=label;confirmButton.onclick=action;
  secondary.hidden=!other;secondary.textContent=other;secondary.onclick=second;
  if(!modal.open)modal.showModal();
  confirmButton.focus({preventScroll:true});
}
function instructions(){
  if(!play.hidden){
    dialog('Practice controls',['Tap A. Guide your pointer or drag your finger around the laser lines to reach B. If you trip an alarm, tap the previous button to try that crossing again.','Alternate six taps. The A and B keys let you practice taps alone. Press R to restart or Esc to leave.'],'Got it');
  }else{
    dialog('How to play',[
      '1. Choose Enter room in Quest Browser. Allow spatial data if asked. Unbounded lets you use the whole room. Local floor means Quest may limit your range.',
      '2. Stand upright. Point at a wall and pinch or press the trigger to place A. Place B on another wall at least 1.5 m away.',
      '3. Flick either thumbstick up to add a laser or down to remove one. Start with five, choose up to ten or set zero for buttons only.',
      '4. Look along the dim beams to fit the sockets. Check your route around furniture and stairs. Touch A to start.',
      '5. If your headset, hand or controller trips a laser, return to the last button. Alternate six taps to finish.',
      'Touch A to replay. Hold a pinch or trigger for two seconds to move the buttons. Use the Quest menu to exit.'
    ],'Got it');
  }
}
el('about').onclick=instructions;
function unsupported(){
  const copyable=location.protocol==='https:'&&!!navigator.clipboard?.writeText;
  const lines=['Open this page directly in the browser on a Meta Quest 3 or 3S to play in mixed reality. You can play a practice round here without a headset.'];
  if(!window.isSecureContext)lines.push('Mixed reality requires a secure HTTPS page.');
  dialog('Play on Quest',lines,'Practice here',practice,copyable?'Copy link':'Close',async()=>{
    if(!copyable)return closeDialog();
    try{await navigator.clipboard.writeText(location.href);secondary.textContent='Copied!'}
    catch{secondary.textContent='Select link';const box=document.createElement('input');box.value=location.href;box.readOnly=true;box.style.width='100%';el('message').replaceChildren(box);box.select()}
  });
}
// Check support ahead of time so the start click can enter WebXR directly.
let supported=!!navigator.xr;
if(supported)navigator.xr.isSessionSupported('immersive-ar').then(value=>supported=value).catch(()=>{});
function startXR(){
  if(inRoom)return;
  if(!supported)return unsupported();
  closeDialog();audioInit();inRoom=true;enter.disabled=true;
  enterRoom({
    sound,status:message=>enter.title=message,
    finish:error=>{
      inRoom=false;enter.disabled=false;enter.title='';
      if(error)dialog('Room setup', [error], 'Try again',startXR, 'Main menu');
    }
  });
}
enter.onclick=startXR;
const round=new Relay(),targets=['A','B'].map(id=>el('pad'+id)),hits=['A','B'].map(id=>el('hit'+id));
let animationId=0,alarms=0,retry=false,lastPoint=null,drag=null;
const room=el('room'),stage=el('stage'),cursor=el('cursor');
const lines=Array.from(document.querySelectorAll('#tripwireLines line'),line=>
  [1,2].map(i=>[+line.getAttribute('x'+i),+line.getAttribute('y'+i),0]));
const expected=()=>retry?1-round.next:round.next;
const alarmTotal=()=>alarms+' alarm'+(alarms===1?'':'s');
function clock(){
  el('time').textContent=(round.elapsed(performance.now())/1000).toFixed(2);
  if(!round.done&&!play.hidden)animationId=requestAnimationFrame(clock);
}
function refresh(){
  const next=expected();
  stage.classList.toggle('off',retry||!round.count||round.done);
  el('instruction').textContent=round.done?'Complete!':retry?'Alarm!':'Tap '+nameOf(next);
  el('score').textContent=round.count+' / '+goal+' taps';
  el('marks').replaceChildren(...Array.from({length:goal},(_,i)=>{
    const t=document.createElement('i');if(i<round.count)t.className='filled';return t;
  }));
  el('prompt').textContent=round.done?'Six taps, '+alarmTotal()+'. Play again to beat your time.':
    retry?'Return to '+nameOf(next)+' and tap it to rearm. Your previous taps still count.':
    round.count?'Move around the lasers to '+nameOf(next)+'. '+alarmTotal()+' so far.':'Tap A, then guide your pointer or drag your finger around the lasers to B.';
  el('again').querySelector('span').textContent=round.done?'Play again':'Restart';
  for(let i=0;i<2;i++){
    hits[i].hidden=round.done;
    targets[i].classList.toggle('dim',!round.done&&next!==i);
    targets[i].classList.toggle('lit',!round.done&&next===i);
    hits[i].setAttribute('aria-disabled',String(next!==i));
    hits[i].tabIndex=i===next?0:-1;
  }
  if(round.done)el('again').focus({preventScroll:true});
}
function practice(){
  closeDialog();audioInit();sound('start');
  home.hidden=true;play.hidden=false;round.reset();
  alarms=0;retry=false;lastPoint=null;drag=null;cursor.hidden=true;
  targets.forEach(t=>t.classList.remove('tapped'));
  cancelAnimationFrame(animationId);refresh();clock();
}
function leave(){
  stage.classList.remove('off');cursor.hidden=true;drag=null;lastPoint=null;
  cancelAnimationFrame(animationId);play.hidden=true;home.hidden=false;
  for(const t of targets)t.classList.remove('lit','dim','tapped');
  hits.forEach(h=>h.hidden=true);el('practice').focus({preventScroll:true});
}
function tap(i,pos=null){
  if(play.hidden||round.done||modal.open)return;
  if(i!==expected()){sound('off');return}
  if(retry)retry=false;
  else if(!round.press(i,performance.now()))return;
  lastPoint=pos;
  targets[i].classList.add('tapped');
  setTimeout(()=>targets[i].classList.remove('tapped'),240);
  sound(round.done?'win':nameOf(i));
  if(round.done){cancelAnimationFrame(animationId);clock();cursor.hidden=true}
  refresh();
  if(!round.done&&document.activeElement===hits[i])hits[expected()].focus({preventScroll:true});
}
// Practice uses the actual SVG line endpoints. Test the full pointer path so a
// quick move between two events can't skip a narrow tripwire.
function track(event){
  const pos=new DOMPoint(event.clientX,event.clientY).matrixTransform(room.getScreenCTM().inverse());
  const p=[pos.x,pos.y,0];
  if(lastPoint&&!retry&&lines.some(([a,b])=>distanceSquared(lastPoint,p,a,b)<9*9)){
    alarms++;retry=true;lastPoint=null;cursor.hidden=true;
    sound('alarm');refresh();return null;
  }
  if(lastPoint&&!retry){
    lastPoint=p;cursor.hidden=false;
    cursor.style.left=(p[0]/780*100)+'%';cursor.style.top=(p[1]/680*100)+'%';
  }
  return p;
}
stage.addEventListener('pointermove',e=>{
  if(play.hidden||round.done||modal.open||!lastPoint||!e.isPrimary)return;
  track(e);
});
stage.addEventListener('pointerleave',()=>cursor.hidden=true);
stage.addEventListener('pointerdown',e=>{
  if(play.hidden||round.done||modal.open||!e.isPrimary||e.button!==0)return;
  const p=track(e);
  if(!p)return;
  const i=hits.indexOf(e.target);
  if(i!==-1)tap(i,p);
  if(e.pointerType==='touch'&&lastPoint){
    drag={id:e.pointerId,start:i};stage.setPointerCapture(e.pointerId);
  }
});
stage.addEventListener('pointerup',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const start=drag.start;drag=null;
  if(!lastPoint||retry||round.done)return;
  const p=track(e);
  const i=hits.indexOf(document.elementFromPoint(e.clientX,e.clientY));
  if(p&&i!==-1&&i!==start)tap(i,p);
});
stage.addEventListener('pointercancel',()=>{drag=null;cursor.hidden=true});
// Keyboard and assistive technology can still rehearse the tap sequence.
hits.forEach((h,i)=>h.onclick=e=>{if(e.detail===0)tap(i)});
el('practice').onclick=practice;el('again').onclick=practice;el('quit').onclick=leave;
window.addEventListener('keydown',e=>{
  if(play.hidden||modal.open||e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
  switch(e.key.toLowerCase()){
    case 'a':tap(0);break;
    case 'b':tap(1);break;
    case 'r':practice();break;
    case 'escape':leave();break;
  }
});
