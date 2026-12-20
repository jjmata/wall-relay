// Headless integration of the production Quest event loop. The browser, XR
// device and final draw calls are doubles. All game and pose math runs as-is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as game from '../src/game.js';
import * as lasers from '../src/lasers.js';

const source=readFileSync(new URL('../src/quest.js',import.meta.url),'utf8')
  .replace(/^import .* from '\.\/(?:game|renderer|lasers)\.js';$/gm,'')
  .replace('export async function enterRoom','async function enterRoom');

function emitter() {
  const listeners=new Map();
  return {
    addEventListener(type,fn){listeners.set(type,fn)},
    removeEventListener(type,fn){if(listeners.get(type)===fn)listeners.delete(type)},
    emit(type,event={}){listeners.get(type)?.(event)}
  };
}

function transform(x=0,y=1.25,z=0,side=false) {
  const c=side?0:1,s=side?-1:0;
  return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, x,y,z,1]);
}

function wall(side){
  const planeSpace=side
    ? new Float32Array([0,0,1,0, -1,0,0,0, 0,-1,0,0, 2,1.25,0,1])
    : new Float32Array([1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,1.25,-2,1]);
  return {
    orientation:'vertical', semanticLabel:'wall',planeSpace,
    polygon:[[-2,-1.25],[2,-1.25],[2,1.25],[-2,1.25]].map(([x,z])=>({x,y:0,z}))
  };
}

