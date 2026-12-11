import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as core from './survey-core.js';

const $ = (id) => document.getElementById(id);
const b2t = (x, y, z) => new THREE.Vector3(x, z, -y);          // Blender axes -> Three.js axes
const arr2t = (a) => new THREE.Vector3(a[0], a[2], -a[1]);

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  document.body.prepend(renderer.domElement);
} catch (e) { console.warn('WebGL is not available', e); }

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9775a);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 500);
scene.add(new THREE.HemisphereLight(0xffd9c0, 0x5a2a1a, 1.4));
const sun = new THREE.DirectionalLight(0xffe0bd, 2.6);
sun.position.set(-63, 57, 53);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, far: 220 });
sun.shadow.normalBias = 0.05;
scene.add(sun);
const controls = renderer ? new OrbitControls(camera, renderer.domElement) : null;
if (controls) controls.enabled = false;

let cfg, timing, height, sats, model, padMesh;
const N = {};                      // named parts of the model
const rocks = [], wheels = [], markers = {}, siteById = {};
const surveyed = {};               // site id -> survey reading
const rv = core.newRover(0, 0, 0);
const keys = { up: false, down: false, left: false, right: false };
let mode = 'drive', active = null, pass = null, spin = 0, hintUntil = 0;
const clock = new THREE.Clock();
const mapBg = document.createElement('canvas');
mapBg.width = mapBg.height = 200;
const COLORS = { A: 0x39d0ff, B: 0xffa63d };

// ---------- helpers ----------
function sprite(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(20,12,10,.85)'; x.fillRect(0, 0, 256, 96);
  x.fillStyle = '#' + color.toString(16).padStart(6, '0');
  x.font = 'bold 54px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 128, 50);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c) }));
  s.scale.set(5, 1.9, 1);
  return s;
}

function makeMarker(site) {
  const color = COLORS[site.id], H = cfg.beaconHeight;
  const g = new THREE.Group();
  g.position.copy(b2t(site.x, site.y, height(site.x, site.y)));
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, H, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
  pole.position.y = H / 2;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.7, 16, 12), new THREE.MeshBasicMaterial({ color }));
  bulb.position.y = H + 0.5;
  const ring = new THREE.Mesh(new THREE.RingGeometry(5.6, 6, 48),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.7;
  const label = sprite('SITE ' + site.id, color); label.position.y = H + 2.6;
  g.add(pole, bulb, ring, label);
  scene.add(g);
  markers[site.id] = { bulb, color };
}

function drawMapBackground() {
  const c = mapBg.getContext('2d'), img = c.createImageData(200, 200);
  for (let py = 0; py < 200; py++) for (let px = 0; px < 200; px++) {
    const x = px / 2 - 50 + 0.25, y = 50 - py / 2 - 0.25, z = height(x, y);
    const dzx = height(x + 1, y) - height(x - 1, y), dzy = height(x, y + 1) - height(x, y - 1);
    const shade = Math.max(0.35, Math.min(1.25, 0.85 + (-dzx + dzy) * 0.09));
    const t = Math.max(0, Math.min(1, (z + 5) / 18));
    const k = (py * 200 + px) * 4;
    img.data[k] = (120 + 90 * t) * shade; img.data[k + 1] = (50 + 60 * t) * shade; img.data[k + 2] = (30 + 50 * t) * shade; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}

function drawMap() {
  const m = $('map').getContext('2d');
  const P = (x, y) => [(x + 50) * 2, (50 - y) * 2];
  m.drawImage(mapBg, 0, 0);
  m.strokeStyle = 'rgba(255,255,255,.8)'; m.setLineDash([4, 3]); m.beginPath();
  cfg.route.forEach((p, i) => { const q = P(p[0], p[1]); i ? m.lineTo(q[0], q[1]) : m.moveTo(q[0], q[1]); });
  m.stroke(); m.setLineDash([]);
  for (const s of cfg.sites) {
    const q = P(s.x, s.y);
    m.fillStyle = '#' + COLORS[s.id].toString(16); m.beginPath(); m.arc(q[0], q[1], 7, 0, 7); m.fill();
    m.fillStyle = '#000'; m.font = 'bold 10px system-ui'; m.textAlign = 'center'; m.fillText(s.id, q[0], q[1] + 4);
    if (active && active.id === s.id) { m.strokeStyle = '#5dff6a'; m.lineWidth = 2; m.strokeRect(q[0] - 9, q[1] - 9, 18, 18); m.lineWidth = 1; }
  }
  const r = P(rv.x, rv.y);
  m.save(); m.translate(r[0], r[1]); m.rotate(-rv.yaw); m.fillStyle = '#fff';
  m.beginPath(); m.moveTo(8, 0); m.lineTo(-5, 5); m.lineTo(-5, -5); m.fill(); m.restore();
}

function placeRover() {
  const p = core.roverPose(height, rv.x, rv.y, rv.yaw);
  const f = arr2t(p.f), n = arr2t(p.n), right = new THREE.Vector3().crossVectors(f, n);
  N.Rover.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f, n, right));
  N.Rover.position.copy(b2t(p.pos[0], p.pos[1], p.pos[2]));
  const q = new THREE.Quaternion();
  for (const w of wheels) w.node.quaternion.copy(q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -spin)).multiply(w.q0);
}

