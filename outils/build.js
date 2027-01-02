// Construit la page publique en lecture seule du planning Gamin.
// Usage : node build.js <dossier>  (lit <dossier>/data/state.json et weeks.json, écrit <dossier>/index.html)
// Seuls les horaires et le type d'absence (congé, école, absent) sortent : ni notes, ni heures, ni alertes.
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || __dirname;
const P = require(path.join(dir, 'solver.js'));
const S = JSON.parse(fs.readFileSync(path.join(dir, 'data/state.json'), 'utf8'));
const W = JSON.parse(fs.readFileSync(path.join(dir, 'data/weeks.json'), 'utf8'));
if (!S || S.version !== 2 || !Array.isArray(S.team)) throw new Error('état du planning invalide');

const now = new Date();
const paris = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(now);
const todayParis = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
const first = P.addDays(P.mondayOf(todayParis), -14);
// Fiche par personne : semaine habituelle, et périodes de congé, d'école ou d'absence (dates seulement, sans motif)
// Personnes dont les horaires ne sont pas publiés : on montre seulement « présent » (ou congé, école, absent, repos).
const SANS_HORAIRES = new Set(['bastien', 'charlotte']);
// Demi-journée libre : un horaire qui ne touche pas le service du soir (ou du midi) reçoit « off le soir » (ou « off le matin »).
const mn = t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
const span = ([a, b]) => { const s = mn(a); let e = mn(b); if (e <= s) e += 1440; return [s, e]; };
const SERV = Object.fromEntries((S.services || []).map(v => [v.id, span([v.start, v.end])]));
const covers = (h, id) => SERV[id] && h.segs.some(g => { const [s, e] = span(g); return s < SERV[id][1] && e > SERV[id][0]; });
const offOf = h => { const m = covers(h, 'midi'), so = covers(h, 'soir'); return m && !so ? ['off le soir'] : so && !m ? ['off le matin'] : []; };
// « off le matin » se place au-dessus des heures, « off le soir » en dessous.
const PARTIEL = new Set(S.team.filter(e => e.partiel).map(e => e.id)); // temps partiel : pas d'étiquette « off »
const segsOf = (id, h) => { const o = PARTIEL.has(id) ? [] : offOf(h), t = SANS_HORAIRES.has(id) ? ['présent'] : h.segs.map(s => s[0] + '–' + s[1]); return o[0] === 'off le matin' ? o.concat(t) : t.concat(o); };
const KIND = { conge: 'congé', ecole: 'école' };
const team = S.team.map(e => ({
  id: e.id, n: e.name, r: e.role || '', p: e.pole,
  sem: (S.openDays || [1, 2, 3, 4, 5]).map(wd => { const h = P.horaire(S, (e.semaine || {})[wd]); return [wd, h ? segsOf(e.id, h) : null]; }),
  abs: (S.rules || []).filter(r => r.type === 'absence' && r.emp === e.id && (r.to || r.from) >= first)
    .map(r => ({ k: KIND[r.kind] || 'absent', f: r.from, t: r.to || r.from })).sort((a, b) => a.f.localeCompare(b.f))
}));
const weeks = {};
for (let i = 0, m = first; i < 40; i++, m = P.addDays(m, 7)) {
  const doc = W[m] && W[m].v === 2 ? W[m] : {};
  const assign = P.generate(S, m, doc.locks || {});
  const rec = P.recupStatus(S, m), locks = doc.locks || {};
  const days = P.weekDates(S, m).map(d => {
    const sp = P.special(S, d), co = P.cours(S, d);
    // Repères à ne pas rater : journée qui change de l'habitude (k), cours de cuisine pour ceux qui l'animent (co)
    const k = {};
    for (const e of S.team) {
      const lk = (locks[d] || {})[e.id], why = P.planned(S, e, d, rec).why, usual = (e.semaine || {})[P.weekday(d)] || null, cur = assign[d][e.id];
      if ((lk !== undefined || ['extra', 'horaire', 'recup-annulee'].includes(why)) && cur !== usual && !P.absenceOn(S, e.id, d)) k[e.id] = 1;
    }
    const cr = co ? { t: co.start + '–' + co.end, s: co.staff || ['eve', 'bastien'] } : null;
    const tag = [sp ? sp.label || 'Journée spéciale' : '', co ? 'Cours de cuisine ' + co.start + '–' + co.end : ''].filter(Boolean).join(' · ');
    const c = {};
    for (const e of S.team) {
      const h = P.horaire(S, assign[d][e.id]);
      if (h) { c[e.id] = segsOf(e.id, h); continue; }
      const a = P.absenceOn(S, e.id, d);
      c[e.id] = a ? (a.kind === 'ecole' ? 'école' : a.kind === 'conge' ? 'congé' : 'absent') : 'repos';
    }
    return { d, t: tag, c, k, co: cr };
  });
  // Jour de fermeture (hors week-end) : affiché « fermé » pour tout le monde au lieu de disparaître de la semaine
  for (let j = 0; j < 7; j++) {
    const d = P.addDays(m, j);
    if (P.closed(S, d) && (S.openDays || [1, 2, 3, 4, 5]).includes(P.weekday(d))) days.push({ d, t: 'Restaurant fermé', c: Object.fromEntries(S.team.map(e => [e.id, 'fermé'])), k: {}, co: null });
  }
  days.sort((a, b) => a.d.localeCompare(b.d));
  weeks[m] = days;
}
const DATA = JSON.stringify({ team, weeks, at: paris }).replace(/</g, '\\u003c');
const tpl = fs.readFileSync(path.join(dir, 'template.html'), 'utf8');
fs.writeFileSync(path.join(dir, 'index.html'), tpl.replace('/*DATA*/null', DATA));
console.log('ok', Object.keys(weeks).length, 'semaines, à jour du', paris);
