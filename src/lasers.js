import {sub,step,dot,unit,norm,xyz,contains,inversePoint} from './game.js';
import {meshHit} from './mesh.js';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const flat=p=>[p[0],0,p[2]];
const up=[0,1,0];
export const maxLasers=10;
export const defaultLasers=5;

// Each half of a tripwire is a ray. Only a hit inside a reported polygon
// counts, even for ceilings: a room can have several levels or a pitched roof.
function planeHit(origin,dir,surfaces,limit=Infinity){
  let hit=null;
  for(const w of surfaces){
    const d=dot(dir,w.normal);
    if(Math.abs(d)<1e-5)continue;
    const t=dot(sub(w.center||xyz(w.m),origin),w.normal)/d;
    if(!(t>.005&&t<limit))continue;
    if(w.m){
      const p=inversePoint(w.m,step(origin,dir,t));
      if(!contains(w.plane.polygon,p[0],p[2]))continue;
    }
    limit=t;
    hit={t,normal:d>0?w.normal.map(v=>-v):w.normal};
  }
  return hit;
}

// Use the same lens centres for drawing and collision. The dim outer tips
// on unmeasured ends are cosmetic and cannot set off the alarm.
export const lensDepth=.028;
export function beamPath({from,to,fromNormal,toNormal}){
  const a=fromNormal?step(from,fromNormal,lensDepth):from;
  const b=toNormal?step(to,toNormal,lensDepth):to;
  const axis=sub(b,a),fade=Math.min(1.5/norm(axis),1/3);
  return {a,b,fade,start:fromNormal?a:step(a,axis,fade*.5),end:toNormal?b:step(b,axis,-fade*.5)};
}

function contact(ray,t,normal){
  const {beam,key,origin,dir}=ray;
  beam[key]=step(origin,dir,t);
  beam[key+'Normal']=normal;
  ray.limit=normal?t:Infinity;
  if(beam.to)beam.path=beamPath(beam);
}

// Recast against the full set of observed planes so that a revised ceiling
// can move farther away as well as closer. Reuse expensive mesh results
// until the room mesh itself changes.
export function fitCourse(course,surfaces,meshes){
  for(const ray of course.rays){
    const {origin,dir}=ray;
    if(meshes)ray.mesh=meshHit(meshes,origin,dir);
    let hit=planeHit(origin,dir,surfaces,ray.mesh?.t)||ray.mesh;
    if(ray.live&&(!hit||ray.live.t<hit.t))hit=ray.live;
    // A confirmed depth patch fills a gap only. Prefer explicit room hits
    // if the runtime supplies a more authoritative surface later on.
    if(!hit&&!ray.fallback.normal)hit=ray.sampled;
    if(hit)contact(ray,hit.t,hit.normal);
    else contact(ray,ray.fallback.t,ray.fallback.normal);
  }
}

// Three independent observations of the same patch before installing a socket.
export function fitPatch(ray,t,normal,now){
  if(Number.isFinite(ray.limit)||!(t>.1&&t<32&&dot(normal,ray.dir)<-.18))return false;
  const prev=ray.patch;
  if(!prev||now-prev.time>600||Math.abs(t-prev.t)>.09||dot(normal,prev.normal)<.96){
    ray.patch={t,normal,time:now,count:1};
    return false;
  }
  if(now-prev.time<80)return false;
  const weight=1/++prev.count;
  prev.time=now;
  prev.t+=(t-prev.t)*weight;
  prev.normal=unit(step(prev.normal,sub(normal,prev.normal),weight));
  if(prev.count<3)return false;
  ray.sampled={t:prev.t,normal:prev.normal};
  contact(ray,prev.t,prev.normal);
  return true;
}

// Some runtimes only return a live hit along the viewer's forward ray.
// Use a small nearby patch above head height, never the whole infinite plane.
export function fitSight(course,m,viewer,now){
  if(!m||!(m[13]>1.95))return;
  const center=xyz(m),delta=sub(center,xyz(viewer));
  const look=[-viewer[8],-viewer[9],-viewer[10]];
  if(!(dot(look,delta)>.998*norm(delta)))return;
  let normal=unit([m[4],m[5],m[6]]);
  if(dot(look,normal)>0)normal=normal.map(v=>-v);
  if(Math.abs(normal[1])>.18&&normal[1]>-.45)return;
  if(dot(look,normal)>-.25)return;
  for(const ray of course.rays){
    if(Number.isFinite(ray.limit))continue;
    const d=dot(ray.dir,normal);
    if(d>-.18)continue;
    const t=dot(sub(center,ray.origin),normal)/d;
    const hit=step(ray.origin,ray.dir,t);
    if(normal[1]<-.45&&hit[1]<2.05)continue;
    if(norm(sub(hit,center))<.95)fitPatch(ray,t,normal,now);
  }
}

