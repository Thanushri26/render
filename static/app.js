import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { stateAt } from './sim.js';

const $ = (id) => document.getElementById(id);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9775a);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffd9c0, 0x5a2a1a, 1.4));
const sun = new THREE.DirectionalLight(0xffe0bd, 2.6);
sun.position.set(-63, 57, 53);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, far: 220 });
sun.shadow.normalBias = 0.05;
scene.add(sun);

let data, model, mixer, drive, node = {};
let charge = 0, frame = 1, running = false, startTime = 0;

const site = () => data.sites[$('site').value];

function setFrame(f) {
  frame = f;
  const s = site(), i = f - 1;
  // rover: scrub the exported RoverJourney animation
  drive.time = Math.min(f / data.fps, drive.getClip().duration - 0.0001);
  mixer.update(0);
  // satellite and dish: from the timing data for the chosen site
  node.SAT_Relay.position.fromArray(data.satellite[i]);
  node.GS_Dish_AzimuthPivot.rotation.set(0, s.azimuth[i], 0);
  node.GS_Dish_TiltPivot.rotation.set(0, 0, s.tilt[i]);
}

// Measure the real angle between the dish face and the satellite on screen
function dishError() {
  model.updateMatrixWorld(true);
  const pivot = node.GS_Dish_TiltPivot.getWorldPosition(new THREE.Vector3());
  const dir = new THREE.Vector3(1, 0, 0).applyQuaternion(node.GS_Dish_TiltPivot.getWorldQuaternion(new THREE.Quaternion()));
  const face = pivot.addScaledVector(dir, data.faceOffset);
  const toSat = node.SAT_Relay.getWorldPosition(new THREE.Vector3()).sub(face);
  return THREE.MathUtils.radToDeg(dir.angleTo(toSat));
}

function show(state) {
  $('battery').textContent = state.battery.toFixed(1);
  $('percent').textContent = Math.floor(state.progress * 100 + 1e-6);
  $('bar').value = state.progress;
  $('received').hidden = !state.done;
}

function contactLabel() {
  const error = dishError();
  const ok = site().contact[frame - 1] === '1' && error <= 10;
  $('contact').textContent = ok ? 'CLEAR' : 'BLOCKED';
  $('contact').style.color = ok ? '#5dff6a' : '#ff5252';
  $('check').textContent = 'Frame ' + frame + ' of ' + data.frames + ' | dish error ' + error.toFixed(1) + '\u00b0';
}

function lock(on) {
  ['site', 'panels', 'charge', 'run', 'empty'].forEach((id) => { $(id).disabled = on; });
}

function idle(message) {
  setFrame(1);
  show({ battery: charge, progress: 0, done: false });
  contactLabel();
  $('status').textContent = message;
}

function build(message) {
  const s = site();
  node.GS_Station.position.fromArray(s.position);
  node.GS_Station.rotation.set(0, s.yaw, 0);
  node.GS_SolarPanel_2.visible = $('panels').value === '2';
  model.traverse((o) => { if (/^MX_Rock_\d+$/.test(o.name)) o.visible = !s.hideRocks.includes(o.name); });
  camera.position.fromArray(s.camera);
  controls.target.fromArray(s.target);
  controls.update();
  charge = 0;
  idle(message);
}

$('site').onchange = () => build('New site. Battery is empty, so charge it.');
$('panels').onchange = () => build('Design changed. Battery is empty, so charge it.');
$('charge').onclick = () => {
  const gain = Number($('panels').value) * data.perPanel;
  charge += gain;
  idle('Charged +' + gain + ' units.');
};
$('empty').onclick = () => { charge = 0; idle('Battery emptied.'); };
$('run').onclick = () => {
  lock(true);
  $('received').hidden = true;
  running = true;
  startTime = performance.now();
};

function finish(state) {
  running = false;
  lock(false);
  let message = state.status;
  if (state.status === 'Charge battery') {
    message = 'Charge battery: you have ' + charge + ' units and sending needs ' + data.cost + '. Charge more, then run again.';
  } else if (state.status === 'No 5-second contact window') {
    message = 'No 5-second contact window: try the other site.';
  } else if (state.done) {
    charge = state.battery;
    message = 'Photo received. ' + charge + ' units left.';
  }
  $('status').textContent = message;
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

async function start() {
  const response = await fetch('/static/timing.json');
  data = await response.json();
  const gltf = await new GLTFLoader().loadAsync('/static/station.glb');
  model = gltf.scene;
  scene.add(model);
  model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  for (const name of ['SAT_Relay', 'GS_Station', 'GS_Dish_AzimuthPivot', 'GS_Dish_TiltPivot', 'GS_SolarPanel_2']) {
    node[name] = model.getObjectByName(name);
    if (!node[name]) throw new Error('Missing model part: ' + name);
  }
  mixer = new THREE.AnimationMixer(model);
  drive = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'RoverJourney'));
  drive.play();
  lock(false);
  build('Charge the battery, then run the pass.');
  renderer.setAnimationLoop(() => {
    if (running) {
      const f = Math.min(data.frames, 1 + Math.floor((performance.now() - startTime) / 1000 * data.fps));
      setFrame(f);
      const state = stateAt(f, charge, site().contact, data);
      show(state);
      contactLabel();
      $('status').textContent = state.status;
      if (f === data.frames) finish(state);
    }
    renderer.render(scene, camera);
  });
}

start().catch((error) => {
  console.error(error);
  $('status').textContent = 'Could not load the demo: ' + error.message;
});
