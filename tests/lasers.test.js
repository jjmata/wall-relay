import test from 'node:test';
import assert from 'node:assert/strict';
import {aim, dot, norm, step, sub, wallFor} from '../src/game.js';
import {buildCourse, distanceSquared, LaserAlarm} from '../src/lasers.js';

const ceiling=2.45;
function wall(x,z,nx,nz,r){
  const plane={semanticLabel:'wall',orientation:'vertical',
    polygon:[[-r,0],[r,0],[r,ceiling],[-r,ceiling]].map(([x,z])=>({x,y:0,z}))};
  // Local +Y points into the room, +Z is up.
  return wallFor(plane,[ -nz,0,nx,0, nx,0,nz,0, 0,1,0,0, x,0,z,1 ]);
}
const walls=[wall(-2,0,1,0,1.55),wall(2,0,-1,0,1.55),
  wall(0,-1.55,0,1,2),wall(0,1.55,0,-1,2)];
const mount=dir=>aim(walls,[0,1.25,0],dir);
const pair=[mount([-1,0,0]),mount([1,0,0])];
const course=buildCourse(pair,walls,1.67,ceiling);
const close=(x,y,eps=1e-5)=>assert.ok(Math.abs(x-y)<eps,x+' ≠ '+y);

test('five separate crosswise wires terminate in the room and leave both buttons clear',()=>{
  const {beams,forward}=course;
  assert.equal(beams.length,5);
  assert.deepEqual(beams,buildCourse(pair,walls,1.67,ceiling).beams);
  assert.equal(new Set(beams.map(b=>b.from[0])).size,5);
  for(const {from,to} of beams){
    close(dot(sub(to,from),forward),0);
    assert.ok(norm(sub(from,to))>1);
    for(const [x,y,z] of [from,to]){
      assert.ok(Math.abs(x)<2 && Math.abs(z)<1.55 && y>0 && y<ceiling);
      assert.ok(Math.min(1.55-Math.abs(z), y, ceiling-y)<.025);
    }
    for(const {center} of pair)assert.ok(distanceSquared(center,center,from,to)>.75**2);
  }
  // An unrelated fragment of a parallel wall must not clip the center beam.
  const fragment=wall(1.5,.45,0,-1,.2);
  const extra=buildCourse(pair,[fragment,...walls],1.67,ceiling);
  assert.deepEqual(extra.beams[2],beams[2]);
});

test('adjacent live wall hits bound angled tripwires even without a stored room map',()=>{
  const mounts=[pair[0],mount([0,0,1])].map(({normal,center})=>({normal,center}));
  const {beams,forward}=buildCourse(mounts,[],1.55,ceiling);
  assert.equal(beams.length,5);
  for(const {from,to} of beams){
    close(dot(sub(to,from),forward),0);
    for(const p of [from,to]){
      assert.ok(p.every(Number.isFinite));
      assert.ok(p[1]>0 && p[1]<ceiling);
      for(const m of mounts)assert.ok(dot(sub(p,m.center),m.normal)>0);
    }
  }
});

// Walk between eye positions, keeping both hands tucked in near the chest.
// 80 Hz samples and at most 0.8 m/s in either direction.
function walk(beams,points){
  let time=0;
  const alarm=new LaserAlarm();
  for(let i=1;i<points.length;i++){
    const delta=sub(points[i],points[i-1]);
    const n=Math.ceil(norm(delta)*100);
    for(let j=0;j<=n;j++){
      const p=step(points[i-1],delta,j/n);
      const probes=[{id:'head',p,radius:.14},...[-1,1].map(id=>({
        id,p:step(p,[0,-.39,.12*id],1),radius:.08
      }))];
      if(alarm.check(beams,probes,time))return alarm.strikes;
      time+=12.5;
    }
  }
  return alarm.strikes;
}

test('a straight walk trips the alarm but sidestepping and ducking clears both directions',()=>{
  for(const h of [1.35,1.67,1.92]){
    const {beams}=buildCourse(pair,walls,h,ceiling);
    const path=[[-1.4,h,0],[-1.15,h-.07,.44],[-.58,h-.15,.44],
      [-.30,h-.38,.19],[.30,h-.38,-.19],[.58,h-.15,-.44],
      [1.15,h-.07,-.44],[1.4,h,0]];
    for(const route of [path,[...path].reverse()]){
      assert.equal(walk(beams,[route[0],route.at(-1)]),1);
      assert.equal(walk(beams,route),0);
    }
  }
});

