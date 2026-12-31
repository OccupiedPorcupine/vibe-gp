// Where the driver's arms go as the wheel turns (src/wheel.js), worked out once when the arms
// load: for each turn of the wheel, the elbow and how far the hand rolls round the grip.
//
// The hand rides on the grip. Left alone, the forearm would turn with it and, at a big lock, the
// top arm's elbow would swing up beside the eye and the sleeve wall off the side of the view; held
// still, the wrist would fold over. So each arm takes the elbow that bends the wrist least, with
// the forearm leaving the view through its bottom edge (rising from below the view to the hand,
// as it does from a real driver's eyes), the elbow on its own side of the body, behind the wheel
// and in reach of the shoulder; the hand may roll a little round the grip (as a real one does at
// a big lock), a little more with each step of the turn, to straighten the wrist. Found by following the best pose out from the straight
// ahead pose a small turn at a time, so the arms move smoothly through the lock.
import * as THREE from 'three/webgpu';

const ROLL = 30; // deg the hand may roll round the grip, either way
const STEP = 2.5; // deg of wheel turn between the table's poses
const FORE_R = 0.045, UPPER_R = 0.055; // m: the sleeve's radius round the forearm and the upper arm

/**
 * arm: { wrist, handRest, foreDirHand, shoulder, lengths: [upper, fore], side (+1 left, -1 right) };
 * grip: { centre, axis } (the grip the hand holds, unturned); view: { eye, fwd, up, right, tanY,
 * tanX } in the wheel's frame; max: the wheel's turn at full lock (rad).
 * Returns { step (rad), max, poses: [{ elbow, roll }] } from -max to +max.
 */
