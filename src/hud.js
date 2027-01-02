// DOM-based heads-up display.
import { formatSector, sectorBounds } from './sectors.js';
import { formatTime } from './race.js';
import { COMPOUND_LIST, TYRE } from './tyres.js';
import { DAMAGE } from './damage.js';
import { YELLOW } from './flags.js';
import { STATE } from './ai.js';

/** Pirelli-style tyre badge: black tyre, compound-coloured ring and letter. */
function compoundIcon(c) {
  return `<svg viewBox="0 0 40 40" aria-hidden="true">
    <circle cx="20" cy="20" r="18" fill="#141518"/>
    <circle cx="20" cy="20" r="13" fill="none" stroke="${c.css}" stroke-width="3.2"/>
    <text x="20" y="21" text-anchor="middle" dominant-baseline="middle" fill="${c.css}" font-size="13" font-weight="900" font-style="italic">${c.letter}</text>
  </svg>`;
}

// Per-frame HUD writes go through these: they touch the page only when a value changes,
// since every write (even of the same text) makes the browser redo the HUD's style and layout.
const shown = new WeakMap(); // element -> { key: last value written }
function changed(el, key, v) {
  let m = shown.get(el);
  if (!m) shown.set(el, (m = {}));
  if (m[key] === v) return false;
  m[key] = v;
  return true;
}
const setText = (el, v) => changed(el, '#text', (v = String(v))) && (el.textContent = v);
const setStyle = (el, prop, v) => changed(el, prop, v) && el.style.setProperty(prop, v);
const setAttr = (el, name, v) => changed(el, '@' + name, v) && el.setAttribute(name, v);
const RACECRAFT_NEAR = 200; // m: how far from your car a PASS or DEF tag shows in the tower (#160)
const RACECRAFT_FROM = 8; // s after the green: the start's bunch has everyone closing on everyone
const SVG = 'http://www.w3.org/2000/svg';

/**
 * The cars the timing tower lists when it has `room` rows for `order` (race order): all of them if they fit, else
 * the front of the field, a window of three places round each of the `pins` (one if that is all there is room for) (null: skipped), and `null` for a
 * stretch of places left out (it takes a row too).
 */
export function towerRows(order, room, pins) {
  if (order.length <= room) return order;
  const at = pins.filter(Boolean).map((e) => order.indexOf(e)).filter((i) => i >= 0);
  const build = (top, r) => {
    const keep = new Set();
    for (let i = 0; i < top; i++) keep.add(i);
    for (const i of at) for (let k = i - r; k <= i + r; k++) if (k >= 0 && k < order.length) keep.add(k);
    const out = [];
    for (let i = 0; i < order.length; i++) {
      if (keep.has(i)) out.push(order[i]);
      else if (out.length && out[out.length - 1] !== null) out.push(null);
    }
    return out;
  };
  for (const r of [1, 0]) {
    for (let top = Math.max(1, room); top >= (r ? 3 : 1); top--) {
      const rows = build(top, r);
      if (rows.length <= room) return rows;
    }
  }
  return build(1, 0).slice(0, Math.max(1, room));
}

/**
 * The compact tower's cars (F1 broadcast style): `pivot` (the car you drive, or the one watched) with the `n` places
 * either side of it in `order` (race order), fewer at the front or the back of the field.
 */
export function towerWindow(order, pivot, n = 2) {
  const i = Math.max(0, order.indexOf(pivot));
  return order.slice(Math.max(0, i - n), i + n + 1);
}
// the timing tower's views (Settings > Display > Timing tower, key T): the cars round yours with the gaps to you, or the
// whole field with the gaps to the leader
export const TOWER_MODES = ['compact', 'full'];
const svgEl = (tag, attrs) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// The minimap's views (Settings > Display > Map, key N): the whole track north-up, or zoomed
// in on the car and turning with it like a satnav, flat or tilted back in perspective.
export const MAP_MODES = ['full', 'zoomed', 'tilted'];
// zoomed views: the panel is GPS_VIEW units across (its viewBox); the car sits GPS_CAR below
// the centre, so more of the road ahead shows. The window is GPS_SPAN m across at a standstill,
// GPS_SPAN + GPS_SPAN_PER_MS m per m/s faster (~640 m at 300 km/h), eased over GPS_ZOOM_T s
const GPS_VIEW = 200, GPS_CAR = 45;
const GPS_SPAN = 240, GPS_SPAN_PER_MS = 4.8, GPS_ZOOM_T = 0.8;
const GPS_TURN_T = 0.25; // s: the map's heading eases towards the car's
const GPS_YAW_MAX = 0.55; // rad: how far the map's heading may follow the car off the track's direction
// the road drawn in the zoomed views reaches GPS_REACH m from the car, rebuilt once the car has
// moved GPS_REBUILD m: the farthest corner of the panel is ~565 m off at the widest zoom. (Every
// frame the browser repaints what's drawn, so less road costs less.)
const GPS_REACH = 750;
const GPS_REBUILD = 150;
// the timed sectors (src/sectors.js) on the minimap, F1 broadcast style: S1 red, S2 blue, S3 yellow, translucent over the
// grey road so it shows through
const SECTOR_COLORS = ['#ff3040', '#2f8cff', '#ffd21f'];
const SECTOR_OPACITY = 0.45;

