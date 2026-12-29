/* Moteur de planning Gamin, v2 : semaine type, récups, alternance, journées spéciales, compteur d'heures. Sans dépendance. */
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
  const hm = t => t.replace(':00', ' h').replace(':', ' h ');

  /* ---------- horaires ---------- */
  const horaire = (state, id) => (state.horaires || []).find(h => h.id === id) || null;
  // Une fin à 00:30 se lit 24:30 : le service finit après minuit
  const segRange = s => { const a = toMin(s[0]); let b = toMin(s[1]); if (b <= a) b += 24 * 60; return [a, b]; };
  const startOf = h => Math.min(...h.segs.map(s => segRange(s)[0]));
  const endOf = h => Math.max(...h.segs.map(s => segRange(s)[1]));
  const minutesOf = h => (h ? Math.max(0, h.segs.reduce((a, s) => { const [x, y] = segRange(s); return a + y - x; }, 0) - (h.pause || 0)) : 0);
  const timesOf = h => (h ? h.segs.map(s => s[0] + '–' + s[1]).join(' · ') : '');
  const covers = (h, svc) => !!h && h.segs.some(s => { const [a, b] = segRange(s); return a <= toMin(svc.start) && b >= toMin(svc.end); });

  /* ---------- calendrier ---------- */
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
  function servicesOn(state, date) {
    const sp = special(state, date);
    const all = state.services || [];
    return sp && sp.services ? all.filter(s => sp.services.includes(s.id)) : all;
  }

  /* ---------- disponibilités ---------- */
  function absenceOn(state, empId, date) {
    for (const r of state.rules || []) {
      if (r.emp !== empId) continue;
      if (r.type === 'absence' && inRange(date, r.from, r.to)) return r;
      if (r.type === 'indispo' && (r.days || []).includes(weekday(date)) && (!r.from || inRange(date, r.from, r.to))) return r;
    }
    return null;
  }
  // changement d'horaire sur une période (OFF le soir, du soir…) : remplace l'horaire des jours travaillés
  const horaireOn = (state, empId, date) => rulesOf(state, 'horaire').find(r => r.emp === empId && inRange(date, r.from, r.to)) || null;
  const extraOn = (state, empId, date) => rulesOf(state, 'extra').find(r => r.emp === empId && r.date === date) || null;

  // Récups : annulées la semaine où une des personnes qui en ont une est en congé
  function recupStatus(state, monday) {
    const holders = (state.team || []).filter(e => e.recup);
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)).filter(d => (state.openDays || [1, 2, 3, 4, 5]).includes(weekday(d)));
    const away = holders.filter(e => days.some(d => { const a = absenceOn(state, e.id, d); return a && a.type === 'absence' && a.kind === 'conge'; }));
    return { cancelled: away.length > 0, because: away.map(e => e.id) };
  }

  // Règle c5 : un des absents (congé) → { emp, exclut, horaire, because } ; sinon null. Pas les jours spéciaux.
  function soirCharlotte(state, date) {
    const c = (state.contraintes || []).find(x => x.type === 'soir_charlotte');
    if (!c || special(state, date)) return null;
    const because = (c.si_absent || []).filter(id => { const a = absenceOn(state, id, date); return a && a.type === 'absence' && a.kind === 'conge'; });
    if (!because.length) return null;
    const a = absenceOn(state, c.emp, date);
    if (a) return null;
    return { emp: c.emp, exclut: c.exclut_soir, horaire: c.horaire || 'salle_18h', because };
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
    const sc = soirCharlotte(state, date); // règle c5 : Hervé ou Victoria en congé → Charlotte le soir, Bastien sans soir en cuisine
    if (sc && base && e.id === sc.emp) return { h: sc.horaire, why: 'soir-charlotte' };
    if (sc && base && e.id === sc.exclut && horaire(state, 'midi_seul')) return { h: 'midi_seul', why: 'soir-charlotte' };
    const c1 = sc && (state.contraintes || []).find(x => x.si_absent === sc.exclut && x.emp === e.id); // règle c1 : pas de récup quand Bastien n'est pas là le soir
    if (c1 && base && e.recup && e.recup.day === wd) return { h: e.recup.plein, why: 'recup-annulee' };
    const co = cours(state, date); // jour de cours : la demi-journée de récup tient, la personne est du soir
    if (base && e.recup && e.recup.day === wd && rec.cancelled && !(co && (co.staff || ['eve', 'bastien']).includes(e.id))) return { h: e.recup.plein, why: 'recup-annulee' };
    return { h: base, why: base && e.recup && e.recup.day === wd ? 'recup' : 'type' };
  }

  // assign : { date: { empId: horaireId | null } }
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

  // Heures habituelles : ce que donne la semaine type (récup comprise), jour par jour
  function usualMinutes(state, e) {
    return (state.openDays || [1, 2, 3, 4, 5]).reduce((acc, wd) => acc + minutesOf(horaire(state, (e.semaine || {})[wd])), 0);
  }
  // Heures dues de la semaine : la semaine type, moins les jours de congé, d'école ou de fermeture.
  // Une récup annulée reste dans l'habituel. Sans semaine type, le contrat au prorata. Les écarts (brunch, privatisation, changement d'un jour) vont au compteur.
  function targetMinutes(state, e, monday) {
    if (!e.hours) return 0;
    const usual = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)).filter(d => (state.openDays || [1, 2, 3, 4, 5]).includes(weekday(d)));
    if (!usual.length) return 0;
    const free = d => !absenceOn(state, e.id, d) && !closed(state, d);
    if (!e.semaine || !Object.keys(e.semaine).length) return Math.round(e.hours * 60 * usual.filter(free).length / usual.length);
    const rec = recupStatus(state, monday);
    return usual.filter(free).reduce((acc, d) => {
      const wd = weekday(d);
      const ch = e.semaine[wd] && horaireOn(state, e.id, d);
      const id = ch ? ch.horaire : e.recup && e.recup.day === wd && rec.cancelled ? e.recup.plein : e.semaine[wd];
      return acc + minutesOf(horaire(state, id));
    }, 0);
  }

  function evaluate(state, monday, assign) {
    const team = state.team || [];
    const byId = Object.fromEntries(team.map(e => [e.id, e]));
    const nm = id => (byId[id] ? byId[id].name : '?');
    const dates = weekDates(state, monday);
    const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
    const label = d => DAY_LABELS[weekday(d)] + ' ' + String(parse(d).getDate()).padStart(2, '0') + '/' + String(parse(d).getMonth() + 1).padStart(2, '0');
    const alerts = [], coverage = {}, minutes = {}, targets = {};
    team.forEach(e => { minutes[e.id] = 0; targets[e.id] = targetMinutes(state, e, monday); });
    const rec = recupStatus(state, monday);
    if (rec.cancelled && team.some(e => e.recup)) alerts.push({ level: 'info', text: 'Récups annulées cette semaine — en congé : ' + rec.because.map(nm).join(' · ') + '.' });

    const longDays = {}, plus = {}; // plus : services où la cuisine dépasse le minimum
    for (const d of dates) {
      const day = assign[d] || {};
      for (const e of team) {
        const h = horaire(state, day[e.id]);
        if (!h) continue;
        minutes[e.id] += minutesOf(h);
        const a = absenceOn(state, e.id, d);
        if (a) alerts.push({ level: 'err', text: `${e.name} est prévu(e) ${label(d)} alors qu'il/elle est ${a.note || (a.kind === 'ecole' ? 'à l’école' : 'absent(e)')}.` });
        const span = endOf(h) - startOf(h);
        if (minutesOf(h) > 600) alerts.push({ level: 'warn', text: `${e.name} : ${fmtH(minutesOf(h) / 60)} de travail ${label(d)} (repère : 10 h).` });
        if (span > 13 * 60) (longDays[d] = longDays[d] || []).push(e.name + ' (' + fmtH(span / 60) + ')');
        const prev = assign[addDays(d, -1)] && horaire(state, assign[addDays(d, -1)][e.id]);
        if (prev) {
          const gap = 24 * 60 - endOf(prev) + startOf(h);
          if (gap < 11 * 60) alerts.push({ level: 'warn', text: `${e.name} : ${Math.floor(gap / 60)} h ${String(gap % 60).padStart(2, '0')} de repos seulement avant ${label(d)} (repère : 11 h).` });
        }
      }
      coverage[d] = {};
      for (const svc of servicesOn(state, d)) {
        coverage[d][svc.id] = {};
        for (const n of (state.needs || []).filter(x => x.service === svc.id)) {
          const who = team.filter(e => e.pole === n.pole && e.count !== false && covers(horaire(state, day[e.id]), svc)).map(e => e.id);
          coverage[d][svc.id][n.pole] = { have: who.length, min: n.min, who };
          if (n.pole === 'cuisine' && who.length > n.min) (plus[d] = plus[d] || []).push(`${svc.label.toLowerCase()} +${who.length - n.min} (${who.length} pour ${n.min})`);
          if (who.length < n.min) alerts.push({ level: 'err', text: `${cap(label(d))}, ${svc.label.toLowerCase()} — ${who.length} en ${n.pole} pour ${n.min} minimum${who.length ? ' : ' + who.map(nm).join(' · ') : ''}.` });
          // Contrainte « au moins N employés » (state.contraintes, type min_employes), ex. 2 parmi Bastien, Heri, Ève en cuisine
          const me = (state.contraintes || []).find(c => c.type === 'min_employes' && c.pole === n.pole && Array.isArray(c.staff));
          if (me) {
            const k = who.filter(id => me.staff.includes(id)).length;
            if (k < me.min) { coverage[d][svc.id][n.pole].empBad = true; alerts.push({ level: 'err', text: `${cap(label(d))}, ${svc.label.toLowerCase()} — ${k} employé${k > 1 ? 's' : ''} en ${n.pole} pour ${me.min} minimum (parmi ${me.staff.map(nm).join(', ')}).` }); }
          }
        }
      }
    }
    // Cours de cuisine (jeudi 17 h – 19 h) : les présents obligatoires ne peuvent pas être absents
    // shortcut: ids fixes (eve, bastien, kazem, youna), à paramétrer si l'équipe change
    for (const d of dates) {
      const c = cours(state, d); if (!c) continue;
      for (const id of c.staff || ['eve', 'bastien']) {
        const e = byId[id]; if (!e) continue;
        const a = absenceOn(state, id, d);
        if (a) { alerts.push({ level: 'err', text: `${cap(label(d))}, cours de cuisine ${c.start}–${c.end} : ${e.name} doit être là, or il/elle est ${a.kind === 'ecole' ? 'à l’école' : 'absent(e)'}${a.note && !['école', 'absent'].includes(a.note) ? ' (' + a.note + ')' : ''}.` }); continue; }
        const h = horaire(state, (assign[d] || {})[id]);
        // un dirigeant gère ses horaires : pas d'alerte de créneau pour lui
        if (!e.boss && e.semaine && Object.keys(e.semaine).length && !covers(h, c)) alerts.push({ level: 'warn', text: `${cap(label(d))}, cours de cuisine ${c.start}–${c.end} : ${e.name} n’est pas prévu(e) sur tout le créneau (${timesOf(h) || 'repos'}).` });
      }
      const k = absenceOn(state, 'kazem', d);
      if (byId.kazem && k && k.kind === 'ecole') alerts.push({ level: 'info', text: `${cap(label(d))}, cours de cuisine : Kazem est à l’école, pâtisserie du midi par Bastien, sinon Youna du matin.` });
    }
    for (const [d, list] of Object.entries(plus)) alerts.push({ level: 'plus', text: `${cap(label(d))} — du monde en plus en cuisine : ${list.join(', ')}.` });
    for (const [d, list] of Object.entries(longDays)) alerts.push({ level: 'warn', text: `${cap(label(d))} — journée de plus de 13 h : ${list.join(' · ')}. Repère de la convention HCR, à vérifier avec le comptable.` });
    const max = (state.maxHebdo || 45) * 60;
    for (const e of team) {
      if (!e.hours) continue;
      const m = minutes[e.id], t = targets[e.id];
      if (m > max) alerts.push({ level: 'err', text: `${e.name} : ${fmtH(m / 60)} prévues, au-delà du maximum de ${state.maxHebdo || 45} h.` });
      else if (Math.abs(m - t) >= 60) {
        // Texte : contrat, récup offerte, raison de l'écart (journée spéciale, changement d'horaire, absence)
        const rc = e.recup && !rec.cancelled ? minutesOf(horaire(state, e.recup.plein)) - minutesOf(horaire(state, (e.semaine || {})[e.recup.day])) : 0;
        const why = [];
        for (const d of dates) {
          const sp = special(state, d);
          if (sp && (e.semaine || {})[weekday(d)]) why.push(`${(sp.label || 'journée spéciale').toLowerCase()} ${label(d)}`);
          else if (horaireOn(state, e.id, d) || extraOn(state, e.id, d)) why.push(`horaire changé ${label(d)}`);
        }
        alerts.push({ level: 'info', text: `${e.name} : ${fmtH(m / 60)} prévues, ${fmtH(e.hours)} au contrat${rc > 0 ? ` (récup offerte : ${fmtH(rc / 60)})` : ''}${t < usualMinutes(state, e) ? `, ${fmtH(t / 60)} dues cette semaine (absence)` : ''}, écart ${m > t ? '+' : '−'}${fmtH(Math.abs(m - t) / 60)} au compteur${why.length ? ' : ' + why.join(', ') : ''}.` });
      }
    }
    for (const n of rulesOf(state, 'note')) if (dates.some(d => inRange(d, n.from, n.to))) alerts.push({ level: 'info', text: n.text });
    return { alerts, minutes, targets, coverage, dates, recup: rec };
  }

  // Couverture la plus faible de la semaine, par pôle (pour la vue congés)
  function weakest(state, monday, assign) {
    const ev = evaluate(state, monday, assign);
    const out = {};
    for (const d of ev.dates) for (const s of Object.keys(ev.coverage[d])) for (const [pole, c] of Object.entries(ev.coverage[d][s])) {
      if (!out[pole] || c.have - c.min < out[pole].have - out[pole].min) out[pole] = { have: c.have, min: c.min, date: d, service: s };
    }
    return { worst: out, errors: ev.alerts.filter(a => a.level === 'err') };
  }

  // Simulation d'une demande de congé : erreurs nouvelles par semaine
  function simulate(state, absence, savedWeeks) {
    const trial = JSON.parse(JSON.stringify(state));
    trial.rules.push(Object.assign({ id: 'sim', type: 'absence', kind: 'conge' }, absence));
    const weeks = [];
    for (let m = mondayOf(absence.from); m <= absence.to; m = addDays(m, 7)) {
      const locks = (savedWeeks && savedWeeks[m] && savedWeeks[m].locks) || {};
      const before = evaluate(state, m, generate(state, m, locks)).alerts.filter(a => a.level === 'err').map(a => a.text);
      const evA = evaluate(trial, m, generate(trial, m, locks));
      const after = evA.alerts.filter(a => a.level === 'err').map(a => a.text);
      const fresh = after.filter(t => !before.includes(t));
      const recNew = evA.recup.cancelled && !recupStatus(state, m).cancelled;
      weeks.push({ monday: m, fresh, already: before.length, recupCancelled: recNew });
    }
    // Périodes sans congé (state.conges.interdits), ex. 15–25 avril
    const emp = (state.team || []).find(e => e.id === absence.emp) || {};
    for (const i of ((state.conges || {}).interdits || [])) {
      if (absence.from > i.to || absence.to < i.from || (i.poles && !i.poles.includes(emp.pole))) continue;
      const w = weeks.find(x => x.monday >= mondayOf(i.from) && x.monday <= i.to) || weeks[0];
      if (w) w.fresh.unshift(i.note || 'Période sans congé.');
    }
    return { ok: weeks.every(w => !w.fresh.length), weeks };
  }

  function describeRule(state, r) {
    const nm = id => ((state.team || []).find(e => e.id === id) || { name: '?' }).name;
    const dt = s => { const d = parse(s); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'); };
    const period = r => (r.to && r.to !== r.from ? `du ${dt(r.from)} au ${dt(r.to)}` : `le ${dt(r.from)}`);
    const note = r.note ? ` (${r.note})` : '';
    const hl = id => { const h = horaire(state, id); return h ? h.label.toLowerCase() + ' ' + timesOf(h) : '?'; };
    switch (r.type) {
      case 'absence': return `${nm(r.emp)} ${r.kind === 'ecole' ? 'à l’école' : r.kind === 'conge' ? 'en congé' : 'absent(e)'} ${period(r)}${['congé', 'école', 'absent'].includes(r.note) ? '' : note}${r.by ? ', validé par ' + nm(r.by) : ''}`;
      case 'indispo': return `${nm(r.emp)} indisponible chaque ${(r.days || []).map(d => DAY_LABELS[d]).join(', ')}${note}`;
      case 'horaire': return `${nm(r.emp)} ${period(r)} : ${hl(r.horaire)} les jours travaillés${note}`;
      case 'note': return `Note ${period(r)} : ${r.text}`;
      case 'extra': return `${nm(r.emp)} vient en plus le ${dt(r.date)} (${hl(r.horaire)})${note}`;
      case 'fermeture': return `Restaurant fermé ${period(r)}${note}`;
      case 'cours': return `Cours de cuisine le ${dt(r.date)}, ${r.start}–${r.end}, présents : ${(r.staff || ['eve', 'bastien']).map(nm).join(', ')}${note}`;
      case 'special': return `${r.label || 'Journée spéciale'} le ${dt(r.date)}, ${timesOf(horaire(state, r.horaire))}${r.services ? ', service' + (r.services.length > 1 ? 's ' : ' ') + r.services.join(' et ') + ' seulement' : ''}${Array.isArray(r.staff) && r.staff.length ? ', équipe : ' + r.staff.map(nm).join(', ') : ''}${note}`;
      default: return 'Règle inconnue';
    }
  }

  const api = { soirCharlotte, segRange, usualMinutes, DAY_LABELS, toMin, iso, parse, addDays, mondayOf, weekday, inRange, fmtH, hm, horaire, minutesOf, timesOf, covers, special, cours, closed, isOpen, weekDates, servicesOn, absenceOn, recupStatus, planned, generate, targetMinutes, evaluate, weakest, simulate, describeRule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Planner = api;
})(this);