function nearSite() {
  let best = null, bd = Infinity;
  for (const s of cfg.sites) { const d = core.distanceTo(rv, s); if (d <= core.RULES.surveyRadius && d < bd) { best = s; bd = d; } }
  return best;
}

function refreshNear() {
  const parts = cfg.sites.map((s) => 'Site ' + s.id + ': ' + core.distanceTo(rv, s).toFixed(0) + ' m');
  const near = nearSite();
  $('dist').textContent = parts.join('  |  ') + (near ? '  (Site ' + near.id + ' in range)' : '');
  $('survey').disabled = !near || mode !== 'drive' || !!pass;
}

function setBuildButtons() {
  const both = surveyed.A && surveyed.B;
  for (const id of ['A', 'B']) $('build' + id).disabled = !both || !!pass;
  $('run').disabled = !active || !!pass;
}

function fmt(r) { return { slope: r.slopeDeg.toFixed(1) + '\u00b0', longest: r.longestSeconds.toFixed(1) + ' s', total: r.totalSeconds.toFixed(1) + ' s' }; }

function renderTable() {
  if (!(surveyed.A && surveyed.B)) return;
  for (const s of cfg.sites) {
    const f = fmt(surveyed[s.id]);
    $('t' + s.id).textContent = s.terrain; $('s' + s.id).textContent = f.slope;
    $('l' + s.id).textContent = f.longest; $('c' + s.id).textContent = f.total;
  }
  $('table').hidden = false; $('defs').hidden = false;
  $('goal').textContent = 'Both sites surveyed. Choose where to build.';
  setBuildButtons();
}

function dishError() {
  model.updateMatrixWorld(true);
  const pivot = N.GS_Dish_TiltPivot.getWorldPosition(new THREE.Vector3());
  const dir = new THREE.Vector3(1, 0, 0).applyQuaternion(N.GS_Dish_TiltPivot.getWorldQuaternion(new THREE.Quaternion()));
  const face = pivot.clone().addScaledVector(dir, timing.faceOffset);
  const toSat = N.SAT_Relay.getWorldPosition(new THREE.Vector3()).sub(face);
  return THREE.MathUtils.radToDeg(dir.angleTo(toSat));
}

// Show one frame of the satellite pass. Returns the dish error and whether contact is good.
function passFrame(f) {
  const i = f - 1, t = active.track;
  N.SAT_Relay.position.copy(arr2t(sats[i]));
  N.GS_Dish_AzimuthPivot.rotation.set(0, t.az[i], 0);
  N.GS_Dish_TiltPivot.rotation.set(0, 0, t.el[i]);
  const err = dishError();
  const ok = t.clear[i] && err <= 10;
  $('contact').textContent = ok ? 'CLEAR' : 'BLOCKED';
  $('contact').style.color = ok ? '#5dff6a' : '#ff5252';
  $('readout').textContent = 'Frame ' + f + ' of ' + core.RULES.frames + ' | dish error ' + err.toFixed(1) + '\u00b0';
  return { err, ok };
}