async function headset({mapped=true,live=false,probes=false,unbounded=false,floorDelay=0,hand=false,deny=false,depth='Live depth'}={}){
  let time=0, callback, head=transform(0,1.6,0);
  const result={asks:0,subscriptions:[],probes:[],cancels:0,spaces:[],finishes:[],disposed:0,sounds:[],eyes:[],offsets:[]};
  // The native unbounded origin is at eye level. Poses below are in metres
  // relative to the floor, so they require an aligned unbounded space.
  const floor=emitter(), ref=unbounded&&Number.isFinite(floorDelay)?emitter():floor;
  const offset={matrix:transform(0,-1.6,0),position:{x:0,y:-1.6,z:0}};
  const raw={...emitter(),getOffsetReferenceSpace(value){
    result.offsets.push(value);
    return value===offset?ref:null;
  }};
  const pointer={
    targetRayMode:'tracked-pointer',handedness:'right',targetRaySpace:transform(),
    gripSpace:transform(),hand:hand?new Map([['index-finger-tip',transform()]]):null
  };
  function move(side=null){
    const grip=side===null?transform():side?transform(1.76,1.25,0,true):transform(0,1.25,-1.76);
    if(hand)pointer.hand.set('index-finger-tip',grip);
    else pointer.gripSpace=grip;
  }
  const session={
    ...emitter(),visibilityState:'visible',inputSources:[pointer],
    requestReferenceSpace:async kind=>{
      result.spaces.push(kind);
      if(kind==='unbounded'&&unbounded)return raw;
      if(kind==='local-floor')return floor;
      if(kind==='viewer')return 'viewer';
      throw new Error('Reference space unavailable');
    },
    requestAnimationFrame(fn){callback=fn},
    updateRenderState(){},
    end:async()=>session.emit('end')
  };
  session.initiateRoomCapture=async()=>{result.asks++};
  if(live||probes)session.requestHitTestSource=({space,offsetRay})=>{
    if(offsetRay){
      // The test controls which world rays have arrived, including any
      // that finish after arming, resetting or ending the session.
      const {promise,resolve}=Promise.withResolvers();
      const probe={space,offsetRay,hits:[],cancels:0,cancel(){this.cancels++},ready(){resolve(this)}};
      result.probes.push(probe);
      return promise;
    }
    result.subscriptions.push(space);
    return Promise.resolve({space,cancel:()=>result.cancels++});
  };
  const gl={
    makeXRCompatible:async()=>{},getExtension:()=>null,bindFramebuffer(){},
    disable(){},depthMask(){},clearColor(){},clear(){},viewport(){}
  };
  const env={
    ...game,...lasers,
    performance:{now:()=>time},
    navigator:{xr:{requestSession:async(mode,options)=>{
      if(deny)throw Object.assign(new Error(),{name:'NotAllowedError'});
      assert.equal(mode,'immersive-ar');
      assert.deepEqual([...options.requiredFeatures],['local-floor']);
      assert.ok(!options.optionalFeatures.includes('bounded-floor'));
      for(const feature of ['plane-detection','mesh-detection','unbounded','hit-test','hand-tracking','depth-sensing'])
        assert.ok(options.optionalFeatures.includes(feature));
      assert.deepEqual([...options.depthSensing.usagePreference],['gpu-optimized','cpu-optimized']);
      assert.equal(options.depthSensing.dataFormatPreference[0],'float32');
      assert.equal(options.depthSensing.matchDepthView,true);
      return session;
    }}},
    document:{createElement:()=>({...emitter(),getContext:()=>gl})},
    XRRay:probes?class{constructor(origin,direction){this.origin=origin;this.direction=direction}}:undefined,
    XRWebGLLayer:class{getViewport(){return {x:0,y:0,width:900,height:900}}},
    makeRenderer:(context,xr)=>({
      beginFrame(frame,space,views,now,preview){
        assert.equal(xr,session);
        assert.equal(views.length,2);
        result.preview=preview;
        return depth;
      },
      draw(view,items,time,v){assert.equal(v.width,900);result.items=items;result.eyes.push(view.eye)},
      endFrame(){result.frames=(result.frames||0)+1},
      dispose(){result.disposed++}
    })
  };
  const enterRoom=vm.runInNewContext('"use strict";\n'+source+'\nenterRoom',env);
  const frame={
    detectedPlanes:new Set(),
    getPose(matrix,base){
      if(matrix===floor&&base===raw)return floorDelay-- > 0 ? null : {transform:offset};
      return base===ref?{transform:{matrix}}:null;
    },
    getJointPose:(matrix,base)=>base===ref?{transform:{matrix}}:null,
    getHitTestResults(handle){
      const hits=handle.offsetRay?handle.hits:[wall(handle.space[8]===-1).planeSpace];
      return hits.map(matrix=>({getPose:space=>space===ref?{transform:{matrix}}:null}));
    },
    getViewerPose:space=>space===ref?{transform:{matrix:head},views:[{eye:'left'},{eye:'right'}]}:null
  };
  function populate(){frame.detectedPlanes=new Set([wall(false),wall(true)])}
  if(mapped)populate();
  await enterRoom({
    status:s=>{result.status=s},sound:s=>result.sounds.push(s),finish:e=>result.finishes.push(e)
  });
  function tick(dt=100){
    time+=dt;
    const run=callback;
    callback=undefined;
    assert.ok(run,'Session should schedule an animation frame');
    run(time,frame);
    return result.items;
  }
  const press=(side=false,hold=false)=>{
    pointer.targetRaySpace.set(transform(0,1.25,0,side));
    session.emit('selectstart',{frame,inputSource:pointer});
    if(!hold)session.emit('selectend',{frame,inputSource:pointer});
    tick();
  };
  const look=p=>{head=transform(...p)};
  return {result,session,frame,ref,raw,move,press,tick,populate,pointer,look};
}