export class Hud {
  constructor() {
    this.el = {
      speed: document.getElementById('speed'),
      gear: document.getElementById('gear'),
      rpm: document.getElementById('rpm-fill'),
      lap: document.getElementById('lap'),
      current: document.getElementById('current'),
      last: document.getElementById('last'),
      best: document.getElementById('best'),
      timing: document.querySelector('.panel.timing'),
      secs: [1, 2, 3].map((k) => document.getElementById(`sec${k}`)),
      delta: document.getElementById('delta'),
      ideal: document.getElementById('ideal'),
      flash: document.getElementById('flash'),
      cam: document.getElementById('cam'),
      surface: document.getElementById('surface'),
      trackName: document.getElementById('track-name'),
      map: document.getElementById('minimap'),
      tyres: [0, 1, 2, 3].map((i) => document.getElementById(`tyre-${i}`)),
      brakes: [0, 1].map((i) => document.getElementById(`brake-${i}`)),
      fuel: document.getElementById('fuel'),
      tc: document.getElementById('aid-tc'),
      abs: document.getElementById('aid-abs'),
      fitted: document.getElementById('tyre-fitted'),
      wingChange: document.getElementById('wing-change'),
      wingChoice: document.getElementById('wing-choice'),
      wing: [0, 1].map((i) => document.getElementById(`wing-${i}`)),
      damageMap: document.querySelector('.damage-map'),
      damageState: document.getElementById('damage-state'),
      engineTemp: document.getElementById('engine-temp'),
    };
    this.towerMode = 'compact';
    this.damageParts = buildDamageCar(document.getElementById('damage-car'));
    this.onCompound = null; // set by main: (compound) => void
    this.onPick = null; // set by main: (race entry) => void, a car clicked in the timing tower
    this.watching = null; // the race entry being watched (its tower row is marked)
    document.getElementById('standings-list').addEventListener('click', (ev) => {
      const li = ev.target.closest('li[data-i]');
      const e = li && this.race?.entries[+li.dataset.i];
      if (e) this.onPick?.(e);
    });
    this.onWing = null; // set by main: () => void, toggles the wing change
    this.el.wingChange.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.wingChange.addEventListener('click', () => this.onWing?.());
    const row = document.getElementById('compounds');
    this.compoundButtons = COMPOUND_LIST.map((c, i) => {
      const b = document.createElement('button');
      b.className = 'compound';
      b.style.setProperty('--c', c.css);
      b.title = `${c.name} tyres for the next pit stop (${i + 1})`;
      b.innerHTML = `${compoundIcon(c)}<span>${c.name}</span><kbd>${i + 1}</kbd>`;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // keep keyboard focus on the game
      b.addEventListener('click', () => this.onCompound?.(c));
      row.appendChild(b);
      return { c, b };
    });
  }

  /** Tint the HUD in the player's team colours. */
  setTeam(team) {
    const root = document.documentElement.style;
    // navy is too dark to read as an accent on the dark panels, so Red Bull uses its red
    root.setProperty('--team', team.id === 'redbull' ? team.ui.secondary : team.ui.primary);
    root.setProperty('--team-accent', team.ui.accent);
    document.getElementById('team-name').textContent = `${team.name} · #${team.number}`;
    this.teamColor = team.ui.accent;
    if (this.mapCar) this.mapCar.setAttribute('fill', this.teamColor);
  }

  /** Mark the player's pit box on the minimap (call after setTrack). */
  setBox(box) {
    this.el.map.querySelector('#map-box')?.remove();
    this.gpsBox?.remove();
    this.box = box;
    if (!box || !this.mapCar) return;
    const r = this.mapSw * 0.9;
    const m = svgEl('rect', { id: 'map-box', x: box.x - r, y: box.z - r, width: r * 2, height: r * 2, fill: this.teamColor ?? '#ffc400', stroke: '#fff', 'stroke-width': this.mapSw * 0.3 });
    this.mapCar.before(m); // under the car marker
    // zoomed views: a square on the screen layer, placed each frame
    this.gpsBox = svgEl('rect', { class: 'gps-box', x: -3.5, y: -3.5, width: 7, height: 7, fill: this.teamColor ?? '#ffc400', stroke: '#fff', 'stroke-width': 1.2 });
    this.gpsCar.before(this.gpsBox);
  }