function buildAt(id) {
  const s = siteById[id], base = core.stationBase(height, s);
  active = { id, track: surveyed[id].track };
  N.GS_Station.visible = true;
  N.GS_Station.position.copy(b2t(s.x, s.y, base.originZ));
  N.GS_Station.rotation.set(0, s.yaw, 0);
  padMesh.geometry.dispose();
  padMesh.geometry = new THREE.BoxGeometry(core.RULES.footprint[0], base.padDepth, core.RULES.footprint[1]);
  padMesh.position.set(0, -base.padDepth / 2, 0);
  for (const r of rocks) r.node.visible = !core.insideFootprint(s, r.x, r.y, r.s);
  N.SAT_Relay.visible = true;
  passFrame(1);
  for (const k of ['A', 'B']) { $('h' + k).className = k === id ? 'chosen' : ''; for (const p of 'tslc') $(p + k).className = k === id ? 'chosen' : ''; }
  const r = surveyed[id];
  $('built').textContent = 'Station built at Site ' + id + ' (' + s.terrain + '). Longest clear view in the pass: '
    + r.longestSeconds.toFixed(1) + ' s. A ' + core.RULES.sendSeconds + '-second photo upload '
    + (r.meetsUpload ? 'fits.' : 'does NOT fit.');
  $('result').textContent = '';
  $('station').hidden = false;
  $('status').textContent = 'Press Run satellite pass to watch the dish track the satellite.';
  mode = 'station';
  if (controls) {
    const px = base.pivot, mid = sats[240];
    let hx = mid[0] - px[0], hy = mid[1] - px[1];
    const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
    const cam = [px[0] - hx * 12, px[1] - hy * 12, px[2] + 3];
    cam[2] = Math.max(cam[2], height(cam[0], cam[1]) + 3);
    camera.position.copy(b2t(cam[0], cam[1], cam[2]));
    controls.target.copy(b2t(px[0] + hx * 4, px[1] + hy * 4, px[2] + 4));
    controls.enabled = true; controls.update();
  }
  setBuildButtons(); refreshNear();
}

function finishPass() {
  const id = active.id, r = surveyed[id];
  $('result').textContent = 'Pass finished. Clear for ' + r.totalSeconds.toFixed(1) + ' s of 20.0 s (longest stretch '
    + r.longestSeconds.toFixed(1) + ' s). Highest dish error: ' + pass.maxErr.toFixed(1) + '\u00b0.';
  $('status').textContent = r.meetsUpload ? 'This site has enough clear contact for the 5-second photo upload.'
                                          : 'This site does not have 5 continuous seconds of clear contact.';
  pass = null; setBuildButtons(); refreshNear();
}

function startDriving() {
  mode = 'drive'; if (controls) controls.enabled = false;
  $('status').textContent = 'Drive with the arrow keys.'; refreshNear();
}

// ---------- buttons and keys ----------
$('survey').onclick = () => {
  const s = nearSite(); if (!s) return;
  surveyed[s.id] = core.surveySite(height, s, sats, timing.faceOffset);
  markers[s.id].bulb.material.color.set(0x5dff6a);
  const r = surveyed[s.id];
  $('surveyMsg').textContent = 'Site ' + s.id + ' surveyed: slope ' + r.slopeDeg.toFixed(1) + '\u00b0, longest clear view '
    + r.longestSeconds.toFixed(1) + ' s.';
  renderTable(); setBuildButtons();
};
$('buildA').onclick = () => buildAt('A');
$('buildB').onclick = () => buildAt('B');
$('run').onclick = () => { if (active && !pass) { pass = { start: performance.now(), maxErr: 0 }; $('result').textContent = ''; setBuildButtons(); refreshNear(); } };
$('back').onclick = startDriving;
const keyMap = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
addEventListener('keydown', (e) => { if (keyMap[e.code]) { keys[keyMap[e.code]] = true; e.preventDefault(); } });
addEventListener('keyup', (e) => { if (keyMap[e.code]) { keys[keyMap[e.code]] = false; e.preventDefault(); } });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  if (renderer) renderer.setSize(innerWidth, innerHeight);
});

// ---------- main loop ----------
function tick() {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (mode === 'drive') {
    core.drive(rv, mode === 'drive' ? keys : {}, dt, height);
    spin += rv.v * dt / core.ROVER.wheelRadius;
    placeRover();
    if (rv.blocked) { hintUntil = performance.now() + 1500; $('hint').textContent = 'Too steep to climb straight on. Turn and drive diagonally across the slope.'; }
    $('hint').hidden = performance.now() > hintUntil;
    const rp = N.Rover.position, back = new THREE.Vector3(-Math.cos(rv.yaw), 0, Math.sin(rv.yaw));
    const want = rp.clone().addScaledVector(back, 9); want.y += 4.5;
    const floor = height(want.x, -want.z) + 2; if (want.y < floor) want.y = floor;
    camera.position.lerp(want, 1 - Math.exp(-4 * dt));
    const look = rp.clone().addScaledVector(back, -3); look.y += 1;
    camera.lookAt(look);
  } else if (controls) {
    controls.update();
    const gy = height(camera.position.x, -camera.position.z) + 1; if (camera.position.y < gy) camera.position.y = gy;
  }
  if (pass) {
    const f = Math.min(core.RULES.frames, 1 + Math.floor((performance.now() - pass.start) / 1000 * timing.fps));
    const o = passFrame(f); pass.maxErr = Math.max(pass.maxErr, o.err);
    if (f >= core.RULES.frames) finishPass();
  }
  refreshNear(); drawMap();
  if (renderer) renderer.render(scene, camera);
}

