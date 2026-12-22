// Construit staff-conges.ics (congés et jours off du staff) pour l'abonnement Calendrier.
// Usage : node ics.js <dossier>  (lit <dossier>/data/state.json et weeks.json, écrit <dossier>/staff-conges.ics)
// Ni école, ni demi-journées libres habituelles : seulement congés, jours off et absences ponctuelles.
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || __dirname;
const P = require(path.join(dir, 'solver.js'));
const S = JSON.parse(fs.readFileSync(path.join(dir, 'data/state.json'), 'utf8'));
const W = JSON.parse(fs.readFileSync(path.join(dir, 'data/weeks.json'), 'utf8'));
const name = Object.fromEntries(S.team.map(e => [e.id, e.name]));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const start = P.addDays(P.mondayOf(today), -28), end = P.addDays(today, 400);
const ev = [];
for (const r of S.rules || []) if (r.type === 'absence' && r.kind !== 'ecole' && (r.to || r.from) >= start) {
  const one = r.from === (r.to || r.from);
  const lab = r.kind === 'conge' ? (one && /OFF/.test(r.note || '') ? 'jour off' : 'congés') : (r.note ? r.note[0].toLowerCase() + r.note.slice(1) : 'absent');
  ev.push({ uid: r.id, f: r.from, t: r.to || r.from, s: name[r.emp] + ' – ' + lab, n: r.note || '' });
}
for (let m = P.mondayOf(start); m <= end; m = P.addDays(m, 7)) {
  const doc = W[m] && W[m].v === 2 ? W[m] : {};
  const a = P.generate(S, m, doc.locks || {});
  for (const d of Object.keys(a)) for (const e of S.team) {
    if (a[d][e.id] || P.absenceOn(S, e.id, d) || !(e.semaine || {})[P.weekday(d)]) continue;
    ev.push({ uid: 'off-' + e.id + '-' + d, f: d, t: d, s: name[e.id] + ' – jour off', n: '' });
  }
}
// Règle c5 : Hervé ou Victoria en congé → Charlotte travaille le soir, Bastien pas le soir (point rouge)
if (P.soirCharlotte) for (let d = start; d <= end; d = P.addDays(d, 1)) {
  const sc = P.soirCharlotte(S, d);
  if (!sc || !(S.openDays || [1, 2, 3, 4, 5]).includes(P.weekday(d))) continue;
  ev.push({ uid: 'soir-charlotte-' + d, f: d, t: d, s: '🔴 ' + name[sc.emp] + ' travaille le soir', n: sc.because.map(x => name[x]).join(' et ') + ' en congé. ' + (name[sc.exclut] || '') + ' ne travaille pas le soir en cuisine.' });
}
ev.sort((a, b) => a.f.localeCompare(b.f));
const z = s => s.replace(/-/g, ''), esc = s => s.replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gamin//Planning staff//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
  'X-WR-CALNAME:Staff – congés', 'X-APPLE-CALENDAR-COLOR:#FF3B30', 'X-WR-TIMEZONE:Europe/Paris', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
for (const e of ev) {
  L.push('BEGIN:VEVENT', 'UID:' + e.uid + '@planning.gamin', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + z(e.f), 'DTEND;VALUE=DATE:' + z(P.addDays(e.t, 1)), 'SUMMARY:' + esc(e.s), 'TRANSP:TRANSPARENT');
  if (e.n) L.push('DESCRIPTION:' + esc(e.n));
  L.push('END:VEVENT');
}
L.push('END:VCALENDAR');
fs.writeFileSync(path.join(dir, 'staff-conges.ics'), L.join('\r\n') + '\r\n');
console.log('ok', ev.length, 'événements');
