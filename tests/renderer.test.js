import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { point } from '../src/game.js';
import { beamPath, lensDepth, maxLasers } from '../src/lasers.js';
import { depthGLSL } from '../src/depth.js';

// Exercise the geometry that goes into WebGL without requiring a headset.
const source=readFileSync(new URL('../src/renderer.js',import.meta.url),'utf8');
const {emitterPose,beamMesh,identity,paintHud}=vm.runInNewContext(
  source.replace(/^import .*;$/gm,'').replace('export function makeRenderer','function makeRenderer')+
  '\n({emitterPose,beamMesh,identity,paintHud})',{beamPath,lensDepth,depthGLSL,maxLasers});
const eye=new Float32Array(identity);
eye.set([1,1.6,3],12);
const beam={from:[0,0,0],fromNormal:[0,1,0],to:[8,6,0],toNormal:[-1,0,0]};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' differs from '+b);
function centre(mesh,left,right){
  return [0,1,2].map(i=>(mesh[left*7+i]+mesh[right*7+i])/2);
}

test('the preview thumbstick meter shows zero through ten lasers and gives way to six taps',()=>{
  const words=[],fills=[];
  const ctx={clearRect(){},beginPath(){},roundRect(){},stroke(){},
    fillText(s){words.push(s)},fill(){fills.push(this.fillStyle)}};
  for(const lasers of [0,1,5,10,undefined]){
    words.length=fills.length=0;
    paintHud(ctx,{title:'Wall Relay',detail:'',accent:'A',lasers,progress:1});
    if(lasers===undefined){
      assert.equal(fills.length,7);
      assert.equal(words.length,2);
    }else{
      assert.equal(fills.length,11);
      assert.equal(fills.filter(color=>color==='#ff6946').length,lasers);
      assert.ok(words.at(-1).endsWith(lasers+' laser'+(lasers===1?'':'s')));
    }
  }
});

test('oblique laser runs lens to lens with both fittings flush against their surfaces',()=>{
  const mesh=beamMesh([beam],eye);
  assert.equal(mesh.length,6*7);
  for(const [contact,normal,end] of [
    [beam.from,beam.fromNormal,centre(mesh,0,4)],
    [beam.to,beam.toNormal,centre(mesh,1,2)]
  ]){
    const pose=new Float32Array(identity);
    assert.ok(emitterPose(pose,contact,normal));
    const lens=point(pose,[0,0,lensDepth]);
    for(let i=0;i<3;i++){
      close(pose[12+i],contact[i]);
      close(pose[8+i],normal[i]);
      close(lens[i],end[i]);
    }
  }
  for(let i=6;i<mesh.length;i+=7)assert.equal(mesh[i],1);
});

test('open ends have no hardware and fade only at the tips',()=>{
  assert.equal(emitterPose(new Float32Array(identity),beam.from,null),false);
  for(const left of [true,false])for(const right of [true,false]){
    const mesh=beamMesh([{...beam,fromNormal:left?beam.fromNormal:null,
      toNormal:right?beam.toNormal:null}],eye);
    const n=mesh.length/7;
    assert.equal(mesh[6],Number(left));
    assert.equal(mesh[(n-5)*7+6],Number(right));
    const start=left?0:6,end=right?n:n-6;
    assert.equal(end-start,6);
    for(let i=start;i<end;i++)assert.equal(mesh[i*7+6],1);
    if(!left)close(mesh[start*7+4],1.5);
    if(!right)close(mesh[(n-5)*7+4]-mesh[(end-5)*7+4],1.5);
  }
});
