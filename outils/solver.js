/* Moteur de planning Gamin, v2 : copie du solver.js du planning principal (garder les deux identiques). */
(function (root) {
  const DAY_LABELS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const iso = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const mondayOf = s => { const d = parse(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return iso(d); };
  const weekday = s => parse(s).getDay();
  const inRange = (date, from, to) => date >= from && date <= (to || from);
  const fmtH = h => (Math.round(h * 10) / 10).toString().replace('.', ',') + ' h';

  const horaire = (state, id) => (state.horaires || []).find(h => h.id === id) || null;
  const segRange = s => { const a = toMin(s[0]); let b = toMin(s[1]); if (b <= a) b += 24 * 60; return [a, b]; };
  const minutesOf = h => (h ? Math.max(0, h.segs.reduce((a, s) => { const [x, y] = segRange(s); return a + y - x; }, 0) - (h.pause || 0)) : 0);
  const timesOf = h => (h ? h.segs.map(s => s[0] + '–' + s[1]).join(' · ') : '');

  const rulesOf = (state, type) => (state.rules || []).filter(r => r.type === type);
  const special = (state, date) => rulesOf(state, 'special').find(r => r.date === date) || null;
  const cours = (state, date) => rulesOf(state, 'cours').find(r => r.date === date) || null;
  const closed = (state, date) => rulesOf(state, 'fermeture').find(r => inRange(date, r.from, r.to)) || null;
  function isOpen(state, date) {
    if (closed(state, date)) return false;
    if (special(state, date)) return true;
    return (state.openDays || [1, 2, 3, 4, 5]).includes(weekday(date));
  }
  function weekDates(state, monday) {
    const out = [];
    for (let i = 0; i < 7; i++) { const d = addDays(monday, i); if (isOpen(state, d)) out.push(d); }
    return out;
  }
  function absenceOn(state, empId, date) {
    for (const r of state.rules || []) {
      if (r.emp !== empId) continue;
      if (r.type === 'absence' && inRange(date, r.from, r.to)) return r;
      if (r.type === 'indispo' && (r.days || []).includes(weekday(date)) && (!r.from || inRange(date, r.from, r.to))) return r;
    }
    return null;
  }
  const horaireOn = (state, empId, date) => rulesOf(state, 'horaire').find(r => r.emp === empId && inRange(date, r.from, r.to)) || null;
  const extraOn = (state, empId, date) => rulesOf(state, 'extra').find(r => r.emp === empId && r.date === date) || null;
  function recupStatus(state, monday) {
    const holders = (state.team || []).filter(e => e.recup);
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)).filter(d => (state.openDays || [1, 2, 3, 4, 5]).includes(weekday(d)));
    const away = holders.filter(e => days.some(d => { const a = absenceOn(state, e.id, d); return a && a.type === 'absence' && a.kind === 'conge'; }));
    return { cancelled: away.length > 0, because: away.map(e => e.id) };
  }
  function planned(state, e, date, rec) {
    const wd = weekday(date);
    const sp = special(state, date);
    const ex = extraOn(state, e.id, date);
    if (ex) return { h: ex.horaire, why: 'extra' };
    if (absenceOn(state, e.id, date)) return { h: null, why: 'absent' };
    const ch = horaireOn(state, e.id, date);
    const base = ch && (e.semaine || {})[wd] ? ch.horaire : (e.semaine || {})[wd] || null;
    if (ch && base) return { h: base, why: 'horaire' };
    if (sp) {
      if (Array.isArray(sp.staff) && sp.staff.length) return { h: sp.staff.includes(e.id) ? sp.horaire : null, why: 'special' };
      return { h: base ? sp.horaire : null, why: 'special' };
    }
    const co = cours(state, date);
    if (base && e.recup && e.recup.day === wd && rec.cancelled && !(co && (co.staff || ['eve', 'bastien']).includes(e.id))) return { h: e.recup.plein, why: 'recup-annulee' };
    return { h: base, why: base && e.recup && e.recup.day === wd ? 'recup' : 'type' };
  }
  function generate(state, monday, locks) {
    locks = locks || {};
    const rec = recupStatus(state, monday);
    const assign = {};
    for (const d of weekDates(state, monday)) {
      assign[d] = {};
      for (const e of state.team || []) {
        const lk = (locks[d] || {})[e.id];
        assign[d][e.id] = lk !== undefined ? (lk || null) : planned(state, e, d, rec).h;
      }
    }
    return assign;
  }
  const api = { DAY_LABELS, toMin, iso, parse, addDays, mondayOf, weekday, inRange, fmtH, horaire, segRange, minutesOf, timesOf, special, cours, closed, isOpen, weekDates, absenceOn, recupStatus, planned, generate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Planner = api;
})(this);
