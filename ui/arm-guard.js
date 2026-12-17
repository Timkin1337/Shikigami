/** Resolve forearm contacts on the normalized skeleton, before VRM retargeting.
 * The caller rebuilds the uncorrected pose every frame. No frame allocations.
 */
export function createArmGuard(THREE) {
  const vec = () => new THREE.Vector3();
  const quat = () => new THREE.Quaternion();
  const identity = quat(), parent = quat(), target = quat();
  const point = vec(), axis = vec(), closest = vec(), offset = vec();
  const outward = vec(), torsoRotation = quat();
  const shoulder = vec(), elbow = vec(), wrist = vec(), from = vec(), to = vec();
  const sides = ["left", "right"];
  const previous = [quat(), quat()];
  const segments = [["hips", "upperChest", .062], ["leftUpperLeg", "leftLowerLeg", .05],
                    ["rightUpperLeg", "rightLowerLeg", .05]].map(([start, end, radius]) =>
    ({start, end, radius, a: vec(), ab: vec(), inv: 0}));
  let skeleton;
  function contact(segment, radius, side) {
    const {a, ab, inv} = segment;
    if (!inv) return 0;
    const t = Math.max(0, Math.min(1, offset.subVectors(point, a).dot(ab) * inv));
    closest.copy(a).addScaledVector(ab, t);
    offset.subVectors(point, closest);
    const distance = offset.length();
    if (distance >= radius) return 0;
    if (distance > 1e-6) offset.divideScalar(distance);
    else offset.subVectors(shoulder, closest).normalize();
    if (!offset.lengthSq()) offset.set(side ? -1 : 1, 0, 0);
    return radius - distance;
  }
  return function solve(bones, height, dt, enabled, pinned) {
    if (skeleton !== bones.hips || !enabled || pinned) {
      skeleton = bones.hips;
      previous[0].identity();
      previous[1].identity();
      if (!enabled || pinned) return;
    }
    for (const segment of segments) {
      const first = bones[segment.start];
      const last = bones[segment.end] || (segment.end === "upperChest" && bones.chest);
      segment.inv = 0;
      if (!first || !last) continue;
      first.getWorldPosition(segment.a);
      last.getWorldPosition(segment.ab).sub(segment.a);
      segment.inv = 1 / Math.max(segment.ab.lengthSq(), 1e-10);
    }
    (bones.upperChest || bones.chest || bones.hips).getWorldQuaternion(torsoRotation);
    for (let i = 0; i < 2; ++i) {
      const side = sides[i], upper = bones[side + "UpperArm"], lower = bones[side + "LowerArm"];
      if (!upper?.parent || !lower) continue;
      outward.set(i ? -1 : 1, 0, 0).applyQuaternion(torsoRotation);
      upper.getWorldPosition(shoulder);
      lower.getWorldPosition(elbow);
      (bones[side + "Hand"] || lower).getWorldPosition(wrist);
      let deepest = 0;
      target.identity();
      // Use the actual penetrating point, even when only the elbow is inside.
      for (let sample = 0; sample <= 4; ++sample) {
        point.lerpVectors(elbow, wrist, sample / 4);
        for (const segment of segments) {
          const depth = contact(segment, height * (segment.radius + .014 - sample * .001), i);
          if (depth <= deepest) continue;
          deepest = depth;
          from.subVectors(point, shoulder);
          // At the hip, push out to the side instead of sweeping the hand behind the back.
          if (offset.dot(outward) > 0 && point.y < segments[0].a.y + .1 * height) {
            offset.lerp(outward, .8).normalize();
          }
          to.copy(from).addScaledVector(offset, depth);
        }
      }
      if (deepest && from.lengthSq() > 1e-10 && to.lengthSq() > 1e-10) {
        // Express both rays in the shoulder parent's frame. A world-space
        // delta alone cannot be premultiplied into a local quaternion.
        upper.parent.getWorldQuaternion(parent).invert();
        from.applyQuaternion(parent).normalize();
        to.applyQuaternion(parent).normalize();
        target.setFromUnitVectors(from, to);
        const angle = target.angleTo(identity);
        if (angle > .45) target.slerp(identity, 1 - .45 / angle);
      }
      const correction = previous[i];
      correction.slerp(target, 1 - Math.exp(-(deepest ? 32 : 18) * dt));
      if (correction.angleTo(identity) < .0001) correction.identity();
      else upper.quaternion.premultiply(correction);
    }
  };
}
