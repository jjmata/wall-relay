// Shared rules for both the XR session and the onscreen practice room.
export const goal = 6;
export const nameOf = i => i===0?'A':'B';
export class Relay {
  constructor(){this.reset()}
  reset(){this.count=0;this.start=null;this.end=null;this.last=-Infinity}
  get next(){return this.count%2}
  get done(){return this.count===goal}
  elapsed(now){return this.start===null?0:Math.max(0,(this.end??now)-this.start)}
  press(index,now){
    if(this.done || this.next!==index || now-this.last<75) return false;
    if(this.start===null)this.start=now;
    this.last=now;
    if(++this.count===goal)this.end=now;
    return true;
  }
}
export const sub=(a,b)=>a.map((v,i)=>v-b[i]);
export const step=(a,d,k)=>a.map((v,i)=>v+d[i]*k);
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const norm=a=>Math.hypot(...a);
export const unit=a=>{const m=norm(a)||1;return a.map(t=>t/m)};
export const xyz=m=>[m[12],m[13],m[14]];
export function point(m,p){
  return [0,1,2].map(i=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12]);
}
export function inversePoint(m,p){
  const v=sub(p,xyz(m));
  return [0,4,8].map(i=>m[i]*v[0]+m[i+1]*v[1]+m[i+2]*v[2]);
}
export function wallFor(plane,m){
  const label=(plane.semanticLabel||'').toLowerCase();
  // Quest can close an open-plan room with an invisible wall. Only physical
  // walls should catch the pointer or terminate a laser.
  if(!m || (label && !['wall','wall_face','unknown','other'].includes(label)) || plane.orientation==='horizontal'||Math.abs(m[5])>.14 || plane.polygon.length<3)return null;
  const points=Array.from(plane.polygon,p=>point(m,[p.x,0,p.z]));
  const ys=points.map(p=>p[1]);
  const height=Math.max(...ys)-Math.min(...ys);
  // Exclude unlabeled low dividers, desks and most furniture.
  if(height<(/wall/.test(label)?.72:1.65))return null;
  return {plane,m,normal:unit([m[4],m[5],m[6]]),points};
}
export function sameWall(a,b){
  if(a.plane && a.plane===b.plane)return true;
  const delta=sub(a.center,b.center);
  // Live depth normals can wobble a few degrees on a textured wall.
  const live=!a.plane||!b.plane;
  return Math.abs(dot(a.normal,b.normal))>(live ? .94 : .987) &&
    Math.min(Math.abs(dot(delta,a.normal)),Math.abs(dot(delta,b.normal)))<(live ? .32 : .22);
}
// Point in an arbitrary wall polygon with a rim margin, in XRPlane local XZ.
export function contains(polygon,x,z,margin=0){
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[j],b=polygon[i],dx=b.x-a.x,dz=b.z-a.z;
    if((a.z>z)!==(b.z>z) && x<a.x+dx*(z-a.z)/dz)inside=!inside;
    if(margin){
      const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1)));
      if(Math.hypot(x-a.x-dx*t,z-a.z-dz*t)<margin)return false;
    }
  }
  return inside;
}
function checkPlacement(hit,first){
  const {center,plane,local,t}=hit;
  if(first&&sameWall(first,hit))hit.problem='Choose a different wall';
  else if(center[1]<.72 || center[1]>1.72)hit.problem='Aim between waist and shoulder height';
  else if(plane&&!contains(plane.polygon,local[0],local[2],.23))hit.problem='Aim farther from the edge';
  else if(first&&Math.hypot(first.center[0]-center[0],first.center[2]-center[2])<1.5)hit.problem='Place the buttons at least 1.5 m apart';
  else if(t<.55)hit.problem='Step back from the wall';
  return hit;
}
// Both mapped and live targets can be across a large room. Stay inside
// the renderer's 35 m far plane and let the device determine sensing range.
const maxAimDistance=30;
// A live hit yields a point and local +Y surface normal, without a room mesh.
// Keep the point in the active floor space. A reference-space reset clears it.
export function liveWall(m,origin,dir,first=null){
  if(!m||Math.abs(m[5])>.21)return;
  const center=xyz(m),delta=sub(center,origin),t=norm(delta);
  const normal=unit([m[4],0,m[6]]);
  if(!Number.isFinite(t)||t>maxAimDistance||t<.01||dot(dir,delta)<.975*t||Math.abs(dot(normal,dir))<.18)return;
  const sign=dot(normal,dir)>0?-1:1;
  return checkPlacement({center,normal:normal.map(v=>v*sign),t,problem:''},first);
}
export function aim(walls,origin,dir,first=null){
  let hit;
  for(const wall of walls){
    const {normal,plane,m}=wall;
    const d=dot(normal,dir);
    if(Math.abs(d)<.03)continue;
    const t=dot(normal,sub(xyz(m),origin))/d;
    if(t<=0 || t>maxAimDistance || (hit&&t>=hit.t))continue;
    const center=step(origin,dir,t),local=inversePoint(m,center);
    if(!contains(plane.polygon,local[0],local[2]))continue;
    const sign=d>0?-1:1;
    hit={t,plane,local,center,sign,normal:normal.map(v=>v*sign),problem:''};
  }
  return hit&&checkPlacement(hit,first);
}
// The rendered face floats out from the wall. Contacts register before the face
// so nobody has to strike a real surface with their hand or controller.
export function touching(pad,p){
  const offset=sub(p,pad.center),front=dot(offset,pad.normal);
  return front>=.03 && front<.36 && norm(step(offset,pad.normal,-front))<.173;
}
export function wallCount(walls){
  const distinct=[];
  for(const w of walls){
    const candidate={...w,center:xyz(w.m)};
    if(!distinct.some(p=>sameWall(p,candidate)))distinct.push(candidate);
  }
  return distinct.length;
}
