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

async function headset({mapped=true,live=false,bounded=false,hand=false,deny=false}={}){
  let time=0, callback, head=transform(0,1.6,0);
  const result={asks:0,subscriptions:[],cancels:0,spaces:[],finishes:[],disposed:0,sounds:[],eyes:[]};
  const ref=emitter();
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
      if(!bounded&&kind==='bounded-floor')throw new Error('No tracked boundary');
      return ref;
    },
    requestAnimationFrame(fn){callback=fn},
    updateRenderState(){},
    end:async()=>session.emit('end')
  };
  session.initiateRoomCapture=async()=>{result.asks++};
  if(live)session.requestHitTestSource=async({space})=>{
    result.subscriptions.push(space);
    return {space,cancel:()=>result.cancels++};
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
      for(const feature of ['plane-detection','bounded-floor','hit-test','hand-tracking'])
        assert.ok(options.optionalFeatures.includes(feature));
      return session;
    }}},
    document:{createElement:()=>({...emitter(),getContext:()=>gl})},
    XRWebGLLayer:class{getViewport(){return {x:0,y:0,width:900,height:900}}},
    makeRenderer:()=>({
      draw(view,items){result.items=items;result.eyes.push(view.eye)},
      dispose(){result.disposed++}
    })
  };
  const enterRoom=vm.runInNewContext(source+'\nenterRoom',env);
  const frame={
    detectedPlanes:new Set(),
    getPose:matrix=>({transform:{matrix}}),
    getJointPose:matrix=>({transform:{matrix}}),
    getHitTestResults:handle=>[{
      getPose:space=>space===ref?{transform:{matrix:wall(handle.space[8]===-1).planeSpace}}:null
    }],
    getViewerPose:()=>({transform:{matrix:head},views:[{eye:'left'},{eye:'right'}]})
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
  return {result,session,frame,ref,move,press,tick,populate,pointer,look};
}

test('starts in room scale and places both buttons with live rays and no mapped planes',async()=>{
  const {tick,press,result,pointer,frame,session}=await headset({mapped:false,live:true,bounded:true});
  Object.defineProperty(frame,'detectedPlanes',{get(){throw new Error('Optional feature unavailable')}});
  assert.deepEqual(result.spaces,['bounded-floor']);
  assert.match(tick().hud.title,/place button A/i);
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
  assert.equal(items.beams.length,5);
  assert.equal(items.armed,false);
  assert.equal(result.cancels,1);
  assert.equal(result.asks,0);
  await session.end();
  assert.equal(result.cancels,1);
});

test('late planes and visibility changes recover without opening a scan prompt',async()=>{
  const {tick,result,populate,session}=await headset({mapped:false});
  assert.deepEqual(result.spaces,['bounded-floor','local-floor']);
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

test('long hold clears placements and temporary tracking loss suspends play',async()=>{
  const {tick,press,frame,result}=await headset();
  tick(); press(); tick(600); press(true); tick(600);
  const previous=frame.detectedPlanes;
  frame.detectedPlanes=new Set();
  assert.match(tick().hud.title,/rechecking/i);
  frame.detectedPlanes=previous;
  assert.equal(tick().pads.length,2);
  press(true,true);
  assert.match(tick(700).hud.title,/holding/i);
  assert.match(tick(1200).hud.title,/place button A/i);
  assert.equal(result.sounds.at(-1),'reset');
});

test('without live hits or maps, wall guidance appears instead of forcing a scan',async()=>{
  const {tick,result}=await headset({mapped:false});
  for(let i=0;i<180&&!result.finishes.length;i++)tick();
  assert.equal(result.asks,0);
  assert.match(result.finishes[0],/Space Setup/);
  assert.equal(result.disposed,1);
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