export function reachTable(arm, grip, view, max) {
  const { wrist, handRest, foreDirHand, shoulder, side } = arm;
  const [l1, l2] = arm.lengths;
  const Z = new THREE.Vector3(0, 0, 1);
  const spinQ = new THREE.Quaternion(), rollQ = new THREE.Quaternion(), hq = new THREE.Quaternion();
  const w = new THREE.Vector3(), u = new THREE.Vector3(), e = new THREE.Vector3(), p = new THREE.Vector3();
  const d = new THREE.Vector3(), sv = new THREE.Vector3(), sd = new THREE.Vector3();
  const bottom = -view.tanY * 1.15; // (a margin for the view widening and the head's sway)

  // the screen's (x, y) (tangents) and depth of a point
  const screen = (q) => {
    sv.subVectors(q, view.eye);
    const z = sv.dot(view.fwd);
    return [sv.dot(view.right) / z, sv.dot(view.up) / z, z];
  };
  // the wrist and the forearm's way (elbow to wrist) as the hand would carry it
  const carried = (ang, roll) => {
    spinQ.setFromAxisAngle(Z, ang);
    rollQ.setFromAxisAngle(grip.axis, roll);
    w.copy(wrist).sub(grip.centre).applyQuaternion(rollQ).add(grip.centre).applyQuaternion(spinQ);
    hq.copy(spinQ).multiply(rollQ).multiply(handRest);
    u.copy(foreDirHand).applyQuaternion(hq);
  };
  // how bad an elbow along dir (from the elbow to the wrist) is: the wrist's bend (deg) plus
  // what breaks the rules above
  const cost = (dir, rollDeg) => {
    e.copy(w).addScaledVector(dir, -l2);
    let c = (Math.acos(Math.min(1, dir.dot(u))) * 180) / Math.PI + Math.abs(rollDeg) * 0.5;
    // where the forearm leaves the view, going from the wrist (allowing for its thickness, which
    // is a good part of the view this close to the eyes)
    for (let k = 1; k <= 16; k++) {
      p.copy(w).lerp(e, k / 16);
      const [x, y, z] = screen(p);
      if (z < 0.02) { c += 80; break; } // past the eyes, beside the head
      const m = FORE_R / z;
      if (y < bottom - m) { c += Math.max(0, Math.abs(x) - view.tanX - m) * 200; break; }
      if (Math.abs(x) > view.tanX + m) { c += 80 + 100 * (y - bottom + m); break; } // out through a side
      if (k === 16) c += 150; // the elbow in view
    }
    // and the upper arm out of it altogether
    sd.subVectors(shoulder, e).normalize();
    for (let k = 0; k <= 8; k++) {
      p.copy(e).addScaledVector(sd, (l1 * k) / 8);
      const [x, y, z] = screen(p);
      const m = UPPER_R / Math.max(z, 0.02);
      if (z > 0.02 && y > bottom - m && Math.abs(x) < view.tanX + m) c += 20;
    }
    const reach = Math.abs(e.distanceTo(shoulder) - l1);
    if (reach > 0.08) c += 2000 * (reach - 0.08);
    if (side * e.x < 0.08) c += 3000 * (0.08 - side * e.x); // across the body
    if (e.z > w.z - 0.02) c += 3000 * (e.z - w.z + 0.02); // ahead of the wrist
    return c;
  };

  // the directions round the last pose's to try: rings out to 24 degrees
  const tryDirs = [];
  for (let ring = 0; ring <= 6; ring++) {
    const n = ring ? 12 : 1;
    for (let i = 0; i < n; i++) tryDirs.push([(ring * 4 * Math.PI) / 180, (i / n) * Math.PI * 2]);
  }
  const t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), best = new THREE.Vector3();
  const nudge = (from, [tilt, around], out) => {
    t1.set(1, 0, 0);
    if (Math.abs(from.x) > 0.9) t1.set(0, 1, 0);
    t1.cross(from).normalize();
    t2.crossVectors(from, t1);
    return out.copy(from).multiplyScalar(Math.cos(tilt))
      .addScaledVector(t1, Math.sin(tilt) * Math.cos(around)).addScaledVector(t2, Math.sin(tilt) * Math.sin(around));
  };

  const n = Math.ceil((max * 180) / Math.PI / STEP);
  const step = max / n;
  const poses = new Array(2 * n + 1);
  carried(0, 0);
  poses[n] = { elbow: e.copy(w).addScaledVector(u, -l2).clone(), roll: 0 };
  for (const sgn of [1, -1]) {
    carried(0, 0);
    const dir = u.clone();
    let roll = 0;
    for (let i = 1; i <= n; i++) {
      const ang = sgn * i * step;
      let bestCost = Infinity, bestRoll = roll;
      for (let r = Math.max(-ROLL, roll - 2.5); r <= Math.min(ROLL, roll + 2.5) + 1e-6; r += 1.25) {
        carried(ang, (r * Math.PI) / 180);
        for (const t of tryDirs) {
          const c = cost(nudge(dir, t, d), r);
          if (c < bestCost) { bestCost = c; bestRoll = r; best.copy(d); }
        }
      }
      dir.copy(best);
      roll = bestRoll;
      carried(ang, (roll * Math.PI) / 180);
      poses[n + sgn * i] = { elbow: e.copy(w).addScaledVector(dir, -l2).clone(), roll: (roll * Math.PI) / 180, cost: bestCost, bend: (Math.acos(Math.min(1, dir.dot(u))) * 180) / Math.PI };
    }
  }
  return { step, max, poses };
}

/** The pose at a turn of the wheel (rad), eased between the table's: { elbow, roll } into out. */
export function reachAt(table, ang, out) {
  const { step, max, poses } = table;
  const f = (Math.max(-max, Math.min(max, ang)) + max) / step;
  const i = Math.min(poses.length - 2, Math.floor(f)), k = f - i;
  out.elbow.lerpVectors(poses[i].elbow, poses[i + 1].elbow, k);
  out.roll = poses[i].roll + (poses[i + 1].roll - poses[i].roll) * k;
  return out;
}
