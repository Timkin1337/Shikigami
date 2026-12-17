// Procedural costume pieces. Coordinates are fractions of standing height.
// Each piece is one indexed mesh, including the piping, tassels and embroidery.
export function seasonal(T, kind, height) {
  const pos=[], colors=[], idx=[], tint=new T.Color();
  const {sin,cos,PI}=Math, tau=2*PI;
  const red=0xbb2440, dark=0x791734, vermilion=0xf45246, ivory=0xffefd7;
  const gold=0xffbe55, ink=0x29233e, plum=0x58356b, teal=0x269da5;
  const V=(...xyz)=>new T.Vector3(...xyz);
  function grid(n,m,fn,color) {
    const start=pos.length/3;
    for(let i=0;i<=m;i++) for(let j=0;j<=n;j++){
      const u=j/n,v=i/m;
      const p=fn(u,v);
      pos.push(p.x,p.y,p.z);
      tint.set(typeof color==="function"?color(u,v):color);
      colors.push(tint.r,tint.g,tint.b);
      if(i && j) {
        const d=start+i*(n+1)+j;
        idx.push(d-n-2,d-n-1,d,d-n-2,d,d-1);
      }
    }
  }
  function bead(p,x,y,z,c,n=10){
    grid(n,7,(u,v)=>V(x*sin(v*PI)*sin(u*tau),y*cos(v*PI),z*sin(v*PI)*cos(u*tau)).add(p),c);
  }
  function seam(points,r,c,steps=12){
    const path=new T.CatmullRomCurve3(points);
    const frame=path.computeFrenetFrames(steps,false);
    grid(6,steps,(u,v)=>{
      const i=Math.round(v*steps);
      return path.getPointAt(v).addScaledVector(frame.normals[i],r*cos(tau*u))
        .addScaledVector(frame.binormals[i],r*sin(tau*u));
    },c);
  }
  function star(center,r,c){
    grid(10,1,(u,v)=>{
      const d=(Math.round(u*10)%2?.45:1)*r*v;
      return V(d*sin(tau*u),d*cos(tau*u),.001*(1-v)).add(center);
    },c);
  }
  if(kind==="scarf"){
    // Two loosely crossed folds. The centre sags over the collarbone.
    for(const k of [0,1]){
      grid(64,14,(u,v)=>{
        const a=tau*u,b=tau*v, f=.011*cos(b)+.00065*sin(4*b+2*a);
        return V((.056+f-.006*k)*sin(a),
          .004+.014*sin(b)-.014*cos(a)+(.009*sin(a)+.008)*(k?1:-1),
          .013+(.049+f-.005*k)*cos(a));
      },(u,v)=>v>.72&&v<.87?dark:k?0xe43743:red);
    }
    for(const sign of [-1,1]){
      const len=sign<0?.132:.097;
      const ribbon=(u,t)=>{
        const x=2*u-1, y=t*len;
        const z=.061+.055*(1-Math.exp(-y*33))-.009*t*t*t;
        return V(-.026+sign*(.01+.024*t)+x*.016+.005*sin(4*t),-.011-y+sign*.003*x,
          z+.003*cos(4*x+t*2)+.002*sign*x+(sign>0?.006:0));
      };
      grid(12,48,ribbon,(u,t)=>t>.95||t>.76&&t<.8?ivory:t>.84&&t<.89?gold:u<.09||u>.92?dark:sign>0?vermilion:red);
      for(let j=0;j<9;j++){
        const a=ribbon((j+.5)/9,1);
        seam([a,a.clone().add(V(.001,-.006,.001)),a.clone().add(V(.002*sin(j),-.012-.003*cos(j),.002))],.0013,j%3?ivory:gold,4);
      }
    }
    bead(V(-.033,-.015,.067),.018,.016,.012,dark);
    bead(V(-.033,-.015,.077),.011,.011,.004,gold);
    star(V(-.033,-.015,.081),.009,ivory);
  } else if (kind==="umbrella"){
    const panels=12;
    const edge=(u,t)=>{
      const a=tau*u,r=.213*sin(t*1.36), scallop=Math.abs(sin(a*panels/2));
      return V(r*sin(a),.413-.082*(1-cos(t*1.36))+.009*scallop*t**4,r*cos(a));
    };
    for(let k=0;k<panels;k++){
      grid(8,18,(u,t)=>edge((k+u)/panels,t),
        (u,t)=>t>.88&&t<.94?ivory:k%2?0x58bfc2:0x267d97);
      const rib=Array.from({length:8},(_,j)=>edge(k/panels,j/7));
      seam(rib,.00135,ink);
      seam(Array.from({length:9},(_,j)=>edge((k+j/8)/panels,1)),.0016,gold);
      seam([V(0,.307,0),rib[3]],.0013,ink,2);
      // Double stitched edge and small alternating pearl studs.
      seam(Array.from({length:7},(_,j)=>edge((k+j/6)/panels,.78)),.00145,ivory,8);
      bead(edge((k+.5)/panels,.834),.0035,.0035,.0035,gold,6);
      bead(rib[7],.003,.004,.003,gold,6);
    }
    seam([V(0,-.056,0),V(0,.423,0)],.003,ink,3);
    seam([V(0,.022,0),V(0,-.055,0),V(.013,-.067,0),V(.026,-.055,0),V(.026,-.045,0)],.005,0xb05d39,20);
    bead(V(0,.419,0),.006,.011,.006,gold);
  } else if(kind==="fan"){
    const leaf=(u,t)=>{
      const a=(u-.5)*2.65,r=.029+t*.051;
      return V(r*sin(a),r*cos(a)-.024,.002*cos(14*tau*u));
    };
    for(let i=0;i<14;i++){
      grid(2,12,(u,t)=>leaf((i+u)/14,t),(u,t)=>t>.88?red:t<.1?gold:i%2?ivory:0xffc99c);
      seam([V(0,-.024,0),leaf(i/14,.92)],.00085,0x743c31,3);
    }
    seam([V(0,-.024,0),leaf(1,1)],.00125,ink,3);
    bead(V(0,-.024,0),.004,.004,.004,gold);
    for(const [x,y,r] of [[-.028,.026,.008],[.004,.04,.006],[.031,.017,.007]]){
      for(let i=0;i<5;i++){
        const a=tau*i/5;
        bead(V(x+r*.68*sin(a),y+r*.68*cos(a),.0025),r*.48,r*.48,.0012,red,7);
      }
      bead(V(x,y,.003),r*.41,r*.41,.0016,gold,7);
    }
    seam([V(0,-.024,0),V(.008,-.034,0),V(.01,-.043,.003)],.0011,dark,7);
    for(let i=-3;i<=3;i++)
      seam([V(.01,-.043,.003),V(.011+.001*i,-.058,.002)],.0008,i%2?red:vermilion,2);
    bead(V(.01,-.043,.003),.003,.003,.003,gold,7);
  } else if(kind==="santa"){
    const path=new T.CatmullRomCurve3([V(0,0,0),V(0,.032,0),V(.012,.065,0),V(.042,.083,0),V(.068,.070,0),V(.076,.043,.004)]);
    const f=path.computeFrenetFrames(32,false);
    grid(40,32,(u,t)=>{
      const i=Math.round(t*32),a=tau*u;
      const r=.059*(1-.96*t)**1.53*(1+.035*sin(8*a+3*t)+.024*cos(t*25));
      return path.getPointAt(t).addScaledVector(f.normals[i],r*cos(a)).addScaledVector(f.binormals[i],r*sin(a));
    },(u,t)=>t>.93?dark:0xce243c);
    for(let i=0;i<32;i++){
      const a=i/32*tau;
      bead(V(.054*sin(a),.004+.002*sin(3*a),.054*cos(a)),.013,.014,.013,ivory,8);
    }
    bead(path.getPoint(1),.018,.019,.018,ivory,16);
    for(let k=0;k<12;k++) {
      const a=k*tau/12;
      bead(path.getPoint(1).add(V(.014*sin(a),.014*cos(a),.007*sin(a*3))),.007,.007,.007,ivory,7);
    }
    for (let i=-1;i<2;i++){
      const p=V(-.02,.012,.063);
      grid(6,5,(u,v)=>p.clone().add(V(i*.022*v+(u-.5)*.014*sin(v*PI),
        (.024-.009*Math.abs(i))*v-i*(u-.5)*.012*sin(v*PI),.003*sin(u*PI)*sin(v*PI)-.01*v*v)),i?0x136b59:0x328c58);
      bead(p.add(V(i*.007,i===0?.003:-.003,.003)),.005,.005,.005,i?red:vermilion,8);
    }
  } else if(kind==="party"){
    grid(64,44,(u,t)=>V(.044*(1-t)*sin(u*tau),t*.122,.044*(1-t)*cos(u*tau)),
      (u,t)=>t<.08||t>.9?gold:t<.16?ivory:Math.floor(u*8)%2?0x175066:0x216c80);
    for(let i=0;i<24;i++) bead(V(.044*sin(i*tau/24),0,.044*cos(i*tau/24)),.006,.006,.006,i%2?vermilion:ivory,7);
    for(let i=0;i<3;i++){
      const y=.035+i*.025;
      star(V(i===1?.009:-.004,y,.044*(1-y/.122)+.001),.008-i*.001,gold);
    }
    for(let i=0;i<6;i++) {
      const a=tau*i/6;
      seam(Array.from({length:10},(_,j)=>V(.003*sin(j+a)+j*.003*sin(a),.116+.018*sin(j*.44)-.003*j,.003*cos(j+a)+j*.003*cos(a))),
        .0016,i%2?red:gold,18);
    }
    star(V(0,.132,.003),.020,gold);
  } else if(kind==="witch"){
    grid(72,10,(u,t)=>{
      const a=tau*u,r=.035+.071*t;
      return V(r*sin(a),-.004*t+.014*sin(a*3+.4)*t*t,r*cos(a)*.94);
    },(u,t)=>t>.85&&t<.96?gold:ink);
    grid(64,40,(u,t)=>{
      const a=tau*u,r=.054*(1-t)**1.15*(1+.05*sin(3*a+t*11));
      return V(r*sin(a)-.015*t+.081*t**4,.15*t-.061*t**7,r*cos(a));
    },(u,t)=>t<.19&&t>.04?0xe26128:t>.65?plum:ink);
    const clasp=[[-1,-1],[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>V(x*.012,.017+y*.009,.053-.004*y));
    for(let i=0;i<4;i++) seam([clasp[i],clasp[i+1]],.0018,gold,3);
    bead(V(0,.017,.053),.007,.008,.006,0xa54ac9);
    star(V(-.012,.05,.034),.008,gold);
    star(V(.009,.071,.025),.005,ivory);
    star(V(.004,.038,.042),.004,ivory);
    seam([V(.066,.089,0),V(.067,.066,0)],.0009,gold,3);
    star(V(.067,.062,0),.011,gold);
  } else throw new Error("Unknown costume "+kind);
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(pos,3));
  geo.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({roughness:.79,vertexColors:true,side:T.DoubleSide}));
  mesh.name="Shikigami_"+kind;
  mesh.scale.setScalar(height);
  return mesh;
}
export function disposeSeasonal(mesh){
  mesh?.removeFromParent();
  mesh?.geometry.dispose();
  mesh?.material.dispose();
}

