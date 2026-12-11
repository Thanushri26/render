// Mission rules. contact has one character per frame: "1" = clear and aligned.
export function findWindow(contact, r) {
  const need = r.sendSeconds * r.fps;
  for (let s = r.readyFrame; s + need <= contact.length; s++) {
    if (!contact.slice(s - 1, s + need).includes('0')) return s;
  }
  return null;
}

export function stateAt(frame, charge, contact, r) {
  const out = { battery: charge, progress: 0, done: false, status: 'Rover driving to delivery point' };
  if (frame < r.readyFrame) return out;
  const start = findWindow(contact, r);
  if (start === null) out.status = 'No 5-second contact window';
  else if (charge < r.cost) out.status = 'Charge battery';
  else if (frame < start) out.status = 'Waiting for contact';
  else {
    out.progress = Math.min(1, (frame - start) / (r.sendSeconds * r.fps));
    out.battery = charge - r.cost * out.progress;
    out.done = out.progress >= 1;
    out.status = out.done ? 'Photo received' : 'Sending photo...';
  }
  return out;
}
