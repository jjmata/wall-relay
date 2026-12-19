// Headless integration of the production Quest event loop. The browser, XR
// device and final draw calls are doubles. All game and pose math runs as-is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as game from '../src/game.js';

const source=readFileSync(new URL('../src/quest.js',import.meta.url),'utf8')
  .replace(/^import .* from '\.\/(?:game|renderer)\.js';$/gm,'')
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

async function headset({scan=true,capture=true,hand=false,deny=false}={}){
  let time=0, callback;
  const result={asks:0,finishes:[],disposed:0,sounds:[],eyes:[]};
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
    requestReferenceSpace:async kind=>{assert.equal(kind,'local-floor');return ref},
    requestAnimationFrame(fn){callback=fn},
    updateRenderState(){},
    end:async()=>session.emit('end')
  };
  if(capture)session.initiateRoomCapture=async()=>{result.asks++};
  const gl={
    makeXRCompatible:async()=>{},getExtension:()=>null,bindFramebuffer(){},
    disable(){},depthMask(){},clearColor(){},clear(){},viewport(){}
  };
  const env={
    ...game,
    performance:{now:()=>time},
    navigator:{xr:{requestSession:async(mode,options)=>{
      if(deny)throw Object.assign(new Error(),{name:'NotAllowedError'});
      assert.equal(mode,'immersive-ar');
      assert.ok(options.requiredFeatures.includes('plane-detection'));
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
    getViewerPose:()=>({transform:{matrix:transform(0,1.6,0)},views:[{eye:'left'},{eye:'right'}]})
  };
  function populate(){frame.detectedPlanes=new Set([wall(false),wall(true)])}
  if(scan)populate();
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
    pointer.targetRaySpace=transform(0,1.25,0,side);
    session.emit('selectstart',{frame,inputSource:pointer});
    if(!hold)session.emit('selectend',{frame,inputSource:pointer});
    tick();
  };
  return {result,session,frame,ref,move,press,tick,populate};
}

test('empty scan requests capture only once, waits for visibility and resumes with the new planes',async()=>{
  const {tick,result,populate,session}=await headset({scan:false});
  for(let i=0;i<28;i++)tick();
  assert.equal(result.asks,0);
  for(let i=0;i<6;i++)tick();
  assert.equal(result.asks,1);
  await Promise.resolve();
  session.visibilityState='hidden';
  session.emit('visibilitychange');
  for(let i=0;i<120;i++)tick();
  session.visibilityState='visible';
  session.emit('visibilitychange');
  for(let i=0;i<15;i++)tick();
  assert.equal(result.asks,1);
  populate();
  assert.match(tick().hud.title,/place button A/i);
  assert.deepEqual(result.finishes,[]);
  await session.end();
  assert.deepEqual(result.finishes,['']);
  assert.equal(result.disposed,1);
});

for(const hand of [false,true])test('saved room, placement, full relay and replay using '+(hand?'finger tips':'controller grips'),async()=>{
  const {tick,move,press,result,session,ref}=await headset({hand});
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
    move(Boolean(i%2));
    items=tick(450);
    assert.equal(items.hud.progress,i+1);
    assert.equal(tick(50).hud.progress,i+1);
  }
  assert.match(items.hud.title,/complete/i);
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

test('missing capture API exits with Space Setup instructions',async()=>{
  const {tick,result}=await headset({scan:false,capture:false});
  for(let i=0;i<40&&!result.finishes.length;i++)tick();
  assert.equal(result.asks,0);
  assert.match(result.finishes[0],/Space Setup/);
  assert.equal(result.disposed,1);
});

test('permission denial gives a useful error without allocating a renderer',async()=>{
  const {result}=await headset({deny:true});
  assert.match(result.finishes[0],/permission/i);
  assert.equal(result.disposed,0);
});
