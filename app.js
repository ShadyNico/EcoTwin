const $=id=>document.getElementById(id);
const state={rain:35,duration:1,blockage:true,drain:true,water:true,streetMode:false,nino:false,saved:0,progress:0,running:false,houseLayer:true,permeable:false,rainGardens:false,drainUpgrade:false,selectedArea:{lat:-.253734,lng:-79.176284,x:0,z:0,radius:500}};
const THREE=window.THREE;
let scene,camera,renderer,orbit,rainPoints,rainPositions,cityRoot,terrainMesh,buildingsMesh,roadsMesh,cityBounds,cityBaseY=0,cityWidth=3000,cityDepth=3000,cityBuildingCount=0,waterRuns=[],puddles=[],roadLabels=[],buildingZones=[],locationMap,locationMarker,locationAreaCircle,selectionRing,sectorFloodSheet,sectorFloodRadius=0,demData,demBase=0,infillHouseCount=0,infillMeshes=[],infillHouseDetails=[],houseFloodBands;
const SD_CENTER={lat:-.253734,lng:-79.176284},SD_BOUNDS={south:-.267304,west:-79.189754,north:-.240164,east:-79.162814};
let flowField=null,evacLine=null,evacMarkers=[],agentResult=null,agentSig='';
let sunLight=null,sky=null,composer=null,useComposer=false,ssaoPass=null,smaaPass=null,envRT=null;

function mat(color,roughness=.82,extra={}){return new THREE.MeshStandardMaterial({color,roughness,...extra});}
function rebuildTriangles(mesh,keepTriangle){const old=mesh.geometry;if(old.index)return 0;const pos=old.getAttribute('position'),attrs=Object.keys(old.attributes).map(name=>[name,old.getAttribute(name)]),keep=[];for(let i=0;i<pos.count;i+=3)if(keepTriangle(i)){keep.push(i,i+1,i+2);}const next=new THREE.BufferGeometry();for(const [name,a]of attrs){const arr=new a.array.constructor(keep.length*a.itemSize);let k=0;for(const i of keep)for(let c=0;c<a.itemSize;c++)arr[k++]=a.array[i*a.itemSize+c];next.setAttribute(name,new THREE.BufferAttribute(arr,a.itemSize,a.normalized));}next.computeBoundingBox();next.computeBoundingSphere();mesh.geometry.dispose();mesh.geometry=next;return keep.length/3;}
function keepTerrainTop(mesh){const p=mesh.geometry.getAttribute('position');rebuildTriangles(mesh,i=>{const ax=p.getX(i+1)-p.getX(i),ay=p.getY(i+1)-p.getY(i),az=p.getZ(i+1)-p.getZ(i),bx=p.getX(i+2)-p.getX(i),by=p.getY(i+2)-p.getY(i),bz=p.getZ(i+2)-p.getZ(i),ny=az*bx-ax*bz,nx=ay*bz-az*by,nz=ax*by-ay*bx,l=Math.hypot(nx,ny,nz);return l>0&&ny/l>.92;});}
function demElevation(x,z){if(!demData)return demBase;const [minX,maxX,minZ,maxZ]=demData.extentMeters,cols=demData.cols,rows=demData.rows,u=THREE.MathUtils.clamp((x-minX)/(maxX-minX)*(cols-1),0,cols-1),v=THREE.MathUtils.clamp((z-minZ)/(maxZ-minZ)*(rows-1),0,rows-1),i=Math.floor(u),j=Math.floor(v),i2=Math.min(cols-1,i+1),j2=Math.min(rows-1,j+1),fx=u-i,fy=v-j,a=demData.values[j][i]*(1-fx)+demData.values[j][i2]*fx,b=demData.values[j2][i]*(1-fx)+demData.values[j2][i2]*fx;return a*(1-fy)+b*fy;}
function fitMeshToDem(mesh,mode='feature'){const p=mesh.geometry.getAttribute('position'),v=new THREE.Vector3();for(let i=0;i<p.count;i++){const oldY=p.getY(i);v.set(p.getX(i),oldY,p.getZ(i));mesh.localToWorld(v);const delta=(demElevation(v.x,v.z)-demBase)/10000,baseY=mode==='terrain' ? 0.005 : mode==='road' ? 0.00502 : oldY;p.setY(i,baseY+delta);}p.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingBox();mesh.geometry.computeBoundingSphere();}
function flattenToLawn(mesh){fitMeshToDem(mesh,'road');}
function pruneThinBoundaryWalls(mesh){const pos=mesh.geometry.getAttribute('position');if(mesh.geometry.index||pos.count%3)return 0;const n=pos.count,parent=new Int32Array(n),idByKey=new Map(),vertexId=new Int32Array(n);for(let i=0;i<n;i++){parent[i]=i;const key=`${Math.round(pos.getX(i)*1e6)},${Math.round(pos.getY(i)*1e6)},${Math.round(pos.getZ(i)*1e6)}`;let id=idByKey.get(key);if(id===undefined){id=i;idByKey.set(key,id);}vertexId[i]=id;}
 const find=x=>{let r=x;while(parent[r]!==r)r=parent[r];while(parent[x]!==x){const next=parent[x];parent[x]=r;x=next;}return r;};for(let i=0;i<n;i+=3){let a=find(vertexId[i]),b=find(vertexId[i+1]),c=find(vertexId[i+2]);if(a!==b)parent[b]=a;if(a!==c)parent[c]=a;}
 const stats=new Map();for(let i=0;i<n;i+=3){const root=find(vertexId[i]);let s=stats.get(root);if(!s){s={tris:0,minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity,minZ:Infinity,maxZ:-Infinity};stats.set(root,s);}s.tris++;for(let j=i;j<i+3;j++){const x=pos.getX(j),y=pos.getY(j),z=pos.getZ(j);s.minX=Math.min(s.minX,x);s.maxX=Math.max(s.maxX,x);s.minY=Math.min(s.minY,y);s.maxY=Math.max(s.maxY,y);s.minZ=Math.min(s.minZ,z);s.maxZ=Math.max(s.maxZ,z);}}
 const worldScale=mesh.getWorldScale(new THREE.Vector3()),wallRoots=new Set();for(const [root,s]of stats){const height=(s.maxY-s.minY)*worldScale.y,horizontal=Math.max((s.maxX-s.minX)*worldScale.x,(s.maxZ-s.minZ)*worldScale.z);if(height<=3.5&&horizontal>=8&&s.tris<=80)wallRoots.add(root);else{const w=(s.maxX-s.minX)*worldScale.x,d=(s.maxZ-s.minZ)*worldScale.z;if(w*d>20&&height>3){const center=mesh.localToWorld(new THREE.Vector3((s.minX+s.maxX)/2,(s.minY+s.maxY)/2,(s.minZ+s.maxZ)/2));buildingZones.push({minY:center.y-height/2,maxY:center.y+height/2,width:w,depth:d,x:center.x,z:center.z});}}}
 const kept=rebuildTriangles(mesh,i=>!wallRoots.has(find(vertexId[i])));return wallRoots.size;}
