// Maths for the Survey Station Sites mission.
// It needs no 3D library, so it can be tested on its own.
// Coordinates are Blender's: x and y run along the ground, z points up.

export const RULES = {
  fps: 24, frames: 481, sendSeconds: 5,
  padLift: 0.6,              // station floor sits 0.6 m above the ground at the marker
  pivotOffset: [-0.4, 2.4],  // dish pivot: 0.4 m behind the station centre, 2.4 m above the floor
  footprint: [7.2, 10.2],    // station pad size in metres
  slopeRadius: 3,            // ground slope is measured over a 3 m radius
  surveyRadius: 6,           // how close the rover must be to survey a site
  climbLimit: 30             // steepest slope the rover will climb, in degrees
};
export const DISH_HEIGHT = RULES.padLift + RULES.pivotOffset[1];   // 3.0 m above the ground

// Least-squares plane z = a*x + b*y + c through points [x, y, z].
function fitPlane(pts) {
  let sx = 0, sy = 0, sz = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
  const n = pts.length;
  for (const [x, y, z] of pts) { sx += x; sy += y; sz += z; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z; }
  const M = [[sxx, sxy, sx, sxz], [sxy, syy, sy, syz], [sx, sy, n, sz]];
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < 3; r++) { const f = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c]; }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) { let s = M[i][3]; for (let c = i + 1; c < 3; c++) s -= M[i][c] * x[c]; x[i] = s / M[i][i]; }
  return x;
}

export function makeTerrain(t) {
  const n = t.n, w = n + 1, half = t.size / 2, cell = t.size / n, z = t.z;
  function height(x, y) {
    const fx = Math.min(Math.max((x + half) / cell, 0), n - 1e-9);
    const fy = Math.min(Math.max((y + half) / cell, 0), n - 1e-9);
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    return z[j * w + i] * (1 - tx) * (1 - ty) + z[j * w + i + 1] * tx * (1 - ty)
         + z[(j + 1) * w + i] * (1 - tx) * ty + z[(j + 1) * w + i + 1] * tx * ty;
  }
  return { height, n, half, cell, size: t.size };
}

// Ground slope (degrees) and height range around a point.
export function slopeReading(height, x, y, r = RULES.slopeRadius) {
  const pts = [];
  for (let dx = -r; dx <= r + 1e-9; dx += 1)
    for (let dy = -r; dy <= r + 1e-9; dy += 1)
      if (dx * dx + dy * dy <= r * r + 1e-9) pts.push([x + dx, y + dy, height(x + dx, y + dy)]);
  const [a, b] = fitPlane(pts);
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); }
  return { slopeDeg: Math.atan(Math.hypot(a, b)) * 180 / Math.PI, reliefM: hi - lo };
}

// Where the station floor and the dish pivot end up at a site.
export function stationBase(height, site, rules = RULES) {
  const ground = height(site.x, site.y);
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
  const [w, d] = rules.footprint;
  let low = Infinity;
  for (let u = -w / 2; u <= w / 2 + 1e-9; u += w / 6)
    for (let v = -d / 2; v <= d / 2 + 1e-9; v += d / 8)
      low = Math.min(low, height(site.x + u * c - v * s, site.y + u * s + v * c));
  const originZ = ground + rules.padLift;
  return {
    ground, originZ, padDepth: originZ - low + 0.15,
    pivot: [site.x + rules.pivotOffset[0] * c, site.y + rules.pivotOffset[0] * s, originZ + rules.pivotOffset[1]]
  };
}

export function insideFootprint(site, x, y, margin = 0, rules = RULES) {
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw), dx = x - site.x, dy = y - site.y;
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;
  return Math.abs(lx) < rules.footprint[0] / 2 + margin && Math.abs(ly) < rules.footprint[1] / 2 + margin;
}

// True if the straight line from -> to dips below the terrain.
export function blocked(height, from, to, step = 0.25) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / step));
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (from[2] + dz * t < height(from[0] + dx * t, from[1] + dy * t)) return true;
  }
  return false;
}

// Dish angles and terrain visibility for every frame of the pass.
export function track(height, site, sats, faceOffset, rules = RULES) {
  const { pivot } = stationBase(height, site, rules);
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
  const az = [], el = [], clear = [];
  for (const sat of sats) {
    const d = [sat[0] - pivot[0], sat[1] - pivot[1], sat[2] - pivot[2]];
    const L = Math.hypot(d[0], d[1], d[2]);
    const u = [d[0] / L, d[1] / L, d[2] / L];
    az.push(Math.atan2(-u[0] * s + u[1] * c, u[0] * c + u[1] * s));
    el.push(Math.asin(u[2]));
    const face = [pivot[0] + u[0] * faceOffset, pivot[1] + u[1] * faceOffset, pivot[2] + u[2] * faceOffset];
    clear.push(!blocked(height, face, sat));
  }
  return { pivot, az, el, clear };
}

