import {dot,step,unit} from './game.js';
import {fitPatch,maxLasers} from './lasers.js';
import {depthGLSL} from './depth.js';
import {makeReadback} from './readback.js';

// One row per possible socket. Sample more densely near the play area,
// continuing beyond the visible fade to reach high roofs. Return only
// contact corrections and normals, never an image of the room.
const samples=192,maxEnds=2*maxLasers;
const vertex=`#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
const fragment=`#version 300 es
precision highp float;
precision highp int;
${depthGLSL}
uniform vec3 origin[${maxEnds}], direction[${maxEnds}];
uniform mat4 projection, view, camera;
out vec4 result;

vec2 project(vec3 eye){
  vec4 clip=projection*vec4(eye,1.);
  return clip.xy/clip.w*.5+.5;
}
vec3 unproject(vec2 uv,float z){
  vec2 xy=(2.*uv-1.+projection[2].xy)/vec2(projection[0].x,projection[1].y);
  return vec3(xy,-1.)*z;
}
bool inside(vec2 uv){return all(lessThan(abs(uv-.5),vec2(.48)));}

void main(){
  result=vec4(0.);
  int row=int(gl_FragCoord.y);
  vec3 ray=direction[row];
  if(dot(ray,ray)<.9) return;
  float x=floor(gl_FragCoord.x);
  float t=.12+x*(.035+x*.00065);
  vec3 p=origin[row]+t*ray;
  vec3 eye=(view*vec4(p,1.)).xyz;
  if(eye.z>-.25) return;
  vec2 uv=project(eye);
  if(!inside(uv)) return;
  float z=realDepth(uv);
  if(!(z>.25 && abs(z+eye.z)<.3)) return;

  // Estimate a tangent from a small patch. Discontinuities along silhouettes
  // must not be mistaken for a wall crossing the laser.
  vec2 delta=max(2.*depthStep,.045*vec2(projection[0].x,projection[1].y)/z);
  vec2 dx=vec2(delta.x,0.),dy=vec2(0.,delta.y);
  if(!inside(uv-delta)||!inside(uv+delta)) return;
  vec4 zs=vec4(realDepth(uv-dx),realDepth(uv+dx),realDepth(uv-dy),realDepth(uv+dy));
  if(any(greaterThan(abs(zs-z),vec4(.23)))) return;
  vec3 u=unproject(uv+dx,zs.y)-unproject(uv-dx,zs.x);
  vec3 v=unproject(uv+dy,zs.w)-unproject(uv-dy,zs.z);
  vec3 n=normalize(mat3(camera)*cross(u,v));
  float facing=dot(n,ray);
  if(!(facing<-.18)) return;
  vec3 surface=(camera*vec4(unproject(uv,z),1.)).xyz;
  float shift=dot(n,surface-p)/facing;
  if(!(abs(shift)<.245)) return;
  vec3 hit=p+shift*ray;
  if(abs(n.y)<.18){
    // A desk edge, chair or seated player is not a wall. Require the
    // same upright surface above the suspected contact as well.
    vec3 above=(view*vec4(hit+vec3(0.,.72,0.),1.)).xyz;
    vec2 top=project(above);
    if(above.z>-.2||!inside(top)||!(abs(realDepth(top)+above.z)<.14)) return;
  }else if(n.y>-.45||hit.y<2.05) return;
  result=vec4(.5+.5*n,.5+2.*shift);
}`;

// Require agreement between adjacent samples along the beam as well as
// across frames. A foreground object just passing in front of it won't fit.
export function applyProbes(course,pixels,time){
  course.rays.forEach((ray,row)=>{
    if(Number.isFinite(ray.limit))return;
    let prev;
    for(let x=0;x<samples;x++){
      const i=4*(samples*row+x);
      if(!pixels[i+3]){prev=null;continue}
      const normal=unit([0,1,2].map(k=>pixels[i+k]/127.5-1));
      const t=.12+x*(.035+x*.00065)+(pixels[i+3]/255-.5)*.5;
      if(prev&&Math.abs(prev.t-t)<.065&&dot(normal,prev.normal)>.96){
        fitPatch(ray,(prev.t+t)/2,unit(step(prev.normal,normal,1)),time);
        return;
      }
      prev={t,normal};
    }
  });
}

export function makeFitter(gl,depth,program){
  const pending=makeReadback(gl,samples,maxEnds),u={};
  const origins=new Float32Array(3*maxEnds),directions=new Float32Array(3*maxEnds);
  let shader,next=0,disabled=false;
  function update(eye,now,course){
    if(disabled)return;
    try{
      const ready=pending.poll();
      if(!course?.rays.length||!eye)return;
      // A thumbstick change can reassign rows while a GPU read is in flight.
      if(ready&&ready.tag.course===course&&now-ready.tag.time<400
        &&ready.tag.rays.length===course.rays.length&&ready.tag.rays.every((ray,i)=>ray===course.rays[i]))
        applyProbes(course,ready.pixels,ready.tag.time);
      if(now<next||course.rays.every(r=>Number.isFinite(r.limit)))return;
      next=now+150;
      if(!shader){
        shader=program(gl,vertex,fragment);
        for(const key of ['origin','direction','projection','view','camera'])
          u[key]=gl.getUniformLocation(shader,key);
      }
      directions.fill(0);
      course.rays.forEach(({origin,dir,limit},i)=>{
        if(Number.isFinite(limit))return;
        origins.set(origin,3*i);
        directions.set(dir,3*i);
      });
      pending.submit(()=>{
        gl.useProgram(shader);
        depth.bind(shader,eye);
        gl.uniformMatrix4fv(u.projection,false,eye.projectionMatrix);
        gl.uniformMatrix4fv(u.view,false,eye.transform.inverse.matrix);
        gl.uniformMatrix4fv(u.camera,false,eye.transform.matrix);
        gl.uniform3fv(u.origin,origins);
        gl.uniform3fv(u.direction,directions);
        gl.drawArrays(gl.TRIANGLES,0,3);
      },{course,rays:course.rays.slice(),time:now});
    }catch{dispose()} // Optional. Room polygons and hit tests still work.
  }
  function dispose(){
    disabled=true;
    pending.dispose();
    if(shader)gl.deleteProgram(shader);
    shader=null;
  }
  return {update,dispose};
}
