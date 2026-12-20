import test from 'node:test';
import assert from 'node:assert/strict';
import {makeReadback} from '../src/readback.js';

function context(){
  const deleted=[],waits=[],copies=[],reads=[],targets=[];
  const gl={
    deleted,waits,copies,reads,targets,dither:true,status:1,
    FRAMEBUFFER_COMPLETE:0,TIMEOUT_EXPIRED:1,ALREADY_SIGNALED:2,CONDITION_SATISFIED:3,WAIT_FAILED:4,
    RGBA8:5,RGBA:6,UNSIGNED_BYTE:7,STREAM_READ:8,
    createFramebuffer(){const t={};targets.push(t);return t},
    createTexture:()=>({}),createBuffer:()=>({}),fenceSync:()=>({}),
    deleteFramebuffer:o=>deleted.push(o),deleteTexture:o=>deleted.push(o),
    deleteBuffer:o=>deleted.push(o),deleteSync:o=>deleted.push(o),
    bindTexture:(_,o)=>gl.texture=o,bindBuffer:(_,o)=>gl.pack=o,bindFramebuffer:(_,o)=>gl.fbo=o,
    texStorage2D:(_,levels,format,w,h)=>gl.storage=[levels,format,w,h],
    bufferData:(_,size,hint)=>gl.allocation=[size,hint],
    checkFramebufferStatus:()=>gl.FRAMEBUFFER_COMPLETE,framebufferTexture2D(){},
    isEnabled:()=>gl.dither,disable:()=>gl.dither=false,enable:()=>gl.dither=true,
    bindVertexArray:o=>gl.vao=o,useProgram:o=>gl.program=o,viewport:(...v)=>gl.view=v,
    readPixels:(...args)=>reads.push({fbo:gl.fbo,pack:gl.pack,args}),flush(){},
    clientWaitSync(fence,...args){waits.push(args);return gl.status},
    getBufferSubData(_,offset,pixels){copies.push(gl.pack);pixels.fill(copies.length)}
  };
  return gl;
}

function restored(gl,dither=true){
  for(const key of ['texture','fbo','pack','program','vao'])assert.equal(gl[key],null);
  assert.equal(gl.dither,dither);
}

test('probe samples use one nonblocking transfer and keep the matching tag',()=>{
  const gl=context(),reader=makeReadback(gl,10,2),tag={course:1};
  let draws=0;
  function draw(){
    draws++;
    assert.equal(gl.dither,false);
    assert.deepEqual(gl.view,[0,0,10,2]);
    assert.equal(gl.fbo,gl.targets[0]);
    gl.useProgram({});
  }
  assert.equal(reader.poll(),null);
  assert.equal(reader.submit(draw,tag),true);
  restored(gl);
  assert.deepEqual(gl.storage,[1,gl.RGBA8,10,2]);
  assert.deepEqual(gl.allocation,[80,gl.STREAM_READ]);
  assert.deepEqual(gl.reads[0].args,[0,0,10,2,gl.RGBA,gl.UNSIGNED_BYTE,0]);
  assert.equal(gl.reads[0].fbo,gl.targets[0]);
  assert.ok(gl.reads[0].pack);
  assert.equal(reader.poll(),null);
  assert.deepEqual(gl.waits,[[0,0]]);
  assert.equal(gl.copies.length,0);
  assert.equal(reader.submit(draw,{}),false);
  assert.equal(draws,1);
  gl.status=gl.CONDITION_SATISFIED;
  const first=reader.poll();
  assert.equal(first.tag,tag);
  assert.equal(reader.poll(),null);
  gl.dither=false;
  assert.equal(reader.submit(draw,2),true);
  gl.status=gl.ALREADY_SIGNALED;
  assert.deepEqual(reader.poll(),{tag:2,pixels:new Uint8Array(80).fill(2)});
  assert.deepEqual(first.pixels,new Uint8Array(80).fill(1));
  assert.equal(gl.targets.length,1);
  assert.deepEqual(gl.copies,[gl.reads[0].pack,gl.reads[0].pack]);
  restored(gl,false);
  reader.dispose();reader.dispose();
  assert.equal(gl.deleted.length,5);
  assert.equal(new Set(gl.deleted).size,5);
});

test('allocation, draw, transfer and fence failures release resources without affecting either eye',()=>{
  for(const failure of ['target','draw','fence','wait','copy','cancel']){
    const gl=context(),reader=makeReadback(gl,1,1);
    if(failure==='target')gl.checkFramebufferStatus=()=>-1;
    if(failure==='fence')gl.fenceSync=()=>null;
    if(failure==='copy')gl.getBufferSubData=()=>{throw Error()};
    gl.status=failure==='wait'?gl.WAIT_FAILED:gl.ALREADY_SIGNALED;
    const submitted=reader.submit(()=>{if(failure==='draw')throw Error()},1);
    assert.equal(submitted,['wait','copy','cancel'].includes(failure));
    if(failure==='cancel')reader.dispose();
    assert.equal(reader.poll(),null);
    assert.equal(reader.submit(()=>{},2),false);
    reader.dispose();
    restored(gl);
    assert.equal(gl.deleted.length,submitted?4:3);
  }
});
