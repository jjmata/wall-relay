import {Relay,nameOf,goal,wallFor,aim,touching,step,xyz,point,sub,dot,unit,liveWall} from './game.js';
import {makeRenderer} from './renderer.js';
import {buildCourse,setLaserCount,defaultLasers,maxLasers,fitCourse,fitLiveEnd,fitSight,LaserAlarm} from './lasers.js';

const help='Look at a clear wall while aiming. If it stays invisible, check spatial data permissions in Quest Browser or update your room in Quest Space Setup.';
const positionOf=pose=>pose && xyz(pose.transform.matrix);
function sourceRay(frame,source,space){
  const m=frame.getPose(source.targetRaySpace,space)?.transform.matrix;
  return m&&{from:xyz(m),dir:[-m[8],-m[9],-m[10]]};
}
function joint(frame,source,space,name){
  const handle=source.hand?.get(name);
  return handle&&frame.getJointPose?positionOf(frame.getJointPose(handle,space)):null;
}
function contactPoint(frame,source,space){
  if(source.hand && frame.getJointPose)return joint(frame,source,space,'index-finger-tip');
  if(!source.gripSpace)return null;
  const pose=frame.getPose(source.gripSpace,space);
  return pose&&point(pose.transform.matrix,[0,0,-.045]);
}
const furnitureLabels=new Set(['table','desk','couch','sofa','chair','bed','storage','seat','bench']);
const structureLabels=new Set(['','unknown','global','global_mesh','global-mesh','wall','wall_face','ceiling','floor']);
function revised(previous,m,time){
  return !previous||previous.time!==time||m.some((v,i)=>Math.abs(v-previous.m[i])>(i<12 ? .005 : .025));
}
// Keep the finite polygons seen during placement. A wall across the room
// can leave detectedPlanes before the player finishes placing B.
function readRoom(frame,space,observed){
  const walls=[],furniture=[];
  let changed=false;
  let planes;
  try{planes=frame.detectedPlanes}catch{}
  for(const plane of planes||[]){
    const m=frame.getPose(plane.planeSpace,space)?.transform.matrix;
    if(!m)continue;
    const label=(plane.semanticLabel||'').toLowerCase();
    const wall=wallFor(plane,m);
    if(wall)walls.push(wall);
    else if(furnitureLabels.has(label)&&Math.abs(m[5])>.95&&plane.polygon.length>=3){
      furniture.push({plane,m});
    }
    const overhead=label==='ceiling'||((!label||label==='unknown')&&Math.abs(m[5])>.95&&m[13]>2.1);
    if(!wall&&!overhead&&label!=='floor')continue;
    if(plane.polygon.length<3)continue;
    if(!revised(observed.get(plane),m,plane.lastChangedTime))continue;
    changed=true;
    observed.set(plane,{plane:{polygon:plane.polygon},m,normal:unit([m[4],m[5],m[6]]),time:plane.lastChangedTime});
  }
  return {walls,furniture,changed};
}

