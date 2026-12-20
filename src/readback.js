// A tiny offscreen target for the preview's laser probes. Submit before
// binding the XR layer and setting the eye viewports. Never wait for the GPU.
export function makeReadback(gl,width,height){
  let target,texture,buffer,fence,tag,closed=false;
  const size=width*height*4;

  function init(){
    target=gl.createFramebuffer();
    texture=gl.createTexture();
    buffer=gl.createBuffer();
    if(!target||!texture||!buffer)throw Error('No probe buffers');
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,width,height);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error('Incomplete probe target');
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER,size,gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
  }

  function submit(draw,value){
    if(closed||fence)return false;
    const dither=gl.isEnabled(gl.DITHER);
    try{
      if(!target)init();
      else gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      gl.viewport(0,0,width,height);
      if(dither)gl.disable(gl.DITHER);
      draw();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,0);
      fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(!fence)throw Error('No probe fence');
      gl.flush();
      tag=value;
      return true;
    }catch{dispose();return false}
    finally{
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.bindVertexArray(null);
      gl.useProgram(null);
      if(dither)gl.enable(gl.DITHER);
    }
  }

  function poll(){
    if(!fence)return null;
    try{
      const state=gl.clientWaitSync(fence,0,0);
      if(state===gl.TIMEOUT_EXPIRED)return null;
      if(state!==gl.ALREADY_SIGNALED&&state!==gl.CONDITION_SATISFIED)
        throw Error('Probe read failed');
      gl.deleteSync(fence);
      fence=null;
      const pixels=new Uint8Array(size);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
      try{gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,pixels)}
      finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)}
      const result={pixels,tag};
      tag=null;
      return result;
    }catch{dispose();return null}
  }

  function dispose(){
    if(closed)return;
    closed=true;
    if(fence)gl.deleteSync(fence);
    if(buffer)gl.deleteBuffer(buffer);
    if(target)gl.deleteFramebuffer(target);
    if(texture)gl.deleteTexture(texture);
    fence=tag=null;
  }
  return {submit,poll,dispose};
}
