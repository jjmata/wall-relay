import test from 'node:test';
import assert from 'node:assert/strict';
import { Relay, goal, nameOf, aim, liveWall, wallCount, wallFor, point, inversePoint, touching, contains, unit } from '../src/game.js';

// XRPlane is flat in local XZ. Local +Y maps to the wall normal and
// local +Z points down. Matrices use WebXR's column-major order.
function plane(overrides={}) {
  return {
    semanticLabel:'wall', orientation:'vertical',
    polygon:[[-2,-1.25],[2,-1.25],[2,1.25],[-2,1.25]].map(([x,z])=>({x,y:0,z})),
    ...overrides
  };
}
function pose(x=0,z=-2,yaw=0) {
  const c=Math.cos(yaw), s=Math.sin(yaw);
  return new Float32Array([c,0,-s,0, s,0,c,0, 0,-1,0,0, x,1.25,z,1]);
}
const front=wallFor(plane(),pose());
const side=wallFor(plane(),pose(2,0,-Math.PI/2));
const back=wallFor(plane(),pose(0,2,Math.PI));
const eye=[0,1.25,0], straight=[0,0,-1];
const first=aim([front],eye,straight);
function close(actual,expected){
  assert.equal(actual.length,expected.length);
  actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-5,actual+' != '+expected));
}

test('local wall coordinates round-trip on a translated, oblique plane',()=>{
  const m=pose(-1.7,-1.4,.57), local=[.93,0,-.21];
  close(inversePoint(m,point(m,local)),local);
  close(front.points[0],[-2,2.5,-2]);
  close(side.normal,[-1,0,0]);
});

test('wall detection supports missing labels and excludes floors and furniture',()=>{
  assert.ok(wallFor(plane({semanticLabel:null,orientation:null}),pose()));
  assert.ok(wallFor(plane({semanticLabel:'WALL_FACE'}),pose()));
  assert.equal(wallFor(plane({semanticLabel:'INVISIBLE_WALL_FACE'}),pose()),null);
  assert.equal(wallFor(plane({semanticLabel:'table'}),pose()),null);
  assert.equal(wallFor(plane({orientation:'horizontal'}),pose()),null);
  const flat=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  assert.equal(wallFor(plane({orientation:null,semanticLabel:''}),flat),null);
  const low=plane({semanticLabel:null});
  low.polygon.forEach(p=>p.z*=.4);
  assert.equal(wallFor(low,pose()),null);
  assert.equal(wallFor(plane(),null),null);
});

test('live hits and mapped rays can both reach the far side of a large room',()=>{
  const matrix=pose(0,-12.5);
  const surface=wallFor(plane(),matrix);
  for(const hit of [liveWall(matrix,eye,straight),aim([surface],eye,straight)]){
    assert.equal(hit.problem,'');
    close(hit.center,[0,1.25,-12.5]);
  }
  assert.equal(liveWall(pose(0,-40),eye,straight),undefined);
  assert.equal(aim([wallFor(plane(),pose(0,-40))],eye,straight),undefined);
});

test('rays pick nearest intersection inside a wall and orient the face toward the player',()=>{
  const farther=wallFor(plane(),pose(0,-4));
  const hit=aim([farther,back,front],eye,straight);
  assert.equal(hit.plane,front.plane);
  assert.equal(hit.problem,'');
  close(hit.center,[0,1.25,-2]);
  const reversed=wallFor(plane(),pose(0,-2,Math.PI));
  close(aim([reversed],eye,straight).normal,[0,0,1]);
  assert.equal(aim([front],eye,[0,0,1]),undefined);
  assert.equal(aim([front],eye,[1,0,0]),undefined);
  assert.equal(aim([front],eye,unit([3,0,-2])),undefined);
});

test('arbitrary wall polygon excludes notches and reserves room for the pad rim',()=>{
  const polygon=[[0,0],[3,0],[3,1],[1,1],[1,3],[0,3]].map(([x,z])=>({x,z}));
  assert.ok(contains(polygon,.5,2,.23));
  assert.ok(!contains(polygon,2,2));
  assert.ok(!contains(polygon,.91,.91,.23));
});

test('same wall and co-planar scan fragments are rejected even with flipped normals',()=>{
  const fragment=wallFor(plane(),pose(.9,-2.04,Math.PI));
  assert.equal(wallCount([front,fragment,back,side]),3);
  for(const wall of [front,fragment]){
    assert.match(aim([wall],eye,unit([1.7,0,-2]),first).problem,/different wall/i);
  }
  assert.equal(aim([back],eye,[0,0,1],first).problem,'');
  assert.equal(aim([side],eye,[1,0,0],first).problem,'');
});

test('nearby walls, unsafe heights, edges and close stances produce placement feedback',()=>{
  const nearCorner=aim([front],eye,unit([1.5,0,-2]));
  assert.equal(nearCorner.problem,'');
  assert.match(aim([side],eye,unit([2,0,-1.5]),nearCorner).problem,/apart/);
  for(const y of [.35,2.05]) assert.match(aim([front],[0,y,0],straight).problem,/height/);
  assert.match(aim([front],[1.9,1.25,0],straight).problem,/edge/);
  assert.match(aim([front],[0,1.25,-1.7],straight).problem,/step back/i);
});

test('contact works in front of the button, never behind, far away, or beside it',()=>{
  assert.ok(touching(first,[.1,1.25,-1.75]));
  assert.ok(!touching(first,[0,1.25,-2.1]));
  assert.ok(!touching(first,[0,1.25,-1.5]));
  assert.ok(!touching(first,[.21,1.25,-1.75]));
  const second=aim([side],eye,[1,0,0],first);
  assert.ok(touching(second,[1.78,1.25,0]));
  assert.ok(!touching(second,[1.78,1.45,0]));
});

test('round starts at A, ignores repeated or simultaneous taps and freezes after six',()=>{
  const game=new Relay();
  assert.equal(goal,6);
  assert.equal(game.press(1,50),false);
  assert.equal(game.elapsed(75),0);
  assert.ok(game.press(0,100));
  assert.equal(game.press(1,120),false);
  assert.equal(game.press(0,190),false);
  assert.equal(game.elapsed(200),100);
  for(const [i,letter] of [...'BABAB'].entries()){
    assert.equal(game.done,false);
    assert.equal(nameOf(game.next),letter);
    assert.ok(game.press(game.next,300+i*200));
  }
  assert.ok(game.done);
  assert.equal(game.elapsed(9000),1000);
  assert.equal(game.press(0,9100),false);
  assert.equal(game.count,6);
  game.reset();
  assert.equal(game.done,false);
  assert.equal(game.count,0);
  assert.equal(game.elapsed(9300),0);
  assert.ok(game.press(0,9400));
});