// Uninterrupted clear stretches during the 20 s pass (the first 480 frames).
export function clearRuns(clear, rules = RULES) {
  const n = rules.frames - 1, runs = [];
  let start = null;
  for (let i = 0; i <= n; i++) {
    const ok = i < n && clear[i];
    if (ok && start === null) start = i;
    if (!ok && start !== null) { runs.push({ startFrame: start + 1, endFrame: i, seconds: (i - start) / rules.fps }); start = null; }
  }
  return runs;
}

export function surveySite(height, site, sats, faceOffset, rules = RULES) {
  const ground = slopeReading(height, site.x, site.y, rules.slopeRadius);
  const t = track(height, site, sats, faceOffset, rules);
  const runs = clearRuns(t.clear, rules);
  const longestSeconds = runs.reduce((m, r) => Math.max(m, r.seconds), 0);
  const totalSeconds = runs.reduce((a, r) => a + r.seconds, 0);
  const firstBlocked = t.clear.slice(0, rules.frames - 1).indexOf(false);
  return { ...ground, longestSeconds, totalSeconds, runs,
           firstBlockedFrame: firstBlocked < 0 ? null : firstBlocked + 1,
           meetsUpload: longestSeconds >= rules.sendSeconds, track: t };
}

// ---------- Rover driving ----------
export const ROVER = { wheelX: [-1.15, 0, 1.15], wheelY: [-1.05, 1.05], maxSpeed: 5, reverseSpeed: 2.5,
                       accel: 8, turnRate: 1.2, edge: 47, wheelRadius: 0.4 };

export function newRover(x, y, yaw) { return { x, y, yaw, v: 0, blocked: false }; }

// One driving step. input = { up, down, left, right } or { throttle: -1..1, left, right }.
export function drive(r, input, dt, height, rules = RULES) {
  const throttle = input.throttle !== undefined ? input.throttle : (input.up ? 1 : (input.down ? -1 : 0));
  const target = throttle >= 0 ? throttle * ROVER.maxSpeed : throttle * ROVER.reverseSpeed;
  const a = ROVER.accel * dt;
  r.v += Math.max(-a, Math.min(a, target - r.v));
  r.yaw += ((input.left ? 1 : 0) - (input.right ? 1 : 0)) * ROVER.turnRate * dt;
  r.blocked = false;
  const nx = r.x + Math.cos(r.yaw) * r.v * dt, ny = r.y + Math.sin(r.yaw) * r.v * dt;
  const dist = Math.hypot(nx - r.x, ny - r.y);
  if (dist > 1e-9) {
    const slope = Math.atan(Math.abs(height(nx, ny) - height(r.x, r.y)) / dist) * 180 / Math.PI;
    if (Math.abs(nx) > ROVER.edge || Math.abs(ny) > ROVER.edge || slope > rules.climbLimit) { r.v = 0; r.blocked = true; return r; }
    r.x = nx; r.y = ny;
  }
  return r;
}

export function distanceTo(r, site) { return Math.hypot(site.x - r.x, site.y - r.y); }

// Body position and tilt that sit the six wheels on the ground.
export function roverPose(height, x, y, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pts = [];
  for (const wx of ROVER.wheelX) for (const wy of ROVER.wheelY) {
    const gx = x + wx * c - wy * s, gy = y + wx * s + wy * c;
    pts.push([gx, gy, height(gx, gy)]);
  }
  const [a, b] = fitPlane(pts);
  const k = Math.hypot(a, b, 1);
  const n = [-a / k, -b / k, 1 / k];
  let f = [c, s, 0];
  const fd = f[0] * n[0] + f[1] * n[1] + f[2] * n[2];
  f = [f[0] - n[0] * fd, f[1] - n[1] * fd, f[2] - n[2] * fd];
  const fl = Math.hypot(f[0], f[1], f[2]);
  f = [f[0] / fl, f[1] / fl, f[2] / fl];
  const left = [n[1] * f[2] - n[2] * f[1], n[2] * f[0] - n[0] * f[2], n[0] * f[1] - n[1] * f[0]];
  const rel = [];
  let z0 = -Infinity;
  for (const wx of ROVER.wheelX) for (const wy of ROVER.wheelY) {
    const r = [f[0] * wx + left[0] * wy, f[1] * wx + left[1] * wy, f[2] * wx + left[2] * wy];
    rel.push(r);
    z0 = Math.max(z0, height(x + r[0], y + r[1]) - r[2]);
  }
  const gaps = rel.map((r) => z0 + r[2] - height(x + r[0], y + r[1]));
  return { pos: [x, y, z0], f, n, left, gaps, maxGap: Math.max(...gaps) };
}