function box(parent,x,y,z,w,h,d,material,cast=true){const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);mesh.castShadow=cast;mesh.receiveShadow=true;parent.add(mesh);return mesh;}
function groundLabel(text,x,y,z,scale=1){const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;const ctx=canvas.getContext('2d');ctx.fillStyle='rgba(20,35,32,.76)';ctx.beginPath();ctx.roundRect(6,6,500,84,18);ctx.fill();ctx.fillStyle='#e1eddf';ctx.font='600 34px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,256,48);const texture=new THREE.CanvasTexture(canvas);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false}));sprite.position.set(x,y,z);sprite.scale.set(5.1*scale,.96*scale,1);scene.add(sprite);return sprite;}
function createHouse(x,z,index){
 const group=new THREE.Group();group.position.set(x,0,z);scene.add(group);
 const w=2.7+(index%3)*.25,d=2.5+(index%2)*.22,h=1.65+(index%4)*.18;const zone={x,z,w,d,h,roofHeight:h+.78};buildingZones.push(zone);
 const wallColors=[0xf1e7ce,0xe3dcc5,0xe8e1d2,0xdccfb2,0xeee5d2];
 const bodyMat=mat(wallColors[index%wallColors.length]);box(group,0,h/2,0,w,h,d,bodyMat,true);zone.bodyMat=bodyMat;zone.bodyColor=bodyMat.color.clone();
 // Gabled roof: two broad sloping planes with a short ridge.
 const roofColors=[0x9b5849,0xb3734f,0x667b80,0x86615a,0xb59a68], roofY=h+.78;
 const roofGeo=new THREE.BufferGeometry();const v=[-w*.62,h,-d*.62, w*.62,h,-d*.62,0,roofY,0, -w*.62,h,d*.62,0,roofY,0, w*.62,h,d*.62];
 roofGeo.setAttribute('position',new THREE.Float32BufferAttribute(v,3));roofGeo.setIndex([0,1,2,3,4,5]);roofGeo.computeVertexNormals();
 const roofMat=mat(roofColors[index%roofColors.length]);const roof=new THREE.Mesh(roofGeo,[roofMat,roofMat]);roof.material.forEach(m=>m.side=THREE.DoubleSide);roof.castShadow=true;group.add(roof);zone.roofMat=roofMat;zone.roofColor=roofMat.color.clone();
 const ringMat=new THREE.MeshBasicMaterial({color:0x5ce0e5,transparent:true,opacity:0,depthWrite:false});zone.waterline=[box(group,0,.12,d/2+.035,w,.055,.035,ringMat,false),box(group,0,.12,-d/2-.035,w,.055,.035,ringMat,false),box(group,w/2+.035,.12,0,.035,.055,d,ringMat,false),box(group,-w/2-.035,.12,0,.035,.055,d,ringMat,false)];zone.waterline.forEach(m=>m.visible=false);
 const glass=mat(0x8bc3c8,.35,{metalness:.05});
 for(const wx of [-.72,.72]){const win=box(group,wx,.98,d/2+.012,.38,.43,.035,glass,false);win.castShadow=false;}
 box(group,0,.52,d/2+.022,.36,.82,.055,mat(0x806449),false);
 // little front walk and garden patch
 box(group,0,.025,d/2+1,.85,.04,1.35,mat(0xb9b395),false);
 return group;
}
function createTree(x,z,size=1){const group=new THREE.Group();group.position.set(x,0,z);scene.add(group);const bark=mat(0x795c40);const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.13*size,.18*size,1.15*size,7),bark);trunk.position.y=.58*size;trunk.castShadow=true;group.add(trunk);const greens=[0x488052,0x5f955a,0x76a460];for(let i=0;i<3;i++){const crown=new THREE.Mesh(new THREE.SphereGeometry((.52+i%2*.08)*size,9,7),mat(greens[i]));crown.position.set((i-1)*.19*size,1.32*size+(i===1?.26*size:0),((i%2)-.5)*.16*size);crown.castShadow=true;group.add(crown);}return group;}
function createPark(cx=20,cz=-10){
 const lawn=mat(0x4f8954);parkGround=box(scene,cx,.035,cz,17,.08,16,lawn,false);
 const pathMat=mat(0xd9d1aa);box(scene,cx,.09,cz,1.15,.06,15,pathMat,false);box(scene,cx,.095,cz,15,.06,1.05,pathMat,false);
 // playground and sand base
 box(scene,cx+4,.12,cz-3,4.4,.14,3.2,mat(0xd2b477),false);box(scene,cx+4,.28,cz-3,2.5,.38,1.65,mat(0xc66e5b),false);
 const pond=new THREE.Mesh(new THREE.CircleGeometry(1.45,28),mat(0x52b4c3,.23,{transparent:true,opacity:.9}));pond.rotation.x=-Math.PI/2;pond.position.set(cx-4,.11,cz+4);scene.add(pond);
 for(const [dx,dz,s]of [[-7,-6,.9],[7,-6,1],[-7,6,1],[7,6,.9],[-3,-6,.8],[3,6,.8]])createTree(cx+dx,cz+dz,s);
 groundLabel('PARQUE DEL BARRIO',cx,.65,cz-7,.8);
}
function makeStreet(){
 const asphalt=mat(0x3b494d),sidewalk=mat(0xb4ad90),line=mat(0xd9c878),white=mat(0xe4dfc9);
 // soft grassy city ground and light sidewalks beneath every road.
 
 for(const x of [-30,-10,10,30]){
  box(scene,x,.015,0,4.2,.12,52,asphalt,false);
  box(scene,x-2.34,.045,0,.45,.13,52,sidewalk,false);box(scene,x+2.34,.045,0,.45,.13,52,sidewalk,false);
  for(let z=-23;z<24;z+=4.2)box(scene,x,.083,z,.09,.015,1.75,line,false);
 }
 for(const z of [-20,0,20]){
  box(scene,0,.017,z,72,.12,4.2,asphalt,false);
  box(scene,0,.045,z-2.34,72,.13,.45,sidewalk,false);box(scene,0,.045,z+2.34,72,.13,.45,sidewalk,false);
  for(let x=-34;x<35;x+=4.2)box(scene,x,.083,z,.0+1.75,.015,.09,line,false);
 }
 // crosswalk stripes at the main intersections
 for(const x of [-30,-10,10,30])for(const z of [-20,0,20])for(let i=-2;i<=2;i++){
  box(scene,x+i*.48,.091,z-2.55,.28,.016,.72,white,false);box(scene,x-2.55,.091,z+i*.48,.72,.016,.28,white,false);
 }
 // storm drains and manhole details, repeated along curbs
 const drain=mat(0x29383a,.65),metal=mat(0x9aab9f,.58,{metalness:.2});
 for(const x of [-30,-10,10,30])for(const z of [-14,-7,7,14]){box(scene,x+1.65,.1,z,.58,.025,.3,drain,false);for(let k=0;k<3;k++)box(scene,x+1.65,.116,z-.1+k*.1,.48,.012,.018,metal,false);}
 for(const z of [-20,0,20])for(const x of [-25,-18,-3,4,17,24]){const cover=new THREE.Mesh(new THREE.CircleGeometry(.32,12),metal);cover.rotation.x=-Math.PI/2;cover.position.set(x,.091,z+1.6);scene.add(cover);}
}
function buildCity(){
 const groundMat=mat(0x81966f);box(scene,0,-.22,0,80,.36,60,groundMat,false);
 makeStreet();
 // six compact blocks; the upper-right one is the neighborhood park.
 const centers=[[-20,-10], [0,-10],[-20,10],[0,10],[20,10]];let n=0;
 for(const [cx,cz]of centers){for(const dx of [-2.35,2.35])for(const dz of [-4.2,4.2])createHouse(cx+dx,cz+dz,n++);}
 createPark();
 // street trees, lamps and two bus stops give the block a human scale.
 for(const z of [-18,-2,2,18])for(const x of [-28,-12,-8,12,28])createTree(x,z,.62);
 const poleMat=mat(0x46534d),lampMat=new THREE.MeshStandardMaterial({color:0xffe5a6,emissive:0x775522,emissiveIntensity:.5});
 for(const [x,z]of [[-12,-2],[12,2],[-28,18],[28,-18]]){const pole=new THREE.Mesh(new THREE.CylinderGeometry(.055,.08,3.1,7),poleMat);pole.position.set(x,1.6,z);pole.castShadow=true;scene.add(pole);box(scene,x+.32,3.1,z,.75,.1,.14,poleMat);const bulb=new THREE.Mesh(new THREE.SphereGeometry(.13,8,8),lampMat);bulb.position.set(x+.67,3,z);scene.add(bulb);}
 roadLabels=[groundLabel('AV. LOS ARRAYANES',-20,.35,-20),groundLabel('CALLE DEL PARQUE',0,.35,0),groundLabel('AV. VALLE VERDE',20,.35,20)];roadLabels.forEach(s=>s.visible=false);
 makeFloodNetwork();makeRain();
}
function markRoadCells(mesh,cells,cell=18){if(!mesh)return;const p=mesh.geometry.getAttribute('position'),idx=mesh.geometry.index?.array,world=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),mark=(x,z)=>cells.add(`${Math.floor(x/cell)},${Math.floor(z/cell)}`);for(let t=0;t<(idx?idx.length:p.count);t+=3){const ia=idx?idx[t]:t,ib=idx?idx[t+1]:t+1,ic=idx?idx[t+2]:t+2;a.set(p.getX(ia),p.getY(ia),p.getZ(ia));b.set(p.getX(ib),p.getY(ib),p.getZ(ib));c.set(p.getX(ic),p.getY(ic),p.getZ(ic));mesh.localToWorld(a);mesh.localToWorld(b);mesh.localToWorld(c);mark(a.x,a.z);mark(b.x,b.z);mark(c.x,c.z);mark((a.x+b.x)/2,(a.z+b.z)/2);mark((b.x+c.x)/2,(b.z+c.z)/2);mark((c.x+a.x)/2,(c.z+a.z)/2);mark((a.x+b.x+c.x)/3,(a.z+b.z+c.z)/3);}}
function addCityInfill(){
 if(!buildingsMesh||!roadsMesh)return 0;
 const cell=18,roadCells=new Set();markRoadCells(roadsMesh,roadCells,cell);
 const existing=buildingZones.slice(),placed=[],target=420,[minX,maxX,minZ,maxZ]=demData?.extentMeters??[-cityWidth/2,cityWidth/2,-cityDepth/2,cityDepth/2];
 for(let z=minZ+28;z<maxZ-28&&placed.length<target;z+=42)for(let x=minX+28;x<maxX-28&&placed.length<target;x+=42){
  const hash=Math.abs(Math.sin(x*12.9898+z*78.233)*43758.5453)%1;if(hash<.17)continue;
  const jx=(hash-.5)*13,jz=(Math.abs(Math.sin(x*7.12+z*4.3)*997)%1-.5)*13,px=x+jx,pz=z+jz;
  if(roadCells.has(`${Math.floor(px/cell)},${Math.floor(pz/cell)}`))continue;
  let nearest=Infinity,urban=false;for(const b of existing){const d=Math.hypot(px-b.x,pz-b.z);if(d<nearest)nearest=d;if(d<115)urban=true;if(nearest<18)break;}
  if(!urban||nearest<18)continue;
  if(Math.abs(demElevation(px+22,pz)-demElevation(px-22,pz))>12||Math.abs(demElevation(px,pz+22)-demElevation(px,pz-22))>12)continue;
  const i=placed.length,w=10+(i%3)*1.5,d=9+(i%2),h=4.6+(i%4)*.55;placed.push({x:px,z:pz,y:groundAt(px,pz),i,w,d,h});existing.push({x:px,z:pz,width:w,depth:d});
 }
 if(!placed.length)return 0;
 const bodyGeo=new THREE.BoxGeometry(12,5.2,10),bodies=new THREE.InstancedMesh(bodyGeo,new THREE.MeshStandardMaterial({color:0xffffff,roughness:.9}),placed.length),roofGeo=new THREE.BufferGeometry();
 const verts=[-.53,0,-.52,.53,0,-.52,0,.28,-.52,-.53,0,.52,.53,0,.52,0,.28,.52];roofGeo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));roofGeo.setIndex([0,2,1,3,4,5,0,1,4,0,4,3,0,3,5,0,5,2,2,5,4,2,4,1]);roofGeo.computeVertexNormals();
 const roofs=new THREE.InstancedMesh(roofGeo,new THREE.MeshStandardMaterial({color:0xffffff,roughness:.8}),placed.length),obj=new THREE.Object3D(),bodyColors=[0xe3d3b9,0xd5dfe0,0xd9c5a5,0xe5dfd2,0xc9d8d1],roofColors=[0x88574b,0x99654f,0x566e72,0x9e7c59];
 for(let i=0;i<placed.length;i++){const p=placed[i];obj.position.set(p.x,p.y+p.h/2,p.z);obj.scale.set(p.w/12,p.h/5.2,p.d/10);obj.updateMatrix();bodies.setMatrixAt(i,obj.matrix);bodies.setColorAt(i,new THREE.Color(bodyColors[i%bodyColors.length]));obj.position.set(p.x,p.y+p.h,p.z);obj.scale.set(p.w/12,8,p.d/10);obj.updateMatrix();roofs.setMatrixAt(i,obj.matrix);roofs.setColorAt(i,new THREE.Color(roofColors[i%roofColors.length]));buildingZones.push({x:p.x,z:p.z,width:p.w,depth:p.d,minY:p.y,maxY:p.y+p.h+2.8,procedural:true});}
 bodies.instanceMatrix.needsUpdate=true;roofs.instanceMatrix.needsUpdate=true;bodies.castShadow=true;bodies.receiveShadow=true;roofs.castShadow=true;
 houseFloodBands=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0x087eae,transparent:true,opacity:.9,depthWrite:false}),placed.length*4);houseFloodBands.frustumCulled=false;const hidden=new THREE.Object3D();hidden.scale.set(0,0,0);hidden.updateMatrix();for(let i=0;i<placed.length*4;i++)houseFloodBands.setMatrixAt(i,hidden.matrix);houseFloodBands.instanceMatrix.needsUpdate=true;
 infillHouseDetails=placed;infillMeshes=[bodies,roofs,houseFloodBands];scene.add(bodies,roofs,houseFloodBands);infillHouseCount=placed.length;return placed.length;
}
function basinFallback(){return Array.from({length:16},(_,i)=>({x:((i%4)-1.5)*420,z:(Math.floor(i/4)-1.5)*420,relief:.5}));}
function computeFlowField(){if(!demData)return null;const {rows,cols,values}=demData,acc=new Float64Array(rows*cols).fill(1),order=[];for(let j=0;j<rows;j++)for(let i=0;i<cols;i++)order.push([values[j][i],i,j]);order.sort((a,b)=>b[0]-a[0]);const nbrs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];for(const [h,i,j]of order){let bi=-1,bj=-1,bestSlope=0;for(const [di,dj]of nbrs){const x=i+di,y=j+dj;if(x<0||y<0||x>=cols||y>=rows)continue;const drop=h-values[y][x];if(drop<=0)continue;const slope=drop/Math.hypot(di,dj);if(slope>bestSlope){bestSlope=slope;bi=x;bj=y;}}if(bi>=0)acc[bj*cols+bi]+=acc[j*cols+i];}return {acc,cols,rows};}
function findFloodBasins(){if(!demData)return basinFallback();const {rows,cols,values}=demData;flowField=flowField||computeFlowField();const acc=flowField.acc,[minX,maxX,minZ,maxZ]=demData.extentMeters,pre=[];for(let j=3;j<rows-3;j++)for(let i=3;i<cols-3;i++){const idx=j*cols+i,a=acc[idx];if(a<8)continue;const h=values[j][i];let sum=0,n=0,isLow=true;for(let y=j-3;y<=j+3;y++)for(let x=i-3;x<=i+3;x++){if(x===i&&y===j)continue;const v=values[y][x];sum+=v;n++;if(v<h-1.0)isLow=false;}if(!isLow)continue;const relief=sum/n-h,x=minX+(maxX-minX)*i/(cols-1),z=minZ+(maxZ-minZ)*j/(rows-1);pre.push({x,z,relief,acc:a});}for(const p of pre){let nearby=0;for(const b of buildingZones)if(Math.hypot(b.x-p.x,b.z-p.z)<150)nearby++;p.nearby=nearby;p.score=Math.log2(p.acc+1)*1.7+p.relief*3+Math.min(3,nearby*.03)-Math.hypot(p.x,p.z)*.00025;}pre.sort((a,b)=>b.score-a.score);const selected=[];for(const p of pre){if(selected.every(q=>Math.hypot(p.x-q.x,p.z-q.z)>130)){selected.push(p);if(selected.length===110)break;}}return selected.length?selected:basinFallback();}
function makeFloodNetwork(){
 const diskGeo=new THREE.CircleGeometry(1,120),diskPos=diskGeo.getAttribute('position');for(let i=1;i<diskPos.count;i++){const x=diskPos.getX(i),y=diskPos.getY(i),a=Math.atan2(y,x),edge=.84+.1*Math.sin(a*3+.4)+.06*Math.sin(a*7-1.1);diskPos.setXY(i,x*edge,y*edge);}diskGeo.computeVertexNormals();
 sectorFloodSheet=new THREE.Mesh(diskGeo,new THREE.MeshBasicMaterial({color:0x128fc2,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide}));sectorFloodSheet.rotation.x=-Math.PI/2;sectorFloodSheet.visible=false;sectorFloodSheet.renderOrder=4;scene.add(sectorFloodSheet);
 waterRuns=findFloodBasins().map(basin=>{const material=new THREE.MeshStandardMaterial({color:0x087eb2,roughness:.16,metalness:.04,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide});const mesh=new THREE.Mesh(new THREE.CircleGeometry(1,48),material);mesh.rotation.x=-Math.PI/2;mesh.position.set(basin.x,groundAt(basin.x,basin.z)+.025,basin.z);mesh.visible=false;mesh.renderOrder=5;scene.add(mesh);return{...basin,baseY:mesh.position.y-.025,mesh};});
}
function makeRain(){const count=1500;rainPositions=new Float32Array(count*6);for(let i=0;i<count;i++){const x=(Math.random()-.5)*cityWidth,y=cityBaseY+Math.random()*520+20,z=(Math.random()-.5)*cityDepth,k=i*6;rainPositions[k]=x;rainPositions[k+1]=y;rainPositions[k+2]=z;rainPositions[k+3]=x-5;rainPositions[k+4]=y-17;rainPositions[k+5]=z-5;}const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(rainPositions,3));const material=new THREE.LineBasicMaterial({color:0xd4f4ff,transparent:true,opacity:.42});rainPoints=new THREE.LineSegments(geo,material);rainPoints.visible=false;scene.add(rainPoints);}
function resetAerial(){if(!camera||!orbit)return;state.streetMode=false;$('streetView').textContent='↘ Vista a nivel de calle';orbit.minDistance=18;orbit.maxDistance=cityWidth*2.5;orbit.minPolarAngle=0;orbit.maxPolarAngle=Math.PI*.48;orbit.enablePan=true;camera.position.set(cityWidth*.34,cityBaseY+cityWidth*.30,cityDepth*.37);orbit.target.set(0,cityBaseY,0);orbit.update();}
function loadSantoDomingo(){const loader=new THREE.GLTFLoader();loader.load('./assets/santo-domingo-terraprinter.glb',gltf=>{fetch('./assets/santo-domingo-dem.json').then(r=>r.ok?r.json():null).catch(error=>{console.warn('DEM no disponible; se conserva el terreno plano del GLB.',error);return null;}).then(data=>{if(data){demData=data;demBase=data.values[Math.floor(data.rows/2)][Math.floor(data.cols/2)];}setupSantoDomingo(gltf);});},event=>{if(event.total)$('mapLoading').textContent=`Cargando mapa 3D · ${Math.round(event.loaded/event.total*100)}%`;},error=>{$('mapLoading').textContent='No se pudo abrir el modelo 3D. Revisa que assets/santo-domingo-terraprinter.glb esté disponible.';console.error(error);});}
function setupSantoDomingo(gltf){cityRoot=gltf.scene;cityRoot.scale.set(15000.3,10000.2,15000.3);cityRoot.updateMatrixWorld(true);const original=new THREE.Box3().setFromObject(cityRoot),center=original.getCenter(new THREE.Vector3());cityRoot.position.x-=center.x;cityRoot.position.z-=center.z;cityRoot.position.y-=original.min.y;cityRoot.updateMatrixWorld(true);
 cityRoot.traverse(obj=>{if(!obj.isMesh)return;if(obj.name==='Terrain'){terrainMesh=obj;keepTerrainTop(obj);fitMeshToDem(obj,'terrain');}else if(obj.name==='Water'){obj.visible=false;}else if(obj.name==='Roads'){roadsMesh=obj;flattenToLawn(obj);}else if(['Trails','Paved areas'].includes(obj.name)){flattenToLawn(obj);}else if(obj.name==='Buildings'){buildingsMesh=obj;const removed=pruneThinBoundaryWalls(obj);fitMeshToDem(obj);console.info(`Muros perimetrales finos retirados: ${removed}`);}else fitMeshToDem(obj);});scene.add(cityRoot);cityRoot.updateMatrixWorld(true);
 const bounds=new THREE.Box3().setFromObject(cityRoot);cityBounds=bounds;cityWidth=bounds.max.x-bounds.min.x;cityDepth=bounds.max.z-bounds.min.z;if(terrainMesh){terrainMesh.geometry.computeBoundingBox();const tb=new THREE.Box3().setFromObject(terrainMesh);cityBaseY=demData?groundAt(0,0):tb.max.y;}else cityBaseY=bounds.min.y+50;
 infillHouseCount=addCityInfill();cityBuildingCount=buildingZones.length;$('modeledBuildings').textContent=cityBuildingCount.toLocaleString('es-EC');$('infillCount').textContent=`+${infillHouseCount} casas visuales`;$('mapLoading').style.display='none';makeFloodNetwork();makeRain();resetAerial();initLocationMap();updateAreaMarker();updateImpact(0);drawChart(0);
 }