// Measure once on the bare model. The live scene may contain an umbrella above
// the head or a bowed character, neither of which should move the hat socket.
export function crownFit(T,vrm,h) {
  const head=vrm.humanoid.getRawBoneNode("head");
  const p=head.getWorldPosition(new T.Vector3()), meshes=[];
  vrm.scene.traverseVisible(o=>{if(o.isMesh && !o.name.startsWith("Shikigami_")) meshes.push(o);});
  const heights=[];
  for(const [x,z] of [[0,0],[.016,.005],[-.016,.005],[0,.02],[0,-.015]]){
    const from=p.clone().add(new T.Vector3(x,.26,z).multiplyScalar(h));
    const ray=new T.Raycaster(from,new T.Vector3(0,-1,0),0,.26*h);
    const hit=ray.intersectObjects(meshes,false).find(a=>a.point.y>p.y+.035*h && a.point.y<p.y+.19*h);
    if(hit) heights.push((hit.point.y-p.y)/h);
  }
  heights.sort((a,b)=>a-b);
  const y=heights[Math.floor(heights.length/2)] ?? .115;
  const ears=new T.Box3().setFromObject(vrm.scene).max.y>p.y+(y+.035)*h;
  return {y,ears};
}

export function fitHat(T,g,kind,h,crown) {
  const scale=crown.ears ? {witch:.62,santa:.82,party:.89}[kind] : 1;
  g.scale.multiplyScalar(scale);
  const tilt=kind==="santa"?.13:kind==="party"?-.15:.1;
  const inset=kind==="witch"?.006:kind==="party"?.009:.013;
  return {
    offset:new T.Vector3(0,(crown.y-inset)*h,(crown.ears?.021:.008)*h),
    rotation:new T.Quaternion().setFromEuler(new T.Euler(-.09,0,tilt))
  };
}

