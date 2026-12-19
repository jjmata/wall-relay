// All geometry is in metres. WebXR supplies each eye's projection and inverse pose.
// Keep the camera layer transparent; the session owner manages clear and viewport.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 extra;
layout(location=2) in float surface;
uniform mat4 vp, model;
uniform float press;
uniform int kind;
out vec3 p, aux;
flat out int part;
void main(){
  p = position;
  aux = extra;
  part = int(surface);
  if(kind == 1 && part >= 5 && part <= 6) p.z -= .024 * press;
  gl_Position = vp * model * vec4(p,1.);
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec3 p, aux;
flat in int part;
uniform int kind, state;
uniform vec3 tint;
uniform float timeSec, press;
uniform sampler2D ink;
out vec4 outColor;

void main(){
  if(kind == 0){ // World-space scan grid with anti-aliased 25 cm subdivisions.
    vec2 grid = aux.xy * 4.;
    vec2 edge = abs(fract(grid - .5) - .5) / max(fwidth(grid), vec2(.001));
    float line = 1. - smoothstep(.3, 1.3, min(edge.x, edge.y));
    float sweep = exp(-abs(grid.y - (mod(timeSec * 3., 15.) - 1.)) * 3.);
    outColor = vec4(.38,.99,.84, (.035 + line * .19 + sweep * .14) * aux.z);
    return;
  }
  if(kind == 2){
    outColor = texture(ink, aux.xy);
    return;
  }
  if(kind == 3){
    outColor = vec4(aux, .9);
    return;
  }
  // 0 placement, 1 active, 2 standby, 3 completed
  bool standby = state == 2;
  float wave = .5 + .5 * sin(timeSec * 4.);
  float radius = length(p.xy);
  vec3 navy = vec3(.048,.084,.15);
  vec3 paper = vec3(1.,.985,.93);
  vec3 accent = state == 3 ? vec3(.12,1.,.68) : tint;
  if(part == 7){
    float energy = standby ? press : 1.;
    float distanceToRim = max(0., radius - .197);
    float pulse = state == 0 ? .228 : .207 + .071 * fract(timeSec * .65);
    float aa = max(.0006, fwidth(radius));
    float ring = (1. - smoothstep(.001, .002 + aa, abs(radius - pulse)))
                * (1. - smoothstep(.219, .294, radius));
    float glow = exp(-distanceToRim * 44.) * (.39 + .19 * wave);
    outColor = vec4(mix(accent, paper, ring * .45), energy * (ring * .83 + glow));
    return;
  }
  vec3 n = normalize(aux);
  vec3 light = normalize(vec3(-.44,.77,.6));
  float sun = max(0., dot(light,n));
  float shine = pow(max(0., dot(n, normalize(light + vec3(0.,0.,1.)))), 32.);
  vec3 c;
  if(part == 0) c = navy * (.75 + sun) + shine * .32; // housing
  else if(part == 1) c = vec3(.64,.7,.75) * (.72 + .61 * sun) + shine * .42;
  else if(part == 2) {
    float tick = step(.83,cos(atan(p.y,p.x) * 40.));
    c = mix(navy * 1.12,vec3(.39,.45,.51), tick * .62);
  }
  else if(part == 3) c = standby ? tint * .55 : mix(accent,paper,.55 + .32 * wave);
  else if(part == 4) c = navy * .57; // gasket
  else {
    c = tint * (.81 + .32 * sun + .13 * p.y / .16) + shine * .39;
    if(part == 6){
      vec2 uv = p.xy / .316 + .5;
      float label = texture(ink, uv).a;
      float shadow = texture(ink, uv + vec2(.0,.012)).a;
      c += vec3(.14) * smoothstep(.015,.15,p.y);
      c = mix(c,navy,shadow * .52);
      c = mix(c,paper,label);
    }
  }
  if(standby) c = mix(c, navy, .53);
  if(state == 3) c = mix(c,accent,.27);
  c = mix(c,paper,press * .67);
  outColor = vec4(c, state == 0 ? .66 : 1.);
}`;

const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const palette = {A:[1,.329,.176], B:[.149,.722,.988]};
const modes = {ghost:0,active:1,idle:2,success:3};

function program(gl) {
  const result = gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(result,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(result));
  return result;
}

function multiply(out,a,b) {
  for(let j=0;j<16;j+=4) for(let i=0;i<4;i++)
    out[j+i] = a[i]*b[j] + a[i+4]*b[j+1] + a[i+8]*b[j+2] + a[i+12]*b[j+3];
  return out;
}

// The rings, bevels, lip and spring-loaded key share one revolved mesh.
function buttonMesh() {
  const result = [];
  const profile = [
    // Radius, height, material of the segment ending at this point.
    [.196,0], [.203,.008,0], [.203,.018,0], [.199,.024,1], [.193,.028,1],
    [.186,.028,2], [.178,.028,3], [.175,.028,1], [.161,.028,4],
    [.161,.015,4], [.144,.015,4], [.157,.018,5], [.157,.051,5],
    [.156,.057,5], [.151,.063,5], [.143,.067,5], [.135,.068,5], [0,.068,6]
  ];
  for(let j=1;j<profile.length;j++){
    const [r,z,mat] = profile[j], [r0,z0] = profile[j-1];
    function corner(i,r1,z1){
      const a=i*Math.PI/40, x=Math.cos(a), y=Math.sin(a);
      result.push(r1*x,r1*y,z1, (z-z0)*x,(z-z0)*y,r0-r1,mat);
    }
    for(let i=0;i<80;i++){
      corner(i,r0,z0); corner(i+1,r0,z0); corner(i,r,z);
      if(r>0){ corner(i,r,z); corner(i+1,r0,z0); corner(i+1,r,z); }
    }
  }
  return result;
}

function quad(w,h,z,part) {
  const data = [];
  for(const [u,v] of [[0,0],[1,0],[1,1],[1,1],[0,1],[0,0]])
    data.push((u-.5)*w,(v-.5)*h,z,u,v,0,part);
  return data;
}

function createSurface(width,height) {
  const c=document.createElement('canvas');
  c.width=width;
  c.height=height;
  return c.getContext('2d');
}
function letterCanvas(letter) {
  const ctx=createSurface(512,512);
  ctx.fillStyle='white';
  ctx.textAlign='center';
  ctx.font='900 340px Arial,sans-serif';
  const m=ctx.measureText(letter);
  ctx.fillText(letter,256,256+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2);
  return ctx.canvas;
}

function paintHud(ctx,{title,detail,progress,accent}){
  const color = accent==='A' ? '#ff6036' : accent==='B' ? '#35c3ff' : '#77f5ce';
  ctx.clearRect(0,0,1024,244);
  ctx.beginPath();
  ctx.roundRect(3,3,1018,238,36);
  ctx.fillStyle='rgba(10,22,39,.95)';
  ctx.fill();
  ctx.lineWidth=4;
  ctx.strokeStyle='rgba(238,251,255,.58)';
  ctx.stroke();
  ctx.textAlign='center';
  ctx.fillStyle='#fffdf4';
  ctx.font='900 64px Arial,sans-serif';
  ctx.fillText(title,512,90,948);
  ctx.fillStyle='#eef7fc';
  ctx.font='bold 39px Arial,sans-serif';
  ctx.fillText(detail,512,154,964);
  for(let i=0;i<6;i++){
    ctx.beginPath();
    ctx.roundRect(50+i*156,191,144,14,7);
    ctx.fillStyle = i<progress ? color : '#3b5061';
    ctx.fill();
  }
}

// WebXR planes are convex hulls. Measure horizontal distance along the wall
// so the projected grid stays square on angled as well as axis-aligned walls.
function scanMesh(walls) {
  const data = [];
  for(const {points,highlight} of walls){
    if(points.length<3)continue;
    const [x,,z]=points[0];
    let dx=0,dz=0,max=0;
    for (const p of points) {
      const len=Math.hypot(p[0]-x,p[2]-z);
      if(len>max){max=len; dx=(p[0]-x)/len; dz=(p[2]-z)/len;}
    }
    function add(p){
      data.push(...p,(p[0]-x)*dx+(p[2]-z)*dz,p[1],highlight ? 1.55 : .75,0);
    }
    for(let i=2;i<points.length;i++){
      add(points[0]);add(points[i-1]);add(points[i]);
    }
  }
  return data;
}

function pointerMesh(walls,rays,tips) {
  const data = [];
  function line(a,b,w,color) {
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
    const len=Math.hypot(x,y,z);
    if(len<.0001)return;
    const d=Math.hypot(x,z);
    const u=d>1e-5?[z/d,0,-x/d]:[1,0,0];
    const v=[y*u[2]/len,(z*u[0]-x*u[2])/len,-y*u[0]/len];
    function add(p,i){
      const a=i*Math.PI/3, c=w*Math.cos(a), s=w*Math.sin(a);
      for(let k=0;k<3;k++)data.push(p[k]+c*u[k]+s*v[k]);
      data.push(...color,0);
    }
    for(let i=0;i<6;i++){
      add(a,i);add(b,i);add(b,i+1);add(b,i+1);add(a,i+1);add(a,i);
    }
  }
  const mint=[.38,1,.86],ivory=[1,.99,.95];
  for(const {points,highlight} of walls){
    for(let i=0;i<points.length;i++)
      line(points[i],points[(i+1)%points.length],highlight ? .004 : .002,mint);
  }
  for(const ray of rays) line(ray.from,ray.to,.0022,ray.valid ? mint : ivory);
  for(const [x,y,z] of tips) {
    // Small faceted cursor with a visible top and bottom from any angle.
    for(const sign of [-1,1])for(let i=0;i<8;i++){
      data.push(x,y+sign*.014,z,...ivory,0);
      for(const a of [i*Math.PI/4,(i+1)*Math.PI/4])
        data.push(x+.013*Math.cos(a),y,z+.013*Math.sin(a),...mint,0);
    }
  }
  return data;
}

export function makeRenderer(gl) {
  const shader=program(gl), uniforms={}, meshes=[], textures=[];
  for(const name of ['vp','model','press','kind','timeSec','tint','state','ink'])
    uniforms[name]=gl.getUniformLocation(shader,name);

  function mesh(verts){
    const vao=gl.createVertexArray(), buffer=gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for(let i=0;i<3;i++){
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,i===2?1:3,gl.FLOAT,false,28,i*12);
    }
    const m={vao,buffer,count:0};
    if(verts){
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
      m.count=verts.length/7;
    }
    meshes.push(m);
    return m;
  }
  function stream(m,verts) {
    m.count=verts.length/7;
    if(m.count===0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER,m.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STREAM_DRAW);
  }
  function updateImage(tex,canvas,mipmaps=false){
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    if(mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
  }
  function image(canvas,mipmaps=false){
    const t=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    updateImage(t,canvas,mipmaps);
    textures.push(t);
    return t;
  }
  const button=mesh(buttonMesh()), glow=mesh(quad(.6,.6,.004,7));
  const panel=mesh(quad(.88,.21,0,0)), guides=mesh(), lines=mesh();
  const hudCtx=createSurface(1024,244);
  gl.activeTexture(gl.TEXTURE0);
  const hudImage=image(hudCtx.canvas);
  const letters={A:image(letterCanvas('A'),true),B:image(letterCanvas('B'),true)};
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER,null);
  gl.bindTexture(gl.TEXTURE_2D,null);
  const vp=new Float32Array(16), pose=new Float32Array(identity);
  let lastTime=-1, lastHud='', previous;

  function render(m,kind,matrix) {
    if(!m.count)return;
    gl.uniform1i(uniforms.kind,kind);
    gl.uniformMatrix4fv(uniforms.model,false,matrix);
    gl.bindVertexArray(m.vao);
    gl.drawArrays(gl.TRIANGLES,0,m.count);
  }

  function draw(view,items,time) {
    const {walls=[],pads=[],rays=[],tips=[],hud}=items;
    gl.activeTexture(gl.TEXTURE0);
    // Both eyes share dynamic vertices and the same HUD texture.
    if(time!==lastTime || items!==previous){
      stream(guides,scanMesh(walls));
      stream(lines,pointerMesh(walls,rays,tips));
      lastTime=time;
      previous=items;
    }
    if(hud){
      const key=[hud.title,hud.detail,hud.progress,hud.accent].join('|');
      if(lastHud!==key){
        paintHud(hudCtx,hud);
        updateImage(hudImage,hudCtx.canvas);
        lastHud=key;
      }
    }
    gl.useProgram(shader);
    gl.uniform1i(uniforms.ink,0);
    gl.uniform1f(uniforms.timeSec,time%3600);
    gl.uniformMatrix4fv(uniforms.vp,false,multiply(vp,view.projectionMatrix,view.transform.inverse.matrix));
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.bindTexture(gl.TEXTURE_2D,hudImage);
    render(guides,0,identity);
    gl.enable(gl.CULL_FACE);
    for(const pad of pads){
      const [x,,z]=pad.normal, scale=1/(Math.hypot(x,z)||1);
      pose[0]=pose[10]=z*scale;
      pose[2]=-x*scale;
      pose[8]=x*scale;
      pose.set(pad.center,12);
      gl.uniform1i(uniforms.state,modes[pad.state]);
      gl.uniform3fv(uniforms.tint,palette[pad.letter]);
      gl.uniform1f(uniforms.press,pad.hit||0);
      gl.bindTexture(gl.TEXTURE_2D,letters[pad.letter]);
      gl.depthMask(false);
      if(pad.state!=='idle' || pad.hit>0)render(glow,1,pose);
      gl.depthMask(true);
      render(button,1,pose);
    }
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);
    render(lines,3,identity);
    gl.disable(gl.DEPTH_TEST);
    if(hud){
      gl.bindTexture(gl.TEXTURE_2D,hudImage);
      render(panel,2,hud.matrix);
    }
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
    gl.disable(gl.BLEND);
    gl.useProgram(null);
  }

  function dispose() {
    for(const m of meshes){
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.buffer);
    }
    for(const t of textures)gl.deleteTexture(t);
    gl.deleteProgram(shader);
    previous=null;
  }
  return {draw,dispose};
}