// A live hit must agree with the requested world ray. Reject stale poses,
// viewer-relative results and near-parallel normals.
export function fitLiveEnd(ray,m){
  if(!m)return false;
  const delta=sub(xyz(m),ray.origin),t=dot(delta,ray.dir);
  const n=unit([m[4],m[5],m[6]]),d=dot(n,ray.dir);
  if(!(t>.05&&t<ray.limit&&Math.abs(d)>.04&&norm(step(delta,ray.dir,-t))<.05))return false;
  ray.live={t,normal:d>0?n.map(v=>-v):n};
  contact(ray,t,ray.live.normal);
  return true;
}

// Treat horizontal surfaces such as a tabletop or couch seat as approximate
// footprints. Probe the whole sidestep past each pair of wires, with room
// for shoulders. This only affects which way the slanted wires lean.
function crowded(p,q,furniture){
  return furniture.some(({plane,m})=>{
    const local=v=>flat(inversePoint(m,[v[0],m[13],v[2]]));
    const a=local(p),b=local(q),poly=plane.polygon;
    if(contains(poly,a[0],a[2]))return true;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const c=poly[j],d=poly[i];
      if(distanceSquared(a,b,[c.x,0,c.z],[d.x,0,d.z])<.24**2)return true;
    }
    return false;
  });
}

// Select from fixed stations so a change of count leaves every other
// tripwire in place, including its already measured sockets.
export function setLaserCount(course,count,surfaces=[],meshes=[]){
  const n=clamp(Math.round(count),0,maxLasers);
  if(course.beams.length===n)return;
  const active=course.stations.filter(station=>station.order<=n);
  const rays=active.flatMap(station=>station.rays);
  const added=rays.filter(ray=>!course.rays.includes(ray));
  if(added.length)fitCourse({rays:added},surfaces,meshes);
  course.beams=active.map(station=>station.beam);
  course.rays=rays;
}