export function scarfVisible(fun,wx,home,santa){
  if(fun?.scarf===false || fun?.scarf_mode==="off") return false;
  if(fun?.scarf_mode==="on") return true;
  return !home && !santa && !!(wx?.cold||wx?.snow);
}

// Work on normalized fingers after arm IK. The thumb side of the hand points
// up the shaft. Cancel elbow roll so animation cannot swing the canopy around.
export function gripPose(T,vrm,kind,weight,beat=0){
  const bone=k=>vrm.humanoid.getNormalizedBoneNode("right"+k);
  const hand=bone("Hand");
  if(!hand || !weight) return;
  const v0=vrm.meta.metaVersion==="0"?-1:1;
  const yaw=vrm.scene.rotation.y-(v0<0?Math.PI:0);
  const world=new T.Quaternion().setFromEuler(new T.Euler(-Math.PI/2,Math.PI/2+.38,0,"YXZ"));
  if(v0<0) world.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI));
  const swing=kind==="fan" ? .19*beat : 0;
  world.premultiply(new T.Quaternion().setFromEuler(new T.Euler(swing,yaw,kind==="umbrella"?-.145:0,"YXZ")));
  const local=hand.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(world);
  hand.quaternion.slerp(local,weight);
  const bend=(name,x,y,z)=>bone(name)?.quaternion.slerp(
    new T.Quaternion().setFromEuler(new T.Euler(x*v0,y,z*v0)),weight);
  for(const [i,f] of ["Index","Middle","Ring","Little"].entries()){
    bend(f+"Proximal",0,0,1.24+.055*i);
    bend(f+"Intermediate",0,0,1.48);
    bend(f+"Distal",0,0,.91);
  }
  bend("ThumbMetacarpal",.33,-.43,.37);
  bend("ThumbProximal",.08,-.28,.32);
  bend("ThumbDistal",.15,-.55,.45);
}