function init3D(){if(!THREE||!THREE.OrbitControls||!THREE.GLTFLoader){$('cityMap').innerHTML='<div class="map-error">Falta una librería 3D local. Ejecuta npm install y recarga.</div>';return;}
 const host=$('cityMap');scene=new THREE.Scene();scene.background=new THREE.Color(0x9fb6c4);scene.fog=new THREE.Fog(0xb7c6cf,2600,8200);camera=new THREE.PerspectiveCamera(48,1,.1,20000);
 renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.75));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputEncoding=THREE.sRGBEncoding;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;host.appendChild(renderer.domElement);
 orbit=new THREE.OrbitControls(camera,renderer.domElement);orbit.enableDamping=true;orbit.dampingFactor=.06;orbit.minDistance=18;orbit.maxDistance=8000;orbit.maxPolarAngle=Math.PI*.48;
 scene.add(new THREE.HemisphereLight(0xdceaf2,0x495b4e,.55));
 sunLight=new THREE.DirectionalLight(0xfff2da,2.1);sunLight.castShadow=true;sunLight.shadow.mapSize.set(4096,4096);sunLight.shadow.camera.left=-1900;sunLight.shadow.camera.right=1900;sunLight.shadow.camera.top=1900;sunLight.shadow.camera.bottom=-1900;sunLight.shadow.camera.near=10;sunLight.shadow.camera.far=9000;sunLight.shadow.bias=-0.0004;sunLight.shadow.normalBias=2;scene.add(sunLight);
 const fill=new THREE.DirectionalLight(0xc4e0e7,.25);fill.position.set(1500,2000,-2500);scene.add(fill);
 setupSkyAndEnvironment();setupPostProcessing();
 resize3D();window.addEventListener('resize',resize3D);let __last=performance.now(),__frames=0,__slow=0,__checked=false;renderer.setAnimationLoop(()=>{orbit.update();const __now=performance.now(),__dt=__now-__last;__last=__now;if(ssaoPass&&ssaoPass.enabled&&!__checked){__frames++;if(__dt>45)__slow++;if(__frames>=70){if(__slow>__frames*.6){ssaoPass.enabled=false;console.info('SSAO desactivado por rendimiento');}__checked=true;}}if(useComposer&&composer)composer.render();else renderer.render(scene,camera);});loadSantoDomingo();}