test('unbounded tracking aligns live ray hits to the floor without a room map',async()=>{
  const {tick,press,result,pointer,frame,session}=await headset({mapped:false,live:true,unbounded:true});
  Object.defineProperty(frame,'detectedPlanes',{get(){throw new Error('Optional feature unavailable')}});
  assert.deepEqual(result.spaces.sort(),['local-floor','unbounded']);
  const initial=tick();
  assert.match(initial.hud.title,/place button A/i);
  assert.match(initial.hud.title,/unbounded/i);
  assert.equal(result.offsets.length,1);
  assert.equal(result.offsets[0].position.y,-1.6);
  await Promise.resolve();
  assert.equal(tick().pads[0].state,'ghost');
  assert.equal(result.subscriptions.length,1);
  assert.equal(result.subscriptions[0],pointer.targetRaySpace);
  press();
  assert.match(tick(550).hud.detail,/different wall/i);
  press(); // repeat hit on the same live wall must not count
  assert.deepEqual(result.sounds,['A']);
  press(true);
  const items=tick(600);
  assert.equal(items.pads.length,2);
  assert.ok(items.pads.every(pad=>pad.center[1]===1.25));
  assert.equal(items.beams.length,5);
  assert.equal(items.armed,false);
  assert.equal(result.cancels,1);
  assert.equal(result.asks,0);
  await session.end();
  assert.equal(result.cancels,1);
});

test('without depth the preview can look for surfaces, then cancels the viewer hit test at A',async()=>{
  const {tick,press,move,result,look}=await headset({mapped:false,live:true,depth:'No depth'});
  tick();await Promise.resolve();
  press();tick(600);press(true);
  assert.match(tick().hud.detail,/No depth/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(result.subscriptions.at(-1),'viewer');
  assert.equal(result.cancels,1);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick(600).armed,true);
  assert.equal(result.cancels,2);
  assert.equal(result.asks,0);
});

test('late planes and visibility changes recover without opening a scan prompt',async()=>{
  const {tick,result,populate,session}=await headset({mapped:false});
  assert.deepEqual(result.spaces.sort(),['local-floor','unbounded']);
  assert.match(tick().hud.title,/local floor/i);
  assert.equal(result.offsets.length,0);
  for(let i=0;i<40;i++)tick();
  assert.equal(result.asks,0);
  session.visibilityState='hidden';
  session.emit('visibilitychange');
  for(let i=0;i<120;i++)tick();
  session.visibilityState='visible';
  session.emit('visibilitychange');
  populate();
  assert.equal(tick().pads[0].state,'ghost');
  assert.equal(result.asks,0);
  assert.deepEqual(result.finishes,[]);
  await session.end();
  assert.deepEqual(result.finishes,['']);
  assert.equal(result.disposed,1);
});

test('a horizontal surface before a live wall hit does not intercept placement',async()=>{
  const {tick,frame,press,result}=await headset({mapped:false,live:true,unbounded:true});
  const hits=frame.getHitTestResults;
  frame.getHitTestResults=handle=>[
    {getPose:()=>null},
    {getPose:()=>({transform:{matrix:transform(0,1.25,-1)}})},
    ...hits(handle)
  ];
  tick();
  await Promise.resolve();
  assert.equal(tick().pads[0].center[2],-1.84);
  press();
  assert.deepEqual(result.sounds,['A']);
});

function ceiling(height){
  return {
    orientation:'horizontal',semanticLabel:'ceiling',planeSpace:transform(0,height,0),
    polygon:[[-10,-10],[10,-10],[10,10],[-10,10]].map(([x,z])=>({x,y:0,z}))
  };
}

