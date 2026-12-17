// Desktop pickup and two-bone IK use world coordinates on the normalized VRM rig.
export function springAxis(x, v, goal, dt, frequency) {
  // Exact critically damped step, independent of display refresh rate.
  const e = Math.exp(-frequency * dt), d = x - goal, k = v + frequency * d;
  return [goal + (d + k * dt) * e, (v - k * frequency * dt) * e];
}

export function createReach(T) {
  const vec = () => new T.Vector3(), quat = () => new T.Quaternion();
  const base = vec(), mid = vec(), end = vec(), dir = vec(), pole = vec(), bend = vec();
  const ray = vec(), want = vec(), local = quat(), delta = quat(), original = quat();
  const chestQ = quat(), center = vec(), goal = vec(), along = vec(), fingertip = vec();
  const clamp = T.MathUtils.clamp;
  function aim(bone, current, desired, weight) {
    if (current.lengthSq() < 1e-10 || desired.lengthSq() < 1e-10) return;
    bone.parent.getWorldQuaternion(local).invert();
    current.applyQuaternion(local).normalize();
    desired.applyQuaternion(local).normalize();
    delta.setFromUnitVectors(current, desired);
    original.copy(bone.quaternion);
    bone.quaternion.premultiply(delta).slerp(original, 1 - weight);
  }
  function reach(B, side, target, weight, folding = false, pickup = false) {
    const upper = B[side + "UpperArm"], lower = B[side + "LowerArm"], hand = B[side + "Hand"];
    if (!upper?.parent || !lower || !hand || weight <= .0001) return;
    upper.getWorldPosition(base);
    lower.getWorldPosition(mid);
    hand.getWorldPosition(end);
    const a = base.distanceTo(mid), b = mid.distanceTo(end);
    dir.subVectors(target, base);
    if (Math.min(a, b, dir.length()) < 1e-6) return;
    const d = clamp(dir.length(), Math.abs(a - b) + .002 * Math.min(a,b), (a + b) * .998);
    dir.normalize();
    const x = (a*a - b*b + d*d) / (2*d);
    const y = Math.sqrt(Math.max(0, a*a - x*x));
    (B.upperChest || B.chest || B.hips).getWorldQuaternion(chestQ);
    const sign = side === "left" ? 1 : -1;
    pole.set(sign * (folding ? 1 : .65), -1, folding ? .12 : -.45).applyQuaternion(chestQ);
    if (pickup) {
      // Prefer an outside elbow. A forward bend also protects the forearm
      // when the wrist is dragged across the sternum.
      pole.copy(right).multiplyScalar(sign * .95).addScaledVector(up,-.68).addScaledVector(front,.5);
      pole.lerp(ray.subVectors(mid,base).normalize(), 1-weight);
    }
    pole.addScaledVector(dir, -pole.dot(dir));
    if (pole.lengthSq() < 1e-6) {
      pole.set(0,0,1).applyQuaternion(chestQ);
      pole.addScaledVector(dir, -pole.dot(dir));
    }
    bend.copy(dir).multiplyScalar(x).addScaledVector(pole.normalize(), y);
    aim(upper, ray.subVectors(mid,base), want.copy(bend), pickup ? 1 : weight);
    lower.getWorldPosition(mid);
    hand.getWorldPosition(end);
    aim(lower, ray.subVectors(end,mid), want.copy(base).addScaledVector(dir,d).sub(mid), pickup ? 1 : weight);
  }
  const right=vec(), up=vec(), front=vec(), origin=vec(), offset=vec(), safe=vec();
  function drag(B, side, target, weight, h) {
    if (!B.leftUpperArm || !B.rightUpperArm || !B[side+"Hand"] || !B.hips || !weight) return;
    const sign = side === "left" ? 1 : -1;
    B.leftUpperArm.getWorldPosition(right);
    B.rightUpperArm.getWorldPosition(origin);
    right.sub(origin);
    origin.addScaledVector(right,.5);
    right.normalize();
    up.subVectors(origin,B.hips.getWorldPosition(ray)).normalize();
    front.crossVectors(right,up).normalize();
    right.crossVectors(up,front).normalize();
    // Blend in Cartesian space before the safety constraint. Quaternion
    // interpolation *after* IK would send the arm through the ribs on release.
    B[side+"Hand"].getWorldPosition(safe).lerp(target,weight);
    offset.subVectors(safe,origin);
    const lateral = offset.dot(right)*sign;
    const near = (1-T.MathUtils.smoothstep(lateral,.07*h,.13*h)) * T.MathUtils.smoothstep(weight,0,.32);
    if (near > 0) {
      const shoulder = B[side+"UpperArm"].getWorldPosition(base);
      B[side+"LowerArm"].getWorldPosition(mid);
      B[side+"Hand"].getWorldPosition(end);
      const length = (base.distanceTo(mid)+mid.distanceTo(end))*.974;
      const z = Math.max(offset.dot(front),Math.min(.155*h,length*.61)*near);
      safe.addScaledVector(front,z-offset.dot(front));
      // Leave room for forward clearance even for unreachable mouse targets.
      const dz = ray.subVectors(safe,shoulder).dot(front);
      ray.addScaledVector(front,-dz).clampLength(0,Math.sqrt(Math.max(0,length*length-dz*dz)));
      safe.copy(shoulder).add(ray).addScaledVector(front,clamp(dz,-length,length));
    }
    reach(B,side,safe,weight,false,true);
  }
  function bow(B, h, weight) {
    const chest = B.chest || B.spine;
    if (!chest || weight < .001) return;
    chest.getWorldPosition(center);
    chest.getWorldQuaternion(chestQ);
    for (const side of ["left","right"]) {
      const sign = side === "left" ? 1 : -1;
      const hand = B[side+"Hand"], finger = B[side+"MiddleProximal"];
      if (!hand) continue;
      // Stack the hands in separate planes. Keep the elbow pointing out and down.
      goal.set(sign*.054, .012 + sign*.023, .136 + sign*.005)
        .multiplyScalar(h).applyQuaternion(chestQ).add(center);
      reach(B,side,goal,weight,true);
      if (finger) {
        hand.getWorldPosition(end);
        finger.getWorldPosition(fingertip);
        along.set(-sign,-.05,.08).applyQuaternion(chestQ);
        aim(hand,ray.subVectors(fingertip,end),along,weight);
      }
    }
  }
  return {reach,bow,drag};
}
