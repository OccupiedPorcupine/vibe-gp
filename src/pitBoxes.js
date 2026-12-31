// Garage fronts and pit boxes. Each team has its own garage (see teamGarage in
// teams.js): an open door with the team's name board above it, and its pit box
// painted on the working lane in front, in team colours with the stop line where the
// front axle goes. Garages without a team have their shutters down.
import * as THREE from 'three/webgpu';
import { texture, uv, float } from 'three/tsl';
import { boxGeometry } from './geometry.js';
import { simpleMaterial, layered, shutterMaterial } from './materials.js';
import { drawLogo } from './logos.js';
import { garageTeam } from './teams.js';
import { PIT } from './trackPath.js';

const FONT = '"Segoe UI", "Arial Black", Arial, sans-serif';

/** White on dark team colours, near-black on light ones (Haas white, Mercedes silver...). */
function inkOn(css) {
  const n = parseInt(css.slice(1), 16);
  const lum = 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 165 ? '#141414' : '#ffffff';
}

function drawCanvas(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  return cv;
}

/**
 * Every garage's board (or pit box) in one texture, so all of them share one material and
 * draw together. items: [{ canvas, mesh, flipU }], laid out `cols` to a row; each mesh's uvs
 * (0..1 over its picture) are moved onto its cell. Cell edges are smeared into a gutter so
 * mipmapping doesn't bleed the neighbours in.
 */
