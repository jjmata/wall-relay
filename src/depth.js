// Both the game shader and the preview's surface probes use this conversion.
// Inputs are bottom-left eye UVs. Quest's native GPU array contains projected
// depths. Standard linear buffers use top-left WebXR depth coordinates.
export const depthGLSL = `
uniform highp sampler2D depth2D;
uniform highp sampler2DArray depthArray;
uniform int depthLayer, depthMode;
uniform float depthScale, depthNear;
uniform mat4 depthTransform;
uniform vec2 depthStep;

float realDepth(vec2 uv){
  if(depthNear <= 0.) uv = (depthTransform * vec4(uv.x,1.-uv.y,0.,1.)).xy;
  if(any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.)))) return 0.;
  vec4 sampleValue = depthLayer < 0 ? textureLod(depth2D,uv,0.)
    : textureLod(depthArray,vec3(uv,float(depthLayer)),0.);
  float raw = sampleValue.r;
  if(depthMode == 2) raw = dot(sampleValue.ra,vec2(255.,65280.));
  if(depthMode == 3) raw = dot(sampleValue.rg,vec2(255.,65280.));
  if(!(raw > 0.)) return 0.;
  if(depthNear > 0.) return raw < 1. ? depthScale * depthNear / (1.-raw) : 0.;
  return raw * depthScale;
}`;

const identity=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

export function makeDepth(gl,session){
  const locations=new Map(),eyes=new Map(),cpuTextures=[];
  let gpu,packed,binding,available=false;
  try{
    // Optional WebXR attributes can throw if permission was not granted.
    const usage=session.depthUsage,format=session.depthDataFormat;
    gpu=usage==='gpu-optimized';
    packed=format==='luminance-alpha';
    if(gpu)binding=new XRWebGLBinding(session,gl);
    available=(gpu||usage==='cpu-optimized')&&(!format||format==='float32'||packed);
  }catch{}

  // Complete, distinct sampler bindings are required even on frames without
  // depth. Never change parameters on the browser-owned textures.
  const flat=gl.createTexture(),array=gl.createTexture(),sampler=gl.createSampler();
  for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.samplerParameteri(sampler,key,gl.NEAREST);
  for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.samplerParameteri(sampler,key,gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D,flat);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.R8,1,1);
  gl.bindTexture(gl.TEXTURE_2D,null);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY,array);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.R8,1,1,1);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);

  function upload(info,i){
    const {width,height,data}=info;
    const pixels=packed?new Uint8Array(data):new Float32Array(data);
    if(pixels.length!==width*height*(packed?2:1))return;
    const texture=cpuTextures[i]??=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    try{
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      gl.texImage2D(gl.TEXTURE_2D,0,packed?gl.RG8:gl.R32F,width,height,0,
        packed?gl.RG:gl.RED,packed?gl.UNSIGNED_BYTE:gl.FLOAT,pixels);
    }finally{
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
      gl.bindTexture(gl.TEXTURE_2D,null);
    }
    return texture;
  }
  function begin(frame,views){
    eyes.clear();
    if(!available||!views.length)return false;
    try{
      let shared;
      for(const [i,view] of views.entries()){
        const info=shared||(gpu?binding.getDepthInformation(view):frame.getDepthInformation(view));
        if(!info||!(info.width>0&&info.height>0&&info.rawValueToMeters>0))break;
        const native=gpu&&!packed&&info.depthNear>0;
        const layered=gpu&&(info.textureType==='texture-array'||(!info.textureType&&native));
        // Quest exposes a single native array for both eyes. Other runtimes
        // may have distinct per-eye images and coordinate transforms.
        if(native&&layered)shared=info;
        const texture=gpu?info.texture:upload(info,i);
        if(!texture)break;
        eyes.set(view,{texture,layer:layered?(shared?i:(info.imageIndex??i)):-1,
          mode:packed?(gpu?2:3):1,near:native?info.depthNear:0,scale:info.rawValueToMeters,
          transform:native?identity:info.normDepthBufferFromNormView?.matrix||identity,
          width:info.width,height:info.height});
      }
    }catch{eyes.clear()}
    // Avoid binocular rivalry if just one of two views loses tracking.
    if(eyes.size!==views.length)eyes.clear();
    return eyes.size>0;
  }
  function bind(program,view){
    let u=locations.get(program);
    if(!u){
      u={};
      for(const n of ['depth2D','depthArray','depthLayer','depthMode','depthScale','depthNear','depthTransform','depthStep'])
        u[n]=gl.getUniformLocation(program,n);
      locations.set(program,u);
      gl.uniform1i(u.depth2D,1);
      gl.uniform1i(u.depthArray,2);
    }
    const d=eyes.get(view);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindSampler(1,sampler);
    gl.bindTexture(gl.TEXTURE_2D,d?.layer===-1?d.texture:flat);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindSampler(2,sampler);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,d?.layer>=0?d.texture:array);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.depthMode,d?.mode||0);
    if(!d)return;
    gl.uniform1i(u.depthLayer,d.layer);
    gl.uniform1f(u.depthNear,d.near);
    gl.uniform1f(u.depthScale,d.scale);
    gl.uniformMatrix4fv(u.depthTransform,false,d.transform);
    gl.uniform2f(u.depthStep,1/d.width,1/d.height);
  }
  function end(){
    eyes.clear();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.bindSampler(1,null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);
    gl.bindSampler(2,null);
    gl.activeTexture(gl.TEXTURE0);
  }
  function dispose(){
    end();
    for(const t of [flat,array,...cpuTextures])gl.deleteTexture(t);
    gl.deleteSampler(sampler);
    locations.clear();
  }
  return {begin,bind,end,dispose};
}
