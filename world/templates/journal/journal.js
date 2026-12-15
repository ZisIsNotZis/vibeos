const byId = id => document.getElementById(id);
const sky = document.querySelector('canvas');
const name = document.title;
const serial = drawSky(sky, name);
byId('serial').textContent = serial.slice(0,4) + ' · ' + serial.slice(4);
const note = byId('note'), save = byId('save'), entries = byId('entries');
const statusLine = document.querySelector('[role=status]');
const create = byId('new'), download = byId('export');
let records = [], active = 0, busy = true;

// A draft owns the next slot until the first successful write.
// The committed array is the only source for stars and postcards.
function point(index) {
  const angle = index * 2.39996323 - .96;
  return [50 + 35*Math.cos(angle), 45 + 35*Math.sin(angle)];
}
function controls() {
  const dirty = note.value !== (records[active] ?? '');
  note.readOnly = busy;
  entries.disabled = busy || records.length === 0;
  create.disabled = busy || active === records.length;
  save.disabled = busy || !dirty || !note.value.trim();
  download.disabled = busy || dirty || active === records.length;
  for (const star of byId('stars').children) star.disabled = busy;
}
function select(index) {
  if (busy || index === active) return;
  if (note.value !== (records[active] ?? '')) {
    entries.value = String(active);
    const dialog = document.querySelector('dialog');
    byId('stay').onclick = () => dialog.close();
    byId('discard').onclick = () => {
      dialog.close();
      note.value = records[active] ?? '';
      select(index);
    };
    dialog.showModal();
    return;
  }
  active = index;
  render();
  note.focus();
}
function render(message = '') {
  note.value = records[active] ?? '';
  statusLine.textContent = message;
  const count = records.length;
  byId('count').textContent = count ? count + (count === 1 ? ' star' : ' stars') : 'No stars yet';
  entries.replaceChildren();
  byId('stars').replaceChildren();
  records.forEach((text, index) => {
    entries.add(new Option('Note ' + (index+1) + ' · ' + text.trim().slice(0,18), String(index)));
    const star = document.createElement('button');
    const [x,y] = point(index);
    star.className = 'star';
    star.style.left = x + '%'; star.style.top = y + '%';
    star.title = 'Read note ' + (index+1);
    star.setAttribute('aria-label', star.title);
    star.setAttribute('aria-pressed', String(index === active));
    star.onclick = () => select(index);
    byId('stars').append(star);
  });
  byId('trail').setAttribute('points', records.slice(0, 12).map((_, i) => point(i).join(',')).join(' '));
  if (active === count) entries.add(new Option('New entry', String(count)));
  entries.value = String(active);
  controls();
}
entries.onchange = () => select(Number(entries.value));
create.onclick = () => select(records.length);
note.oninput = () => {
  statusLine.textContent = note.value === (records[active] ?? '') ? '' : note.value.trim() ? 'Unsaved changes.' : 'Enter some text.';
  controls();
};
document.querySelector('form').onsubmit = async event => {
  event.preventDefault();
  if (save.disabled) return;
  const next = [...records];
  next[active] = note.value;
  busy = true;
  controls();
  statusLine.textContent = 'Saving…';
  try {
    await window.vibeOS.storage.write('journal', { notes: next, active });
    records = next;
    render('Note saved.');
  } catch {
    statusLine.textContent = 'Could not save. Try again.';
  } finally {
    busy = false;
    controls();
  }
};
window.addEventListener('vibeos:ready', async () => {
  try {
    const saved = await window.vibeOS.storage.read('journal');
    if (saved) {
      records = saved.notes;
      active = saved.active;
    } else {
      const legacy = await window.vibeOS.storage.read('note');
      if (typeof legacy === 'string') records = [legacy];
    }
    busy = false;
    render(records.length ? 'Saved note loaded.' : '');
  } catch {
    statusLine.textContent = 'Could not load the journal. Reopen to retry.';
  }
}, { once: true });

download.onclick = () => {
  const card = document.createElement('canvas');
  card.width = 1000; card.height = 1260;
  const c = card.getContext('2d');
  c.fillStyle = '#050914'; c.fillRect(0,0,1000,1260);
  c.drawImage(sky,0,0);
  c.strokeStyle = '#ffe5c177'; c.lineWidth = 2;
  c.setLineDash([6,10]);
  c.beginPath(); c.arc(500,450,350,0,2*Math.PI); c.stroke(); c.setLineDash([]);
  c.beginPath();
  records.slice(0,12).forEach((_, i) => {
    const [x,y] = point(i);
    c.lineTo(x*10,y*10);
  });
  c.stroke();
  c.shadowColor = '#ffbd70'; c.shadowBlur = 20;
  records.forEach((_, i) => {
    const [x,y] = point(i);
    c.fillStyle = '#fff4df';
    c.beginPath(); c.arc(x*10,y*10,8,0,2*Math.PI); c.fill();
    if (i === active) {
      c.beginPath(); c.arc(x*10,y*10,23,0,2*Math.PI); c.stroke();
    }
  });
  c.shadowBlur = 0;
  c.fillStyle = '#ffd6ae'; c.font = '22px monospace';
  c.fillText('VIBEOS   /   ORBIT     +     ' + serial + '     /     NOTE ' + (active+1),66,955);
  c.fillStyle = 'white'; c.font = 'bold 64px sans-serif';
  c.fillText(name,64,1040,870);
  c.fillStyle = '#d4def3'; c.font = '32px sans-serif';
  const chars = Array.from(records[active].trim().replace(/\s+/g,' '));
  let pos = 0;
  for(let line=0;line<3 && pos<chars.length;line++) {
    let text = '';
    while(pos<chars.length && c.measureText(text+chars[pos]).width<825) text+=chars[pos++];
    c.fillText(text+(line===2 && pos<chars.length ? '…' : ''),66,1100+line*45);
  }
  const a = document.createElement('a');
  a.href = card.toDataURL('image/png');
  a.download = 'Orbit-'+serial+'-'+(active+1)+'.png';
  a.click();
};