export function buildCourse(mounts,walls,eyeHeight,room=[],furniture=[],meshes=[],count=defaultLasers){
  const [a,b]=mounts;
  const h=clamp(eyeHeight,1.0,2.1);
  const surfaces=walls.concat(typeof room==='number'?{normal:up,center:[0,room,0]}:room);
  // A button placed by hit test gives us a tangent, not the extent of the
  // wall. It can help estimate clearance but cannot prove a mount exists.
  const tangents=mounts.filter(m=>!m.plane);
  // Move the traversal line into the room even for perpendicular walls.
  const d=norm(flat(sub(b.center,a.center)));
  const inset=Math.min(.60,d*.24);
  const start=step(flat(a.center),unit(flat(a.normal)),inset);
  const end=step(flat(b.center),unit(flat(b.normal)),inset);
  const travel=sub(end,start),length=norm(travel),forward=unit(travel);
  const across=[-forward[2],0,forward[0]];
  const mid=step(start,travel,.5);
  const spread=Math.max(.08,Math.min(length*.32,length*.50-.26));
  const stations=[];
  const openRange=Math.hypot(4,d*.5);
  const anchor=(station,height)=>step(step(mid,forward,station*spread),up,height);
  function wire(order,station,y,direction,offset=0){
    const origin=step(anchor(station,y),across,offset),axis=unit(direction),beam={heat:0},rays=[];
    for(const key of ['from','to']){
      const dir=key==='from'?axis.map(v=>-v):axis;
      const tangent=planeHit(origin,dir,tangents)?.t??Infinity;
      // Floor tracking supplies ground level even without a room map.
      // An open end fades out, without capping any actual intersections.
      const floor=dir[1]<-.0001?-origin[1]/dir[1]:Infinity;
      const fallback=floor<tangent?{t:floor,normal:up}:{t:Math.min(tangent,openRange),normal:null};
      rays.push({origin,dir,beam,key,fallback});
    }
    stations.push({order,beam,rays});
  }
  // The two slanted gates favor opposite shoulders. In a compact room, or
  // against a side wall, keep the openings on the roomier side instead.
  function roomAt(station){
    const p=anchor(station,h-.18);
    return [-1,1].map(sign=>{
      const dir=across.map(v=>v*sign);
      const width=planeHit(p,dir,walls)?.t??planeHit(p,dir,tangents)?.t??openRange;
      if(!furniture.length)return width;
      const side=sign*.44;
      const enter=step(p,across,side);
      const leave=step(anchor(station*.73,h-.18),across,side);
      return crowded(enter,leave,furniture)?0:width;
    });
  }
  const left=roomAt(-1),right=roomAt(1),middle=roomAt(0);
  const best=clear=>clear[1]>=clear[0]?1:-1;
  const common=best([0,1].map(i=>Math.min(left[i],right[i],middle[i])));
  let first=common,last=common;
  if(spread>.50){
    if(Math.min(left[1],right[0])>=.66){first=1;last=-1}
    else if(Math.min(left[0],right[1])>=.66){first=-1;last=1}
    else{first=best(left);last=best(right)}
  }
  // Keep the center wire inside the standing headset's hit radius, even for tall players.
  const dip=clamp(h*.057,.065,.105);
  // Start with a duck, then add the sidesteps and diagonals. Keep the
  // original five stations in traversal order for the default course.
  wire(2,-1,h-.18,step(up,across,first*.09));
  wire(4,-.73,h-.105,step(across,up,first*.83));
  wire(1,0,h-dip,across);
  wire(5,.73,h-.105,step(across,up,last*.83));
  wire(3,1,h-.18,step(up,across,last*.09));
  // Tighten the existing openings on their closed sides. Even at the
  // maximum count the player can use the same duck and sidestep route.
  wire(6,-.39,h-.16,step(across,up,first*.56));
  wire(7,.39,h-.16,step(across,up,last*.56));
  wire(8,-.55,h-.18,step(up,across,first*.26),-.17*first);
  wire(9,.55,h-.18,step(up,across,last*.26),-.17*last);
  wire(10,.12,h-.205,step(across,up,last*.12));
  const course={stations,beams:[],rays:[],mid,forward,across,spread,height:h};
  setLaserCount(course,count,surfaces,meshes);
  return course;
}

// Closest points on two finite segments, including parallel and zero-length
// probes. Sweeping each tracked point prevents a fast hand from skipping a beam.
export function distanceSquared(a,b,c,d){
  const u=sub(b,a),v=sub(d,c),w=sub(a,c);
  const uu=dot(u,u),vv=dot(v,v),uv=dot(u,v),uw=dot(u,w),vw=dot(v,w);
  const det=uu*vv-uv*uv;
  let s=det>1e-12?clamp((uv*vw-vv*uw)/det,0,1):0;
  let t=vv>1e-12?(uv*s+vw)/vv:0;
  if(t<0 || vv<=1e-12){t=0;s=uu?clamp(-uw/uu,0,1):0}
  else if(t>1){t=1;s=uu?clamp((uv-uw)/uu,0,1):0}
  const delta=step(step(w,u,s),v,-t);
  return dot(delta,delta);
}

export class LaserAlarm {
  constructor(){this.clear()}
  clear(){
    this.strikes=0;this.retry=false;this.lastHit=-1;this.at=-Infinity;
    this.previous=new Map();this.time=-Infinity;
  }
  forget(){this.previous.clear();this.time=-Infinity}
  // A retry starts from the last accepted button. It never credits a new tap.
  rearm(){this.retry=false;this.forget()}
  check(beams,probes,now){
    if(this.retry)return false;
    const current=new Map();
    for(const {id,p,radius} of probes){
      const prev=now-this.time<180?this.previous.get(id):null;
      const start=prev && norm(sub(prev,p))<.85?prev:p;
      current.set(id,p);
      for(let i=0;i<beams.length;i++){
        const {from,to,path}=beams[i];
        if(distanceSquared(start,p,path?.start??from,path?.end??to)>(radius+.007)**2)continue;
        this.strikes++;this.retry=true;this.lastHit=i;this.at=now;
        this.forget();return true;
      }
    }
    this.previous=current;this.time=now;return false;
  }
}