function setupSkyAndEnvironment(){if(!THREE.Sky)return;try{sky=new THREE.Sky();sky.scale.setScalar(13000);scene.add(sky);const u=sky.material.uniforms;u['turbidity'].value=6;u['rayleigh'].value=1.6;u['mieCoefficient'].value=.005;u['mieDirectionalG'].value=.8;const elevation=38,azimuth=135,phi=THREE.MathUtils.degToRad(90-elevation),theta=THREE.MathUtils.degToRad(azimuth),sunPos=new THREE.Vector3().setFromSphericalCoords(1,phi,theta);u['sunPosition'].value.copy(sunPos);if(sunLight)sunLight.position.copy(sunPos).multiplyScalar(4200);const pmrem=new THREE.PMREMGenerator(renderer);const envScene=new THREE.Scene();envScene.add(sky);envRT=pmrem.fromScene(envScene,0,.1,20000);scene.add(sky);scene.environment=envRT.texture;pmrem.dispose();}catch(e){console.warn('Cielo/IBL no disponible',e);if(sky&&sky.parent!==scene)scene.add(sky);}}
function setupPostProcessing(){if(!THREE.EffectComposer||!THREE.RenderPass||!THREE.SSAOPass||!THREE.SMAAPass){console.warn('Post-proceso no disponible; render directo.');return;}try{composer=new THREE.EffectComposer(renderer);composer.addPass(new THREE.RenderPass(scene,camera));ssaoPass=new THREE.SSAOPass(scene,camera);ssaoPass.kernelRadius=1.1;ssaoPass.minDistance=.0018;ssaoPass.maxDistance=.11;ssaoPass.output=THREE.SSAOPass.OUTPUT.Default;composer.addPass(ssaoPass);smaaPass=new THREE.SMAAPass(window.innerWidth,window.innerHeight);composer.addPass(smaaPass);useComposer=true;}catch(e){console.warn('No se pudo iniciar el post-proceso; render directo.',e);useComposer=false;composer=null;}}
function resize3D(){if(!renderer||!camera)return;const host=$('cityMap');const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();if(composer)composer.setSize(w,h);}
function baseFloodDepth(){const rainMeters=state.rain*state.duration/1000,drainage=state.drain ? .68 : 1,obstruction=state.blockage ? 1.3 : .9;return Math.min(1.2,rainMeters*.65*drainage*obstruction*1.8);}
function mitigationFactor(){let f=1;if(state.permeable)f*=.82;if(state.rainGardens)f*=.86;if(state.drainUpgrade)f*=.8;return f;}
function maxFloodDepth(){return Math.min(1.2,baseFloodDepth()*mitigationFactor());}
function floodLevel(p){state.progress=p;const depth=maxFloodDepth()*Math.pow(p,1.16),area=state.selectedArea,spread=Math.min(1,depth/.46);sectorFloodRadius=state.water&&area&&depth>.02?area.radius*.88*Math.pow(spread,.82):0;$('waterLevelReadout').textContent=state.water?`Máx. local: ${depth.toFixed(2)} m`:'Capa de agua oculta';if(sectorFloodSheet){sectorFloodSheet.visible=sectorFloodRadius>1;sectorFloodSheet.scale.set(sectorFloodRadius,sectorFloodRadius,1);sectorFloodSheet.position.set(area?.x||0,groundAt(area?.x||0,area?.z||0)+depth*.92+.055,area?.z||0);sectorFloodSheet.material.opacity=Math.min(.82,.25+depth*1.02);}for(const patch of waterRuns){const distance=area?Math.hypot(patch.x-area.x,patch.z-area.z):Infinity,inside=distance<=area.radius,localDepth=depth*(.84+Math.min(.32,patch.relief*.08)),visible=state.water&&inside&&p>.015&&localDepth>.015;patch.mesh.visible=visible;patch.floodRadius=0;patch.localDepth=visible?localDepth:0;if(visible){const radius=Math.min(10+Math.sqrt(localDepth*18000)+patch.relief*2,Math.max(14,area.radius-distance));patch.mesh.scale.set(radius,radius,1);patch.floodRadius=radius;patch.mesh.position.y=patch.baseY+localDepth*.9;patch.mesh.material.opacity=Math.min(.96,.7+localDepth*.55);}}
 updateHouseFloodBands(depth,area,p);
 if(rainPoints){rainPoints.visible=state.running&&state.water;if(rainPoints.visible){const pos=rainPoints.geometry.attributes.position;for(let i=0;i<pos.count;i+=2){let y=pos.getY(i)-16;if(y<cityBaseY+depth+2)y=cityBaseY+depth+150+Math.random()*60;pos.setY(i,y);pos.setY(i+1,y-17);}pos.needsUpdate=true;}}
 updateImpact(depth);}
