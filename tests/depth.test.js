import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDepth} from '../src/depth.js';

const views=[{eye:'left'},{eye:'right'}];
const info={width:4,height:3,rawValueToMeters:1};

function context(){
  const values={},bindings=[],deleted=[],uploads=[];
  let unit=0;
  const gl={
    TEXTURE0:0,TEXTURE1:1,TEXTURE2:2,TEXTURE_2D:'2D',TEXTURE_2D_ARRAY:'array',
    RG8:'RG8',R32F:'R32F',createTexture:()=>({}),createSampler:()=>({}),
    activeTexture(n){unit=n},
    bindTexture(target,texture){bindings.push({unit,target,texture})},
    texStorage2D(){},texStorage3D(){},samplerParameteri(){},bindSampler(){},pixelStorei(){},
    texImage2D(...args){uploads.push({format:args[2],pixels:args.at(-1)})},
    getUniformLocation:(_,name)=>name,uniform1i:(k,v)=>values[k]=v,
    uniform1f:(k,v)=>values[k]=v,uniform2f:(k,x,y)=>values[k]=[x,y],
    uniformMatrix4fv:(k,_,v)=>values[k]=v,
    deleteTexture:t=>deleted.push(t),deleteSampler(){}
  };
  return {gl,values,bindings,deleted,uploads};
}

test('a native Quest array is rebound for every view, then released even if the frame drops',t=>{
  const {gl,values,bindings,deleted}=context(),texture={},program={};
  let calls=0,missing=false;
  globalThis.XRWebGLBinding=class{
    getDepthInformation(view){
      calls++;
      assert.equal(view.eye,'left');
      return missing?null:{...info,texture,textureType:'texture-array',depthNear:.1,imageIndex:0};
    }
  };
  t.after(()=>delete globalThis.XRWebGLBinding);
  const d=makeDepth(gl,{depthUsage:'gpu-optimized',depthDataFormat:'float32'});
  for(let i=0;i<2;i++){
    assert.equal(d.begin({},views),true);
    for(const [layer,view] of views.entries()){
      d.bind(program,view);
      assert.equal(values.depthLayer,layer);
      assert.equal(values.depthArray,2);
      assert.equal(values.depth2D,1);
      assert.equal(values.depthNear,.1);
      assert.deepEqual(bindings.at(-1),{unit:2,target:'array',texture});
    }
    d.end();
    assert.equal(bindings.at(-1).texture,null);
  }
  assert.equal(calls,2);
  assert.equal(bindings.filter(b=>b.texture===texture).length,4);
  missing=true;
  assert.equal(d.begin({},views),false);
  d.bind(program,views[0]);
  assert.equal(values.depthMode,0);
  assert.notEqual(bindings.at(-1).texture,texture);
  d.dispose();
  assert.ok(!deleted.includes(texture));
});

test('linear GPU images honor each eye’s own texture and depth transform',t=>{
  const {gl,values,bindings}=context();
  const images=views.map(()=>({...info,texture:{},textureType:'texture',normDepthBufferFromNormView:{matrix:[]}}));
  globalThis.XRWebGLBinding=class{getDepthInformation(view){return images[views.indexOf(view)]}};
  t.after(()=>delete globalThis.XRWebGLBinding);
  const d=makeDepth(gl,{depthUsage:'gpu-optimized',depthDataFormat:'luminance-alpha'});
  assert.ok(d.begin({},views));
  for(const [i,view] of views.entries()){
    d.bind({},view);
    assert.equal(values.depthMode,2);
    assert.equal(values.depthLayer,-1);
    assert.equal(values.depthNear,0);
    assert.equal(values.depthTransform,images[i].normDepthBufferFromNormView.matrix);
    assert.equal(bindings.at(-2).texture,images[i].texture);
  }
  d.dispose();
});

for(const format of ['float32','luminance-alpha'])test(format+' CPU depth requires current samples for both eyes',()=>{
  const {gl,uploads,values}=context(),packed=format==='luminance-alpha';
  const d=makeDepth(gl,{depthUsage:'cpu-optimized',depthDataFormat:format});
  const sample={...info,rawValueToMeters:.001,data:new ArrayBuffer(12*(packed?2:4))};
  assert.ok(d.begin({getDepthInformation:()=>sample},views));
  assert.equal(uploads.length,2);
  assert.equal(uploads[0].format,packed?'RG8':'R32F');
  assert.equal(uploads[1].pixels.buffer,sample.data);
  d.bind({},views[1]);
  assert.equal(values.depthMode,packed?3:1);
  assert.equal(values.depthScale,.001);
  assert.equal(values.depthLayer,-1);
  d.end();
  for(const bad of [()=>null,()=>{throw Error('lost')},()=>({...sample,data:new ArrayBuffer(2)})]){
    assert.equal(d.begin({getDepthInformation:v=>v===views[0]?sample:bad()},views),false);
    d.bind({},views[0]);
    assert.equal(values.depthMode,0);
  }
  d.dispose();
});

test('a session without depth permission can still draw normally',()=>{
  const {gl,values}=context();
  const d=makeDepth(gl,{get depthUsage(){throw Error('Unavailable')}});
  assert.equal(d.begin({},views),false);
  d.bind({},views[1]);
  assert.equal(values.depthMode,0);
  d.dispose();
});