function readMeshes(frame,space,seen){
  let changed=false;
  try{
    for(const mesh of frame.detectedMeshes||[]){
      if(!structureLabels.has((mesh.semanticLabel||'').toLowerCase()))continue;
      const m=frame.getPose(mesh.meshSpace,space)?.transform.matrix;
      if(!m||!revised(seen.get(mesh),m,mesh.lastChangedTime)||!mesh.indices?.length||!mesh.vertices?.length)continue;
      changed=true;
      seen.set(mesh,{m,indices:mesh.indices,vertices:mesh.vertices,time:mesh.lastChangedTime});
    }
  }catch{} // Some sessions expose only planes or hit tests.
  if(changed)return [...seen.values()];
}
function describe(err){
  if(err?.name==='NotAllowedError'||err?.name==='SecurityError')
    return 'Allow spatial data for this site in Quest Browser and try again.';
  if(err?.name==='NotSupportedError')
    return 'This game needs immersive AR and floor tracking. Open this page in an updated Quest Browser.';
  return 'Could not enter mixed reality. Open this page directly in Quest Browser and close other immersive apps. '+(err?.message||'');
}
function cancelHitTest(handle){
  try{handle?.cancel()}catch{} // The session may have already disposed of it.
}
function vibrate(sources,intensity,duration){
  for(const src of sources){
    try{src.gamepad?.hapticActuators?.[0]?.pulse?.(intensity,duration)?.catch?.(()=>{})}catch{}
  }
}
export async function enterRoom({status,sound,finish}){
  let session,gl,layer,space,renderer,live=true,error='';
  let floorSpace,unbounded,alignStart=null;
  const game=new Relay(),alarm=new LaserAlarm();
  const held=new Map(),hitTests=new Map();
  const observed=new Map(),seenMeshes=new Map(),probesByEnd=new Map();
  let nextCheck=0,previewAt=0,sight=null;
  let mounts=[],pending=[],armedAt=0,flash=[-1e6,-1e6],then=null;
  let pauseStart=null,inside=false,course=null,eyeHeight=0;
  let laserCount=defaultLasers,stickReady=false;
  let noTarget=0;
  function stopRays(){
    sight=null;
    for(const {handle} of hitTests.values())cancelHitTest(handle);
    for(const {handle} of probesByEnd.values())cancelHitTest(handle);
    hitTests.clear();
    probesByEnd.clear();
  }
  // While the preview is dim, ask for measurements along unresolved rays.
  // No capture prompt or extra action is needed. A cancelled request may
  // still resolve after reset or after the player has already armed A.
  function measureOpenEnds(){
    if(!session.requestHitTestSource||typeof XRRay==='undefined')return;
    for(const [ray,{handle}] of probesByEnd){
      if(course.rays.includes(ray))continue;
      cancelHitTest(handle);
      probesByEnd.delete(ray);
    }
    for(const ray of course.rays){
      if(Number.isFinite(ray.limit)||probesByEnd.has(ray))continue;
      const [x,y,z]=ray.origin,[dx,dy,dz]=ray.dir;
      const entry={handle:null};
      probesByEnd.set(ray,entry);
      try{
        const offsetRay=new XRRay({x,y,z,w:1},{x:dx,y:dy,z:dz,w:0});
        session.requestHitTestSource({space,offsetRay}).then(handle=>{
          if(probesByEnd.get(ray)===entry)entry.handle=handle;
          else cancelHitTest(handle);
        }).catch(()=>{if(probesByEnd.get(ray)===entry)probesByEnd.delete(ray)});
      }catch{probesByEnd.delete(ray)}
    }
  }
  function adjustLasers(sources,now){
    let owner,delta=0,centered=true;
    for(const source of sources){
      const axes=source.gamepad?.axes;
      if(source.hand||!axes||axes.length<2)continue;
      // WebXR reserves the first pair for the touchpad. A few controllers
      // expose just the stick as a single pair.
      const i=axes.length>=4?2:0;
      const x=axes[i],y=axes[i+1];
      if(Math.abs(y)>.3)centered=false;
      if(Math.abs(y)<.7||Math.abs(y)<=Math.abs(x))continue;
      const direction=y<0?1:-1;
      if(delta&&delta!==direction){stickReady=false;return}
      owner=source;delta=direction;
    }
    if(centered){stickReady=true;return}
    if(!owner||!stickReady)return;
    stickReady=false; // One change per flick, even if held through a phase change.
    if(!course||held.size||(game.count&&!game.done))return;
    const next=laserCount+delta;
    if(next<0||next>maxLasers)return;
    if(game.done){game.reset();alarm.clear();nextCheck=0}
    laserCount=next;
    setLaserCount(course,laserCount,[...observed.values()],[...seenMeshes.values()]);
    if(laserCount)measureOpenEnds();
    else stopRays();
    previewAt=now;
    armedAt=Math.max(armedAt,now+250);
    vibrate([owner],.25,40);
  }
  function refinePreview(frame,now,viewer,depthMode){
    if(now>=nextCheck){
      nextCheck=now+300;
      const {changed}=readRoom(frame,space,observed);
      const meshes=readMeshes(frame,space,seenMeshes);
      if(changed||meshes)fitCourse(course,[...observed.values()],meshes);
    }
    for(const [ray,{handle}] of probesByEnd){
      if(!handle)continue;
      if(!Number.isFinite(ray.limit)){
        try{
          for(const hit of frame.getHitTestResults(handle)){
            if(fitLiveEnd(ray,hit.getPose(space)?.transform.matrix))break;
          }
          if(!Number.isFinite(ray.limit))continue;
        }catch{} // Unsupported world-space ray. Leave this end open.
      }
      cancelHitTest(handle);
      probesByEnd.delete(ray);
    }
    if(depthMode==='Live depth'||!session.requestHitTestSource||course.rays.every(r=>Number.isFinite(r.limit)))return;
    if(!sight){
      const source=sight={};
      session.requestReferenceSpace('viewer').then(targetRaySpace=>{
        if(sight!==source)return;
        source.targetRaySpace=targetRaySpace;
        subscribe(source);
      }).catch(()=>{});
    }
    const handle=hitTests.get(sight)?.handle;
    if(handle)try{
      const hit=frame.getHitTestResults(handle)[0];
      if(hit)fitSight(course,hit.getPose(space)?.transform.matrix,viewer,now);
    }catch{}
  }
  // Buttons use only the actual controller/pinch ray. The viewer ray is
  // reserved for filling in missing laser ends after both placements.
  function subscribe(source){
    if(!session.requestHitTestSource||hitTests.has(source))return;
    const entry={handle:null};
    hitTests.set(source,entry);
    try{
      session.requestHitTestSource({space:source.targetRaySpace}).then(handle=>{
        if(hitTests.get(source)!==entry)cancelHitTest(handle);
        else entry.handle=handle;
      }).catch(()=>{}); // Optional. Existing room planes may still be present.
    }catch{}
  }
  function locate(frame,source,ray,walls){
    const mapped=aim(walls,ray.from,ray.dir,mounts[0]);
    if(mapped)return mapped;
    const handle=hitTests.get(source)?.handle;
    if(!handle)return;
    try{
      for(const result of frame.getHitTestResults(handle)){
        const m=result.getPose(space)?.transform.matrix;
        const hit=liveWall(m,ray.from,ray.dir,mounts[0]);
        if(hit)return hit;
      }
    }catch{return}
  }
  const onEnd=()=>{
    if(!live)return;
    live=false;
    stopRays();renderer?.dispose();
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
    stopRays();observed.clear();seenMeshes.clear();
    mounts=[];game.reset();alarm.clear();course=null;pending=[];held.clear();
    armedAt=now+500;noTarget=0;inside=false;eyeHeight=0;
    flash=[-1e6,-1e6];sound('reset');
  }
  function originChanged(){
    if(unbounded){space=null;alignStart=null}
    reset(performance.now());
  }
  try{
    session=await navigator.xr.requestSession('immersive-ar',{
      requiredFeatures:['local-floor'],
      optionalFeatures:['unbounded','hit-test','plane-detection','mesh-detection','hand-tracking','depth-sensing'],
      depthSensing:{usagePreference:['gpu-optimized','cpu-optimized'],dataFormatPreference:['float32','luminance-alpha'],matchDepthView:true}
    });
    session.addEventListener('end',onEnd,{once:true});
    const canvas=document.createElement('canvas');
    gl=canvas.getContext('webgl2',{xrCompatible:true,alpha:true,antialias:true,premultipliedAlpha:true});
    if(!gl)throw new Error('WebGL 2 is unavailable.');
    canvas.addEventListener('webglcontextlost',()=>exit('Rendering stopped. Please start a new session.'));
    await gl.makeXRCompatible();
    if(!live)return;
    layer=new XRWebGLLayer(session,gl,{alpha:true,depth:true,antialias:true});
    session.updateRenderState({baseLayer:layer,depthNear:.04,depthFar:100});
    // Request free movement only for this passthrough session. The headset
    // can decline it or interrupt tracking at any time.
    [unbounded,floorSpace]=await Promise.all([
      session.requestReferenceSpace('unbounded').catch(()=>null),
      session.requestReferenceSpace('local-floor')
    ]);
    if(!live)return;
    if(!unbounded)space=floorSpace;
    renderer=makeRenderer(gl,session);
    status('Place A and B on different walls.');
    (unbounded||floorSpace).addEventListener('reset',originChanged);
    session.addEventListener('selectstart',e=>{
      if(!space||session.visibilityState!=='visible'||e.inputSource.targetRayMode!=='tracked-pointer')return;
      held.set(e.inputSource,performance.now());
      if(mounts.length<2){
        const ray=sourceRay(e.frame,e.inputSource,space);
        if(ray)pending.push({ray,source:e.inputSource});
      }
    });
    session.addEventListener('selectend',e=>held.delete(e.inputSource));
    session.addEventListener('inputsourceschange',e=>{
      for(const src of e.removed){
        held.delete(src);cancelHitTest(hitTests.get(src)?.handle);hitTests.delete(src);
        pending=pending.filter(p=>p.source!==src);
      }
    });
    session.addEventListener('visibilitychange',()=>{
      held.clear();pending=[];then=null;alignStart=null;alarm.forget();
      if(session.visibilityState!=='visible')pauseStart??=performance.now();
    });
    session.requestAnimationFrame(frameLoop);
  }catch(e){exit(describe(e))}

  function frameLoop(now,frame){
    if(!live||error)return;
    try{
      session.requestAnimationFrame(frameLoop);
      if(!space){
        if(session.visibilityState!=='visible')return;
        // Unbounded origins can start at eye level. Measure the floor once
        // and keep every pose, ray, surface and contact in this offset space.
        alignStart??=now;
        try{
          const floor=frame.getPose(floorSpace,unbounded);
          if(floor)space=unbounded.getOffsetReferenceSpace(floor.transform);
          else if(now-alignStart<1500)return;
        }catch{} // Some runtimes cannot locate the two spaces relative to each other.
        if(!space){
          unbounded.removeEventListener('reset',originChanged);
          unbounded=null;
          space=floorSpace;
          space.addEventListener('reset',originChanged);
        }
      }
      const pose=frame.getViewerPose(space);
      const dt=then===null?0:Math.min(now-then,120);then=now;
      if(!pose || session.visibilityState!=='visible' || pose.emulatedPosition){
        pauseStart??=now;pending=[];held.clear();stickReady=false;alarm.forget();return;
      }
      if(pauseStart!==null){
        if(game.start!==null&&!game.done)game.start+=Math.max(0,now-pauseStart);
        pauseStart=null;armedAt=now+400;
      }
      const viewer=pose.transform.matrix,head=xyz(viewer);
      const hudMatrix=new Float32Array(viewer);
      hudMatrix.set(point(viewer,[0,.39,-1.25]),12);
      const items={pads:[],rays:[],walls:[],tips:[],beams:[],armed:false,hud:{matrix:hudMatrix}};
      function tell(title,detail,accent='neutral'){
        Object.assign(items.hud,{title,detail,accent,progress:game.count});
      }
      const sources=Array.from(session.inputSources).filter(s=>s.targetRayMode==='tracked-pointer');
      const heldFor=Math.max(0,...Array.from(held.values(),t=>performance.now()-t));
      if(mounts.length && heldFor>=1800)reset(now);
      adjustLasers(sources,now);
      const depthMode=renderer.beginFrame(frame,space,pose.views,now,game.count?null:course);

      if(mounts.length<2){
        const {walls,furniture}=readRoom(frame,space,observed);
        eyeHeight=Math.max(eyeHeight,head[1]);
        const letter=nameOf(mounts.length),first=mounts[0],choices=[];
        for(const source of sources){
          subscribe(source);
          const ray=sourceRay(frame,source,space);
          if(!ray)continue;
          const hit=locate(frame,source,ray,walls);
          items.rays.push({from:ray.from,to:hit?.center||step(ray.from,ray.dir,1.4),valid:!!hit&&!hit.problem});
          if(hit)choices.push({source,hit});
        }
        const focus=(choices.find(c=>!c.hit.problem&&c.source.handedness==='right')||choices.find(c=>!c.hit.problem)||choices[0])?.hit;
        noTarget=focus||!sources.length?0:noTarget+dt;
        // A small preview at the aim point is enough. Leave passthrough unobstructed.
        if(focus&&!focus.problem)items.pads.push({...focus,center:step(focus.center,focus.normal,.16),letter,state:'ghost',hit:0});
        const mode=unbounded?'Unbounded':'Local floor';
        let detail=first?'Point at a different clear wall.':'Point at a clear wall across the room.';
        if(!sources.length)detail='Show your hands or wake a controller.';
        else if(focus?.problem)detail=focus.problem;
        else if(focus)detail=first?'Check your route. Pinch or trigger to place.':'Pinch or press the trigger to place.';
        else if(noTarget>16000&&!walls.length)detail='No wall yet. Check spatial data or Space Setup.';
        tell('Place button '+letter+'  ·  '+mode,detail,letter);
        for(const {ray,source} of pending.splice(0)){
          if(now<armedAt)continue;
          const hit=locate(frame,source,ray,walls);
          if(!hit||hit.problem)continue;
          mounts.push(hit);sound(letter);armedAt=now+500;
          if(mounts.length===2){
            stopRays();
            const geometry=[...observed.values()];
            course=buildCourse(mounts,geometry,eyeHeight,[],furniture,readMeshes(frame,space,seenMeshes),laserCount);
            measureOpenEnds();
            previewAt=now;
            nextCheck=now+300;
            items.beams=course.beams;
          }
          items.pads=[];inside=false;break;
        }
      }else{
        pending=[];
        if(!game.count)refinePreview(frame,now,viewer,depthMode);
        const probes=[{id:'head',p:head,radius:.125}];
        for(const src of sources){
          const tip=contactPoint(frame,src,space);
          if(tip){
            items.tips.push(tip);
            probes.push({id:src,p:tip,radius:src.hand ? .04 : .07});
          }
          const palm=joint(frame,src,space,'middle-finger-metacarpal');
          if(palm)probes.push({id:src.hand,p:palm,radius:.073});
        }
        // Check contact before accepting a finish tap in the same frame.
        if(laserCount&&game.count>0&&!game.done&&!alarm.retry&&alarm.check(course.beams,probes,now)){
          sound('alarm');vibrate(sources,.68,190);inside=true;armedAt=now+650;
        }
        const index=alarm.retry?1-game.next:game.next;
        const close=items.tips.some(p=>touching(mounts[index],p));
        if(now>armedAt&&close&&!inside){
          if(game.done){game.reset();alarm.clear()}
          let accepted=false;
          if(alarm.retry){alarm.rearm();accepted=true}
          else accepted=game.press(index,now);
          if(accepted){
            if(game.count===1){stopRays();observed.clear();seenMeshes.clear()}
            sound(game.done?'win':nameOf(index));flash[index]=now;
            armedAt=now+(game.done?950:200);vibrate(sources,.35,60);
          }
        }
        const targetId=alarm.retry?1-game.next:game.next;
        inside=items.tips.some(p=>touching(mounts[targetId],p));
        items.armed=laserCount>0&&game.count>0&&!game.done&&!alarm.retry;
        items.beams=game.done?[]:course.beams;
        items.beams.forEach((beam,i)=>beam.heat=i===alarm.lastHit?Math.max(0,1-(now-alarm.at)/1150):0);
        if(game.done){
          const total=alarm.strikes+' alarm'+(alarm.strikes===1?'':'s');
          tell('Finished  ·  '+(game.elapsed(now)/1000).toFixed(2)+' s',total+'   ·   Touch A to play again.');
        }else{
          const delta=sub(mounts[targetId].center,head);
          const forward=[-viewer[8],0,-viewer[10]],right=[viewer[0],0,viewer[2]];
          const angle=Math.atan2(dot(delta,right),dot(delta,forward));
          const distance=Math.hypot(delta[0],delta[2]);
          const guide=Math.abs(angle)>.59?(angle>0?'Turn right':'Turn left'):
            distance<1.1?'Reach toward the lit button':game.count&&laserCount?'Dodge the lasers':'Walk to '+nameOf(targetId);
          const detail=!items.tips.length?'Show your hands or wake a controller.':guide+'  ·  '+distance.toFixed(1)+' m';
          const letter=nameOf(targetId);
          if(alarm.retry)tell('Alarm!  Return to '+letter,
            Math.abs(angle)>.59?guide+'  ·  Lasers off until you touch '+letter+'.':'Lasers off  ·  Touch '+letter+' to retry this crossing.','hit');
          else if(!game.count){
            const found=course.rays.filter(ray=>Number.isFinite(ray.limit)).length;
            const ends=course.rays.length;
            const hint=found<ends&&now-previewAt<5000?(depthMode==='Live depth'?'Look along dim beams':'Look above dim ends'):guide;
            const fitted=ends?found+'/'+ends+' ends fitted':'Buttons only';
            tell('Touch A to start',depthMode+'  ·  '+fitted+'  ·  '+hint,'A');
          }
          else tell('Touch '+letter+'   ·   '+game.count+' / '+goal,detail,letter);
        }
        if(!game.count||game.done)items.hud.lasers=laserCount;
      }
      if(mounts.length&&heldFor>450)tell('Keep holding to reset',Math.max(.1,(1800-heldFor)/1000).toFixed(1)+' s  ·  Release to keep your buttons.');
      const lit=alarm.retry?1-game.next:game.next;
      mounts.forEach((p,i)=>{
        const state=game.done?'success':mounts.length===2&&lit===i?'active':'idle';
        items.pads.push({center:step(p.center,p.normal,.16),normal:p.normal,letter:nameOf(i),state,hit:Math.max(0,1-(now-flash[i])/300)});
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
      gl.disable(gl.SCISSOR_TEST);gl.depthMask(true);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      for(const view of pose.views){
        const v=layer.getViewport(view);
        gl.viewport(v.x,v.y,v.width,v.height);
        renderer.draw(view,items,now/1000,v);
      }
      renderer.endFrame();
    }catch(err){exit('Room tracking stopped. '+(err.message||help))}
  }
}
