// Cast a floor-space ray against indexed XR meshes. Rigid transforms keep
// distances in metres, so all meshes can compete with the same plane hit.
export function meshHit(meshes,origin,dir,limit=Infinity){
  let best=limit,nx,ny,nz;
  for(const {m,vertices:v,indices} of meshes){
    if(!m||!v||!indices)continue;
    // Transform the ray once per mesh. Inverse rotation is the transpose.
    const x=origin[0]-m[12],y=origin[1]-m[13],z=origin[2]-m[14];
    const ox=x*m[0]+y*m[1]+z*m[2],oy=x*m[4]+y*m[5]+z*m[6],oz=x*m[8]+y*m[9]+z*m[10];
    const dx=dir[0]*m[0]+dir[1]*m[1]+dir[2]*m[2];
    const dy=dir[0]*m[4]+dir[1]*m[5]+dir[2]*m[6];
    const dz=dir[0]*m[8]+dir[1]*m[9]+dir[2]*m[10];
    // Two-sided Möller–Trumbore, without allocating per triangle.
    for(let i=0;i+2<indices.length;i+=3){
      const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
      const ax=v[a],ay=v[a+1],az=v[a+2];
      const bx=v[b]-ax,by=v[b+1]-ay,bz=v[b+2]-az;
      const cx=v[c]-ax,cy=v[c+1]-ay,cz=v[c+2]-az;
      const px=dy*cz-dz*cy,py=dz*cx-dx*cz,pz=dx*cy-dy*cx;
      const det=bx*px+by*py+bz*pz;
      if(Math.abs(det)<1e-10)continue;
      const sx=ox-ax,sy=oy-ay,sz=oz-az;
      const u=(sx*px+sy*py+sz*pz)/det;
      if(u< -1e-7||u>1+1e-7)continue;
      const qx=sy*bz-sz*by,qy=sz*bx-sx*bz,qz=sx*by-sy*bx;
      const w=(dx*qx+dy*qy+dz*qz)/det;
      if(w< -1e-7||u+w>1+1e-7)continue;
      const t=(cx*qx+cy*qy+cz*qz)/det;
      if(!(t>.005&&t<best))continue;
      best=t;
      // Orient the triangle normal toward the ray origin before rotating it.
      const sign=det>0?1:-1;
      const iX=(by*cz-bz*cy)*sign,iY=(bz*cx-bx*cz)*sign,iZ=(bx*cy-by*cx)*sign;
      nx=m[0]*iX+m[4]*iY+m[8]*iZ;
      ny=m[1]*iX+m[5]*iY+m[9]*iZ;
      nz=m[2]*iX+m[6]*iY+m[10]*iZ;
    }
  }
  if(best===limit)return null;
  const length=Math.hypot(nx,ny,nz);
  return {t:best,normal:[nx/length,ny/length,nz/length]};
}
