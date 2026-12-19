import {Relay,goal,nameOf} from './game.js';
import {enterRoom} from './quest.js';
const el=id=>document.getElementById(id);
const speaker=el('speaker'),modal=el('modal'),confirmButton=el('confirm'),secondary=el('secondary');
const play=el('play'),home=el('home'),scan=el('scanRoom');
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
  const notes={A:[392,587],B:[523.25,784],win:[523,659,784,1046],reset:[392,294],start:[330,440],off:[170]}[note]||[480];
  notes.forEach((freq,i)=>{
    const t=ctx.currentTime+i*(note==='win'?.096:.048);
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
    dialog('Practice controls',['Click the lit button or use the A and B keys. Start with A, then alternate for six taps.','The clock starts on the first tap. Press R to restart or Esc to leave.'],'Got it');
  }else{
    dialog('How to play',[
      '1. Open this page in Quest Browser and choose Scan room. Allow spatial data. Finish Space Setup if prompted.',
      '2. Aim at a clear wall and pinch or press the trigger to place A. Put B on a different wall at least 1.5 m away.',
      '3. Walk to the lit button and reach toward it with a fingertip or controller. Alternate six taps. The buttons float in front of the walls.',
      'Touch A to replay. Hold a pinch or trigger for two seconds to move the buttons. Use the Quest menu to exit.'
    ],'Got it');
  }
}
el('about').onclick=instructions;
function unsupported(){
  const copyable=location.protocol==='https:'&&!!navigator.clipboard?.writeText;
  const lines=['Open this page directly in the browser on a Meta Quest 3 or 3S to scan your room. You can play a practice round here without a headset.'];
  if(!window.isSecureContext)lines.push('Room scanning requires a secure HTTPS page.');
  dialog('Scan on Quest',lines,'Practice here',practice,copyable?'Copy link':'Close',async()=>{
    if(!copyable)return closeDialog();
    try{await navigator.clipboard.writeText(location.href);secondary.textContent='Copied!'}
    catch{secondary.textContent='Select link';const box=document.createElement('input');box.value=location.href;box.readOnly=true;box.style.width='100%';el('message').replaceChildren(box);box.select()}
  });
}
async function setup(){
  if(inRoom)return;
  let supported=false;
  try{supported=await navigator.xr?.isSessionSupported('immersive-ar')}catch{}
  if(!supported){unsupported();return}
  dialog('Scan your room',[
    'Choose a clear, level space away from stairs and glass. Leave a clear path between two walls. Walk and reach gently. Never strike the wall.',
    'Allow spatial data. Quest will reuse a saved scan or ask you to complete Space Setup. The game keeps room data on your headset.',
    'Aim and pinch or use a trigger to place each button.'
  ],'Enter room',startXR,'Cancel');
}
function startXR(){
  if(inRoom)return;
  closeDialog();audioInit();inRoom=true;scan.disabled=true;
  enterRoom({
    sound,status:message=>scan.title=message,
    finish:error=>{
      inRoom=false;scan.disabled=false;scan.title='';
      if(error)dialog('Room setup', [error], 'Try again',setup, 'Main menu');
    }
  });
}
scan.onclick=setup;
const round=new Relay(),targets=['A','B'].map(id=>el('pad'+id)),hits=['A','B'].map(id=>el('hit'+id));
let animationId=0;
function clock(){
  el('time').textContent=(round.elapsed(performance.now())/1000).toFixed(2);
  if(!round.done&&!play.hidden)animationId=requestAnimationFrame(clock);
}
function refresh(){
  el('instruction').textContent=round.done?'Complete!':'Tap '+nameOf(round.next);
  el('score').textContent=round.count+' / '+goal+' taps';
  el('marks').replaceChildren(...Array.from({length:goal},(_,i)=>{
    const t=document.createElement('i');if(i<round.count)t.className='filled';return t;
  }));
  el('prompt').textContent=round.done?'Six taps complete. Play again to beat your time.':
    round.count?'Follow the lit button.':'Click the lit button or use the A and B keys. The clock starts with A.';
  el('again').querySelector('span').textContent=round.done?'Play again':'Restart';
  for(let i=0;i<2;i++){
    hits[i].hidden=round.done;
    targets[i].classList.toggle('dim',!round.done&&round.next!==i);
    targets[i].classList.toggle('lit',!round.done&&round.next===i);
    hits[i].setAttribute('aria-disabled',String(round.next!==i));
    hits[i].tabIndex=i===round.next?0:-1;
  }
  if(round.done)el('again').focus({preventScroll:true});
}
function practice(){
  closeDialog();audioInit();sound('start');
  home.hidden=true;play.hidden=false;round.reset();
  targets.forEach(t=>t.classList.remove('tapped'));
  cancelAnimationFrame(animationId);refresh();clock();
}
function leave(){
  cancelAnimationFrame(animationId);play.hidden=true;home.hidden=false;
  for(const t of targets)t.classList.remove('lit','dim','tapped');
  hits.forEach(h=>h.hidden=true);el('practice').focus({preventScroll:true});
}
function tap(i){
  if(play.hidden||round.done||modal.open)return;
  if(!round.press(i,performance.now())){sound('off');return}
  targets[i].classList.add('tapped');
  setTimeout(()=>targets[i].classList.remove('tapped'),240);
  sound(round.done?'win':nameOf(i));
  if(round.done){cancelAnimationFrame(animationId);clock()}
  refresh();
  if(!round.done&&document.activeElement===hits[i])hits[round.next].focus({preventScroll:true});
}
hits.forEach((h,i)=>h.onclick=()=>tap(i));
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