test('a late ceiling above the preview tips fits the lasers until A arms them',async()=>{
  const {tick,press,frame,look,move,result}=await headset({unbounded:true});
  Object.defineProperty(frame,'detectedMeshes',{get(){throw new Error('Meshes unavailable')}});
  tick();press();tick(600);press(true);
  const preview=tick();
  assert.equal(preview.beams[0].toNormal,null);
  assert.equal(result.preview.beams,preview.beams);
  assert.match(preview.hud.detail,/Live depth/);
  assert.ok(preview.beams[0].to[1]<7.5);
  const roof=ceiling(7.5);
  frame.detectedPlanes.add(roof);
  const fitted=tick(500);
  for(const i of [0,4]){
    assert.ok(Math.abs(fitted.beams[i].to[1]-7.5)<1e-5);
    assert.equal(fitted.beams[i].toNormal[1],-1);
  }
  assert.match(fitted.hud.detail,/9\/10 ends fitted/);
  roof.planeSpace=transform(0,9,0);
  assert.ok(Math.abs(tick(500).beams[0].to[1]-9)<1e-5);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick().armed,true);
  const frozen=structuredClone(fitted.beams);
  frame.detectedPlanes.add(ceiling(2.5));
  assert.deepEqual(structuredClone(tick(600).beams),frozen);
  assert.equal(result.preview,null);
  assert.equal(result.eyes.length,result.frames*2);
  assert.deepEqual(result.finishes,[]);
});

test('late structural meshes and their revisions refine the preview, ignoring furniture meshes',async()=>{
  const {tick,press,frame,move,look}=await headset();
  const mesh={
    semanticLabel:'global_mesh',meshSpace:transform(0,6.25,0),lastChangedTime:1,
    vertices:new Float32Array([-10,0,-10, 10,0,-10, 0,0,10]),
    indices:new Uint32Array([0,1,2])
  };
  frame.detectedMeshes=new Set([{...mesh,semanticLabel:'table',meshSpace:transform(0,2,0)}]);
  tick();press();tick(600);press(true);
  assert.equal(tick().beams[0].toNormal,null);
  frame.detectedMeshes.add(mesh);
  assert.ok(Math.abs(tick(500).beams[0].to[1]-6.25)<1e-5);
  mesh.meshSpace=transform(0,4.5,0);mesh.lastChangedTime++;
  assert.ok(Math.abs(tick(500).beams[0].to[1]-4.5)<1e-5);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick().armed,true);
  mesh.meshSpace=transform(0,3,0);mesh.lastChangedTime++;
  assert.ok(Math.abs(tick(500).beams[0].to[1]-4.5)<1e-5);
});

test('world rays fit only missing ends and release active and pending probes when armed',async()=>{
  const {tick,press,ref,look,move,result,session}=await headset({unbounded:true,probes:true});
  tick();await Promise.resolve();
  press();tick(600);press(true);
  const preview=tick(),probes=result.probes;
  const missing=preview.beams.flatMap(b=>[b.fromNormal,b.toNormal]).filter(n=>!n);
  assert.equal(probes.length,missing.length);
  for(const {space,offsetRay} of probes){
    assert.equal(space,ref);
    assert.equal(offsetRay.origin.w,1);
    assert.equal(offsetRay.direction.w,0);
  }
  const live=probes.find(p=>p.offsetRay.direction.y>.9);
  const delayed=probes.find(p=>p.offsetRay.direction.y===0);
  assert.ok(live&&delayed);
  for(const probe of probes)if(probe!==delayed)probe.ready();
  await Promise.resolve();
  const {origin:o,direction:d}=live.offsetRay;
  const t=(8-o.y)/d.y;
  live.hits=[transform(o.x+2,8,o.z)];
  assert.equal(tick().beams[0].toNormal,null);
  assert.equal(live.cancels,0);
  live.hits.push(transform(o.x+t*d.x,8,o.z+t*d.z));
  assert.ok(Math.abs(tick().beams[0].to[1]-8)<1e-5);
  assert.equal(live.cancels,1);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick(600).armed,true);
  for(const probe of probes)assert.equal(probe.cancels,probe===delayed?0:1);
  delayed.ready();await Promise.resolve();
  await session.end();
  assert.ok(probes.every(p=>p.cancels===1));
  assert.equal(result.cancels,1); // Original button placement ray.
});

