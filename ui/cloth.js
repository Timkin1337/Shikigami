// Pin a patch of the visible garment. No dependence on spring internals or bone names.
// All deformation is temporary, in bind space. Springs keep running as usual.
export function createCloth(T) {
  const garments = /skirt|pleats|dress|onepiece|tops?|bottoms?|huku|スカート|ワンピース|服/i;
  const exclude = /tail|hair|body|skin|underwear|shoes?|socks?|pants|eyes?|ears?|accessor/i;
  const ray = new T.Raycaster(), point = new T.Vector3(), hips = point.clone();
  const start = point.clone(), goal = point.clone(), delta = point.clone(), velocity = point.clone();
  const mat = new T.Matrix4(), tmp = mat.clone(), inv = new T.Matrix3();
  let meshes = [], patch = [], depth, height, hipBone;
  const state = {active:false, bind, pick, begin, move, tick, reset};
  const wearable = m => m?.visible && !m.isOutline && garments.test(m.name) && !exclude.test(m.name);
  function bind(vrm, h) {
    reset();
    height = h;
    hipBone = vrm.humanoid.getRawBoneNode("hips");
    meshes = [];
    vrm.scene.traverse(o => {
      if (o.isSkinnedMesh && [].concat(o.material).some(wearable)) meshes.push(o);
    });
  }
  function pick(ndc, camera) {
    if (!meshes.length || !hipBone) return null;
    ray.setFromCamera(ndc, camera);
    hipBone.getWorldPosition(hips);
    // Keep the torso available for moving the whole window.
    if (ray.ray.at(hips.distanceTo(camera.position), point).y > hips.y + .09*height) return null;
    for (const o of meshes) {
      // Skinned bounds go stale when walking, sitting or changing pose.
      o.computeBoundingSphere();
      if (o.boundingBox) o.computeBoundingBox();
    }
    return ray.intersectObjects(meshes, false).find(({object:o,point:p,face}) =>
      o.visible && wearable(Array.isArray(o.material) ? o.material[face.materialIndex] : o.material)
      && p.y < hips.y + .04*height && p.y > hips.y - .30*height);
  }
  function reset() {
    state.active = false;
    delta.setScalar(0);
    velocity.setScalar(0);
    goal.setScalar(0);
    for (const {attr, vertices} of patch) {
      for (const {i,x,y,z} of vertices) attr.setXYZ(i,x,y,z);
      attr.needsUpdate = true;
    }
    patch = [];
  }
  function begin(hit, camera) {
    reset();
    if (!hit) return false;
    start.copy(hit.point);
    depth = point.copy(start).project(camera).z;
    const visited = new Map();
    for (const o of meshes) {
      if (!o.visible) continue;
      const {geometry:g, skeleton:s} = o, attr = g.attributes.position;
      const {skinIndex:ids, skinWeight:w} = g.attributes;
      if (!ids || !w || !attr || attr.normalized) continue;
      if (!visited.has(attr)) visited.set(attr, new Set());
      const seen = visited.get(attr), vertices = [];
      const groups = Array.isArray(o.material) ? g.groups :
        [{start:0, count:g.index?.count ?? attr.count}];
      for (const group of groups) {
        if (!wearable(Array.isArray(o.material) ? o.material[group.materialIndex] : o.material)) continue;
        for (let k=group.start; k<group.start+group.count; ++k) {
          const i = g.index ? g.index.getX(k) : k;
          if (seen.has(i)) continue;
          seen.add(i);
          o.getVertexPosition(i,point).applyMatrix4(o.matrixWorld);
          const r = point.distanceTo(start) / (.118*height);
          if (r >= 1) continue;
          // Inverse blended skinning Jacobian. Handles VRM0 facing backwards and scaled rigs.
          mat.elements.fill(0);
          for (let j=0; j<4; j++) {
            const f=w.getComponent(i,j), id=ids.getComponent(i,j);
            if (!f) continue;
            tmp.multiplyMatrices(s.bones[id].matrixWorld, s.boneInverses[id]);
            for (let n=0;n<16;n++) mat.elements[n] += f*tmp.elements[n];
          }
          mat.multiply(o.bindMatrix).premultiply(o.bindMatrixInverse).premultiply(o.matrixWorld);
          inv.setFromMatrix4(mat);
          if (Math.abs(inv.determinant())<1e-10) continue;
          const falloff = (1-r*r)**2;
          const m = inv.invert().multiplyScalar(falloff).elements.slice();
          vertices.push({i,x:attr.getX(i),y:attr.getY(i),z:attr.getZ(i),m});
        }
      }
      if (vertices.length) patch.push({attr,vertices});
    }
    return state.active = patch.length > 0;
  }
  function move(ndc,camera) {
    if (!state.active) return;
    goal.set(ndc.x,ndc.y,depth).unproject(camera).sub(start);
    goal.y = T.MathUtils.clamp(goal.y,-.038*height,0);
    goal.z = .34*Math.abs(goal.x);
    goal.clampLength(0,.058*height);
  }
  function tick(dt) {
    if (!patch.length) return;
    if (!state.active) goal.setScalar(0);
    // A damped spring with bounded steps keeps the hem and sewn trim together.
    const stiffness = state.active ? 1150 : 490, damping = state.active ? 52 : 22;
    const time = Math.min(.12, Math.max(0,dt));
    const steps = Math.max(1,Math.ceil(time*120)), h = time/steps;
    for (let i=0;i<steps;i++) {
      velocity.addScaledVector(goal,stiffness*h).addScaledVector(delta,-stiffness*h);
      velocity.multiplyScalar(Math.exp(-damping*h));
      delta.addScaledVector(velocity,h).clampLength(0,.058*height);
      if (delta.y>0) delta.y=velocity.y=0;
      if (delta.z<0) delta.z=velocity.z=0;
    }
    if (!state.active && delta.lengthSq() + velocity.lengthSq()/stiffness < 1e-9*height*height) return reset();
    const a=delta.x, b=delta.y, c=delta.z;
    for (const {attr,vertices} of patch) {
      for (const {i,x,y,z,m} of vertices) {
        attr.setXYZ(i,x+a*m[0]+b*m[3]+c*m[6],y+a*m[1]+b*m[4]+c*m[7],z+a*m[2]+b*m[5]+c*m[8]);
      }
      attr.needsUpdate = true;
    }
  }
  return state;
}