function updateHouseFloodBands(depth,area,progress){if(!houseFloodBands||!infillHouseDetails.length)return;const obj=new THREE.Object3D();for(let i=0;i<infillHouseDetails.length;i++){const h=infillHouseDetails[i],distance=area?Math.hypot(h.x-area.x,h.z-area.z):Infinity,inside=area&&distance<area.radius;let localDepth=state.water&&state.houseLayer&&inside&&distance<sectorFloodRadius+Math.max(h.w,h.d)*.5?depth*.94:0;if(state.water&&state.houseLayer&&inside&&progress>.025){for(const patch of waterRuns){if(!patch.floodRadius)continue;const d=Math.hypot(h.x-patch.x,h.z-patch.z);if(d<patch.floodRadius+Math.max(h.w,h.d)*.42)localDepth=Math.max(localDepth,patch.localDepth);}}const rise=localDepth>.035?Math.min(h.h*.42,localDepth):0,base=i*4;if(rise>.02){obj.position.set(h.x,h.y+rise/2,h.z+h.d/2);obj.scale.set(h.w,rise,.075);obj.updateMatrix();houseFloodBands.setMatrixAt(base,obj.matrix);obj.position.z=h.z-h.d/2;obj.updateMatrix();houseFloodBands.setMatrixAt(base+1,obj.matrix);obj.position.set(h.x+h.w/2,h.y+rise/2,h.z);obj.scale.set(.075,rise,h.d);obj.updateMatrix();houseFloodBands.setMatrixAt(base+2,obj.matrix);obj.position.x=h.x-h.w/2;obj.updateMatrix();houseFloodBands.setMatrixAt(base+3,obj.matrix);}else for(let k=0;k<4;k++){obj.position.set(h.x,h.y,h.z);obj.scale.set(0,0,0);obj.updateMatrix();houseFloodBands.setMatrixAt(base+k,obj.matrix);}}houseFloodBands.instanceMatrix.needsUpdate=true;}
function rainName(){return state.rain<25?'Ligera':state.rain<60?'Moderada':'Intensa';}
function forecast(depth=maxFloodDepth()){const a=state.selectedArea,count=depth>.015&&a?waterRuns.filter(p=>Math.hypot(p.x-a.x,p.z-a.z)<=a.radius).length:0;return{count,depth};}
function updateImpact(depth=maxFloodDepth()){const x=forecast(depth);$('affectedValue').textContent=x.count.toLocaleString('es-EC');$('currentScenarioImpact').textContent=`${x.count} zonas bajas`;$('currentScenarioMeta').textContent=`${state.rain} mm/h · ${state.duration} h · Drenaje ${state.drain?'activo':'inactivo'}`;$('impactBar').style.width=`${Math.min(100,x.depth/1.2*100)}%`;$('percentAffected').textContent=`Máx. local ${x.depth.toFixed(2)} m`;$('areaAffected').textContent='No calcula el área inundada';const pill=$('riskPill');if(x.depth<.08){pill.innerHTML='<i></i> Empieza a acumularse';pill.style.background='#e8f6ef';pill.style.color='#187653';}else if(x.depth<.3){pill.innerHTML='<i></i> El agua se extiende';pill.style.background='#fff3da';pill.style.color='#9b6415';}else{pill.innerHTML='<i></i> Sector inundándose';pill.style.background='#e5f4fa';pill.style.color='#076991';}$('recommendation').textContent=x.depth<.03?'La lluvia empieza con pequeños charcos en los puntos bajos.':x.depth<.25?'Los bajos se conectan y el agua avanza por las calles hacia las casas de referencia.':'El agua cubre calles del sector y sube por las fachadas de casas complementarias. Visualización didáctica; no pronostica viviendas reales.';refreshAgent();}
function drawChart(progress=1){const svg=$('depthChart'),W=700,H=150,n=21,peak=Math.min(1.2,forecast().depth),shown=Math.max(1,Math.ceil((n-1)*progress));svg.replaceChildren();const pts=Array.from({length:shown+1},(_,i)=>[i/(n-1)*W,H-(peak*progress*(1-Math.exp(-i/5)))/1.2*(H-8)]);const line='M '+pts.map(p=>`${p[0]},${p[1]}`).join(' L '),area=`${line} L ${pts[pts.length-1][0]},${H} L 0,${H} Z`;const grad=document.createElementNS('http://www.w3.org/2000/svg','linearGradient');grad.setAttribute('id','chartFill');grad.setAttribute('x1','0');grad.setAttribute('x2','0');grad.setAttribute('y1','0');grad.setAttribute('y2','1');for(const [offset,op]of [['0%','.34'],['100%','0']]){const stop=document.createElementNS('http://www.w3.org/2000/svg','stop');stop.setAttribute('offset',offset);stop.setAttribute('stop-color','#4cdb9a');stop.setAttribute('stop-opacity',op);grad.append(stop);}const p1=document.createElementNS('http://www.w3.org/2000/svg','path');p1.setAttribute('d',area);p1.setAttribute('fill','url(#chartFill)');const p2=document.createElementNS('http://www.w3.org/2000/svg','path');p2.setAttribute('d',line);p2.setAttribute('fill','none');p2.setAttribute('stroke','#61dfa2');p2.setAttribute('stroke-width','2.5');p2.setAttribute('stroke-linecap','round');svg.append(grad,p1,p2);}
function seedRainInArea(){if(!rainPoints||!state.selectedArea)return;const pos=rainPoints.geometry.attributes.position,a=state.selectedArea;for(let i=0;i<pos.count;i+=2){const angle=Math.random()*Math.PI*2,r=Math.sqrt(Math.random())*a.radius,x=a.x+Math.cos(angle)*r,z=a.z+Math.sin(angle)*r;pos.setXYZ(i,x,cityBaseY+Math.random()*520+20,z);pos.setXYZ(i+1,x-4,cityBaseY+Math.random()*520,z-4);}pos.needsUpdate=true;}
function formatElapsed(min){if(min===0)return '0 h';if(min<60)return `${min} min`;const h=Math.floor(min/60),m=min%60;return m?`${h} h ${m} min`:`${h} h`;}
function updateRain(){state.rain=Number($('rainSlider').value);$('rainValue').textContent=state.rain;const pct=(state.rain-5)/95*100;$('rainSlider').style.background=`linear-gradient(90deg,#0e9b88 ${pct}%,#dce7e7 ${pct}%)`;document.querySelector('.rain-tag').innerHTML=`<span>◉</span> ${rainName()}`;$('mapCaption').textContent=state.nino?`Tormenta hipotética · ${state.rain} mm/h`:`Lluvia ${rainName().toLowerCase()} · ${state.rain} mm/h`;$('rainModelNote').textContent=`${state.rain*state.duration} mm en ${state.duration} h · escenario didáctico, no pronóstico de El Niño.`;$('hourLabels').innerHTML=[0,.25,.5,.75,1].map(f=>`<span>${formatElapsed(state.duration*60*f)}</span>`).join('');updateImpact();drawChart();if(!state.running)floodLevel(0);}
function syncToggles(){$('blockageToggle').classList.toggle('on',state.blockage);$('drainToggle').classList.toggle('on',state.drain);}
function simulate(){if(state.running)return;if(!state.selectedArea){toast('Primero selecciona un sector en el mapa.');return;}state.duration=Number($('duration').value);seedRainInArea();state.running=true;state.progress=0;$('simTime').textContent='Lluvia iniciando en el sector seleccionado…';$('simulate').innerHTML='<span>◌</span> Lloviendo en el sector… <kbd id="simPercent">0%</kbd>';updateImpact();let start=null;const total=10000;function frame(now){if(!state.running)return;if(start===null)start=now;const p=Math.min(1,(now-start)/total);floodLevel(p);drawChart(p);$('simTime').textContent=`Sector seleccionado · ${Math.round(p*state.duration*60)} min de lluvia`;const k=$('simPercent');if(k)k.textContent=`${Math.round(p*100)}%`;if(p<1)requestAnimationFrame(frame);else{state.running=false;if(rainPoints)rainPoints.visible=false;$('simTime').textContent=`Escenario del sector completado · ${state.duration} h`;$('simulate').innerHTML='<span>↻</span> Simular de nuevo en este sector <kbd>↵</kbd>';toast('Simulación local completada. El resto de la ciudad permanece fuera del escenario.');}}requestAnimationFrame(frame);}
let toastTimer;function toast(m){const t=$('toast');t.textContent=m;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2600);}
function groundAt(x,z){if(!terrainMesh)return cityBaseY;const ray=new THREE.Raycaster(new THREE.Vector3(x,cityBounds.max.y+100,z),new THREE.Vector3(0,-1,0),0,cityBounds.max.y-cityBounds.min.y+200);const hit=ray.intersectObject(terrainMesh,false)[0];return hit?hit.point.y:cityBaseY;}
function resetAreaSimulation(){state.running=false;state.progress=0;if(rainPoints)rainPoints.visible=false;$('simTime').textContent='Sector listo. Ajusta la lluvia y simula.';$('simulate').innerHTML='<span>▶</span> Simular lluvia en este sector <kbd>↵</kbd>';floodLevel(0);drawChart(0);clearEvacRoute();}
function updateAreaMarker(){const a=state.selectedArea;if(!a)return;if(locationAreaCircle)locationAreaCircle.setLatLng([a.lat,a.lng]).setRadius(a.radius);if(scene){if(!selectionRing){const geometry=new THREE.RingGeometry(a.radius-2.5,a.radius,96),material=new THREE.MeshBasicMaterial({color:0xf1a23b,transparent:true,opacity:.95,depthWrite:false,side:THREE.DoubleSide});selectionRing=new THREE.Mesh(geometry,material);selectionRing.rotation.x=-Math.PI/2;selectionRing.renderOrder=6;scene.add(selectionRing);}else if(selectionRing.geometry.parameters?.outerRadius!==a.radius){selectionRing.geometry.dispose();selectionRing.geometry=new THREE.RingGeometry(a.radius-2.5,a.radius,96);}selectionRing.position.set(a.x,groundAt(a.x,a.z)+.35,a.z);selectionRing.visible=true;}updateImpact(0);drawChart(0);}
function initLocationMap(){if(!window.L||locationMap)return;locationMap=L.map('locationMap',{scrollWheelZoom:false}).setView([SD_CENTER.lat,SD_CENTER.lng],13);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'}).addTo(locationMap);L.rectangle([[SD_BOUNDS.south,SD_BOUNDS.west],[SD_BOUNDS.north,SD_BOUNDS.east]],{color:'#36ad7c',weight:2,fillColor:'#36ad7c',fillOpacity:.12}).addTo(locationMap).bindTooltip('Cobertura 3D del archivo GLB');locationAreaCircle=L.circle([state.selectedArea.lat,state.selectedArea.lng],{radius:state.selectedArea.radius,color:'#df861f',weight:3,fillColor:'#f3aa4c',fillOpacity:.2}).addTo(locationMap).bindTooltip('Área de simulación');locationMarker=L.marker([state.selectedArea.lat,state.selectedArea.lng]).addTo(locationMap).bindPopup('Sector de simulación · haz clic en otra zona para moverlo.');$('selectedLocation').textContent=`Centro · radio ${state.selectedArea.radius} m`;locationMap.on('click',e=>selectCityLocation(e.latlng));setTimeout(()=>locationMap.invalidateSize(),120);}
function selectCityLocation(point){const {lat,lng}=point,inside=lat>=SD_BOUNDS.south&&lat<=SD_BOUNDS.north&&lng>=SD_BOUNDS.west&&lng<=SD_BOUNDS.east,coords=`${lat.toFixed(4)}, ${lng.toFixed(4)}`;locationMarker.setLatLng(point);if(inside){const x=(lng-SD_CENTER.lng)*111320*Math.cos(SD_CENTER.lat*Math.PI/180),z=-(lat-SD_CENTER.lat)*111320;state.selectedArea={lat,lng,x,z,radius:Number($('areaRadius').value)};resetAreaSimulation();$('selectedLocation').textContent=`Sector seleccionado · radio ${state.selectedArea.radius} m`;locationMarker.bindPopup(`<b>Sector de simulación</b><br>Radio ${state.selectedArea.radius} m<br>${coords}`).openPopup();updateAreaMarker();if(camera&&orbit){state.streetMode=false;$('streetView').textContent='↘ Vista a nivel de calle';orbit.minPolarAngle=0;orbit.maxPolarAngle=Math.PI*.48;orbit.enablePan=true;const y=groundAt(x,z);orbit.target.set(x,y,z);camera.position.set(x+cityWidth*.22,y+cityWidth*.19,z+cityDepth*.22);orbit.update();}toast('Área de simulación actualizada. Solo lloverá en el círculo naranja.');}else{$('selectedLocation').textContent='Fuera de cobertura 3D';locationMarker.bindPopup(`<b>Fuera del modelo 3D</b><br>${coords}<br>Elige un punto dentro del recuadro verde.`).openPopup();toast('El sector debe quedar dentro del recuadro verde.');}}
function walk(e){const key=e.key.toLowerCase();if(!['w','a','s','d'].includes(key)||!camera)return;e.preventDefault();const forward=new THREE.Vector3();camera.getWorldDirection(forward);forward.y=0;forward.normalize();const side=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),forward).normalize();const move=key==='w'?forward:key==='s'?forward.clone().negate():key==='a'?side.clone().negate():side;const step=e.shiftKey?42:16,boundX=cityWidth*.49,boundZ=cityDepth*.49,nx=THREE.MathUtils.clamp(camera.position.x+move.x*step,-boundX,boundX),nz=THREE.MathUtils.clamp(camera.position.z+move.z*step,-boundZ,boundZ);if(state.streetMode&&buildingsMesh){const ray=new THREE.Raycaster(camera.position,move,0,step+8);if(ray.intersectObject(buildingsMesh,false).length)return;}const dx=nx-camera.position.x,dz=nz-camera.position.z;camera.position.x+=dx;camera.position.z+=dz;orbit.target.x+=dx;orbit.target.z+=dz;if(state.streetMode){const eyeY=groundAt(nx,nz)+1.8;camera.position.y=eyeY;orbit.target.y=eyeY;}}
function toggleStreetView(){if(!camera||!orbit)return;state.streetMode=!state.streetMode;const button=$('streetView');if(state.streetMode){const x=state.selectedArea.x,z=state.selectedArea.z,y=groundAt(x,z);camera.position.set(x-14,y+3,z+18);orbit.target.set(x+12,y+2.4,z-4);orbit.minDistance=6;orbit.maxDistance=220;orbit.minPolarAngle=.08;orbit.maxPolarAngle=Math.PI*.48;orbit.enablePan=true;button.textContent='↗ Volver a vista aérea';toast('Vista a nivel de calle en el sector elegido. Usa W/A/S/D para recorrerlo.');}else{resetAerial();}orbit.update();}
function resetCamera(){resetAerial();}
$('rainSlider').addEventListener('input',()=>{state.nino=false;updateRain();});$('duration').addEventListener('change',()=>{state.nino=false;state.duration=Number($('duration').value);updateRain();});$('blockageToggle').addEventListener('click',()=>{state.nino=false;state.blockage=!state.blockage;syncToggles();updateRain();});$('drainToggle').addEventListener('click',()=>{state.nino=false;state.drain=!state.drain;syncToggles();updateRain();});$('simulate').addEventListener('click',simulate);
$('ninoPreset').addEventListener('click',()=>{state.nino=true;state.rain=100;state.duration=3;state.blockage=true;state.drain=false;$('rainSlider').value=100;$('duration').value=3;syncToggles();updateRain();toast('Escenario didáctico listo: tormenta de 300 mm en 3 horas.');});
$('waterLayer').addEventListener('click',e=>{state.water=!state.water;e.currentTarget.classList.toggle('active',state.water);floodLevel(state.progress);});$('housesLayer').addEventListener('click',e=>{state.houseLayer=!state.houseLayer;e.currentTarget.classList.toggle('active',state.houseLayer);infillMeshes.forEach(m=>m.visible=state.houseLayer);toast(state.houseLayer?`Se muestran ${infillHouseCount} casas complementarias de referencia.`:'Se ocultan las casas complementarias; quedan los volúmenes del GLB.');});
$('streetView').addEventListener('click',toggleStreetView);$('areaRadius').addEventListener('change',()=>{state.selectedArea.radius=Number($('areaRadius').value);resetAreaSimulation();$('selectedLocation').textContent=`Sector seleccionado · radio ${state.selectedArea.radius} m`;updateAreaMarker();});
$('resetView').addEventListener('click',()=>{state.rain=35;state.duration=1;state.blockage=true;state.drain=true;state.water=true;state.houseLayer=true;state.nino=false;state.running=false;state.progress=0;$('rainSlider').value=35;$('duration').value=1;$('waterLayer').classList.add('active');$('housesLayer').classList.add('active');infillMeshes.forEach(m=>m.visible=true);$('simulate').innerHTML='<span>▶</span> Simular lluvia en este sector <kbd>↵</kbd>';syncToggles();resetCamera();roadLabels.forEach(s=>s.visible=false);state.permeable=state.rainGardens=state.drainUpgrade=false;['permToggle','gardenToggle','drainUpgrade'].forEach(id=>{const el=$(id);if(el)el.classList.remove('on');});clearEvacRoute();updateRain();toast('Vista y parámetros restablecidos.');});
$('saveScenario').addEventListener('click',()=>{state.saved++;$('emptySaved').hidden=true;const row=document.createElement('div');row.className='scenario-row saved-row';row.innerHTML=`<span class="scenario-dot"></span><span><b>Escenario ${state.saved}</b><small>${state.rain} mm/h · ${state.duration} h · radio ${state.selectedArea.radius} m</small></span><strong>${forecast().count} zonas bajas</strong><span class="scenario-current">Guardado</span>`;$('scenarioList').append(row);toast('Escenario guardado para comparar.');});$('compareButton').addEventListener('click',()=>toast(state.saved?'Escenarios listos para comparar.':'Guarda un escenario para iniciar la comparación.'));document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!['INPUT','SELECT','BUTTON'].includes(document.activeElement.tagName))simulate();else walk(e);});
init3D();initLocationMap();updateRain();initEcoTwinX();

