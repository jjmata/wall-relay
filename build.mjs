import {readFileSync as read,writeFileSync} from 'node:fs';
import {Script} from 'node:vm';
const source=path=>read(path,'utf8');
const moduleCode=(file,exports)=>{
  const js=source(file).replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  return exports?'const {'+exports+'} = (()=>{\n'+js+'\nreturn {'+exports+'};\n})();\n':'(()=>{\n'+js+'\n})();';
};
const js=moduleCode('src/game.js','Relay,goal,nameOf,sub,step,dot,norm,unit,xyz,point,inversePoint,wallFor,sameWall,contains,aim,touching,wallCount,liveWall')+
  moduleCode('src/mesh.js','meshHit')+
  moduleCode('src/lasers.js','buildCourse,setLaserCount,defaultLasers,maxLasers,fitCourse,fitLiveEnd,fitPatch,fitSight,beamPath,lensDepth,LaserAlarm,distanceSquared')+
  moduleCode('src/depth.js','makeDepth,depthGLSL')+
  moduleCode('src/occluders.js','makeOccluders')+
  moduleCode('src/readback.js','makeReadback')+
  moduleCode('src/fitter.js','makeFitter')+
  moduleCode('src/renderer.js','makeRenderer')+moduleCode('src/quest.js','enterRoom')+moduleCode('src/app.js');
new Script('"use strict";\n'+js);
const html=source('src/page.html').replace('/*STYLE*/',()=>source('src/style.css')).replace('<!--TITLE-->',()=>source('src/title.svg')).replace('<!--ROOM-->',()=>source('src/room.svg')).replace('/*APP*/',()=>js);
writeFileSync('index.html',html);