for(const event of ['reset','end'])test('preview '+event+' cancels unresolved world rays exactly once',async()=>{
  const {tick,press,raw,session,result}=await headset({unbounded:true,probes:true});
  tick();await Promise.resolve();
  press();tick(600);press(true);
  const [first,...pending]=result.probes;
  assert.ok(first&&pending.length);
  first.ready();await Promise.resolve();
  if(event==='reset')raw.emit('reset');
  else await session.end();
  assert.equal(first.cancels,1);
  for(const p of pending)p.ready();
  await Promise.resolve();
  assert.ok(result.probes.every(p=>p.cancels===1));
  if(event==='reset')assert.match(tick().hud.title,/place button A/i);
});

test('either thumbstick changes one laser per flick in preview, then locks during play and retry',async()=>{
  const {tick,press,move,look,session,pointer}=await headset();
  const right=[0,0,0,0],left=[0,0,0,0],pulses=[];
  function pad(axes){return {axes,hapticActuators:[{pulse:()=>pulses.push(axes)}]}}
  pointer.gamepad=pad(right);
  const other={...pointer,handedness:'left',gamepad:pad(left)};
  session.inputSources.push(other);
  tick();press();tick(600);
  right[3]=-1;
  press(true);
  assert.equal(tick(600).hud.lasers,5); // stick held before placement
  right[3]=0;tick();
  right[1]=1;right[2]=1;right[3]=-.74;
  assert.equal(tick().hud.lasers,5); // touchpad and mostly sideways tilt
  right[2]=0;right[3]=-.98;
  const six=tick();
  assert.equal(six.beams.length,6);
  assert.match(six.hud.detail,/\/12 ends fitted/);
  assert.equal(tick(1500).hud.lasers,6);
  right[3]=-.45;tick();right[3]=-1;
  assert.equal(tick().hud.lasers,6);
  right[3]=0;tick();
  left[3]=1;
  assert.equal(tick().hud.lasers,5);
  assert.deepEqual(pulses,[right,left]);
  left[3]=0;tick();
  look([0,1.6,-1.4]);move(false);
  const armed=tick(600);
  assert.equal(armed.armed,true);
  assert.equal(armed.hud.lasers,undefined);
  right[3]=-1;
  assert.equal(tick().beams.length,5);
  right[3]=0;
  const {from,to}=armed.beams[2];
  look(from.map((x,i)=>(x+to[i])/2));
  assert.equal(tick().hud.accent,'hit');
  left[3]=1;
  assert.equal(tick().beams.length,5);
  assert.equal(tick().hud.lasers,undefined);
});

test('laser count spans 0 to 10, survives replay and can be adjusted again after finishing',async()=>{
  const {tick,press,move,look,pointer}=await headset();
  const axes=[0,0];
  pointer.gamepad={axes};
  const flick=y=>{axes[1]=0;tick();axes[1]=y;return tick()};
  tick();press();tick(600);press(true);tick();
  for(let n=6;n<=10;n++)assert.equal(flick(-1).beams.length,n);
  assert.match(flick(-1).hud.detail,/\/20 ends fitted/);
  for(let n=9;n>=0;n--)assert.equal(flick(1).beams.length,n);
  assert.match(flick(1).hud.detail,/buttons only/i);
  axes[1]=0;
  for(let i=0;i<6;i++){
    move(Boolean(i%2));
    look([0,1.6,0]);
    const items=tick(500);
    assert.equal(items.hud.progress,i+1);
    assert.equal(items.beams.length,0);
    assert.equal(items.armed,false);
  }
  move();tick(1000);
  const preview=flick(-1);
  assert.equal(preview.hud.lasers,1);
  assert.equal(preview.hud.progress,0);
  assert.equal(preview.pads.length,2);
  assert.equal(preview.beams.length,1);
  assert.match(preview.hud.detail,/\/2 ends fitted/);
  move(false);look([0,1.6,-1.4]);
  assert.equal(tick(500).armed,true);
});

