// The car model's component zones: the bounding box of each part of public/models/car-2026.glb
// (a top-level node, named after a car.parts id), in the car frame: x forward from the CoG,
// y left, h up (m). Fixed data: written by `node scripts/fit-zones.mjs --write` and checked
// against the file by `--check` (within 4 mm), so the collision boxes (carShape.js), the damage
// points (damage.js) and the debris boxes (car.js) don't depend on the model being loaded or on
// ?car=code, and don't change with the art until the zones are re-fitted. #353 stage 2.

export const ZONES = Object.freeze({
  cockpit: { x: [-0.317, 2.001], y: [-0.629, 0.629], h: [0.436, 1.123] },
  diffuser: { x: [-2.322, -1.32], y: [-0.451, 0.451], h: [0.095, 0.3] },
  engineCover: { x: [-2.322, -0.15], y: [-0.482, 0.482], h: [0.115, 1.039] },
  floor: { x: [-1.32, 1.38], y: [-0.6, 0.6], h: [0.076, 0.115] },
  floorEdgeL: { x: [-1.286, 0.744], y: [0.6, 0.738], h: [0.086, 0.115] },
  floorEdgeR: { x: [-1.286, 0.744], y: [-0.738, -0.6], h: [0.086, 0.115] },
  frontEndplateL: { x: [2.219, 2.606], y: [0.866, 0.897], h: [0.131, 0.491] },
  frontEndplateR: { x: [2.219, 2.606], y: [-0.897, -0.866], h: [0.131, 0.491] },
  frontFlapL: { x: [2.218, 2.613], y: [0.3, 0.866], h: [0.151, 0.326] },
  frontFlapR: { x: [2.218, 2.613], y: [-0.866, -0.3], h: [0.154, 0.326] },
  frontWing: { x: [2.484, 2.865], y: [-0.3, 0.3], h: [0.127, 0.338] },
  frontWingL: { x: [2.314, 2.807], y: [0.3, 0.866], h: [0.13, 0.199] },
  frontWingR: { x: [2.314, 2.807], y: [-0.866, -0.3], h: [0.13, 0.2] },
  gearbox: { x: [-2.2, -1.509], y: [-0.079, 0.079], h: [0.399, 0.569] },
  halo: { x: [-0.091, 0.972], y: [-0.38, 0.38], h: [0.691, 0.916] },
  headrest: { x: [0.026, 0.684], y: [-0.28, 0.28], h: [0.593, 0.808] },
  mirrorL: { x: [0.599, 0.738], y: [0.245, 0.677], h: [0.674, 0.764] },
  mirrorR: { x: [0.599, 0.738], y: [-0.677, -0.245], h: [0.674, 0.764] },
  nose: { x: [2, 2.782], y: [-0.162, 0.162], h: [0.167, 0.539] },
  rearEndplateL: { x: [-2.291, -1.778], y: [0.395, 0.574], h: [0.374, 0.872] },
  rearEndplateR: { x: [-2.291, -1.778], y: [-0.574, -0.395], h: [0.374, 0.872] },
  rearFlap: { x: [-2.173, -2.052], y: [-0.569, 0.569], h: [0.847, 0.954] },
  rearWing: { x: [-2.099, -1.777], y: [-0.395, 0.395], h: [0.806, 0.954] },
  rearWingMount: { x: [-2.179, -1.601], y: [-0.413, 0.413], h: [0.359, 0.997] },
  sidepodL: { x: [-1.2, 0.55], y: [0.27, 0.78], h: [0.114, 0.62] },
  sidepodR: { x: [-1.2, 0.55], y: [-0.779, -0.269], h: [0.115, 0.62] },
  survivalCell: { x: [-0.15, 2], y: [-0.749, 0.749], h: [0.115, 1.039] },
  suspensionFL: { x: [1.399, 1.952], y: [0.156, 0.64], h: [0.143, 0.594] },
  suspensionFR: { x: [1.399, 1.951], y: [-0.64, -0.156], h: [0.143, 0.594] },
  suspensionRL: { x: [-1.93, -1.211], y: [0.071, 0.596], h: [0.149, 0.571] },
  suspensionRR: { x: [-1.931, -1.211], y: [-0.596, -0.071], h: [0.149, 0.57] },
  wheelFL: { x: [1.41, 2.09], y: [0.637, 0.886], h: [0, 0.68] },
  wheelFR: { x: [1.41, 2.09], y: [-0.886, -0.637], h: [0, 0.68] },
  wheelRL: { x: [-2.01, -1.29], y: [0.574, 0.951], h: [0, 0.72] },
  wheelRR: { x: [-2.01, -1.29], y: [-0.951, -0.574], h: [0, 0.72] },
});