  /**
   * Draw the minimap for a newly loaded track: the whole track north-up (the full view), and
   * the layers of the zoomed views (the road near the car at its real width, turned and
   * scaled by one transform each frame; the cars and the pit box on a screen layer on top).
   */
  setTrack(path, def) {
    const b = path.bounds();
    const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const pad = size * 0.08;
    const sw = size / 40;
    this.mapSw = sw;
    this.mapPath = path;
    this.fullViewBox = `${b.minX - pad} ${b.minZ - pad} ${b.maxX - b.minX + pad * 2} ${b.maxZ - b.minZ + pad * 2}`;
    const start = path.poseAt(0);
    const hw = path.hwAt(0), sx = start.x, sz = start.z, lx = Math.cos(start.yaw), lz = -Math.sin(start.yaw);
    // the sectors as sample ranges of the centreline (sample i is i * ds m from the line; S3 runs to the line, sample N = 0)
    const [b1, b2] = sectorBounds(def.id, path.length).map((b) => Math.round(b / path.ds));
    const sectors = [[0, b1], [b1, b2], [b2, path.N]];
    const sectorD = ([from, to]) => {
      let d = '';
      for (let i = from; i < to; i += 3) d += `${d ? 'L' : 'M'}${path.px[i].toFixed(1)} ${path.pz[i].toFixed(1)}`;
      const j = to % path.N;
      return `${d}L${path.px[j].toFixed(1)} ${path.pz[j].toFixed(1)}`;
    };
    this.el.map.innerHTML = `
      <g class="map-full">
        ${path.pit ? `<path d="${path.pit.svgPath(3)}" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="${sw * 0.45}" stroke-linejoin="round"/>` : ''}
        <path d="${path.svgPath(3)}" fill="none" stroke="rgba(178,184,196,0.9)" stroke-width="${sw}" stroke-linejoin="round"/>
        <g fill="none" stroke-width="${sw}" stroke-linejoin="round" stroke-opacity="${SECTOR_OPACITY}">${sectors.map((r, k) => `<path d="${sectorD(r)}" stroke="${SECTOR_COLORS[k]}"/>`).join('')}</g>
        <rect x="${start.x - sw}" y="${start.z - sw}" width="${sw * 2}" height="${sw * 2}" fill="#e10600"/>
        <circle id="map-car" r="${sw * 1.4}" fill="${this.teamColor ?? '#ffc400'}" stroke="#000" stroke-width="${sw * 0.3}"/>
      </g>
      <g class="map-gps">
        <g id="gps-world">
          ${path.pit ? `<path d="${path.pit.svgPath(1)}" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
          <path id="gps-road" fill="none" stroke="#6a7080" stroke-width="${hw * 2}" stroke-linejoin="round" stroke-linecap="round"/>
          <g fill="none" stroke-width="${hw * 2}" stroke-linejoin="round" stroke-opacity="${SECTOR_OPACITY}">${SECTOR_COLORS.map((c) => `<path class="gps-sector" stroke="${c}"/>`).join('')}</g>
          <line x1="${sx + lx * hw}" y1="${sz + lz * hw}" x2="${sx - lx * hw}" y2="${sz - lz * hw}" stroke="#fff" stroke-width="3" stroke-dasharray="1.5 1.5"/>
        </g>
        <g id="gps-screen">
          <path id="gps-car" d="M0 -9 L6.5 7 L0 3.5 L-6.5 7 Z" fill="${this.teamColor ?? '#ffc400'}" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/>
        </g>
      </g>`;
    this.mapCar = this.el.map.querySelector('#map-car');
    this.gpsWorld = this.el.map.querySelector('#gps-world');
    this.gpsRoad = [this.el.map.querySelector('#gps-road')];
    this.gpsSectors = [...this.el.map.querySelectorAll('.gps-sector')].map((el, k) => ({ el, from: sectors[k][0], to: sectors[k][1] }));
    this.gpsCar = this.el.map.querySelector('#gps-car');
    this.gpsBox = null;
    this.gpsAt = null; // where the zoomed views' road was last built around
    this.gpsHeading = null; // the zoomed views' heading (eased) and span (m across)
    this.gpsSpan = GPS_SPAN;
    // the corners' lap metres, for the next corner's name in the zoomed views
    this.corners = (def.corners ?? []).map((c) => {
      const p = def.points[c.at];
      return { name: c.name, s: p ? path.query(p[0], -p[1]).s : 0 };
    }).sort((a, c) => a.s - c.s);
    this.el.trackName.textContent = def.name;
    this.setMapMode(this.mapMode ?? 'zoomed');
  }

  /** The minimap's view: 'full' | 'zoomed' | 'tilted' (MAP_MODES). */
  setMapMode(mode) {
    this.mapMode = MAP_MODES.includes(mode) ? mode : 'zoomed';
    const gps = this.mapMode !== 'full', map = this.el.map;
    map.classList.toggle('gps', gps);
    map.classList.toggle('tilted', this.mapMode === 'tilted');
    map.parentElement.classList.toggle('gps', gps);
    if (this.fullViewBox) map.setAttribute('viewBox', gps ? `${-GPS_VIEW / 2} ${-GPS_VIEW / 2} ${GPS_VIEW} ${GPS_VIEW}` : this.fullViewBox);
    this.el.mapNext ??= document.getElementById('map-next');
    if (this.el.mapNext && !gps) this.el.mapNext.textContent = '';
    shown.delete(this.el.mapNext ?? {});
  }

  /**
   * The zoomed views, each frame: ease the heading and the zoom, turn and scale the road with
   * one transform, and place the cars and the pit box on the screen layer.
   */
  updateMap(car, dt) {
    const path = this.mapPath;
    if (!path || this.mapMode === 'full' || !this.gpsWorld) return;
    const { x, z } = car.position;
    // heading: the car's, but no further than GPS_YAW_MAX off the track's direction here, so a
    // spin, reversing or a landing doesn't whirl the map round; eased, across the ±180° wrap
    const i = car.trackIndex >= 0 ? car.trackIndex : 0;
    const along = path.heading[i];
    const target = along + Math.max(-GPS_YAW_MAX, Math.min(GPS_YAW_MAX, wrapAngle(car.yaw - along)));
    if (this.gpsHeading === null || dt <= 0) this.gpsHeading = target;
    else this.gpsHeading = wrapAngle(this.gpsHeading + wrapAngle(target - this.gpsHeading) * Math.min(1, dt / GPS_TURN_T));
    // zoom out with speed: more road ahead at 300 km/h than in a hairpin
    const spanTo = GPS_SPAN + GPS_SPAN_PER_MS * Math.abs(car.speed);
    this.gpsSpan += (spanTo - this.gpsSpan) * (dt > 0 ? Math.min(1, dt / GPS_ZOOM_T) : 1);
    // the road near the car: rebuilt every GPS_REBUILD m (a 25 km lap as one path costs paint)
    if (!this.gpsAt || Math.hypot(x - this.gpsAt.x, z - this.gpsAt.z) > GPS_REBUILD) {
      this.gpsAt = { x, z };
      const d = nearPath(path, x, z, GPS_REACH);
      for (const p of this.gpsRoad) p.setAttribute('d', d);
      for (const sc of this.gpsSectors) sc.el.setAttribute('d', nearPath(path, x, z, GPS_REACH, sc.from, sc.to));
    }
    // world -> screen: about the car, turned so the heading points up, scaled, the car below centre
    const k = GPS_VIEW / this.gpsSpan;
    const rot = -Math.PI / 2 - Math.atan2(Math.cos(this.gpsHeading), Math.sin(this.gpsHeading));
    const c = Math.cos(rot), sn = Math.sin(rot);
    setAttr(this.gpsWorld, 'transform', `translate(0 ${GPS_CAR}) rotate(${((rot * 180) / Math.PI).toFixed(2)}) scale(${k.toFixed(4)}) translate(${(-x).toFixed(1)} ${(-z).toFixed(1)})`);
    const toScreen = (px, pz) => {
      const dx = (px - x) * k, dz = (pz - z) * k;
      return [dx * c - dz * sn, dx * sn + dz * c + GPS_CAR];
    };
    // the player's arrow: the car's heading against the map's
    setAttr(this.gpsCar, 'transform', `translate(0 ${GPS_CAR}) rotate(${((wrapAngle(this.gpsHeading - car.yaw) * 180) / Math.PI).toFixed(1)})`);
    const place = (el, px, pz) => {
      const [sx, sy] = toScreen(px, pz);
      const out = Math.abs(sx) > GPS_VIEW * 0.75 || Math.abs(sy) > GPS_VIEW * 0.75;
      setAttr(el, 'transform', out ? 'translate(-999 -999)' : `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`);
    };
    if (this.gpsBox && this.box) place(this.gpsBox, this.box.x, this.box.z);
    for (const d of this.aiDots ?? []) {
      place(d.g, d.e.physics.position.x, d.e.physics.position.z);
      setAttr(d.g, 'opacity', d.e.cleared ? '0' : d.e.retired ? '0.35' : '1');
    }
    // the next corner ahead, its name and how far
    const L = path.length;
    let next = null, dist = Infinity;
    for (const cn of this.corners) {
      const ds = (((cn.s - car.trackS) % L) + L) % L;
      if (ds > 30 && ds < dist) { dist = ds; next = cn; }
    }
    if (this.el.mapNext) setText(this.el.mapNext, next && dist < 1500 ? `${next.name} · ${Math.round(dist / 10) * 10} m` : '');
  }

  /**
   * The race field (src/ai.js Race, or null for a solo run): a minimap dot per AI car,
   * the timing tower and the position row.
   */
  setRace(race) {
    this.race = race;
    this.el.map.querySelectorAll('.map-ai, .gps-ai').forEach((n) => n.remove());
    this.aiDots = [];
    const tower = document.getElementById('standings');
    tower.hidden = !race;
    document.getElementById('pos-row').hidden = !race;
    this.towerAt = -1;
    if (!race || !this.mapCar) return;
    for (const e of race.ai) {
      const ring = e.seat ? e.team.ui.secondary : e.team.ui.accent; // (a team's second car wears the secondary colour on its dot)
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.classList.add('map-ai');
      c.setAttribute('r', (this.mapSw * 0.95).toFixed(1));
      c.setAttribute('fill', e.team.ui.primary);
      c.setAttribute('stroke', ring);
      c.setAttribute('stroke-width', (this.mapSw * 0.3).toFixed(1));
      this.mapCar.before(c); // the player's dot stays on top
      // zoomed views: the same dot on the screen layer, a fixed size whatever the zoom
      const g = svgEl('circle', { class: 'gps-ai', r: 4.2, fill: e.team.ui.primary, stroke: ring, 'stroke-width': 1.4 });
      (this.gpsBox ?? this.gpsCar).before(g); // under the pit box and the player's arrow
      this.aiDots.push({ e, c, g });
    }
  }

  /** The timing tower's view: 'compact' | 'full' (TOWER_MODES). */
  setTowerMode(mode) {
    this.towerMode = TOWER_MODES.includes(mode) ? mode : 'compact';
    this.towerAt = -1; // redrawn at the next update
  }

  updateRace(now) {
    const race = this.race;
    if (!race) return;
    for (const { e, c } of this.mapMode === 'full' ? this.aiDots : []) {
      setAttr(c, 'cx', e.physics.position.x.toFixed(1));
      setAttr(c, 'cy', e.physics.position.z.toFixed(1));
      setAttr(c, 'opacity', e.cleared ? '0' : e.retired ? '0.35' : '1');
    }
    const me = race.player;
    setText(this.el.pos ??= document.getElementById('pos'), `${me.position} / ${race.entries.length}`);
    setText(this.el.lap, me.finished ? 'FINISHED' : me.lap === 0 ? 'OUT' : `${Math.min(me.lap, race.laps)} / ${race.laps}`);
    // the tower: a few times a second is plenty
    if (now - this.towerAt < 0.25) return;
    this.towerAt = now;
    const leader = race.order[0];
    const done = me.finished;
    document.getElementById('standings-title').textContent = done ? 'FINAL RESULT' : race.leaderDone ? 'CHEQUERED FLAG' : 'RACE';
    const lap = Math.min(race.laps, Math.max(1, leader.lap));
    document.getElementById('standings-laps').textContent = `LAP ${lap}/${race.laps}`;
    const L = race.path.length;
    const list = document.getElementById('standings-list');
    const tower = document.getElementById('standings');
    // compact (F1 broadcast style): the car you drive (or the one watched) and the two places either side, each with its
    // gap to that car. The whole field in director mode (the running order beside the onboards) or if asked for (key T)
    const director = document.getElementById('hud').classList.contains('director-on');
    const full = director || this.towerMode === 'full';
    tower.classList.toggle('compact', !full);
    const pivot = this.watching ?? race.player;
    let shownRows;
    if (full) {
      // all the cars if the tower has room (down to the timing panel in the bottom left, or the screen's foot in director
      // mode), else the leaders and the cars that matter (this one, the one watched) with the places either side, a
      // "···" where places are left out
      const rowH = list.firstElementChild?.getBoundingClientRect().height || 0; // (as drawn: the phones' tower is scaled)
      // (a touch screen keeps the lower left for the steering pad)
      const foot = director ? innerHeight - (matchMedia('(pointer: coarse)').matches ? 120 : 10) : this.el.timing.getBoundingClientRect().top - 8;
      const room = rowH ? Math.floor((foot - list.getBoundingClientRect().top) / rowH) : race.order.length;
      shownRows = towerRows(race.order, room, [race.player, this.watching]);
    } else shownRows = towerWindow(race.order, pivot, 2);
    tower.classList.toggle('trimmed', shownRows.length < race.order.length);
    // racecraft tags (#160), read from what the AI already works out (entry.state: 'overtake' | 'defend'): PASS for a
    // car going for the one ahead, DEF for one holding off a faster car behind it, for the cars within RACECRAFT_NEAR m
    // of the one you drive. The player's own row says ATTACKED while a car in the overtake state is on its tail
    // (the same range and width the AI scores a car ahead by).
    const meE = race.player, near = (a, b) => { const d = b.physics.trackS - a.physics.trackS; return d - Math.round(d / L) * L; };
    const attacked = race.sinceGreen >= RACECRAFT_FROM && !meE.finished && !meE.retired && race.ai.some((o) => {
      if (o.state !== 'overtake' || o.retired || o.finished) return false;
      const d = near(o, meE);
      return d > 0 && d < STATE.range && Math.abs(o.physics.lateral - meE.physics.lateral) < STATE.width;
    });
    const tagOf = (e) => {
      if (e.isPlayer) return attacked ? ['def', 'ATTACKED', 'A car is on your tail and going for the pass'] : null;
      if (race.sinceGreen < RACECRAFT_FROM || e.retired || e.finished || e.physics.onPitLane || Math.abs(near(meE, e)) > RACECRAFT_NEAR) return null;
      if (e.state === 'overtake') return ['pass', 'PASS', 'Going for the car ahead'];
      if (e.state === 'defend') return ['def', 'DEF', 'Holding off the car behind'];
      return null;
    };
    const laps = (n, sign) => `${sign}${n} LAP${n > 1 ? 'S' : ''}`;
    // the gap back to the leader (the whole field's tower)
    const leaderGap = (e) => {
      if (e.position === 1) return e.finished ? formatTime(race.raceTime(e)) : 'LEADER';
      if (e.finished && leader.finished) {
        const lapsDown = race.laps - Math.round(e.flagAt / L);
        return lapsDown > 0 ? laps(lapsDown, '+') : `+${(race.raceTime(e) - race.raceTime(leader)).toFixed(1)}`;
      }
      const down = Math.floor((leader.progress - e.progress) / L);
      return down >= 1 ? laps(down, '+') : `+${race.gapTo(e, leader).toFixed(1)}`;
    };
    // the compact tower's gap to the pivot car: - for a car ahead of it (how long ago it was where the pivot is now), +
    // for one behind (how long ago the pivot was where it is); race times once both have finished; laps for a lapped car
    const dist = (e) => (e.finished ? (e.flagAt ?? race.laps * L) : e.progress);
    const pivotGap = (e) => {
      if (e === pivot) return e.position === 1 ? leaderGap(e) : `<small class="to" title="Gap to the leader">P1</small>${leaderGap(e)}`;
      const ahead = e.position < pivot.position;
      const [a, b] = ahead ? [e, pivot] : [pivot, e]; // a ahead of b
      const sign = ahead ? '-' : '+';
      const down = a.finished && b.finished ? Math.round((dist(a) - dist(b)) / L) : Math.floor((dist(a) - dist(b)) / L);
      if (down >= 1) return laps(down, sign);
      return `${sign}${(a.finished && b.finished ? race.raceTime(b) - race.raceTime(a) : race.gapTo(b, a)).toFixed(1)}`;
    };
    const rows = shownRows.map((e) => {
      if (!e) return '<li class="gap"><span class="p">···</span></li>';
      let gap = '';
      if (race.sinceGreen === 0) gap = `P${e.slot + 1}`; // on the grid: the starting slot
      else if (e.retired) gap = 'OUT';
      else if (e.physics.onPitLane && !e.finished) gap = 'PIT';
      else gap = full || pivot.retired ? leaderGap(e) : pivotGap(e);
      let tag;
      const name = e.isPlayer ? 'YOU' : e.racer.code;
      // the tyre each car is on, in its sidewall colour (and the AI's driving style on hover)
      const c = e.physics.compound;
      const tyre = c ? `<b class="tyre" style="color:${c.css};border-color:${c.css}">${c.letter}</b>` : '<b></b>';
      const stops = e.stops ? `${e.stops} stop${e.stops > 1 ? 's' : ''}` : 'no stops';
      const title = ` title="${e.isPlayer ? '' : `${e.racer.name} · ${e.team.name} · `}${e.style ? `${e.style.name} driver · ` : ''}${c ? `${c.name.toLowerCase()}s · ` : ''}${stops}"`;
      const pit = gap === 'PIT' ? ' pit' : '';
      const watch = e === this.watching ? ' watch' : '';
      return `<li data-i="${race.entries.indexOf(e)}"${title} class="${e.isPlayer ? 'me' : ''}${e.finished ? ' done' : ''}${e.retired ? ' out' : ''}${pit}${watch}"><span class="p">${e.position}</span><i style="background:${e.team.ui.primary}"></i><span>${name}${(tag = tagOf(e)) ? `<em class="rc ${tag[0]}" title="${tag[2]}">${tag[1]}</em>` : ''}</span>${tyre}<span class="gap">${gap}${e.penalty && !e.retired ? `<small class="pen" title="Time penalty (overtaking or speeding under yellow)">+${e.penalty}s</small>` : ''}</span></li>`;
    });
    list.innerHTML = rows.join('');
  }

  /**
   * The flag panel for race entry e (the car being viewed): a yellow here or just ahead,
   * the most it may carry (red when it's over), or a place it has to give back.
   */
  updateFlag(race, e) {
    const el = (this.flagEl ??= {
      box: document.getElementById('flag'),
      title: document.getElementById('flag-title'),
      text: document.getElementById('flag-text'),
      speed: document.getElementById('flag-speed'),
    });
    const f = race?.flags, p = e?.physics;
    const racing = f && p && !e.finished && !e.retired && !p.onPitLane;
    const z = racing ? f.yellowAt(p.trackS) : -1;
    const sc = racing && f.underSC ? f.sc.phase : null; // the safety car: 'out' | 'in' | 'restart'
    const owe = f && e ? f.owes(e) : null;
    el.box.hidden = z < 0 && !owe && !sc;
    el.box.classList.toggle('sc', !!sc);
    if (el.box.hidden) return;
    const other = owe && (owe.to.isSC ? 'THE SAFETY CAR' : owe.to.isPlayer ? 'YOUR CAR' : owe.to.racer.surname.toUpperCase());
    setText(el.title, owe ? 'GIVE IT BACK' : sc ? { out: 'SAFETY CAR', in: 'SC IN THIS LAP', restart: 'RESTART' }[sc] : 'YELLOW');
    setText(el.text, owe ? `LET ${other} BY` + (owe.until > f.time ? ` · ${Math.ceil(owe.until - f.time)} S` : '') : sc ? (sc === 'restart' ? 'NO OVERTAKING UNTIL THE LINE' : 'NO OVERTAKING · CLOSE UP TO THE QUEUE') : `SECTOR ${z + 1} · SLOW DOWN · NO OVERTAKING`);
    const limited = z >= 0 || !!sc;
    const cap = limited ? f.capAt(p.trackS, !!e && f.owedAhead(e)) : 0;
    setText(el.speed, limited ? `MAX ${Math.round(cap * 3.6)} KM/H` : '');
    el.speed.hidden = !limited;
    el.speed.classList.toggle('over', limited && p.speed > cap + YELLOW.tolerance);
  }

  /** S1-S3 of this lap as they finish (the last lap's, faded, until then), the running delta and the ideal lap. */
  updateSectors(timer) {
    const e = this.el, sec = timer.sec;
    e.secs.forEach((box, k) => {
      const live = sec?.cur[k] != null;
      const t = live ? sec.cur[k] : sec?.last[k];
      const col = (live ? sec.curCol[k] : sec?.lastCol[k]) ?? '';
      const cls = `sec ${col === 'invalid' ? '' : col}${live ? '' : ' old'}`;
      changed(box, 'class', cls) && (box.className = cls);
      setText(box.lastElementChild, formatSector(t));
    });
    const d = timer.delta;
    setText(e.delta, d === null ? '' : `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(3)}`);
    const dc = d === null ? '' : d > 0 ? 'slow' : 'fast';
    changed(e.delta, 'class', dc) && (e.delta.className = dc);
    setText(e.ideal, formatTime(sec?.ideal ?? null));
  }

  update(car, timer, camMode, pitStop = null, dt = 0) {
    const e = this.el;
    if (this.mapCar && this.mapMode === 'full') {
      setAttr(this.mapCar, 'cx', car.position.x.toFixed(1));
      setAttr(this.mapCar, 'cy', car.position.z.toFixed(1));
    }
    this.updateMap(car, dt);
    setText(e.speed, Math.round(Math.abs(car.speed) * 3.6));
    setText(e.gear, car.gear);
    setStyle(e.rpm, 'width', `${(car.rpm * 100).toFixed(1)}%`);
    e.rpm.classList.toggle('redline', car.rpm > 0.93);
    if (!this.race) setText(e.lap, timer.lap === 0 ? 'OUT' : timer.lap);
    setText(e.current, formatTime(timer.current));
    setText(e.last, formatTime(timer.last));
    setText(e.best, formatTime(timer.best));
    this.updateSectors(timer);
    setText(e.cam, camMode.toUpperCase());
    const dirt = car.wheels.reduce((a, w) => a + w.dirt, 0) / 4;
    const dmg = car.damage;
    const wingHurt = dmg.wingHealth < 0.85;
    const wingNext = pitStop?.state === 'service' ? pitStop.changingWing : !!pitStop?.nextWing;
    // in the air the wheels aren't on any surface: no gravel, grass or dirt to report
    const surface = car.airborne ? null : car.surface;
    setText(e.surface, pitText(pitStop, car) ?? (car.inPitLane ? 'PIT LIMITER 80' : car.onPitLane ? 'PIT LANE' : surface === 'gravel' ? 'IN THE GRAVEL' : surface === 'grass' || surface === 'runoff' ? 'OFF TRACK' : surface && dirt > 0.15 ? 'DIRTY TYRES'
      : wingHurt && !wingNext ? 'FRONT WING DAMAGED · F: NEW WING AT THE NEXT STOP' : ''));
    // front wing: condition per half, and whether a new one goes on at the next stop
    dmg.wing.forEach((d, i) => {
      const el = e.wing[i];
      const lost = d >= DAMAGE.wingBreak;
      el.classList.toggle('lost', lost);
      setStyle(el, 'background', lost ? '' : damageColor(d / DAMAGE.wingBreak));
    });
    // the whole car: every part coloured by its damage, dashed where it has broken off
    e.damageMap.classList.toggle('off', !car.damageOn);
    setText(e.damageState, car.damageOn ? 'DAMAGE' : 'DAMAGE OFF');
    setText(e.engineTemp, `ENG ${Math.round(car.engineTemp)}°`);
    e.engineTemp.classList.toggle('warm', car.damageOn && car.engineTemp >= DAMAGE.tDerate - 12);
    e.engineTemp.classList.toggle('hot', car.damageOn && car.engineTemp >= DAMAGE.tDerate);
    for (const p of this.damageParts) {
      const d = p.i === null ? dmg[p.part] : dmg[p.part][p.i];
      const lost = d >= p.breakAt;
      const key = lost ? 'lost' : damageColor(d / p.breakAt);
      if (key === p.key) continue;
      p.key = key;
      p.el.classList.toggle('lost', lost);
      p.el.style[p.el.tagName === 'line' ? 'stroke' : 'fill'] = lost ? '' : key;
    }
    e.wingChange.classList.toggle('selected', wingNext);
    e.wingChange.classList.toggle('needed', wingHurt);
    setText(e.wingChoice, wingNext ? 'YES' : 'NO');
    const next = pitStop?.state === 'service' ? pitStop.fitting : pitStop?.nextCompound;
    for (const { c, b } of this.compoundButtons) b.classList.toggle('selected', c === next);
    const comp = car.compound;
    const wear = car.wheels.reduce((a, w) => Math.max(a, w.wear), 0);
    const fitted = `<i style="color:${comp.css}">${comp.letter}</i> ${Math.round((1 - wear) * 100)}%`;
    if (fitted !== this.lastFitted) e.fitted.innerHTML = this.lastFitted = fitted;
    car.wheels.forEach((w, i) => {
      const el = e.tyres[i];
      setText(el, Math.round(w.temp));
      // colour by the compound's own window: softs are happy cooler than hards
      setStyle(el, 'background', tyreColor(w.temp + TYRE.tOpt - comp.tOpt));
      el.classList.toggle('slide', w.slide > 1.05);
      el.classList.toggle('kerb', w.surface.name === 'kerb' || w.surface.name === 'sausage');
      el.classList.toggle('grass', w.surface.name === 'grass');
      el.classList.toggle('runoff', w.surface.name === 'runoff');
      el.classList.toggle('gravel', w.surface.name === 'gravel');
      setStyle(el, '--dmg', `${Math.round(w.damage * 100)}%`);
      el.classList.toggle('damaged', w.damage > 0.5);
      el.classList.toggle('flat', w.flat > 0.05); // a puncture, the tyre going down
      el.classList.toggle('off', !!w.off); // the wheel's gone
      if (w.flat > 0.05 || w.off) setText(el, w.off ? 'OFF' : `${Math.round((1 - w.flat) * 100)}%`);
    });
    car.brakeTemp.forEach((t, i) => setStyle(e.brakes[i], 'background', brakeColor(Math.round(t / 10) * 10)));
    setText(e.fuel, `FUEL ${Math.round(car.fuel)} KG`);
    e.tc.classList.toggle('on', car.tc);
    e.tc.classList.toggle('active', car.tc && car.tcActive);
    e.abs.classList.toggle('on', car.abs);
    e.abs.classList.toggle('active', car.abs && car.absActive);
    const f = timer.flash;
    if (f && timer.time < f.until) {
      setText(e.flash, f.text);
      e.flash.classList.add('show');
      e.flash.classList.toggle('best', !!f.best);
      e.flash.classList.toggle('warn', !!f.warn);
    } else e.flash.classList.remove('show');
  }
}

/** Pit box guidance while the player's box is ahead, on the marks or being serviced. */
function pitText(p, car) {
  if (!p) return null;
  switch (p.state) {
    case 'approach': return `${car.inPitLane ? 'PIT LIMITER 80' : 'PIT LANE'} · YOUR BOX ${Math.round(p.distance)} M`;
    case 'inBox': return 'IN THE BOX · STOP';
    case 'service': return `PIT STOP ${p.elapsed.toFixed(1)} s · ${p.fitting.name}S${p.changingWing ? ' + FRONT WING' : ''}`;
    default: return null;
  }
}

/**
 * Top-view car diagram for the damage panel (nose up, so the car's left is on the left).
 * Returns the parts: { part, i, el, breakAt } with breakAt the level at which it's gone
 * (or 1 for parts that only wear down).
 */
function buildDamageCar(svg) {
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs, cls) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (cls) el.setAttribute('class', cls);
    svg.appendChild(el);
    return el;
  };
  make('rect', { x: 24, y: 9, width: 12, height: 100, rx: 5 }, 'chassis'); // survival cell: never breaks
  const parts = [];
  const part = (part, i, tag, attrs, breakAt = 1) => {
    const el = make(tag, attrs, 'part');
    const t = document.createElementNS(NS, 'title');
    const corner = part === 'tyre' || part === 'suspension';
    const where = i === null ? '' : `${(corner ? ['left front', 'right front', 'left rear', 'right rear'] : ['left', 'right'])[i]} `;
    t.textContent = `${where}${{ wing: 'front wing', rearWing: 'rear wing', engine: 'engine / gearbox' }[part] ?? part}`;
    el.appendChild(t);
    parts.push({ part, i, el, breakAt, key: null });
  };
  for (const i of [0, 1]) {
    const x = (l, w) => (i === 0 ? l : 60 - l - w); // mirror a left-side x for the right side
    part('wing', i, 'rect', { x: x(4, 25), y: 3, width: 25, height: 7, rx: 1.5 }, DAMAGE.wingBreak);
    part('floor', i, 'rect', { x: x(9, 3.5), y: 40, width: 3.5, height: 52, rx: 1 });
    part('sidepod', i, 'rect', { x: x(14, 10), y: 44, width: 10, height: 32, rx: 3 });
    part('mirror', i, 'rect', { x: x(15, 6), y: 37, width: 6, height: 3, rx: 1 });
  }
  part('engine', null, 'rect', { x: 26, y: 74, width: 8, height: 22, rx: 2 });
  part('rearWing', null, 'rect', { x: 15, y: 112, width: 30, height: 8, rx: 1.5 }, DAMAGE.rearWingBreak);
  [0, 1, 2, 3].forEach((c) => {
    const left = c % 2 === 0, front = c < 2;
    const y = front ? 26 : 94;
    part('suspension', c, 'line', { x1: left ? 12 : 36, x2: left ? 24 : 48, y1: y, y2: y });
    part('tyre', c, 'rect', { x: left ? 3 : 48, y: y - (front ? 9 : 10), width: 9, height: front ? 18 : 20, rx: 2 });
  });
  return parts;
}

/** Damage colour: green intact, through amber, to red about to fall off (d = 0..1). */
function damageColor(d) {
  const stops = [[0, [63, 163, 77]], [0.35, [245, 196, 0]], [1, [255, 42, 42]]];
  const k = Math.min(1, Math.max(0, d));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (k <= t1) {
      const u = (k - t0) / (t1 - t0);
      return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * u))})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

/** Brake temperature colour: blue cold, green working (BRAKES in physics.js), red fading. */
function brakeColor(t) {
  return rampColor(t, [[100, [76, 141, 255]], [250, [60, 200, 90]], [900, [60, 200, 90]], [1000, [250, 200, 40]], [1150, [240, 60, 50]]]);
}

/** Tread temperature colour: blue cold, green in the window (~100-115 °C), red hot. */
function tyreColor(t) {
  return rampColor(t, [[60, [76, 141, 255]], [90, [90, 200, 230]], [105, [60, 200, 90]], [118, [250, 200, 40]], [135, [240, 60, 50]]]);
}

/** The colour at `t` along `stops` ([value, [r, g, b]], rising), held past either end. */
function rampColor(t, stops) {
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * k))})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

/**
 * SVG path data for the stretches of a TrackPath's centreline within `reach` m of (x, z): runs
 * of consecutive samples, every 2nd sample (~4 m), joined across the start line. Only samples
 * `from` to `to` (a sector; `to` = N is the start line again), their end samples always in,
 * so the sectors meet without a gap.
 */
function nearPath(path, x, z, reach, from = 0, to = path.N) {
  const N = path.N, r2 = reach * reach;
  const near = (i) => (path.px[i] - x) ** 2 + (path.pz[i] - z) ** 2 < r2;
  const inside = (i) => (i >= from && i <= to) || i <= to - N;
  const endA = from % N, endB = to % N;
  // start a run at a sample that isn't near (or anywhere if the whole lap is in reach)
  let first = 0;
  while (first < N && near(first)) first++;
  if (first === N) first = 0;
  let d = '', open = false;
  for (let n = 0; n <= N; n++) {
    const i = (first + n) % N;
    if (n % 2 && i !== endA && i !== endB) continue;
    if (near(i) && inside(i)) {
      d += `${open ? 'L' : 'M'}${path.px[i].toFixed(1)} ${path.pz[i].toFixed(1)}`;
      open = true;
    } else open = false;
  }
  return d || 'M0 0';
}
