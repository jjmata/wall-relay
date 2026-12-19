import {Relay,nameOf,goal,wallFor,wallCount,aim,touching,step,xyz,point,sub,dot,norm,unit,sameWall,contains} from './game.js';
import {makeRenderer} from './renderer.js';

const help='Open Quest Settings → Environment Setup → Space Setup. Scan the room and try again.';
const positionOf=pose=>pose && xyz(pose.transform.matrix);
const sourceRay=(frame,source,space)=>{
  const m=frame.getPose(source.targetRaySpace,space)?.transform.matrix;
  return m&&{from:xyz(m),dir:unit([-m[8],-m[9],-m[10]])};
};
function contactPoint(frame,source,space){
  if(source.hand && frame.getJointPose){
    const tip=source.hand.get('index-finger-tip');
    if(tip)return positionOf(frame.getJointPose(tip,space));
  }
  if(!source.gripSpace)return null;
  const pose=frame.getPose(source.gripSpace,space);
  if(!pose)return null;
  return point(pose.transform.matrix,[0,0,-.045]);
}
function refreshMount(pad,walls){
  const wall=walls.find(w=>w.plane===pad.plane);
  if(!wall||!contains(wall.plane.polygon,pad.local[0],pad.local[2],.16))return false;
  pad.center=point(wall.m,pad.local);
  pad.normal=wall.normal.map(v=>v*pad.sign);
  return true;
}
function describe(err){
  if(err?.name==='NotAllowedError'||err?.name==='SecurityError')
    return 'Quest needs permission to use your room. Allow spatial data for this site in Quest Browser and try again.';
  if(err?.name==='NotSupportedError')
    return 'This browser needs immersive AR, floor tracking and wall detection. Use an updated Quest Browser. '+help;
  return 'Could not enter mixed reality. Open this page directly in Quest Browser and close other immersive apps. '+(err?.message||'');
}
export async function enterRoom({status,sound,finish}){
  let session,gl,layer,space,renderer,live=true,error='';
  const game=new Relay();
  let mounts=[],held=new Map(),pending=[],armedAt=0,flash=[-1e6,-1e6],then=null;
  let waited=0,asked=false,afterCapture=0,capturing=false,missing=0,pauseStart=null,inside=false;
  const onEnd=()=>{
    if(!live)return;
    live=false;
    renderer?.dispose();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    finish(error);
  };
  const exit=message=>{
    if(!live||error)return;
    error=message;
    if(!session){onEnd();return}
    session.end().then(onEnd,onEnd);
  };
  function reset(now){
    mounts=[];game.reset();pending=[];held.clear();armedAt=now+500;missing=0;inside=false;
    flash=[-1e6,-1e6];sound('reset');
  }
  function capture(){
    asked=true;
    if(typeof session.initiateRoomCapture!=='function'){
      exit(help);return;
    }
    capturing=true;
    try{
      Promise.resolve(session.initiateRoomCapture()).then(()=>{
        capturing=false;afterCapture=0;
      },()=>exit('Room setup was cancelled or unavailable. '+help));
    }catch(e){exit(help)}
  }
  try{
    // Request the XR session directly from the user gesture.
    session=await navigator.xr.requestSession('immersive-ar',{
      requiredFeatures:['local-floor','plane-detection'],
      optionalFeatures:['hand-tracking']
    });
    session.addEventListener('end',onEnd,{once:true});
    const canvas=document.createElement('canvas');
    gl=canvas.getContext('webgl2',{xrCompatible:true,alpha:true,antialias:true,premultipliedAlpha:true});
    if(!gl)throw new Error('WebGL 2 is unavailable.');
    canvas.addEventListener('webglcontextlost',()=>exit('Rendering stopped. Please start a new session.'));
    await gl.makeXRCompatible();
    if(!live)return;
    layer=new XRWebGLLayer(session,gl,{alpha:true,depth:true,antialias:true});
    session.updateRenderState({baseLayer:layer,depthNear:.04,depthFar:35});
    space=await session.requestReferenceSpace('local-floor');
    if(!live)return;
    renderer=makeRenderer(gl);
    status('Look around to find two walls.');
    space.addEventListener('reset',()=>reset(performance.now()));
    session.addEventListener('selectstart',e=>{
      if(session.visibilityState!=='visible')return;
      held.set(e.inputSource,performance.now());
      const ray=sourceRay(e.frame,e.inputSource,space);
      if(ray && mounts.length<2)pending.push({ray,source:e.inputSource});
    });
    session.addEventListener('selectend',e=>held.delete(e.inputSource));
    session.addEventListener('inputsourceschange',e=>{
      for(const src of e.removed)held.delete(src);
    });
    session.addEventListener('visibilitychange',()=>{held.clear();pending=[];then=null});
    session.requestAnimationFrame(frameLoop);
  }catch(e){exit(describe(e))}
  function frameLoop(now,frame){
    if(!live||error)return;
    try{
      session.requestAnimationFrame(frameLoop);
      const pose=frame.getViewerPose(space);
      const dt=then===null?0:Math.min(now-then,120);then=now;
      if(!pose || session.visibilityState!=='visible' || pose.emulatedPosition){
        pauseStart??=now;pending=[];held.clear();
        return;
      }
      if(pauseStart!==null){
        if(game.start!==null&&!game.done)game.start+=now-pauseStart;
        pauseStart=null;armedAt=now+400;
      }
      const viewer=pose.transform.matrix;
      const hudMatrix=new Float32Array(viewer);
      hudMatrix.set(point(viewer,[0,.32,-1.25]),12);
      const items={pads:[],rays:[],walls:[],tips:[],hud:{matrix:hudMatrix,title:'Checking your room',detail:'Look around for two clear walls.',accent:'neutral',progress:game.count}};
      function tell(title,detail,accent='neutral'){
        Object.assign(items.hud,{title,detail,accent,progress:game.count});
      }
      const walls=[];
      for(const plane of frame.detectedPlanes||[]){
        const w=wallFor(plane,frame.getPose(plane.planeSpace,space)?.transform.matrix);
        if(w)walls.push(w);
      }
      const n=wallCount(walls);
      const sources=Array.from(session.inputSources).filter(s=>s.targetRayMode==='tracked-pointer');
      const heldFor=Math.max(0,...Array.from(held.values(),t=>performance.now()-t));
      if(mounts.length && heldFor>=1800)reset(now);
      if(n<2 && mounts.length===0){
        pending=[];waited+=dt;
        if(asked)afterCapture+=dt;
        if(!asked&&waited>3000&&!(frame.detectedPlanes?.size))capture();
        else if((!asked&&waited>9500)||(asked&&afterCapture>(capturing?75000:9500))){
          exit('Two distinct walls were not found. '+help);return;
        }
        if(!live||error)return;
        if(asked)tell('Scan your room','Complete Space Setup, then return here.');
        else if(waited>3000)tell('Looking for a second wall','Check that your scan includes the walls.');
        items.walls=walls;
      }else if(!mounts.every(m=>refreshMount(m,walls))|| (mounts.length===2&&sameWall(...mounts))){
        missing+=dt;pending=[];
        if(missing>2200){reset(now);waited=0;afterCapture=0}
        tell('Rechecking the walls','Pause here while tracking recovers.');
      }else if(mounts.length<2){
        missing=0;
        let letter=nameOf(mounts.length);
        let first=mounts[0];
        const choices=[];
        for(const source of sources){
          const ray=sourceRay(frame,source,space);
          if(!ray)continue;
          const hit=aim(walls,ray.from,ray.dir,first);
          items.rays.push({from:ray.from,to:hit?.center||step(ray.from,ray.dir,1.4),valid:!!hit&&!hit.problem});
          if(hit)choices.push({source,hit});
        }
        const choice=choices.find(c=>!c.hit.problem&&c.source.handedness==='right')||choices.find(c=>!c.hit.problem)||choices[0];
        const focus=choice?.hit;
        items.walls=walls.map(w=>({points:w.points,highlight:!!focus&&!focus.problem&&focus.plane===w.plane}));
        if(focus&&!focus.problem)items.pads.push({...focus,letter,state:'ghost',hit:0});
        tell('Place button '+letter, !sources.length?'Show your hands or wake a controller.':
          focus?.problem || (focus?'Pinch or press the trigger to place.':first?'Point at a different clear wall.':'Point at a clear wall within reach.'),letter);
        for(const {ray,source} of pending.splice(0)){
          if(now<armedAt||source.targetRayMode!=='tracked-pointer')continue;
          const hit=aim(walls,ray.from,ray.dir,first);
          if(!hit||hit.problem)continue;
          mounts.push(hit);sound(letter);armedAt=now+500;
          items.pads=[];inside=false;break;
        }
      }else{
        missing=0;pending=[];
        const tips=sources.map(s=>contactPoint(frame,s,space)).filter(Boolean);
        items.tips=tips;
        const active=mounts[game.next];
        const close=tips.some(p=>touching(active,p));
        if(game.done){
          tell('Relay complete  ·  '+(game.elapsed(now)/1000).toFixed(2)+' s','Touch A to replay. Hold trigger or pinch to reset.');
          if(now>armedAt&&close&&!inside){game.reset();inside=false}
        }
        if(!game.done){
          if(now>armedAt&&close&&!inside&&game.press(game.next,now)){
            const i=(game.count-1)%2;
            sound(game.done?'win':nameOf(i));flash[i]=now;armedAt=now+(game.done?950:200);
            const motor=sources.find(s=>s.gamepad?.hapticActuators?.length)?.gamepad?.hapticActuators?.[0];
            try{motor?.pulse?.(.35,60)?.catch?.(()=>{})}catch{}
          }
          if(game.done)tell('Relay complete  ·  '+(game.elapsed(now)/1000).toFixed(2)+' s','Touch A to replay. Hold trigger or pinch to reset.');
          else{
            const target=mounts[game.next],delta=sub(target.center,xyz(viewer));
            const forward=[-viewer[8],0,-viewer[10]],right=[viewer[0],0,viewer[2]];
            const angle=Math.atan2(dot(delta,right),dot(delta,forward));
            const guide=Math.abs(angle)>.59?(angle>0?'Turn right':'Turn left'):'Reach toward the lit button';
            const detail=!tips.length?'Show your hands or wake a controller.':
              guide+'  ·  '+Math.hypot(delta[0],delta[2]).toFixed(1)+' m';
            tell('Touch '+nameOf(game.next)+'   ·   '+game.count+' / '+goal,detail,nameOf(game.next));
          }
        }
        inside=tips.some(p=>touching(mounts[game.next],p));
      }
      if(mounts.length&&heldFor>450)tell('Keep holding to reset',Math.max(.1,(1800-heldFor)/1000).toFixed(1)+' s  ·  Release to keep your buttons.');
      mounts.forEach((p,i)=>{
        const state=game.done?'success':mounts.length===2&&game.next===i?'active':'idle';
        items.pads.push({center:step(p.center,p.normal,.16),normal:p.normal,letter:nameOf(i),state,hit:Math.max(0,1-(now-flash[i])/300)});
      });
      for(const pad of items.pads)if(pad.state==='ghost')pad.center=step(pad.center,pad.normal,.16);
      gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
      gl.disable(gl.SCISSOR_TEST);gl.depthMask(true);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      for(const view of pose.views){
        const v=layer.getViewport(view);
        gl.viewport(v.x,v.y,v.width,v.height);
        renderer.draw(view,items,now/1000);
      }
    }catch(err){exit('Room tracking stopped. '+(err.message||help))}
  }
}