/* ===================== EcoTwin · Extensiones del plan ===================== */

function householdsIn(area){if(!area)return 0;let n=0;for(const b of buildingZones)if(Math.hypot(b.x-area.x,b.z-area.z)<=area.radius)n++;return n;}

function runAgent(){
  const depth=maxFloodDepth(),base=baseFloodDepth(),area=state.selectedArea,count=forecast(depth).count,houses=householdsIn(area),people=Math.round(houses*4.2);
  const level=depth>=.5?'critical':depth>=.3?'high':depth>=.12?'medium':'low';
  const label={low:'bajo',medium:'moderado',high:'alto',critical:'crítico'}[level];
  const reduction=base>0?Math.max(0,Math.round((base-depth)/base*100)):0;
  const recs=[];
  if(depth>=.3)recs.push('Activar evacuación preventiva de viviendas en las zonas bajas del sector y habilitar punto de encuentro en terreno alto.');
  else if(depth>=.12)recs.push('Monitorear el avance del agua y restringir las calles con mayor acumulación.');
  else recs.push('Sin acción urgente: mantener el monitoreo de lluvia y de sumideros.');
  if(state.blockage)recs.push('Despejar sumideros y alcantarillas obstruidas para acelerar el desagüe.');
  if(!state.drain)recs.push('Restablecer la capacidad de drenaje (está desactivada en este escenario).');
  if(state.permeable||state.rainGardens||state.drainUpgrade)recs.push(`La infraestructura verde activa reduce la profundidad estimada en ${reduction}%.`);
  else recs.push('Probar mitigación (pavimento permeable, jardines de lluvia, drenaje) para estimar cuánto baja el agua.');
  if(count>0)recs.push(`Priorizar ${count} zonas de acumulación de referencia detectadas con acumulación de flujo real del DEM.`);
  recs.push(people>0?`${people.toLocaleString('es-EC')} personas estimadas en ${houses} edificaciones de referencia dentro del sector.`:'Selecciona un sector para estimar la población expuesta.');
  const narrative=`Nivel de riesgo ${label} para el escenario actual. Se estiman ${depth.toFixed(2)} m de agua máxima y ${count} zonas bajas afectadas en el sector.`+(reduction>0?` La mitigación activa recorta la profundidad ${reduction}%.`:'');
  return {level,label,depth,count,houses,people,reduction,narrative,recs};
}

