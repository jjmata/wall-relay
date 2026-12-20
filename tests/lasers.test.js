import test from 'node:test';
import assert from 'node:assert/strict';
import {aim, dot, norm, step, sub, wallFor} from '../src/game.js';
import {buildCourse, setLaserCount, fitCourse, fitLiveEnd, distanceSquared, LaserAlarm} from '../src/lasers.js';

const ceiling=2.45;
function wall(x,z,nx,nz,r,height=ceiling){
  const plane={semanticLabel:'wall',orientation:'vertical',
    polygon:[[-r,0],[r,0],[r,height],[-r,height]].map(([x,z])=>({x,y:0,z}))};
  // Local +Y points into the room, +Z is up.
  return wallFor(plane,[ -nz,0,nx,0, nx,0,nz,0, 0,1,0,0, x,0,z,1 ]);
}
const walls=[wall(-2,0,1,0,1.55),wall(2,0,-1,0,1.55),
  wall(0,-1.55,0,1,2),wall(0,1.55,0,-1,2)];
const mount=dir=>aim(walls,[0,1.25,0],dir);
const pair=[mount([-1,0,0]),mount([1,0,0])];
const course=buildCourse(pair,walls,1.67,ceiling);
const close=(x,y,eps=1e-5)=>assert.ok(Math.abs(x-y)<eps,x+' ≠ '+y);

function roof(height,x=0,width=12,slope=0){
  const c=Math.cos(slope),s=Math.sin(slope);
  return {
    m:[1,0,0,0, 0,c,s,0, 0,-s,c,0, x,height,0,1],normal:[0,c,s],
    plane:{polygon:[[-width,-16],[width,-16],[width,16],[-width,16]].map(([x,z])=>({x,z}))}
  };
}
const hall=[wall(-12,0,1,0,8,9),wall(12,0,-1,0,8,9),
  wall(0,-8,0,1,12,9),wall(0,8,0,-1,12,9)];
const ends=[-1,1].map(sign=>aim(hall,[0,1.25,0],[sign,0,0]));

test('24 × 16 × 9 m hall fits all ten mounts to real surfaces with no length cap',()=>{
  const {beams,rays}=buildCourse(ends,hall,1.67,[roof(9)]);
  assert.equal(rays.length,10);
  for(const {beam,key,dir} of rays){
    const [x,y,z]=beam[key],n=beam[key+'Normal'];
    assert.ok(Math.abs(x)<12&&Math.abs(z)<=8.000001&&y>=-1e-6&&y<=9.000001);
    close(Math.min(8-Math.abs(z),y,9-y),0);
    assert.ok(n&&dot(n,dir)<0);
    close(norm(n),1);
  }
  close(beams[0].to[1],9);
  close(beams[4].to[1],9);
  close(beams[2].from[2],-8);
  close(beams[2].to[2],8);
  close(beams[1].to[2],8);
  close(beams[3].from[2],-8);
  const alarm=new LaserAlarm();
  assert.equal(alarm.check(beams,[{id:'hand',p:[0,beams[2].from[1],6],radius:.04}],0),true);
  assert.equal(alarm.lastHit,2);
});

test('sloped ceiling and lower adjoining ceiling clip only inside their individual polygons',()=>{
  const pitch=.27;
  const {beams}=buildCourse(ends,hall,1.6,[roof(8,-6,6,pitch),roof(5,6,6),roof(2,23,2)]);
  const left=beams[0],right=beams[4];
  close(left.to[1],8-Math.tan(pitch)*left.to[2]);
  close(left.toNormal[2],-Math.sin(pitch));
  close(right.to[1],5);
  close(right.toNormal[1],-1);
});

