import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCourse,fitCourse,fitPatch,fitSight} from '../src/lasers.js';
import {applyProbes} from '../src/fitter.js';
import {step,norm,sub} from '../src/game.js';

const hall=()=>buildCourse([
  {center:[-6,1.25,0],normal:[1,0,0]},
  {center:[ 6,1.25,0],normal:[-1,0,0]}
],[],1.65);
const count=course=>course.rays.filter(r=>Number.isFinite(r.limit)).length;

// Encode a row of ideal contact observations as the preview shader would.
function patch(pixels,row,t,n,limit=Infinity){
  for(let x=0;x<192&&limit>0;x++){
    const shift=t-(.12+x*(.035+x*.00065));
    if(Math.abs(shift)>=.245)continue;
    const rgba=[...n.map(k=>.5+.5*k),.5+2*shift].map(k=>Math.round(k*255));
    pixels.set(rgba,(row*192+x)*4);
    limit--;
  }
}

test('depth fills the six open sockets in an unmapped hall after three stable observations',()=>{
  const course=hall(),pixels=new Uint8Array(192*10*4);
  assert.equal(count(course),4);
  const expected=[];
  course.rays.forEach(({dir,origin,limit},row)=>{
    if(Number.isFinite(limit))return;
    const roof=(9-origin[1])/dir[1],wall=8/Math.abs(dir[2]);
    const t=roof>0&&roof<wall?roof:wall;
    patch(pixels,row,t,t===roof?[0,-1,0]:[0,0,-Math.sign(dir[2])]);
    expected.push([row,t]);
  });
  applyProbes(course,pixels,0);
  applyProbes(course,pixels,150);
  assert.equal(count(course),4);
  applyProbes(course,pixels,300);
  assert.equal(count(course),10);
  fitCourse(course,[]);
  for(const [row,t] of expected){
    const {origin,dir,beam,key}=course.rays[row];
    assert.ok(norm(sub(step(origin,dir,t),beam[key]))<.002);
    assert.ok(beam[key+'Normal']);
    assert.equal(beam.path.start,beam.path.a);
    assert.equal(beam.path.end,beam.path.b);
  }
  fitCourse(course,[{center:[0,12,0],normal:[0,-1,0]}]);
  assert.equal(course.beams[0].to[1],12);
});

test('isolated samples, unstable depths, stale hits and back faces cannot add sockets',()=>{
  const course=hall(),pixels=new Uint8Array(192*10*4);
  const ray=course.rays[1],normal=[0,-1,0];
  patch(pixels,1,5,normal,1);
  for(const now of [0,150,300])applyProbes(course,pixels,now);
  for(const now of [400,550,700])assert.equal(fitPatch(ray,4,[0,1,0],now),false);
  for(const [now,t] of [[800,4],[950,5],[1100,4],[1250,4],[3000,4],[3001,4]])
    assert.equal(fitPatch(ray,t,normal,now),false);
  assert.equal(count(course),4);
});

test('viewer hits without a depth texture stay local and reject low furniture',()=>{
  const course=hall(),ray=course.rays[1],p=step(ray.origin,ray.dir,7);
  const viewer=[1,0,0,0, 0,0,1,0, 0,-1,0,0, p[0],1.6,p[2],1];
  const roof=[1,0,0,0, 0,1,0,0, 0,0,1,0, ...p,1];
  for(const now of [0,150,300]){
    const low=roof.slice();low[13]=1.9;
    fitSight(course,low,viewer,now);
    const distant=roof.slice();distant[12]+=4;
    fitSight(course,distant,viewer,now);
  }
  assert.equal(count(course),4);
  for(const now of [450,600,750])fitSight(course,roof,viewer,now);
  assert.equal(count(course),5);
  assert.ok(Math.abs(ray.limit-7)<1e-5);
  assert.equal(ray.beam.toNormal[1],-1);
  assert.equal(course.beams[4].toNormal,null);
});