function refreshAgent(){
  const out=runAgent();agentResult=out;
  if(!$('agentCard'))return;
  const badge=$('agentRisk');if(badge){badge.textContent='Riesgo '+out.label;badge.className='agent-risk risk-'+out.level;}
  if($('agentNarrative'))$('agentNarrative').textContent=out.narrative;
  if($('agentMetrics'))$('agentMetrics').innerHTML=`<span>💧 ${out.depth.toFixed(2)} m</span><span>📍 ${out.count} zonas</span><span>🏠 ${out.houses} edificios</span><span>👥 ${out.people.toLocaleString('es-EC')}</span>`;
  const sig=out.recs.join('|');
  if(sig!==agentSig){agentSig=sig;const ul=$('agentRecommendations');if(ul)ul.replaceChildren(...out.recs.map(r=>{const li=document.createElement('li');li.textContent=r;return li;}));}
  if($('mitigationReadout'))$('mitigationReadout').textContent=out.reduction>0?`−${out.reduction}% agua`:'sin mitigación';
}

async function loadLiveWeather(){
  try{
    const url='https://api.open-meteo.com/v1/forecast?latitude=-0.2537&longitude=-79.1763&hourly=precipitation&forecast_days=1&timezone=America%2FGuayaquil';
    const r=await fetch(url);if(!r.ok)throw new Error('HTTP '+r.status);
    const data=await r.json(),arr=data.hourly?.precipitation||[],peak=Math.max(0,...arr),now=new Date(),idx=arr.length?Math.min(arr.length-1,now.getHours()):0,current=arr[idx]??peak;
    const mmh=Math.max(5,Math.min(100,Math.round((current||peak||0)*1.5)));
    state.nino=false;state.rain=mmh;state.duration=1;$('rainSlider').value=mmh;$('duration').value=1;
    $('rainModelNote').textContent=`Clima real Open-Meteo · pico previsto hoy ~${peak.toFixed(1)} mm/h en Santo Domingo.`;
    syncToggles();updateRain();toast(`Clima real cargado: ${mmh} mm/h (Open-Meteo).`);
  }catch(e){toast('No se pudo cargar el clima real (sin internet). Usa un preset histórico.');console.warn(e);}
}