test('missing ceiling and side walls stay open and accept late measurements past the fade',()=>{
  const course=buildCourse(ends,hall.slice(0,2),1.6);
  const [upright,,cross]=course.beams;
  assert.equal(upright.toNormal,null);
  close(upright.from[1],0);
  assert.equal(cross.fromNormal,null);
  assert.equal(cross.toNormal,null);
  const alarm=new LaserAlarm();
  assert.equal(alarm.check([cross],[{id:'hand',p:cross.to,radius:.05}],0),false);
  fitCourse(course,[roof(15)]);
  close(upright.to[1],15);
  const ray=course.rays.find(r=>r.beam===cross&&r.key==='to');
  const m=[1,0,0,0,0,0,1,0,0,-1,0,0,0,cross.to[1],19,1];
  assert.equal(fitLiveEnd(ray,[...m.slice(0,12),2,m[13],19,1]),false);
  assert.equal(fitLiveEnd(ray,m),true);
  close(cross.to[2],19);
  close(cross.toNormal[2],-1);
  fitCourse(course,hall);
  close(cross.to[2],8);
  assert.equal(fitLiveEnd(ray,m),false);
});

test('five separate crosswise wires terminate in the room and leave both buttons clear',()=>{
  const {beams,forward}=course;
  assert.equal(beams.length,5);
  assert.deepEqual(beams,buildCourse(pair,walls,1.67,ceiling).beams);
  assert.equal(new Set(beams.map(b=>b.from[0])).size,5);
  for(const {from,to} of beams){
    close(dot(sub(to,from),forward),0);
    assert.ok(norm(sub(from,to))>1);
    for(const [x,y,z] of [from,to]){
      assert.ok(Math.abs(x)<2 && Math.abs(z)<=1.55+1e-6 && y>=-1e-6 && y<=ceiling+1e-6);
      close(Math.min(1.55-Math.abs(z), y, ceiling-y),0);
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
      assert.ok(p[1]>=-1e-6 && p[1]<=ceiling+1e-6);
      for(const m of mounts)assert.ok(dot(sub(p,m.center),m.normal)>=-1e-6);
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

test('adjusting the laser count keeps existing sockets and the number of active alarm lines in sync',()=>{
  const course=buildCourse(pair,walls,1.67,ceiling);
  const original=course.beams.slice();
  const surfaces=walls.concat(roof(ceiling));
  for(const n of [6,7,8,9,10,11,9,8,7,6,5,4,3,2,1,0,-1,5]){
    const count=Math.max(0,Math.min(n,10)),previous=course.beams;
    setLaserCount(course,n,surfaces);
    assert.equal(course.beams.length,count);
    assert.equal(course.rays.length,count*2);
    assert.equal(new Set(course.beams).size,count);
    assert.equal(previous.filter(b=>course.beams.includes(b)).length,Math.min(previous.length,count));
    for(const ray of course.rays){
      assert.ok(course.beams.includes(ray.beam));
      assert.ok(Number.isFinite(ray.limit));
    }
    if(count>=5)original.forEach((b,i)=>assert.equal(course.beams[i],b));
    if(!count)assert.equal(walk(course.beams,[[-1.4,1.67,0],[1.4,1.67,0]]),0);
  }
});

for(const count of [1,2,3,4,5,6,7,8,9,10])test('a course with '+count+' beam(s) allows a sidestep and duck in both directions',()=>{
  for(const h of [1.35,1.67,1.92]){
    const {beams}=buildCourse(pair,walls,h,ceiling,[],[],count);
    const path=[[-1.4,h,0],[-1.15,h-.07,.44],[-.58,h-.15,.44],
      [-.30,h-.38,.19],[.30,h-.38,-.19],[.58,h-.15,-.44],
      [1.15,h-.07,-.44],[1.4,h,0]];
    for(const route of [path,[...path].reverse()]){
      assert.equal(walk(beams,[route[0],route.at(-1)]),1);
      assert.equal(walk(beams,route),0);
    }
  }
});

for(const count of [5,10])test('compact opposing walls leave a passable opening with '+count+' lasers',()=>{
  const mounts=[{center:[-.75,1.1,0],normal:[1,0,0]},{center:[.75,1.1,0],normal:[-1,0,0]}];
  const {beams}=buildCourse(mounts,[],1.6,ceiling,[],[],count);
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