test('removing and restoring a beam releases its outstanding hit tests without losing the others',async()=>{
  const {tick,press,pointer,result,session}=await headset({mapped:false,live:true,probes:true});
  const axes=[0,0,0,0];
  pointer.gamepad={axes};
  tick();await Promise.resolve();press();tick(600);press(true);tick();
  const initial=result.probes.slice();
  assert.equal(initial.length,result.preview.rays.filter(ray=>!Number.isFinite(ray.limit)).length);
  axes[3]=-1;tick();
  const added=result.probes.slice(initial.length);
  assert.ok(added.length);
  axes[3]=0;tick();axes[3]=1;tick();
  axes[3]=0;tick();axes[3]=-1;tick();
  assert.equal(result.probes.length,initial.length+added.length*2);
  for(const p of result.probes)p.ready();
  await Promise.resolve();tick();
  for(const p of result.probes)assert.equal(p.cancels,added.includes(p)?1:0);
  await session.end();
  assert.ok(result.probes.every(p=>p.cancels===1));
});

for(const hand of [false,true])test('saved room, placement, full relay and replay using '+(hand?'finger tips':'controller grips'),async()=>{
  const {tick,move,press,result,session,ref,look}=await headset({hand});
  assert.equal(tick().pads[0].state,'ghost');
  assert.deepEqual(result.eyes,['left','right']);
  press();
  assert.match(tick(550).hud.detail,/different wall/i);
  press(); // cannot place B on the same scanned surface
  assert.deepEqual(result.sounds,['A']);
  press(true);
  let items=tick(600);
  assert.equal(result.asks,0);
  assert.deepEqual(result.sounds,['A','B']);
  assert.equal(items.pads.length,2);
  assert.equal(items.pads[0].state,'active');
  assert.equal(items.pads[1].state,'idle');
  move(true);
  assert.equal(tick().hud.progress,0);
  for(let i=0;i<6;i++){
    // Place the player at the button, not standing in the center tripwire.
    look(i%2?[1.4,1.6,0]:[0,1.6,-1.4]);
    move(Boolean(i%2));
    items=tick(450);
    assert.equal(items.hud.progress,i+1);
    assert.equal(tick(50).hud.progress,i+1);
  }
  assert.match(items.hud.title,/finished/i);
  assert.equal(items.armed,false);
  assert.equal(items.beams.length,0);
  assert.match(items.hud.detail,/0 alarms/i);
  assert.ok(items.pads.every(p=>p.state==='success'));
  assert.equal(result.sounds.at(-1),'win');
  move();
  tick(1000);
  move(false);
  assert.equal(tick().hud.progress,1);
  ref.emit('reset');
  assert.match(tick().hud.title,/place button A/i);
  assert.equal(result.sounds.at(-1),'reset');
  await session.end();
  assert.equal(result.disposed,1);
  assert.deepEqual(result.finishes,['']);
});

test('unbounded placement waits for the floor, then keeps A when only B is in view',async()=>{
  const {tick,press,frame,result,move,look,raw}=await headset({unbounded:true,floorDelay:2,hand:true});
  tick();tick();
  assert.equal(result.offsets.length,0);
  assert.match(tick().hud.title,/unbounded/i);
  press();
  frame.detectedPlanes=new Set([wall(true)]);
  for(let i=0;i<35;i++)tick();
  assert.match(result.items.hud.title,/place button B/i);
  press(true);
  const preview=tick(600);
  assert.deepEqual(result.sounds,['A','B']);
  assert.equal(preview.beams.length,5);
  assert.deepEqual(preview.pads[0].center,[0,1.25,-1.84]);
  assert.deepEqual(preview.pads[1].center,[1.84,1.25,0]);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick().armed,true);
  assert.equal(result.offsets.length,1);
  raw.emit('reset');
  assert.match(tick().hud.title,/place button A.*unbounded/i);
  assert.equal(result.offsets.length,2);
  assert.equal(result.sounds.at(-1),'reset');
});