test('compact opposing walls leave a passable opening on one side',()=>{
  const mounts=[{center:[-.75,1.1,0],normal:[1,0,0]},{center:[.75,1.1,0],normal:[-1,0,0]}];
  const {beams}=buildCourse(mounts,[],1.6,ceiling);
  const path=[[-.39,1.6,0],[-.39,1.22,.42],[.39,1.22,.42],[.39,1.6,0]];
  assert.equal(walk(beams,path),0);
  assert.equal(walk(beams,[path[0],path.at(-1)]),1);
});

test('furniture can turn both openings to the clear side without adding a barrier',()=>{
  // A long couch along the +Z side covers the usual approach at the A end.
  const plane={semanticLabel:'couch',polygon:[
    [-1.2,-.36],[1.2,-.36],[1.2,.36],[-1.2,.36]
  ].map(([x,z])=>({x,z}))};
  const couch=z=>({plane,m:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,.5,z,1]});
  const layout=z=>buildCourse(pair,walls,1.67,ceiling,[couch(z)]).beams;
  const beams=layout(.8);
  assert.equal(beams.length,5);
  assert.deepEqual(beams[2],course.beams[2]);
  for(const i of [1,3])assert.ok(beams[i].to[1]<beams[i].from[1]);
  const path=[[-1.4,1.67,0],[-1.18,1.4,-.44],[1.18,1.4,-.44],[1.4,1.67,0]];
  assert.equal(walk(beams,path),0);
  assert.equal(walk(beams,[...path].reverse()),0);
  const moved=layout(-.8);
  for(const i of [1,3])assert.ok(moved[i].to[1]>moved[i].from[1]);
  assert.deepEqual(layout(1.4),course.beams);
});

const wire=[{from:[0,0,0],to:[0,2,0]}];
const hand=(x,y=1,id='right')=>[{id,p:[x,y,0],radius:.05}];
test('swept hand strikes once, retry requires rearming, clearing resets total',()=>{
  const a=new LaserAlarm();
  assert.equal(a.check(wire,hand(-.16),10),false);
  assert.equal(a.check(wire,hand(.16),50),true);
  assert.equal(a.lastHit,0);
  assert.equal(a.retry,true);
  assert.equal(a.check(wire,hand(0),60),false);
  assert.equal(a.strikes,1);
  a.rearm();
  assert.equal(a.check(wire,hand(0,2.2),70),false);
  assert.equal(a.check(wire,hand(0,2.03),80),true);
  assert.equal(a.strikes,2);
  a.clear();
  assert.equal(a.strikes,0);
  assert.equal(a.retry,false);
});

test('tracking gaps, replaced controllers and teleports cannot cause phantom hits',()=>{
  for(const [before,after,elapsed] of [
    [hand(-.17),hand(.17),250],
    [hand(-.17),hand(.17,1,'left'),15],
    [hand(-.7),hand(.7),15]
  ]){
    const a=new LaserAlarm();
    assert.equal(a.check(wire,before,0),false);
    assert.equal(a.check(wire,after,elapsed),false);
  }
  const a=new LaserAlarm();
  a.check(wire,hand(-.1),0);
  a.check(wire,[],12);
  assert.equal(a.check(wire,hand(.1),24),false);
  a.forget();
  assert.equal(a.check(wire,hand(-.1),36),false);
  assert.equal(a.check(wire,hand(0),48),true);
});

test('parallel, pointlike and disjoint finite segments measure against their endpoints',()=>{
  close(distanceSquared([0,0,0],[1,0,0],[.5,2,0],[1.5,2,0]),4);
  close(distanceSquared([0,0,0],[1,0,0],[2,0,0],[3,0,0]),1);
  close(distanceSquared([0,0,0],[2,0,0],[1,1,0],[1,1,0]),1);
  close(distanceSquared([1,0,0],[1,0,0],[0,0,0],[0,0,0]),1);
});

test('going straight but offset misses the uprights and still trips the center wire',()=>{
  for(const h of [1.25,1.64,1.96]){
    const {beams}=buildCourse(pair,walls,h,ceiling);
    const alarm=new LaserAlarm();
    for(let x=-1.4;x<1.4;x+=.01){
      if(alarm.check(beams,[{id:'head',p:[x,h,.45],radius:.125}],(x+1.4)*1100))break;
    }
    assert.equal(alarm.lastHit,2);
  }
});