function applyWeatherPreset(value){
  if(value==='live'){loadLiveWeather();return;}
  const presets={
    nino1997:{rain:100,duration:3,blockage:true,drain:false,note:'El Niño 1997–98 · escenario didáctico extremo (300 mm / 3 h).'},
    nino2015:{rain:80,duration:3,blockage:true,drain:true,note:'El Niño 2015–16 · escenario didáctico severo (240 mm / 3 h).'},
    nino2023:{rain:70,duration:2,blockage:true,drain:true,note:'El Niño 2022–23 · escenario didáctico moderado (140 mm / 2 h).'}
  };
  const p=presets[value];if(!p)return;
  state.nino=true;state.rain=p.rain;state.duration=p.duration;state.blockage=p.blockage;state.drain=p.drain;
  $('rainSlider').value=p.rain;$('duration').value=p.duration;$('rainModelNote').textContent=p.note;
  syncToggles();updateRain();toast('Preset histórico aplicado.');
}

function clearEvacRoute(){
  if(evacLine){scene.remove(evacLine);if(evacLine.geometry)evacLine.geometry.dispose();if(evacLine.material)evacLine.material.dispose();evacLine=null;}
  for(const m of evacMarkers){scene.remove(m);if(m.geometry)m.geometry.dispose();if(m.material)m.material.dispose();}
  evacMarkers=[];const info=$('evacInfo');if(info)info.style.display='none';
}

function findEvacuationRoute(){
  if(!demData){toast('La ruta de evacuación necesita el modelo de elevación.');return;}
  const area=state.selectedArea;if(!area)return;
  const N=64,[minX,maxX,minZ,maxZ]=demData.extentMeters,cx=(maxX-minX)/(N-1),cz=(maxZ-minZ)/(N-1);
  const elev=(i,j)=>demElevation(minX+i*cx,minZ+j*cz);
  const si=Math.max(1,Math.min(N-2,Math.round((area.x-minX)/cx))),sj=Math.max(1,Math.min(N-2,Math.round((area.z-minZ)/cz)));
  let gi=0,gj=0,bestScore=-Infinity;
  const consider=(i,j)=>{const e=elev(i,j),d=Math.hypot(minX+i*cx-area.x,minZ+j*cz-area.z),s=e-d*.05;if(s>bestScore){bestScore=s;gi=i;gj=j;}};
  for(let i=0;i<N;i++){consider(i,0);consider(i,N-1);}
  for(let j=0;j<N;j++){consider(0,j);consider(N-1,j);}
  const startKey=sj*N+si,goalKey=gj*N+gi,gScore=new Float64Array(N*N).fill(Infinity),came=new Int32Array(N*N).fill(-1),closed=new Uint8Array(N*N),nbrs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  gScore[startKey]=0;const open=[[startKey,0]];const hfn=(i,j)=>Math.hypot(i-gi,j-gj)/N;let found=false,guard=0;
  while(open.length&&guard++<300000){
    let bi=0;for(let k=1;k<open.length;k++)if(open[k][1]<open[bi][1])bi=k;
    const [key]=open.splice(bi,1)[0];
    if(key===goalKey){found=true;break;}
    if(closed[key])continue;closed[key]=1;
    const i=key%N,j=(key/N)|0,eh=elev(i,j);
    for(const [di,dj]of nbrs){const x=i+di,y=j+dj;if(x<0||y<0||x>=N||y>=N)continue;const nk=y*N+x;if(closed[nk])continue;const risk=Math.max(0,eh-elev(x,y))*1.6,g=gScore[key]+1+risk;if(g<gScore[nk]){gScore[nk]=g;came[nk]=key;open.push([nk,g+hfn(x,y)]);}}
  }
  if(!found){toast('No se encontró una ruta segura hacia el borde.');return;}
  const pts=[];let k=goalKey,safety=0;while(k!==-1&&safety++<N*N){const i=k%N,j=(k/N)|0;pts.push(new THREE.Vector3(minX+i*cx,0,minZ+j*cz));k=came[k];}
  pts.reverse();if(pts.length<2){toast('La ruta calculada es demasiado corta.');return;}
  for(const p of pts)p.y=groundAt(p.x,p.z)+1.2;
  clearEvacRoute();
  evacLine=new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:0xffd24a}));evacLine.renderOrder=8;scene.add(evacLine);
  const startMark=new THREE.Mesh(new THREE.SphereGeometry(6,12,12),new THREE.MeshBasicMaterial({color:0x2ee59d}));startMark.position.copy(pts[0]);scene.add(startMark);evacMarkers.push(startMark);
  const endMark=new THREE.Mesh(new THREE.SphereGeometry(6,12,12),new THREE.MeshBasicMaterial({color:0xffd24a}));endMark.position.copy(pts[pts.length-1]);scene.add(endMark);evacMarkers.push(endMark);
  const total=pts.reduce((s,p,i)=>i?s+p.distanceTo(pts[i-1]):s,0),info=$('evacInfo');if(info){info.style.display='flex';info.textContent=`Ruta segura: ${Math.round(total)} m hacia terreno alto.`;}
  toast('Ruta de evacuación calculada evitando las zonas bajas.');
}

function initEcoTwinX(){
  const perm=$('permToggle'),garden=$('gardenToggle'),up=$('drainUpgrade');
  if(perm)perm.addEventListener('click',()=>{state.permeable=!state.permeable;perm.classList.toggle('on',state.permeable);updateRain();});
  if(garden)garden.addEventListener('click',()=>{state.rainGardens=!state.rainGardens;garden.classList.toggle('on',state.rainGardens);updateRain();});
  if(up)up.addEventListener('click',()=>{state.drainUpgrade=!state.drainUpgrade;up.classList.toggle('on',state.drainUpgrade);updateRain();});
  const wsel=$('weatherPreset');if(wsel)wsel.addEventListener('change',()=>applyWeatherPreset(wsel.value));
  const liveBtn=$('liveWeather');if(liveBtn)liveBtn.addEventListener('click',loadLiveWeather);
  const evac=$('evacRoute');if(evac)evac.addEventListener('click',()=>{try{findEvacuationRoute();}catch(e){console.error(e);toast('No se pudo calcular la ruta de evacuación.');}});
  const runBtn=$('agentRun');if(runBtn)runBtn.addEventListener('click',()=>{refreshAgent();toast('Agente de riesgo actualizado.');});
  refreshAgent();
}