test('missing floor alignment switches to local floor and transfers reset handling',async()=>{
  const {tick,result,press,raw,ref}=await headset({unbounded:true,floorDelay:Infinity});
  tick();
  assert.equal(tick(1499),undefined);
  const fallback=tick(1);
  assert.deepEqual(result.finishes,[]);
  assert.match(fallback.hud.title,/place button A.*local floor/i);
  assert.equal(result.offsets.length,0);
  press();
  raw.emit('reset');
  assert.match(tick().hud.title,/place button B/i);
  assert.deepEqual(result.sounds,['A']);
  ref.emit('reset');
  assert.match(tick().hud.title,/place button A/i);
  assert.deepEqual(result.sounds,['A','reset']);
});

test('walking around moving furniture and losing wall planes leaves the active round intact',async()=>{
  const {tick,press,frame,result,move,look,session}=await headset({unbounded:true});
  // This seat occupies the side normally favored by the first diagonal.
  const furniture={
    semanticLabel:'couch',orientation:'horizontal',planeSpace:transform(0,.6,-.8),
    polygon:[[-.35,-.3],[.35,-.3],[.35,.3],[-.35,.3]].map(([x,z])=>({x,y:0,z}))
  };
  frame.detectedPlanes.add(furniture);
  tick(); press(); tick(600); press(true);
  const preview=tick(600);
  assert.equal(preview.pads[0].center[2],-1.84);
  assert.ok(preview.beams[1].from[1]>preview.beams[1].to[1]);
  const originalBeams=structuredClone(preview.beams);
  look([0,1.6,-1.4]);move(false);
  assert.equal(tick().armed,true);
  frame.detectedPlanes=new Set([furniture]);
  move();
  for(let i=0;i<40;i++){
    furniture.planeSpace[12]=i*.05;
    look([-i*.08,1.6,-1.4]);
    const items=tick();
    assert.equal(items.hud.progress,1);
    assert.equal(items.armed,true);
    assert.deepEqual(items.pads.map(p=>p.center),preview.pads.map(p=>p.center));
    assert.deepEqual(structuredClone(items.beams),originalBeams);
  }
  session.visibilityState='hidden';
  session.emit('visibilitychange');
  frame.detectedPlanes.clear();
  look([1.4,1.6,0]);
  tick(3000);
  session.visibilityState='visible';
  session.emit('visibilitychange');
  assert.equal(tick().hud.progress,1);
  tick(600);move(true);
  assert.equal(tick().hud.progress,2);
  assert.deepEqual(result.sounds,['A','B','A','B']);
  assert.deepEqual(result.finishes,[]);
});

test('lost viewer tracking suspends play and long hold clears placements',async()=>{
  const {tick,press,frame,result,move,look}=await headset();
  tick(); press(); tick(600); press(true); tick(600);
  const getViewerPose=frame.getViewerPose;
  frame.getViewerPose=()=>null;
  look([0,1.6,-1.4]);move(false);
  for(let i=0;i<35;i++)tick();
  assert.deepEqual(result.sounds,['A','B']);
  frame.getViewerPose=getViewerPose;
  assert.equal(tick().pads.length,2);
  assert.equal(result.items.hud.progress,0);
  move();
  press(true,true);
  assert.match(tick(700).hud.title,/holding/i);
  assert.match(tick(1200).hud.title,/place button A/i);
  assert.equal(result.sounds.at(-1),'reset');
});

test('without live hits or maps, wall guidance stays in XR and accepts late planes',async()=>{
  const {tick,result,populate,press}=await headset({mapped:false});
  for(let i=0;i<180&&!result.finishes.length;i++)tick();
  assert.equal(result.asks,0);
  assert.deepEqual(result.finishes,[]);
  assert.match(result.items.hud.detail,/wall|spatial|space setup/i);
  assert.equal(result.disposed,0);
  populate();
  assert.equal(tick().pads[0].state,'ghost');
  press();tick(600);press(true);
  assert.equal(tick().beams.length,5);
});

