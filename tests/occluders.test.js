import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOccluders} from '../src/occluders.js';

// Projection with near=.1, far=100 and the eye translated 3 m down Z.
const vp=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,-100.1/99.9,-1, 0,0,(-300.3-20)/99.9,-3]);
const floorSpace={},table=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 1,.9,2,1]);
const wall=new Float32Array([1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,1.25,-2,1]);
const polygon=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({x,y:0,z}));
const plane=(semanticLabel,planeSpace=wall)=>({semanticLabel,planeSpace,polygon,lastChangedTime:1});
const mesh=semanticLabel=>({semanticLabel,meshSpace:table,lastChangedTime:1,
  vertices:new Float32Array([0,0,0, 1,0,0, 0,1,0]),indices:new Uint32Array([0,1,2])});
function frame(planes=[],meshes=[]){
  return {detectedPlanes:new Set(planes),detectedMeshes:new Set(meshes),
    getPose(matrix,space){assert.equal(space,floorSpace);return matrix&&{transform:{matrix}}}};
}
function context(){
  const uploads=[],draws=[],deleted=[],enabled=new Set(),uniforms={};
  const gl={
    DEPTH_TEST:1,CULL_FACE:2,TRIANGLES:3,TRIANGLE_FAN:4,UNSIGNED_INT:5,
    uploads,draws,deleted,enabled,uniforms,
    createProgram:()=>({}),createShader:()=>({}),shaderSource(){},compileShader(){},attachShader(){},
    deleteShader(){},linkProgram(){},getProgramParameter:()=>true,getUniformLocation:(_,key)=>key,
    createVertexArray:()=>({}),createBuffer:()=>({}),enableVertexAttribArray(){},vertexAttribPointer(){},
    deleteBuffer:obj=>deleted.push(obj),deleteVertexArray:obj=>deleted.push(obj),deleteProgram:obj=>deleted.push(obj),
    bindVertexArray:vao=>gl.vao=vao,bindBuffer:(_,buffer)=>gl.buffer=buffer,
    bufferData:(_,data)=>uploads.push(data),enable:x=>enabled.add(x),disable:x=>enabled.delete(x),
    colorMask:(...mask)=>gl.mask=mask,useProgram:program=>gl.program=program,
    uniformMatrix4fv:(name,_,matrix)=>uniforms[name]=matrix,uniform1f:(name,x)=>uniforms[name]=x,
    drawElements:(mode,n,type)=>draws.push({mode,n,type,model:uniforms.model,mask:gl.mask,state:[...enabled]}),
    drawArrays:(mode,first,n)=>gl.drawElements(mode,n)
  };
  return gl;
}
function restored(gl){
  assert.deepEqual(gl.mask,[true,true,true,true]);
  assert.equal(gl.vao,null);
  assert.equal(gl.program,null);
  assert.equal(gl.buffer,null);
  assert.equal(gl.enabled.size,0);
}

test('finite walls and tabletops use their own model transforms, write only depth and share both eyes',()=>{
  const gl=context(),pass=makeOccluders(gl);
  const f=frame([plane('wall'),plane('table',table),plane('invisible_wall_face'),plane('door_frame')]);
  Object.defineProperty(f,'detectedMeshes',{get(){throw Error('not granted')}});
  assert.ok(pass.update(f,floorSpace,0));
  assert.equal(gl.uploads.length,2);
  assert.deepEqual([...gl.uploads[0]],[-1,0,-1,1,0,-1,1,0,1,-1,0,1]);
  assert.ok(pass.draw(vp));
  assert.ok(pass.draw(vp));
  assert.deepEqual(gl.draws.map(d=>d.model),[wall,table,wall,table]);
  for(const d of gl.draws){
    assert.equal(d.mode,gl.TRIANGLE_FAN);
    assert.equal(d.n,4);
    assert.deepEqual(d.mask,[false,false,false,false]);
    assert.deepEqual(d.state,[gl.DEPTH_TEST]);
  }
  assert.ok(Math.abs(gl.uniforms.depthScale-10/99.9)<1e-6);
  restored(gl);
});

test('furniture meshes reuse buffers when tracking changes and are removed when unavailable',()=>{
  const gl=context(),pass=makeOccluders(gl),chair=mesh('chair');
  const f=frame([], [chair,mesh('invisible-wall-face')]);
  assert.ok(pass.update(f,floorSpace,0));
  assert.deepEqual(gl.uploads,[chair.vertices,chair.indices]);
  chair.meshSpace=wall;
  pass.update(f,floorSpace,200);
  pass.draw(vp);
  assert.equal(gl.uploads.length,2);
  assert.equal(gl.draws[0].type,gl.UNSIGNED_INT);
  assert.equal(gl.draws[0].model,wall);
  chair.lastChangedTime++;
  pass.update(f,floorSpace,400);
  assert.equal(gl.uploads.length,4);
  chair.meshSpace=null;
  assert.equal(pass.update(f,floorSpace,600),false);
  assert.equal(pass.draw(vp),false);
  assert.equal(gl.deleted.length,3);
  pass.dispose();
  pass.dispose();
  assert.equal(gl.deleted.length,4);
});

test('prefer measured whole-room mesh and fall back to planes if it disappears',()=>{
  const gl=context(),pass=makeOccluders(gl);
  const f=frame([plane('wall')],[mesh('GLOBAL_MESH')]);
  pass.update(f,floorSpace,0);
  pass.draw(vp);
  f.detectedMeshes.clear();
  pass.update(f,floorSpace,200);
  pass.draw(vp);
  assert.deepEqual(gl.draws.map(d=>d.mode),[gl.TRIANGLES,gl.TRIANGLE_FAN]);
});

test('missing support, linking errors and draw failures leave game rendering available',()=>{
  const gl=context(),pass=makeOccluders(gl),f=frame([plane('wall')]);
  assert.equal(pass.update({},floorSpace,0),false);
  assert.equal(pass.draw(vp),false);
  gl.getProgramParameter=()=>false;
  assert.equal(pass.update(f,floorSpace,200),false);
  assert.equal(gl.uploads.length,0);
  assert.equal(gl.deleted.length,1);
  const other=context(),pass2=makeOccluders(other);
  other.drawArrays=()=>{throw Error('unexpected context failure')};
  assert.ok(pass2.update(f,floorSpace,0));
  assert.equal(pass2.draw(vp),false);
  restored(other);
  assert.equal(pass2.update(f,floorSpace,200),false);
});
