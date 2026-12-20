import {sub,step,dot,unit,norm,xyz,contains,inversePoint} from './game.js';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const flat=p=>[p[0],0,p[2]];
const up=[0,1,0];

// Clip each independent tripwire in both directions. Prefer finite XR polygons,
// using a local tangent for a wall known only through a live surface hit.
function edge(origin,dir,surfaces,ceiling){
  let reach=2.3;
  if(dir[1]>.0001)reach=Math.min(reach,(ceiling-origin[1])/dir[1]);
  if(dir[1]<-.0001)reach=Math.min(reach,-origin[1]/dir[1]);
  for(const w of surfaces){
    const d=dot(dir,w.normal);
    if(Math.abs(d)<1e-5)continue;
    const t=dot(sub(w.center,origin),w.normal)/d;
    if(t<=.005 || t>=reach)continue;
    if(w.m){
      const p=inversePoint(w.m,step(origin,dir,t));
      if(!contains(w.plane.polygon,p[0],p[2]))continue;
    }
    reach=t;
  }
  return step(origin,dir,Math.max(0,reach-.018));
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

export function buildCourse(mounts,walls,eyeHeight,ceiling=2.6,furniture=[]){
  const [a,b]=mounts;
  const h=clamp(eyeHeight,1.0,2.1);
  ceiling=Math.max(ceiling,h+.13);
  const surfaces=walls.map(w=>({...w,center:xyz(w.m)}));
  for(const mount of mounts){
    if(!mount.plane||!walls.some(w=>w.plane===mount.plane))surfaces.push(mount);
  }
  // Move the traversal line into the room even for perpendicular walls.
  const d=norm(flat(sub(b.center,a.center)));
  const inset=Math.min(.60,d*.24);
  const start=step(flat(a.center),unit(flat(a.normal)),inset);
  const end=step(flat(b.center),unit(flat(b.normal)),inset);
  const travel=sub(end,start),length=norm(travel),forward=unit(travel);
  const across=[-forward[2],0,forward[0]];
  const mid=step(start,travel,.5);
  const spread=Math.max(.08,Math.min(length*.32,length*.50-.26));
  const beams=[];
  const anchor=(station,height)=>step(step(mid,forward,station*spread),up,height);
  const span=(p,dir)=>[edge(p,dir.map(v=>-v),surfaces,ceiling),edge(p,dir,surfaces,ceiling)];
  function wire(station,y,direction){
    const [from,to]=span(anchor(station,y),unit(direction));
    beams.push({from,to,heat:0});
  }
  // The two slanted gates favor opposite shoulders. In a compact room, or
  // against a side wall, keep the openings on the roomier side instead.
  function roomAt(station){
    const p=anchor(station,h-.18);
    return span(p,across).map((q,i)=>{
      const width=norm(sub(p,q));
      if(!furniture.length)return width;
      const side=i===0?-.44:.44;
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
  wire(-1,h-.18,step(up,across,first*.09));
  wire(-.73,h-.105,step(across,up,first*.83));
  wire(0,h-dip,across);
  wire(.73,h-.105,step(across,up,last*.83));
  wire(1,h-.18,step(up,across,last*.09));
  return {beams,mid,forward,across,spread,height:h};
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
        const {from,to}=beams[i];
        if(distanceSquared(start,p,from,to)>(radius+.007)**2)continue;
        this.strikes++;this.retry=true;this.lastHit=i;this.at=now;
        this.forget();return true;
      }
    }
    this.previous=current;this.time=now;return false;
  }
}