// Recompute on the final raw skeleton, including the first frame after attach.
export function placeGrip(T,vrm,g,kind,h,beat=0){
  const raw=k=>vrm.humanoid.getRawBoneNode("right"+k);
  const hand=raw("Hand");
  if(!hand) return;
  const wrist=hand.getWorldPosition(new T.Vector3());
  const mid=raw("MiddleProximal")?.getWorldPosition(new T.Vector3());
  const yaw=vrm.scene.rotation.y-(vrm.meta.metaVersion==="0"?Math.PI:0);
  const fan=kind==="fan";
  const q=new T.Quaternion().setFromEuler(new T.Euler(fan?.19*beat:0,yaw,fan?0:-.145,"YXZ"));
  const length=mid ? wrist.distanceTo(mid) : .041*h;
  const p=mid || wrist.add(new T.Vector3(.37,0,.93).applyQuaternion(q).multiplyScalar(length));
  p.add(new T.Vector3(.285*length,fan?.024*h:0,-.16*length).applyQuaternion(q));
  if(g.parent!==hand) hand.add(g);
  g.position.copy(hand.worldToLocal(p));
  g.quaternion.copy(hand.getWorldQuaternion(new T.Quaternion()).invert().multiply(q));
  g.updateMatrixWorld(true);
}