test('permission denial gives a useful error without allocating a renderer',async()=>{
  const {result}=await headset({deny:true});
  assert.match(result.finishes[0],/spatial data|permission/i);
  assert.equal(result.disposed,0);
});

test('crossing a beam trips the alarm before a tap, then requires returning to the previous button',async()=>{
  const {tick,press,move,look,result}=await headset();
  tick(); press(); tick(600); press(true);
  const preview=tick(600);
  assert.equal(preview.beams.length,5);
  assert.equal(preview.armed,false);
  const centerBeam=preview.beams[2];
  const mid=game.step(centerBeam.from,game.sub(centerBeam.to,centerBeam.from),.5);
  // Approach the level beam perpendicularly. Cross its full width between
  // two frames so that checking only the final headset position would miss.
  const dir=game.unit(game.sub(centerBeam.to,centerBeam.from));
  const normal=[-dir[2],0,dir[0]];
  const approach=game.step(mid,normal,-.18),beyond=game.step(mid,normal,.18);
  look(mid);
  assert.equal(tick().hud.progress,0);
  look(approach);
  move(false);
  assert.equal(tick().armed,true);
  move();
  assert.equal(tick(15).armed,true);
  look(beyond);move(true);
  let items=tick(15);
  assert.equal(items.hud.progress,1);
  assert.equal(items.armed,false);
  assert.ok(items.beams[2].heat>0);
  assert.equal(items.hud.accent,'hit');
  assert.equal(items.pads[0].state,'active');
  assert.equal(result.sounds.at(-1),'alarm');
  // Staying in contact and pressing B while disarmed cannot score or retrigger.
  look(mid);
  for(let i=0;i<10;i++)assert.equal(tick().hud.progress,1);
  assert.equal(result.sounds.filter(note=>note==='alarm').length,1);
  look([0,1.6,-1.4]);move(false);
  items=tick();
  assert.equal(items.armed,true);
  assert.equal(items.hud.progress,1);
  assert.equal(items.pads[1].state,'active');
  look([1.4,1.6,0]);move(true);
  assert.equal(tick(350).hud.progress,2);
  // Now the return trip starts at B. An alarm must return us to B, not A.
  look(mid);move(false);
  items=tick(100);
  assert.equal(items.hud.progress,2);
  assert.equal(items.armed,false);
  assert.equal(items.pads[1].state,'active');
  look([1.4,1.6,0]);move(true);
  assert.equal(tick(800).hud.progress,2);
  for(const side of [false,true,false,true]){look(side?[1.4,1.6,0]:[0,1.6,-1.4]);move(side);items=tick(400)}
  assert.match(items.hud.title,/finished/i);
  assert.match(items.hud.detail,/2 alarms/i);
  assert.equal(items.beams.length,0);
  move(false);
  assert.equal(tick(1000).hud.progress,1);
  for(const side of [true,false,true,false,true]){look(side?[1.4,1.6,0]:[0,1.6,-1.4]);move(side);items=tick(400)}
  assert.match(items.hud.detail,/0 alarms/i);
});

for(const hand of [false,true])test('alarm checks the '+(hand?'tracked palm':'controller')+' independently of the head',async()=>{
  const {tick,press,move,pointer,result,look}=await headset({hand});
  tick();press();tick(600);press(true);tick(600);
  move(false);
  const {beams}=tick();
  look([0,1.6,-1.4]);
  const wire=beams[2];
  const p=game.step(wire.from,game.sub(wire.to,wire.from),.5);
  if(hand)pointer.hand.set('middle-finger-metacarpal',transform(...p));
  else pointer.gripSpace=transform(p[0],p[1],p[2]+.045);
  const hit=tick(100);
  assert.equal(hit.armed,false);
  assert.equal(hit.hud.progress,1);
  assert.equal(result.sounds.at(-1),'alarm');
});
