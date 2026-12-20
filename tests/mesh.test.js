import test from 'node:test';
import assert from 'node:assert/strict';
import {meshHit} from '../src/mesh.js';

// A 4 x 4 metre patch in the mesh's local XY plane.
function patch(x,y,z){
  return {
    m:new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]),
    vertices:new Float32Array([-2,-2,0, 2,-2,0, 2,2,0, -2,2,0]),
    indices:new Uint32Array([0,1,2, 0,2,3])
  };
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);
function check(hit,distance,expected){
  assert.ok(hit);
  close(hit.t,distance);
  expected.forEach((v,i)=>close(hit.normal[i],v));
}

test('translated distant surface hits both triangles and the shared edge regardless of winding',()=>{
  const wall=patch(16,2,12);
  for(const x of [15,16,17]){
    check(meshHit([wall],[x,2,1],[0,0,1]),11,[0,0,-1]);
    wall.indices.reverse();
    check(meshHit([wall],[x,2,1],[0,0,1]),11,[0,0,-1]);
    check(meshHit([wall],[x,2,15],[0,0,-1]),3,[0,0,1]);
  }
  assert.equal(meshHit([wall],[13,2,1],[0,0,1]),null);
});

test('oblique ray on a rotated ceiling returns floor-space distance and normal',()=>{
  const roof=patch(4,9,6);
  roof.m.set([1,0,0,0, 0,0,-1,0, 0,1,0,0]);
  check(meshHit([roof],[4,1,0],[0,.8,.6]),10,[0,-1,0]);
  const slope=patch(6,4,-5);
  slope.m.set([.8,0,-.6,0, 0,1,0,0, .6,0,.8,0]);
  check(meshHit([slope],[1,4,-5],[1,0,0]),5,[-.6,0,-.8]);
});

test('only a nearer mesh can supersede the current hit',()=>{
  const near=patch(0,0,4),far=patch(0,0,14),o=[0,0,0],dir=[0,0,1];
  for(const meshes of [[near,far],[far,near]]){
    check(meshHit(meshes,o,dir,5),4,[0,0,-1]);
    assert.equal(meshHit(meshes,o,dir,4),null);
    assert.equal(meshHit(meshes,o,dir,3),null);
  }
});

test('ignores self intersections, backwards rays, parallel and degenerate faces',()=>{
  const flat=patch(0,0,1);
  flat.indices.fill(0);
  const meshes=[patch(0,0,-1),patch(0,0,.005),flat];
  assert.equal(meshHit(meshes,[0,0,0],[0,0,1]),null);
  assert.equal(meshHit(meshes,[0,0,0],[1,0,0]),null);
  assert.equal(meshHit([],[0,0,0],[0,0,1]),null);
});
