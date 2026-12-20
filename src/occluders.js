// Static fallback for sessions without current per-eye depth. Never invent
// volumes from furniture labels. A measured tabletop only covers its polygon.
const vertex=`#version 300 es
layout(location=0) in vec3 p;
uniform mat4 vp, model;
void main(){ gl_Position=vp*model*vec4(p,1.); }`;
const fragment=`#version 300 es
precision highp float;
uniform float depthScale;
out vec4 color;
void main(){
  // For eye distance d the depth is A - depthScale/d. Add 4 cm of
  // clearance behind each surface without shifting its silhouette.
  float invD=gl_FragCoord.w;
  gl_FragDepth=min(1.,gl_FragCoord.z+depthScale*.04*invD*invD/(1.+.04*invD));
  color=vec4(0.);
}`;

const physicalPlanes=new Set(['','unknown','wall','wall_face','floor','ceiling','table','desk',
  'couch','sofa','chair','seat','bench','bed','storage','shelf','shelves','cabinet','counter','furniture']);

function planeVertices(polygon){
  if(!polygon||polygon.length<3)return;
  const v=new Float32Array(polygon.length*3);
  // XRPlane polygons lie in local XZ. Only use a fan for convex polygons,
  // so any unsupported concave outline cannot hide objects in an opening.
  let winding=0;
  for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length],c=polygon[(i+2)%polygon.length];
    const cross=(b.x-a.x)*(c.z-b.z)-(b.z-a.z)*(c.x-b.x);
    if(!Number.isFinite(cross)||cross*winding<0)return;
    if(cross)winding=Math.sign(cross);
    v[i*3]=a.x;
    v[i*3+2]=a.z;
  }
  if(winding)return v;
}

export function makeOccluders(gl){
  const cache=new Map(),visible=[];
  let program,vpLoc,modelLoc,scaleLoc,disabled=false,next=-Infinity,generation=0;

  function init(){
    program=gl.createProgram();
    for(const [kind,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(kind);
      try{
        gl.shaderSource(shader,code);
        gl.compileShader(shader);
        gl.attachShader(program,shader);
      }finally{gl.deleteShader(shader)}
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Room depth shader unavailable');
    vpLoc=gl.getUniformLocation(program,'vp');
    modelLoc=gl.getUniformLocation(program,'model');
    scaleLoc=gl.getUniformLocation(program,'depthScale');
  }

  function release(entry){
    if(entry.vao)gl.deleteVertexArray(entry.vao);
    if(entry.positions)gl.deleteBuffer(entry.positions);
    if(entry.elements)gl.deleteBuffer(entry.elements);
  }

  function upload(entry,obj,mesh){
    const vertices=mesh?obj.vertices:planeVertices(obj.polygon);
    const indices=mesh?obj.indices:null;
    entry.count=0;
    if(!vertices||vertices.length<9||vertices.length%3)return;
    if(mesh&&(!indices?.length||indices.length%3))return;
    if(!program)init();
    entry.vao??=gl.createVertexArray();
    entry.positions??=gl.createBuffer();
    if(mesh)entry.elements??=gl.createBuffer();
    if(!entry.vao||!entry.positions||(mesh&&!entry.elements))throw Error('No room depth buffers');
    try{
      gl.bindVertexArray(entry.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,entry.positions);
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
      if(mesh){
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,entry.elements);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
      }
      entry.count=mesh?indices.length:vertices.length/3;
      entry.time=obj.lastChangedTime;
    }finally{
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER,null);
    }
  }

  function collect(objects,mesh,frame,space){
    let globalMesh=false;
    if(!objects)return false;
    for(const obj of objects){
      const label=(obj.semanticLabel||'').toLowerCase().replaceAll('-','_');
      if(mesh?/invisible|virtual|divider|opening|door_frame|window_frame/.test(label):!physicalPlanes.has(label))continue;
      let matrix;
      try{matrix=frame.getPose(mesh?obj.meshSpace:obj.planeSpace,space)?.transform.matrix}catch{continue}
      if(!matrix)continue;
      let entry=cache.get(obj);
      if(!entry){entry={};cache.set(obj,entry)}
      entry.generation=generation;
      if(!entry.count||entry.time!==obj.lastChangedTime)upload(entry,obj,mesh);
      if(!entry.count)continue;
      entry.model=matrix;
      visible.push(entry);
      if(mesh&&(label==='global_mesh'||label==='global'))globalMesh=true;
    }
    return globalMesh;
  }

  function update(frame,space,now){
    if(disabled)return false;
    if(now<next)return !!visible.length;
    next=now+125;
    generation++;
    visible.length=0;
    let meshes,planes;
    try{meshes=frame.detectedMeshes}catch{}
    try{planes=frame.detectedPlanes}catch{}
    try{
      // A whole-room mesh captures gaps that a wall plane could fill in.
      if(!collect(meshes,true,frame,space))collect(planes,false,frame,space);
      for(const [obj,entry] of cache)if(entry.generation!==generation){
        release(entry);
        cache.delete(obj);
      }
      return !!visible.length;
    }catch{dispose();return false}
  }

  // Called before the main renderer with depth writes on, culling and depth
  // testing off, and no program or VAO bound. Keep passthrough alpha intact.
  function draw(vp){
    if(!visible.length)return false;
    try{
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(false,false,false,false);
      gl.useProgram(program);
      gl.uniformMatrix4fv(vpLoc,false,vp);
      // For a perspective projection times a rigid view, row 4.xyz is a
      // unit vector. Remove the view translation from row 3 to recover -B/2.
      const a=vp[2]*vp[3]+vp[6]*vp[7]+vp[10]*vp[11];
      gl.uniform1f(scaleLoc,Math.max(0,(a*vp[15]-vp[14])*.5));
      for(const entry of visible){
        gl.uniformMatrix4fv(modelLoc,false,entry.model);
        gl.bindVertexArray(entry.vao);
        if(entry.elements)gl.drawElements(gl.TRIANGLES,entry.count,gl.UNSIGNED_INT,0);
        else gl.drawArrays(gl.TRIANGLE_FAN,0,entry.count);
      }
      return true;
    }catch{dispose();return false}
    finally{
      gl.bindVertexArray(null);
      gl.useProgram(null);
      gl.colorMask(true,true,true,true);
      gl.disable(gl.DEPTH_TEST);
    }
  }

  function dispose(){
    disabled=true;
    visible.length=0;
    for(const entry of cache.values())release(entry);
    cache.clear();
    if(program)gl.deleteProgram(program);
    program=null;
  }
  return {update,draw,dispose};
}