// ---------- start ----------
async function start() {
  const get = (f) => fetch('/static/' + f).then((r) => { if (!r.ok) throw new Error(f + ' ' + r.status); return r.json(); });
  const [terrainData, t, c] = await Promise.all([get('terrain.json'), get('timing.json'), get('survey.json')]);
  timing = t; cfg = c;
  height = core.makeTerrain(terrainData).height;
  sats = timing.satellite.map((p) => [p[0], -p[2], p[1]]);        // to Blender axes
  const gltf = await new GLTFLoader().loadAsync('/static/station.glb');
  model = gltf.scene; scene.add(model);
  model.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    if (/^MX_Rock_\d+$/.test(o.name)) rocks.push({ node: o, x: o.position.x, y: -o.position.z, s: o.scale.x });
    if (/^Rover_Wheel_[LR]\d(_Hub)?$/.test(o.name)) wheels.push({ node: o, q0: o.quaternion.clone() });
  });
  for (const n of ['Rover', 'SAT_Relay', 'GS_Station', 'GS_Pad', 'GS_Dish_AzimuthPivot', 'GS_Dish_TiltPivot']) {
    N[n] = model.getObjectByName(n);
    if (!N[n]) throw new Error('Missing model part: ' + n);
  }
  N.GS_Station.visible = false; N.SAT_Relay.visible = false; N.GS_Pad.visible = false;
  padMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), N.GS_Pad.material || new THREE.MeshStandardMaterial({ color: 0x2d2b29 }));
  padMesh.castShadow = padMesh.receiveShadow = true;
  N.GS_Station.add(padMesh);
  for (const s of cfg.sites) { siteById[s.id] = s; makeMarker(s); }
  Object.assign(rv, core.newRover(cfg.start.x, cfg.start.y, cfg.start.yaw));
  drawMapBackground();
  placeRover();
  camera.position.copy(N.Rover.position).add(new THREE.Vector3(-Math.cos(rv.yaw) * 9, 4.5, Math.sin(rv.yaw) * 9));
  $('status').textContent = 'Drive with the arrow keys.';
  renderer ? renderer.setAnimationLoop(tick) : setInterval(tick, 33);
  if (new URLSearchParams(location.search).has('autotest')) autotest();
}

// ---------- built-in check: add ?autotest=1 to the address ----------
async function autotest() {
  const out = {};
  try {
    const A = siteById.A, B = siteById.B;
    out.initial = { surveyDisabled: $('survey').disabled, tableHidden: $('table').hidden };
    rv.x = A.x - 4; rv.y = A.y; placeRover(); refreshNear();
    out.nearA = { surveyEnabled: !$('survey').disabled, text: $('dist').textContent };
    $('survey').click();
    out.afterA = { msg: $('surveyMsg').textContent, buildEnabled: !$('buildA').disabled, tableHidden: $('table').hidden };
    rv.x = B.x - 3; rv.y = B.y; placeRover(); refreshNear();
    out.nearB = { surveyEnabled: !$('survey').disabled };
    $('survey').click();
    out.afterB = { msg: $('surveyMsg').textContent, tableHidden: $('table').hidden,
                   buildEnabled: [!$('buildA').disabled, !$('buildB').disabled],
                   rows: ['t', 's', 'l', 'c'].map((p) => [$(p + 'A').textContent, $(p + 'B').textContent]) };
    out.builds = {};
    for (const id of ['A', 'B']) {
      $('build' + id).click();
      const s = siteById[id];
      const r = { stationVisible: N.GS_Station.visible, stationAtSite: [N.GS_Station.position.x, -N.GS_Station.position.z],
                  site: [s.x, s.y], hiddenRocks: rocks.filter((k) => !k.node.visible).length,
                  runButtonEnabled: !$('run').disabled, builtText: $('built').textContent };
      let maxErr = 0, blockedFrames = 0, firstBlocked = null;
      for (let f = 1; f <= core.RULES.frames; f++) {
        const o = passFrame(f); maxErr = Math.max(maxErr, o.err);
        if (f < core.RULES.frames && !o.ok) { blockedFrames++; if (firstBlocked === null) firstBlocked = f; }
        if (f === 1 || f === 241 || f === 481) r['label' + f] = $('contact').textContent;
      }
      r.maxDishErrorDeg = maxErr; r.blockedFrames = blockedFrames; r.firstBlocked = firstBlocked;
      out.builds[id] = r;
    }
  } catch (e) { out.error = String((e && e.stack) || e); }
  $('autotest').textContent = JSON.stringify(out, null, 1);
  document.title = 'AUTOTEST DONE';
}

start().catch((error) => { console.error(error); $('status').textContent = 'Could not load the survey: ' + error.message; });