function atlas(items, cols) {
  const PAD = 4;
  const cw = Math.max(...items.map((it) => it.canvas.width)) + 2 * PAD;
  const ch = Math.max(...items.map((it) => it.canvas.height)) + 2 * PAD;
  const W = cw * cols, H = ch * Math.ceil(items.length / cols);
  const cv = drawCanvas(W, H, (g) => {
    items.forEach((it, n) => {
      const c = it.canvas, w = c.width, h = c.height;
      const px = (n % cols) * cw + PAD, py = Math.floor(n / cols) * ch + PAD;
      g.drawImage(c, px, py);
      g.drawImage(c, 0, 0, w, 1, px, py - PAD, w, PAD);
      g.drawImage(c, 0, h - 1, w, 1, px, py + h, w, PAD);
      g.drawImage(c, 0, 0, 1, h, px - PAD, py, PAD, h);
      g.drawImage(c, w - 1, 0, 1, h, px + w, py, PAD, h);
      // the texture is flipped vertically on upload: v = 0 is the canvas's bottom
      const uvs = it.mesh.geometry.attributes.uv;
      for (let i = 0; i < uvs.count; i++) {
        const u = it.flipU ? 1 - uvs.getX(i) : uvs.getX(i);
        uvs.setXY(i, (px + u * w) / W, 1 - (py + h) / H + (uvs.getY(i) * h) / H);
      }
    });
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function texturedMaterial(tex, roughness) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = texture(tex, uv()).rgb;
  m.roughnessNode = float(roughness);
  m.metalnessNode = float(0);
  return m;
}

/** Name board above a team's garage door: team colour with its logo and name in white (or black on light colours). */
function boardCanvas(team, aspect) {
  const H = 160, W = Math.round(H * aspect);
  return drawCanvas(W, H, (g) => {
    g.fillStyle = team.ui.primary;
    g.fillRect(0, 0, W, H);
    g.fillStyle = team.ui.accent; // accent rules top and bottom
    g.fillRect(0, 0, W, 10);
    g.fillRect(0, H - 10, W, 10);
    const ink = inkOn(team.ui.primary);
    if (team.logoHasName) {
      // the logo already spells out the team name: show it alone, larger
      drawLogo(g, team.logo, W * 0.1, H * 0.12, W * 0.8, H * 0.76, ink);
      return;
    }
    const logoW = H * 2.4;
    g.font = `italic 900 ${H * 0.5}px ${FONT}`;
    const name = team.name.toUpperCase();
    const textW = g.measureText(name).width;
    const x0 = (W - (logoW + H * 0.3 + textW)) / 2;
    drawLogo(g, team.logo, x0, H * 0.14, logoW, H * 0.72, ink);
    g.fillStyle = ink;
    g.textBaseline = 'middle';
    g.fillText(name, x0 + logoW + H * 0.3, H / 2 + 4);
  });
}

/**
 * Pit box paint, seen from above with the car arriving from the bottom: team colour
 * (its dark second colour when the main one is white or silver) with a white border, white marks where the four wheels stop, the stop line across
 * the front axle and the team logo, and the car number by the rear.
 */
function boxCanvas(team) {
  const { length: L, width: Wm, stopLine } = PIT.box;
  const ppm = 64; // pixels per metre
  const W = Math.round(Wm * ppm), H = Math.round(L * ppm);
  return drawCanvas(W, H, (g) => {
    const y = (along) => H / 2 - along * ppm; // metres ahead of the box centre -> canvas y
    const bg = inkOn(team.ui.primary) === '#ffffff' ? team.ui.primary : team.ui.secondary;
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = '#f4f4f4';
    g.lineWidth = 0.14 * ppm;
    g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, W - g.lineWidth, H - g.lineWidth);
    g.fillStyle = '#f4f4f4';
    g.fillRect(0, y(stopLine) - 0.08 * ppm, W, 0.16 * ppm); // front axle stop line
    for (const along of [stopLine, -1.65]) {
      for (const side of [-1, 1]) {
        const cx = W / 2 + side * 0.8 * ppm;
        g.fillRect(cx - 0.25 * ppm, y(along) - 0.36 * ppm, 0.5 * ppm, 0.07 * ppm);
        g.fillRect(cx - 0.25 * ppm, y(along) + 0.29 * ppm, 0.5 * ppm, 0.07 * ppm);
      }
    }
    // logo ahead of the stop line, number behind the rear axle: both read on the approach
    const ink = inkOn(bg);
    drawLogo(g, team.logo, 0.25 * ppm, y(L / 2 - 0.25), W - 0.5 * ppm, (L / 2 - 0.25 - stopLine - 0.25) * ppm, ink);
    g.fillStyle = ink;
    g.font = `italic 900 ${1.1 * ppm}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(team.number), W / 2, y(-2.75));
  });
}

/**
 * Doors, boards and pit boxes for every garage of the lane. `front(j)` is the facade's
 * offset from the lane centre at sample j. `lanePaint(pose, minX, minZ, maxX, maxZ)` builds a
 * marking on the lane about a pose (Track.lanePaint). Returns the textures made (for disposal).
 */
export function buildGarageFronts(pit, group, front, lanePaint, openIn = () => false) {
  const o = pit.outer; // garage side, as a sign on the lane's left normal
  const pitch = pit.garagePitch;
  const textures = [];
  const door = shutterMaterial(0x15161a, 0.8, 0.1);
  const shutter = shutterMaterial(0x9a9da3, 0.55, 0.4);
  const spareBand = simpleMaterial(0x3a3d44, 0.6);
  const boardW = pitch * 0.94, boardH = 1.4;
  const boards = [], boxes = []; // pictures to pack into one texture each
  for (let k = 0; k < pit.garageCount; k++) {
    const team = garageTeam(k);
    const p = pit.poseAt(pit.garageStart + (k + 0.5) * pitch);
    const grp = new THREE.Group();
    const lat = front(p.j) - 0.1;
    grp.position.set(p.x + pit.leftX(p.j) * o * lat, p.y, p.z + pit.leftZ(p.j) * o * lat);
    grp.rotation.y = p.yaw; // local +X = lane's left, +Z = along the lane
    // (a team's garage is open: its opening is cut in the block's front face, src/pitInterior.js; a spare one is shuttered)
    const band = new THREE.Mesh(boxGeometry(0.2, boardH, boardW), spareBand);
    band.position.set(0, 5.6, 0);
    grp.add(band);
    if (!team || !openIn(k)) {
      const d = new THREE.Mesh(boxGeometry(0.2, 4.6, pitch * 0.72), team ? door : shutter);
      d.position.set(0, 2.3, 0);
      grp.add(d);
    }
    if (team) {
      // the board faces the lane (local -o X), just proud of the band
      const board = new THREE.Mesh(new THREE.PlaneGeometry(boardW, boardH));
      boards.push({ canvas: boardCanvas(team, boardW / boardH), mesh: board });
      board.rotation.y = -o * Math.PI / 2;
      board.position.set(-o * 0.11, 5.6, 0);
      grp.add(board);
    }
    group.add(grp);

    if (team) {
      const b = pit.box(k);
      const { length: L, width: W } = PIT.box;
      const paint = new THREE.Mesh(lanePaint(b, -W / 2, -L / 2, W / 2, L / 2));
      paint.receiveShadow = true;
      // the paint's u runs along local +X (the lane's left); the canvas reads left-to-right
      // across the driver's view, so flip it
      boxes.push({ canvas: boxCanvas(team), mesh: paint, flipU: true });
      group.add(paint);
    }
  }
  if (boards.length) {
    const tex = atlas(boards, 1); // one column: the boards are long and thin
    const mat = texturedMaterial(tex, 0.5);
    for (const b of boards) b.mesh.material = mat;
    textures.push(tex);
  }
  if (boxes.length) {
    const tex = atlas(boxes, 4); // under 1,500 px each way
    const mat = layered(texturedMaterial(tex, 0.6), 3);
    for (const b of boxes) b.mesh.material = mat;
    textures.push(tex);
  }
  return textures;
}

/**
 * The speed limit painted on the lane (#338 (c)): the number in km/h, white and stretched along the lane the way road numerals are,
 * just past each limit's start line on the lane's centre. It reads PIT.speedLimit, so a per-circuit limit (Phase 2) repaints it.
 * Draped on the lane like the box paint (lanePaint), so it lies flat on the surface. Returns the textures made.
 */
export function buildLimitNumerals(pit, group, lanePaint) {
  const kmh = String(Math.round(PIT.speedLimit * 3.6));
  const ppm = 48, W = Math.round(2.4 * ppm), H = Math.round(3.4 * ppm);
  const cv = drawCanvas(W, H, (g) => {
    g.fillStyle = '#f4f4f2';
    g.font = `900 ${W * 0.95}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate(W / 2, H / 2);
    g.scale(Math.min(1, 0.9 / (kmh.length * 0.62 * 0.95)), H / (W * 0.95) * 0.82);
    g.fillText(kmh, 0, 0);
    g.restore();
  });
  const meshes = [];
  for (const s of [pit.limitStart + 5]) {
    const p = pit.poseAt(s);
    const mesh = new THREE.Mesh(lanePaint(p, -1.2, -1.7, 1.2, 1.7));
    mesh.receiveShadow = true;
    meshes.push({ canvas: cv, mesh, flipU: true });
    group.add(mesh);
  }
  const tex = atlas(meshes, 1);
  const m = new THREE.MeshStandardNodeMaterial();
  const t = texture(tex, uv());
  m.colorNode = t.rgb;
  m.opacityNode = t.a;
  m.transparent = true;
  m.depthWrite = false;
  m.roughnessNode = float(0.6);
  m.metalnessNode = float(0);
  layered(m, 4);
  for (const it of meshes) it.mesh.material = m;
  return [tex];
}
