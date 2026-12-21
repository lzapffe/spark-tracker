/* =====================================================================
   SPARK-tracker: the web page (version 8).

   How it works:
   - All data comes from the Google Sheet through the Apps Script web app
     (Kode.gs). On GitHub Pages each call carries the app key saved in this
     browser. If the page is ever served by Apps Script itself, it uses
     google.script.run instead (no key needed).
   - The page keeps one copy of the data (state.d), draws the page you are
     on, and sends every change straight to the sheet.
   - Pages are chosen with the address (#oversikt, #prosjekter, ...).
   - No inline styles (the page's security policy blocks them): positions in
     the timelines and charts are written as data-x / data-w / data-y / data-h
     attributes and set by applyPos() after each page is drawn.
   ===================================================================== */
(function () {
  'use strict';

  // ---- Constants -------------------------------------------------------
  var URL_KEY = 'spark_url', APP_KEY = 'spark_key', THEME_KEY = 'spark_theme', VIEW_KEY = 'spark_projview';
  var PHASES = ['Søknad', '1. år', '2. år', 'Avslutning', 'Arkivert'];
  var ACTIVE = ['1. år', '2. år', 'Avslutning'];
  // v46: the steps can be changed under Automatikk (Innstillinger.sokersteg, JSON list). The last step = admitted,
  // waiting for the start date ("Tatt opp"); the step before it has "Ta opp i programmet". STEPS is refilled at each render.
  var STEPS_DEFAULT = ['Søknad mottatt', 'Prioritert av fakultetet', 'Pitch', 'Rektoratets vedtak', 'Tatt opp'];
  var STEPS = STEPS_DEFAULT.slice();
  // v35: old names in the sheet. Fase 2 is gone: those applicants show under Prioritert av fakultetet.
  var OLD_STEPS = { 'Fase 1': 'Søknad mottatt', 'Prioritert av fakultet': 'Prioritert av fakultetet', 'Fase 2': 'Prioritert av fakultetet' };
  function stepOf(s) { var st = (s && s.steg) || STEPS[0]; if (st === 'Takket ja' && STEPS.indexOf(st) < 0) return STEPS[STEPS.length - 1]; return OLD_STEPS[st] || st; }   // v46: Takket ja = the last step
  function syncSteps() { var l = jsonOf(((state.d && state.d.Innstillinger) || {}).sokersteg, null); l = Array.isArray(l) && l.length >= 2 ? l : STEPS_DEFAULT; STEPS.length = 0; l.forEach(function (x) { STEPS.push(String(x)); }); }
  function pitchStep() { return STEPS.filter(function (x) { return /pitch/i.test(x); })[0] || 'Pitch'; }
  var STATUSES = ['Ikke startet', 'Pågående', 'Venter på', 'Ferdig', 'Ikke aktuelt'];
  function statusLabel(st) { return st === 'Ikke aktuelt' ? 'Ikke aktuelt i år' : st; }   // v25: shown text only
  var FACULTIES = ['HF', 'JUS', 'MED', 'MN', 'OD', 'SV', 'TF', 'UV', 'Museum', 'Senter', 'Annet'];
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'des'];
  var MONTHS_LONG = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
  function monthName(n) { return MONTHS_LONG[Number(n) - 1] || String(n || ''); }

  var state = { d: null, view: 'oversikt', param: '', filters: {} };


  // ---- Small helpers ---------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ''; if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (e) { return v === undefined ? '' : false; } }
  function today() { return state.d ? state.d.today : new Date().toISOString().slice(0, 10); }
  function addDays(d, n) { var p = d.split('-').map(Number); var x = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return x.toISOString().slice(0, 10); }
  function fmtDate(d) { if (!d) return ''; var p = d.split('-').map(Number); return p[2] + '. ' + MONTHS[p[1] - 1] + (p[0] !== Number(today().slice(0, 4)) ? ' ' + p[0] : ''); }
  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  // v27: toast(msg, undo): with an undo function the message gets an "Angre" button and stays for 7 seconds.
  function toast(msg, undo) {
    var t = $('toast'); clearTimeout(toast.t);
    if (undo) {
      t.innerHTML = '<span>' + esc(msg) + '</span> <button type="button" class="toast-undo">Angre</button>';
      t.querySelector('.toast-undo').addEventListener('click', function (e) { e.stopPropagation(); t.hidden = true; undo(); });
    } else t.textContent = msg;
    t.hidden = false; toast.t = setTimeout(function () { t.hidden = true; }, undo ? 7000 : 2200);
  }
  function byId(tab, id) { return (state.d[tab] || []).find(function (r) { return r.id === id; }) || null; }
  function option(v, cur, label) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label == null ? v : label) + '</option>'; }
  function options(list, cur, blank) { return (blank != null ? option('', cur, blank) : '') + list.map(function (v) { return option(v, cur); }).join(''); }

  // The short name of a project or applicant (same ID for both).
  function shortName(id) { var p = byId('Prosjekter', id) || byId('Søkere', id); return p ? (p.kortnavn || p.tittel || '(uten navn)') : ''; }


  // ---- Talking to the sheet ---------------------------------------------
  // Returns a Promise with the function's result.
  function api(fn, arg) {
    if (window.google && google.script && google.script.run) {
      return new Promise(function (ok, fail) { google.script.run.withSuccessHandler(ok).withFailureHandler(fail)[fn](arg); });
    }
    var url = store(URL_KEY), key = store(APP_KEY);
    if (!url || !key) { showConnect(''); return Promise.reject(new Error('Ikke koblet til')); }
    return fetch(url, { method: 'POST', body: JSON.stringify({ appKey: key, fn: fn, args: [arg] }), redirect: 'follow', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (res && res.ok) return res.result;
        var msg = (res && res.error) || 'Ukjent feil';
        if (msg === 'Wrong key') showConnect('Nøkkelen ble ikke godtatt. Sjekk den og prøv igjen.');
        if (msg === 'Remote access is off') showConnect('Tilgangen er slått av i Apps Script (kjør enableRemote).');
        throw new Error(msg);
      }, function (e) { throw new Error('Får ikke kontakt med regnearket (' + (e && e.message || e) + ')'); });
  }

  // Saves rows in one tab and puts the saved versions into the local copy.
  function save(tab, rows, remove) {
    return api('api_save', { tab: tab, rows: rows || [], remove: remove || [] }).then(function (res) { return applySave(tab, res, remove); }).catch(fail);
  }
  // v29: shared by save() and the panel save (api_panelSave sends back the same shape).
  function applySave(tab, res, remove) {
    // v28: the back end also sends the other rows the save changed ({rows, also, gone}), so the page
    // stays up to date without fetching everything again. (An older back end sends just the rows.)
    var saved = Array.isArray(res) ? res : (res && res.rows) || [];
    var put = function (t, r) { var l = state.d[t] || (state.d[t] = []), i = l.findIndex(function (x) { return x.id === r.id; }); if (i >= 0) l[i] = r; else l.push(r); };
    var drop = function (t, id) { var l = state.d[t] || [], i = l.findIndex(function (x) { return x.id === id; }); if (i >= 0) l.splice(i, 1); };
    saved.forEach(function (r) { put(tab, r); });
    (remove || []).forEach(function (id) { drop(tab, id); });
    if (res && !Array.isArray(res)) {
      Object.keys(res.also || {}).forEach(function (t) { (res.also[t] || []).forEach(function (r) { put(t, r); }); });
      Object.keys(res.gone || {}).forEach(function (t) { (res.gone[t] || []).forEach(function (id) { drop(t, id); }); });
    }
    return saved;
  }

  // A workflow call (admit, phase change ...) is followed by a full reload,
  // since it can change several tabs at once.
  function run(fn, arg, msg) {
    return api(fn, arg).then(function (res) { if (msg) toast(msg); return load(true).then(function () { return res; }); }).catch(fail);
  }

  // v31: an open page fetches the data again (and redraws) when a new day has started, and once after 07:15
  // (the daily run is between 06 and 07). Checked every minute and when the tab is opened again; it waits
  // while a form or a cell is being edited.
  function localDay() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function refreshIfStale() {
    if (!state.d || !state.loadedAt || document.hidden) return;
    var dr = $('drawer'), ae = document.activeElement;
    if ((dr && !dr.hidden) || document.getElementById('pp') || (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) && ae.id !== 'navQ')) return;
    var mark = new Date(); mark.setHours(7, 15, 0, 0);
    if (state.loadedDay !== localDay() || (state.loadedAt < mark.getTime() && Date.now() >= mark.getTime())) {
      state.loadedAt = Date.now(); state.keepScroll = true; load(true);
    }
  }
  setInterval(refreshIfStale, 60000);
  document.addEventListener('visibilitychange', refreshIfStale);
  window.addEventListener('focus', refreshIfStale);

  function fail(e) { toast('Feil: ' + (e && e.message || e)); throw e; }

  function load(quiet) {
    if (!quiet) $('main').innerHTML = '<div class="loading">Henter data …</div>';
    return api('api_getData').then(function (d) {
      // Tabs added in v8 (empty until setup() has been run after the update).
      ['Budsjett', 'Utgifter', 'Maler', 'Fasehistorikk', 'Typemaler', 'Agendaer', 'Erfaringer', 'Automatikk'].forEach(function (k) { d[k] = d[k] || []; });
      state.d = d; state.loadedAt = Date.now(); state.loadedDay = localDay();   // v31: for the morning refresh
      $('connect').hidden = true; $('shell').hidden = false; $('fab').hidden = false;
      render();
    }).catch(function (e) { if (!quiet) $('main').innerHTML = '<div class="panel err">Kunne ikke hente data: ' + esc(e.message) + '</div>'; });
  }


  // ---- Task logic ---------------------------------------------------------
  function openTask(t) { return t.status !== 'Ferdig' && t.status !== 'Ikke aktuelt'; }
  function isLate(t) { return openTask(t) && !isLocked(t) && t.frist && t.frist < today(); }
  // v8: a task can wait for other tasks ("Låses opp av", column laases_opp_av = task IDs).
  // It is locked while any of them is still open. Deleted tasks no longer count.
  function ids(text) { return String(text || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function blockers(t) { return ids(t.laases_opp_av).map(function (id) { return byId('Oppgaver', id); }).filter(function (x) { return x && openTask(x); }); }
  function isLocked(t) { return openTask(t) && ((!!t.laases_opp_av && blockers(t).length > 0) || dmWaits(t).length > 0); }   // v19: or its delmål waits for another delmål
  function dependents(id) { return state.d.Oppgaver.filter(function (t) { return ids(t.laases_opp_av).indexOf(id) >= 0; }); }
  function isVisible(t) { return !t.vis_fra || t.vis_fra <= today(); }
  function progressOf(t) { return t.progress_id ? byId('Progress', t.progress_id) : null; }

  // ---- Checkpoints (v24: the Prosjekt milepæler; the task field is "Milepæl", column spor) ----------
  // Before v24 a checkpoint was the group of a project's tasks with the same "Gjelder"; cpStatus is still
  // used for tasks whose Milepæl is not in the Milepæler list.
  // (column spor) in one phase. It is done when all its tasks are done.
  var EARLIER = { '2. år': ['1. år'], 'Avslutning': ['1. år', '2. år'] };
  function cpStatus(ts) {
    var open = ts.filter(openTask);
    if (!open.length) {
      var last = ts.map(function (t) { return t.ferdig_dato || ''; }).sort().pop();
      return { c: 'done', label: '✓', state: 'done', detail: last ? fmtDate(last) : 'Ferdig' };
    }
    var late = open.filter(isLate).sort(function (a, b) { return a.frist < b.frist ? -1 : 1; });
    if (late.length) return { c: 'miss', label: 'Forfalt', state: 'late', detail: 'Forfalt · frist ' + fmtDate(late[0].frist) };
    var wait = open.find(function (t) { return t.status === 'Venter på'; });
    if (wait || open.some(function (t) { return t.status === 'Pågående'; })) return { c: 'prog', label: 'Pågående', state: 'prog', detail: 'Pågående' + (wait && wait.venter_paa ? ' · venter på ' + whoList(wait.venter_paa).map(shortPerson).join(', ') : '') };
    var next = open.filter(function (t) { return t.frist; }).sort(function (a, b) { return a.frist < b.frist ? -1 : 1; })[0];
    if (next) return { c: 'info', label: MONTHS[Number(next.frist.slice(5, 7)) - 1], state: 'open', detail: 'Frist ' + fmtDate(next.frist) };
    return { c: 'na', label: '–', state: 'open', detail: 'Ikke startet' };
  }
  // v24: the checkpoints of one project in one phase are the phase's Prosjekt milepæler (Milepæler list).
  // Tasks whose Milepæl (spor) is not in the list still show as their own checkpoint, as before.
  function checkpoints(pid, phase) {
    var p = byId('Prosjekter', pid); if (!p) return [];
    var out = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && msHas(m, phase); }).map(function (m) {
      var st = msProject(m, p, phase); return { name: m.navn, m: m, ms: st, tasks: st.tasks, st: cpFromMs(st) };
    }).filter(function (c) { return !c.ms.skipped; });
    var groups = {}, order = [];
    state.d.Oppgaver.forEach(function (t) {
      if (t.prosjekt_id !== pid || t.fase !== phase || !t.spor || t.type === 'notater' || msKeyOf(t.spor)) return;
      if (!groups[t.spor]) { groups[t.spor] = []; order.push(t.spor); }
      groups[t.spor].push(t);
    });
    order.forEach(function (n) { if (!out.some(function (c) { return c.name === n; })) out.push({ name: n, tasks: groups[n], st: cpStatus(groups[n]) }); });
    return out;
  }
  // v24: a milepæl's state as a checkpoint chip. It is late only after its date or month (an overdue task
  // shows in the details, but doesn't make the milepæl late before then).
  function cpFromMs(st) {
    var open = st.tasks.filter(openTask), lateT = open.filter(isLate).length;
    if (st.reached) return isAltTick(st.tick) ? { c: 'alt', label: '◆', state: 'done', detail: 'Nådd via alternativ' + (st.tick.alternativ ? ': ' + st.tick.alternativ : '') } :
      { c: 'done', label: '✓', state: 'done', detail: 'Nådd' + (st.reached.length === 10 ? ' ' + fmtDate(st.reached) : '') + (st.via ? ' via ' + st.via : '') };
    if (!st.y) return { c: 'na', label: '–', state: 'open', detail: 'Prosjektet mangler startdato eller kull' };
    var wait = open.find(function (t) { return t.status === 'Venter på'; });
    var det = (st.moved ? 'Frist flyttet til ' : 'Frist ') + fmtDate(st.due) + (st.info ? ' · ' + st.info : st.tasks.length ? ' · ' + st.done + ' av ' + st.tasks.length + ' oppgaver ferdig' : '') +
      (lateT ? ' · ' + lateT + (lateT > 1 ? ' oppgaver' : ' oppgave') + ' forfalt' : '') + (wait && wait.venter_paa ? ' · venter på ' + whoList(wait.venter_paa).map(shortPerson).join(', ') : '');
    if (st.late) return { c: 'late', label: 'Ikke nådd', state: 'late', detail: 'Ikke nådd · ' + det };
    if (st.count && st.count.n > 0) return { c: 'prog', label: st.count.n + '/' + st.count.need, state: 'prog', detail: det };
    if (wait || open.some(function (t) { return t.status === 'Pågående'; })) return { c: 'prog', label: 'Pågående', state: 'prog', detail: det };
    return { c: 'info', label: dueShort(st.m), state: 'open', detail: det };
  }
  // Unfinished checkpoints from the project's earlier phases.
  function carryOver(p) {
    var out = [];
    (EARLIER[p.fase] || []).forEach(function (ph) { checkpoints(p.id, ph).forEach(function (c) { if (c.st.state !== 'done' && (c.tasks.length || (c.ms && c.ms.count))) { c.phase = ph; out.push(c); } }); });
    return out;
  }
  // Column names for a phase: v24: the phase's Prosjekt milepæler in month order, then any extra names.
  function phaseColumns(phase, list) {
    var cols = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && msHas(m, phase); }).map(function (m) { return m.navn; });
    cols = cols.filter(function (n) { return list.some(function (p) { return checkpoints(p.id, phase).some(function (c) { return c.name === n; }); }); });   // v25: not a column skipped for everyone
    list.forEach(function (p) { checkpoints(p.id, phase).forEach(function (c) { if (cols.indexOf(c.name) < 0) cols.push(c.name); }); });
    return cols;
  }
  function chip(st) { return '<span class="chip c-' + st.c + '">' + esc(st.label) + '</span>'; }

  // One task row (round checkbox, title, project, phase, date).
  // v19: opts.soft = a passed deadline reads "fristen var …" (softer than "forfalt"); opts.src = show the
  // activity year it belongs to; opts.dm = show its delmål; opts.rel = 'b' / 'u' / 'f' highlight
  // (waited for / unlocked by / the open task). Avklaringer get a ? box and their answer; locked tasks
  // a dashed circle with grey "etter: …" text; tasks waiting for a reply a pale circle and grey text.
  function taskRow(t, opts) {
    opts = opts || {};
    var ring = t.status === 'Ferdig' ? 'done' : (t.status === 'Pågående' || t.status === 'Venter på') ? 'started' : '';
    var q = isAvk(t), hl = opts.rel === 'f' ? ' lk-f' : opts.rel === 'b' ? ' lk-b' : opts.rel === 'u' ? ' lk-u' : '';
    var meta = [];
    if (t.prosjekt_id && !opts.noProject) meta.push('<button class="plink" data-go="prosjekt/' + esc(t.prosjekt_id) + '">' + esc(shortName(t.prosjekt_id)) + '</button>');
    else if (t.runde_id && (opts.src || !opts.noProject)) meta.push('<button class="plink quiet" data-go="runde/' + esc(t.runde_id) + '">' + esc(runName(runOf(t)) || 'Aktivitet') + '</button>');
    else if (!t.prosjekt_id && !opts.noProject) meta.push('Generell');
    if (opts.dm && t.delmaal) meta.push('<span>' + esc(t.delmaal) + '</span>');
    if (t.fase && !opts.soft) meta.push('<span class="ph">' + esc(t.fase) + '</span>');
    if (t.type === 'epost') meta.push('<span class="chip c-info">E-post</span>');
    if (t.type === 'notater') meta.push('<span class="chip c-na">Notater</span>');
    var gline = t.gruppe && openTask(t) && !isLocked(t) && t.status !== 'Venter på';   // v21: buttons per member instead of the chip
    if (t.gruppe && !gline) { var mem = taskMembers(t), tk = taskTicks(t); meta.push('<span class="chip c-info">' + esc(TASK_GROUPS[t.gruppe] || (t.gruppe === 'valgte' ? 'Søkere' : t.gruppe)) + ' · ' + mem.filter(function (x) { return tk[x.id]; }).length + '/' + taskNeed(t, mem) + '</span>'); }
    if (q && (t.auto_svar || avkWho(t))) meta.push(t.auto_svar ? '<span>fylles fra året</span>' : '<span>spør: ' + personLink(avkWho(t), 'spor') + '</span>');
    var cl = t.sjekkliste ? JSON.parse(t.sjekkliste) : [];
    if (slKey(t)) meta.push(slBar(t));   // v41: a checklist task shows a bar
    else if (t.kobling && /\|honorar$/.test(t.kobling) && openTask(t)) meta.push(honorarNote(t));   // v45
    if (!t.gruppe && t.prosjekt_id && /^wf:/.test(t.kobling || '') && openTask(t)) { var wh = wfMailHref(wfRuleOf(t), byId('Søkere', t.prosjekt_id) || byId('Prosjekter', t.prosjekt_id)); if (wh) meta.push('<a class="plink" href="' + esc(wh) + '">✉ Skriv e-post</a>'); }   // v46
    else if (cl.length) meta.push(cl.filter(function (x) { return x.ferdig; }).length + '/' + cl.length);
    var pd = !t.frist && openTask(t) ? provDue(t) : '';
    var dateTxt = t.frist ? fmtDate(t.frist) : pd ? '~ ' + fmtDateW(pd) : '';
    var extra = '';
    if (q) { var ear = t.svar ? null : avkEarlier(t)[0]; extra = t.svar ? '<div class="ans">' + esc(t.svar) + '</div>' : ear ? '<div class="was">I fjor: ' + esc(ear.svar) + '</div>' : ''; }
    var title = (q ? 'Avklar: ' : '') + esc(t.tittel);
    // Locked: a dashed circle and grey text saying what it waits for (no padlock).
    if (isLocked(t)) {
      meta.push('<span class="why">' + esc(waitWords(t)) + '</span>');
      return '<div class="task locked' + (q ? ' q' : '') + hl + '"><span class="box' + (q ? ' q">?' : '">') + '</span>' +
        '<div class="t" data-task="' + esc(t.id) + '"><div class="tt">' + title + '</div>' + extra + '<div class="meta">' + meta.join('') + '</div></div>' +
        '<div class="right"><span class="when' + (pd ? ' prov' : '') + '">' + (t.frist_dager ? esc(t.frist_dager) + ' dager etter' : dateTxt ? esc(dateTxt) : '') + '</span></div></div>';
    }
    // Waiting for a reply: less visible than tasks you can do (you can't act on it).
    if (t.status === 'Venter på' && openTask(t)) {
      var due = t.oppfolging && t.oppfolging <= today();
      return '<div class="task lkwait' + hl + '"><span class="gdot" aria-hidden="true"></span><div class="t" data-task="' + esc(t.id) + '"><div class="tt">' + title + '</div><div class="wl">Venter på svar fra ' + (t.venter_paa ? peopleLinks(t.venter_paa, 'venter') : '?') + '</div>' +
        '<div class="meta">' + meta.join('') + (t.oppfolging ? '<span class="' + (due ? 'due' : '') + '">minnes på ' + esc(fmtDateW(t.oppfolging)) + '</span>' : '') + '</div></div>' +
        '<div class="right"><button class="btn small ghost" data-gotans="' + esc(t.id) + '">Fikk svar</button></div></div>';
    }
    var when = '';
    if (t.frist && isLate(t) && opts.soft) when = '<span class="chip soft">fristen var ' + esc(fmtDateW(t.frist)) + '</span>';
    else if (t.frist) when = '<span class="when' + (isLate(t) ? ' late' : '') + '">' + (isLate(t) ? 'forfalt ' : '') + fmtDate(t.frist) + (openTask(t) && isWeekend(t.frist) ? ' ⚠ ' + DL_DAYS[weekday(t.frist) - 1] : '') + '</span>';
    else if (pd) when = '<span class="when prov">' + esc(dateTxt) + '</span>';
    else if (!t.prosjekt_id && progressOf(t) && progressOf(t).maaned) when = '<span class="when">ca. ' + MONTHS[Number(progressOf(t).maaned) - 1] + '</span>';
    // An avklaring is ticked by giving the answer, so its box opens the form.
    var box = q ? '<button class="box q lk-box" data-task="' + esc(t.id) + '" aria-label="' + (openTask(t) ? 'Svar' : 'Endre svaret') + '">' + (openTask(t) ? '?' : '✓') + '</button>' :
      '<button class="ring ' + ring + '" data-done="' + esc(t.id) + '" aria-label="Merk som ferdig" title="Ferdig (Shift-klikk eller hold inne: pågående)"></button>';
    return '<div class="task' + (t.status === 'Ferdig' ? ' isdone' : '') + (q ? ' q' + (openTask(t) ? '' : ' done') : '') + hl + '">' + box +
      '<div class="t" data-task="' + esc(t.id) + '"><div class="tt">' + title + '</div>' + extra + '<div class="meta">' + meta.join('') + '</div>' + (gline ? groupLine(t) : '') + '</div>' +
      '<div class="right">' + (slKey(t) ? slGoBtn(t) : '') + when + '</div></div>';   // v41: + Gå til sjekklisten; v21: the ◐ button is gone (Shift-click / hold the circle instead)
  }
  function taskList(list, opts) { return list.length ? '<div class="tasklist">' + list.map(function (t) { return taskRow(t, opts); }).join('') + '</div>' : '<div class="empty">' + ((opts && opts.empty) || 'Ingenting her.') + '</div>'; }
  function sortTasks(list) { return list.slice().sort(function (a, b) { return (a.frist || '9999') < (b.frist || '9999') ? -1 : (a.frist || '9999') > (b.frist || '9999') ? 1 : (a.tittel < b.tittel ? -1 : 1); }); }


  // ---- Navigation ------------------------------------------------------------
  // Top menu: main pages, plus two drop-down groups (Faser, Mer).
  var NAV = [
    ['oversikt', 'Oversikt'], ['oppgaver', 'Oppgaver'], ['prosjekter', 'Prosjekter'], ['sokere', 'Søkere'],
    // v30 (the menu): Faser are tabs on Prosjekter, Måned og år + Frister are Kalender, Søk is the box in the bar,
    // Arbeidsflyt opens from Årsplan. The old addresses (#fase/…, #maned, #frister, #sok, #arbeidsflyt) still work.
    ['hendelser', 'Aktiviteter'], ['kalender', 'Kalender'], ['innboks', 'Innboks'],
    ['Mer', [['personer', 'Personer'], ['kunnskap', 'Kunnskapsbank'], ['progress', 'Årsplan'], ['statistikk', 'Statistikk'], ['budsjett', 'Budsjett'], ['maler', 'E-post'], ['automatikk', 'Automatikk'], ['innstillinger', 'Innstillinger']]]   // v47: + Automatikk
  ];
  function renderNav() {
    var d = state.d;
    var counts = {
      oppgaver: d.Oppgaver.filter(function (t) { return isLate(t); }).length,
      innboks: d.Innboks.filter(function (i) { return i.sortert !== 'ja'; }).length,
      sokere: d.Søkere.filter(function (s) { return s.status === 'Aktiv' || !s.status; }).length
    };
    var cur = (state.view === 'prosjekt' || state.view === 'tidslinje') ? 'prosjekter' : state.view === 'uke' ? 'oppgaver' : state.view === 'person' ? 'personer' : (state.view === 'serie' || state.view === 'runde' || state.view === 'rundeoppg' || state.view === 'etterarbeid') ? 'hendelser' : state.view === 'arbeidsflyt' ? 'progress' : state.view;
    function link(n) {
      var c = counts[n[0]] ? '<span class="count">' + counts[n[0]] + '</span>' : '';
      return '<a class="nav' + (cur === n[0] ? ' on' : '') + '" href="#' + n[0] + '">' + n[1] + c + '</a>';
    }
    $('side').innerHTML = '<div class="brand">SPARK<small>Samfunnsinnovasjon</small></div>' + NAV.map(function (n) {
      if (typeof n[1] === 'string') return link(n);
      var on = n[1].some(function (x) { return x[0] === cur; });
      return '<details class="dd"><summary class="nav' + (on ? ' on' : '') + '">' + n[0] + ' <span class="caret" aria-hidden="true">▾</span></summary><div class="ddp">' + n[1].map(link).join('') + '</div></details>';
    }).join('') +
      // v30: search is always in the bar (Enter opens the results)
      '<label class="navsearch"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
      '<input type="search" id="navQ" aria-label="Søk i alt" autocomplete="off" value="' + esc(state.view === 'sok' ? state.filters.gq || '' : '') + '"></label>';
  }
  $('side').addEventListener('keydown', function (e) {   // v30: the search box in the bar
    if (e.target.id !== 'navQ' || e.key !== 'Enter') return;
    e.preventDefault(); state.filters.gq = e.target.value;
    if (state.view === 'sok') render(); else location.hash = '#sok';
  });
  // Drop-downs: only one open at a time; on a phone the panel is placed under the bar.
  $('side').addEventListener('toggle', function (e) {
    var el = e.target;
    if (!el.classList || !el.classList.contains('dd') || !el.open) return;
    [].forEach.call($('side').querySelectorAll('details.dd[open]'), function (o) { if (o !== el) o.open = false; });
    var panel = el.querySelector('.ddp');
    if (window.matchMedia('(max-width: 820px)').matches) {
      panel.style.top = Math.round($('side').getBoundingClientRect().bottom + 4) + 'px';
    } else { panel.style.top = ''; }
  }, true);
  document.addEventListener('click', function (e) {
    [].forEach.call(document.querySelectorAll('#side details.dd[open]'), function (o) { if (!o.contains(e.target)) o.open = false; });
  });

  function route() {
    var h = (location.hash || '#oversikt').slice(1).split('/');
    state.view = h[0] || 'oversikt'; state.param = h[1] || '';
    // v30: old addresses go to their new place
    if (state.view === 'fase') state.view = 'prosjekter';
    if (state.view === 'maned') state.view = 'kalender';
    if (state.view === 'frister') { state.view = 'kalender'; state.param = 'frister'; }
    state.dmJump = h[2] != null ? decodeURIComponent(h[2]) : '';   // v19: #rundeoppg/<year>/<delmål> jumps to that delmål
    if (!$('drawer').hidden && state.focusTask != null) closeDrawer();
    if (state.d) render();
  }

  function render() {
    syncSteps();   // v46
    renderNav();
    var pages = { oversikt: pageOverview, oppgaver: pageTasks, prosjekter: pageProjects, prosjekt: pageProject, sokere: pageApplicants, progress: pageProgress, innboks: pageInbox, innstillinger: pageSettings,
      fase: pagePhase, maned: pageMonth, kalender: pageCalendar, hendelser: pageEvents, serie: pageSeries, runde: pageRun, gjennomgang: pageReview, uke: pageWeek, status: pageProjects, kunnskap: pageKnowledge, sok: pageSearch,
      tidslinje: pageTimeline, arbeidsflyt: pageWorkflow, automatikk: pageAutomation, statistikk: pageStats, budsjett: pageBudget, maler: pageTemplates, frister: pageDeadlines, rundeoppg: pageRunTasks, etterarbeid: pageAfterwork, personer: pagePeople, person: pagePerson };
    state.dmc = {};   // v19: delmål per year, worked out again for each drawing
    var keep = state.keepScroll ? window.scrollY : 0; state.keepScroll = false;
    ($('main').innerHTML = (pages[state.view] || pageOverview)());
    wrapDates($('main'));   // v30
    applyPos($('main'));
    if (state.view === 'arbeidsflyt') drawArrows();
    if (state.view === 'tidslinje') tlFocus();
    window.scrollTo(0, keep);
    afterRender();   // v19
    if (keep) window.scrollTo(0, keep);   // v29: again after the panels are laid out (masonry), so the page stays where it was
  }


  // ---- Page: Oversikt -----------------------------------------------------------
  function kpi(l, n, warn) { return '<div class="kpi"><div class="l">' + esc(l) + '</div><div class="n' + (warn ? ' warn' : '') + '">' + (typeof n === 'number' ? fmtNum(n, 1) : n) + '</div></div>'; }
  function head(title, sub, tools) { return '<div class="top"><div><h1>' + title + '</h1>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' + (tools ? '<div class="tools">' + tools + '</div>' : '') + '</div>'; }
  function fmtLong(d) { var days = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag']; var p = d.split('-').map(Number); var wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); return days[wd].charAt(0).toUpperCase() + days[wd].slice(1) + ' ' + p[2] + '. ' + ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'][p[1] - 1] + ' ' + p[0]; }

  // One table per phase: a row per project, the phase's checkpoints as columns.
  function bigGrid(list) {
    list = list.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    if (!list.length) return '<div class="empty">Ingen aktive prosjekter.</div>';
    var phases = ACTIVE.filter(function (ph) { return list.some(function (p) { return p.fase === ph; }); });
    return phases.map(function (ph) {
      var ps = list.filter(function (p) { return p.fase === ph; });
      var cols = phaseColumns(ph, ps), carry = ph !== '1. år', mentor = ph === '2. år';
      return (phases.length > 1 ? '<div class="group-h">' + ph + '</div>' : '') +
        '<div class="tablewrap"><table class="t grid"><tr><th>Prosjekt</th>' + (carry ? '<th>Fra tidligere</th>' : '') +
        cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + (mentor ? '<th>Mentormøter</th>' : '') + '<th>Workshops</th></tr>' +
        ps.map(function (p) {
          var mine = {}; checkpoints(p.id, ph).forEach(function (c) { mine[c.name] = c.st; });
          var co = carryOver(p), coLate = co.filter(function (c) { return c.st.state === 'late'; }).length;
          var ws = workshopStatus(p.id);
          return '<tr class="click" data-go="prosjekt/' + esc(p.id) + '"><td class="strong">' + esc(p.kortnavn) + (p.forsinket === 'ja' ? ' <span class="chip c-late">Forsinket</span>' : '') + '</td>' +
            (carry ? '<td>' + (co.length ? chip({ c: coLate ? 'miss' : 'prog', label: coLate ? coLate + ' forfalt' : co.length + ' åpne' }) : chip({ c: 'na', label: '–' })) + '</td>' : '') +
            cols.map(function (c) { return '<td>' + chip(mine[c] || { c: 'na', label: '–' }) + '</td>'; }).join('') +
            (mentor ? '<td>' + chip(mentorStatus(p.id)) + '</td>' : '') +
            '<td>' + chip({ c: ws.c, label: ws.n + '/' + ws.need }) + '</td></tr>';
        }).join('') + '</table></div>';
    }).join('');
  }

  function projectCard(p, noPhase) {
    var cps = ACTIVE.indexOf(p.fase) >= 0 ? checkpoints(p.id, p.fase) : [];
    var cls = { done: 'done', prog: 'prog', late: 'miss', open: '' };
    var bars = cps.map(function (c) { return '<i class="' + cls[c.st.state] + '" title="' + esc(c.name + ': ' + c.st.detail) + '"></i>'; }).join('');
    var open = state.d.Oppgaver.filter(function (t) { return t.prosjekt_id === p.id && openTask(t); });
    var late = open.filter(isLate).length;
    var chipHtml = p.forsinket === 'ja' ? '<span class="chip c-late">Forsinket</span>' : late ? '<span class="chip c-miss">' + late + ' forfalt</span>' : noPhase ? '' : '<span class="chip c-na">' + esc(p.fase) + '</span>';
    return '<button class="pcard" type="button" data-go="prosjekt/' + esc(p.id) + '"><div class="h"><b>' + esc(p.kortnavn) + '</b>' + chipHtml + '</div>' +
      '<div class="who">' + esc([p.fakultet, p.enhet, noPhase ? '' : p.fase].filter(Boolean).join(' · ')) + '</div>' +
      (cps.length ? '<div class="bars">' + bars + '</div><div class="barlabels">' + cps.filter(function (c) { return c.st.state === 'done'; }).length + ' av ' + cps.length + ' milepæler</div>' : '') + '</button>';
  }

  function mentorStatus(pid) {
    var need = Number(state.d.Innstillinger.mentormoter_kreves || 1);
    var n = 0, alt = 0, mine = state.d.Deltakelse.filter(function (x) { return x.prosjekt_id === pid; });
    var isMentor = function (id) { var t = byId('Serier', id); return t && t.type === 'mentormote'; };
    mine.forEach(function (x) {
      var r = byId('Runder', x.runde_id), s = r && byId('Serier', r.serie_id);
      if (!s) return;
      if (x.status === 'Deltatt' && s.type === 'mentormote') n++;
      else if (x.status === 'Alternativ' && s.type === 'mentormote') { n++; alt++; }
      // v14: an activity that is an alternative to a mentor meeting (unless already counted above through via_runde_id)
      else if (x.status === 'Deltatt' && ids(s.alternativ_til).some(isMentor) && !mine.some(function (y) { return y.status === 'Alternativ' && y.via_runde_id === x.runde_id; })) { n++; alt++; }
    });
    return { c: n >= need ? 'done' : n > 0 ? 'prog' : 'na', label: n + '/' + need, n: n, need: need, alt: alt };
  }


  // ---- Page: Oppgaver -------------------------------------------------------------
  // "Vis låste": one tick box shared by Oppgaver, the phase pages and the month view.
  // Locked tasks then show greyed out with a lock, as on the project page.
  function lockedToggle() {
    return '<label class="check"><input type="checkbox" id="fLocked"' + (state.filters.showLocked ? ' checked' : '') + '> Vis låste</label>';
  }
  function groupByPhase(list) {
    if (!list.length) return '<div class="empty">Ingen generelle oppgaver for i år. Lag dem fra Årsplan-siden.</div>';
    return ['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'].map(function (ph) {
      var l = list.filter(function (x) { return x.fase === ph; });
      return l.length ? '<div class="group-h">' + ph + '</div>' + taskList(l, { noProject: true }) : '';
    }).join('');
  }


  // ---- Page: Prosjekter -------------------------------------------------------------
  // v23: one page for the projects. Cards in a row per phase, then two tables:
  // "Sjekkpunkter og milepæler" (Årsplan checkpoints + project goals per phase) and
  // "Aktiviteter og frister" (attendance, deadlines and group tasks for one year, every cell a click).
  // Archived projects are on #prosjekter/arkiv. Replaces the old filters, Rader, Rutenett and the Status page.
  // v30: Prosjekter has tabs Alle / Søknad / 1. år / 2. år / Avslutning (the phase pages, which had their own menu).
  function projTabs() {
    var cur = PHASE_SLUG[state.param] ? state.param : state.param === 'arkiv' ? 'arkiv' : '';
    return '<div class="seg bigtabs">' + [['', 'Alle']].concat(Object.keys(PHASE_SLUG).map(function (k) { return [k, PHASE_SLUG[k]]; })).map(function (x) {
      return '<button type="button" data-go="prosjekter' + (x[0] ? '/' + x[0] : '') + '" aria-pressed="' + (x[0] === cur) + '">' + x[1] + '</button>'; }).join('') + '</div>';
  }
  function pageProjects() {
    if (PHASE_SLUG[state.param]) return projTabs() + pagePhase();
    return projTabs() + pageProjectsAll();
  }
  function pageProjectsAll() {
    var d = state.d, archived = d.Prosjekter.filter(function (p) { return p.fase === 'Arkivert'; });
    var rows = function (list, by) {
      var keys = [];
      list.forEach(function (p) { var k = by(p); if (keys.indexOf(k) < 0) keys.push(k); });
      return keys.map(function (k) {
        return '<div class="pd-row"><div class="group-h">' + esc(k) + '</div><div class="cards">' +
          list.filter(function (p) { return by(p) === k; }).map(function (p) { return projectCard(p, true); }).join('') + '</div></div>';
      }).join('');
    };
    if (state.param === 'arkiv') {
      var old = archived.slice().sort(function (a, b) { return (b.kull || '') < (a.kull || '') ? -1 : (b.kull || '') > (a.kull || '') ? 1 : (a.kortnavn < b.kortnavn ? -1 : 1); });
      return head('Arkiverte prosjekter', '', '<a class="btn" href="#prosjekter">Tilbake til prosjektene</a>') +
        (old.length ? rows(old, function (p) { return 'Kull ' + (p.kull || 'ukjent'); }) : '<div class="panel empty">Ingen arkiverte prosjekter ennå.</div>');
    }
    var order = ['Søknad'].concat(ACTIVE);
    var list = d.Prosjekter.filter(function (p) { return order.indexOf(p.fase) >= 0; })
      .sort(function (a, b) { return order.indexOf(a.fase) - order.indexOf(b.fase) || (a.kortnavn < b.kortnavn ? -1 : 1); });
    var active = list.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    var tools = (archived.length ? '<a class="btn" href="#prosjekter/arkiv">Arkiverte (' + archived.length + ')</a>' : '') +
      '<a class="btn" href="#tidslinje">Tidslinje for alle</a><button class="btn primary" data-act="newproject">Nytt prosjekt</button>';
    return head('Prosjekter', '', tools) +
      (list.length ? rows(list, function (p) { return p.fase; }) : '<div class="panel empty">Ingen prosjekter ennå.</div>') +
      (active.length ? '<section class="panel"><h2>Sjekkpunkter og milepæler</h2>' + statusGrid(active) + '</section>' +
        '<section class="panel"><h2>Aktiviteter og frister</h2>' + psDetail(active) + '</section>' : '');
  }
  // Table 1: per phase, a row per project; v24: one column per Prosjekt milepæl of the phase (click = tick / undo).
  // Workshops and Mentormøter counts only where the phase has no milepæl for them.
  function statusGrid(list) {
    var phases = ACTIVE.filter(function (ph) { return list.some(function (p) { return p.fase === ph; }); });
    return phases.map(function (ph) {
      var ps = list.filter(function (p) { return p.fase === ph; }), cols = phaseColumns(ph, ps), carry = ph !== '1. år';
      var mine = {}; ps.forEach(function (p) { mine[p.id] = {}; checkpoints(p.id, ph).forEach(function (c) { mine[p.id][c.name] = c; }); });
      var phMs = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && msHas(m, ph); });
      var msOf = {}; phMs.forEach(function (m) { msOf[m.navn] = m; });
      var hasKind = function (k) { return phMs.some(function (m) { return m.kilde === k; }); };
      var mentor = ph === '2. år' && !hasKind('mentormoter'), wsCol = !hasKind('workshops');
      var cnt = function (c) { var a = ps.filter(function (p) { return mine[p.id][c]; }); return a.filter(function (p) { return mine[p.id][c].st.state === 'done'; }).length + '/' + a.length + ' nådd'; };
      return '<div class="group-h">' + esc(ph) + '</div><div class="tablewrap"><table class="t ps"><tr><th class="ps-p">Prosjekt</th>' + (carry ? '<th class="ps-c">Fra tidligere</th>' : '') +
        cols.map(function (c) { return '<th class="ps-c">' + esc(c) + '<small>' + (msOf[c] ? esc(dueText(msOf[c], 0)) + ' · ' : '') + cnt(c) + '</small></th>'; }).join('') +
        (mentor ? '<th class="ps-c">Mentormøter</th>' : '') + (wsCol ? '<th class="ps-c">Workshops</th>' : '') + '</tr>' +
        ps.map(function (p) {
          var co = carryOver(p), coLate = co.filter(function (c) { return c.st.state === 'late'; }).length, ws = workshopStatus(p.id);
          return '<tr><td class="ps-p strong"><a href="#prosjekt/' + esc(p.id) + '">' + esc(p.kortnavn) + '</a>' + (p.forsinket === 'ja' ? ' <span class="chip c-late">Forsinket</span>' : '') + '</td>' +
            (carry ? '<td>' + (co.length ? chip({ c: coLate ? 'late' : 'prog', label: coLate ? coLate + ' ikke nådd' : co.length + ' åpne' }) : chip({ c: 'na', label: '–' })) + '</td>' : '') +
            cols.map(function (c) {
              var e = mine[p.id][c];
              if (!e) return '<td>' + chip({ c: 'na', label: '–' }) + '</td>';
              if (!e.m) return '<td title="' + esc(e.st.detail || '') + '">' + chip(e.st) + '</td>';
              return '<td title="' + esc(e.st.detail || '') + '"><button type="button" class="chip c-' + e.st.c + ' psx" data-mstick="' + esc(e.m.id + '|' + p.id + '|' + e.ms.y) + '">' + esc(e.st.label) + '</button></td>';
            }).join('') +
            (mentor ? '<td>' + chip(mentorStatus(p.id)) + '</td>' : '') + (wsCol ? '<td>' + chip({ c: ws.c, label: ws.n + '/' + ws.need }) + '</td>' : '') + '</tr>';
        }).join('') + '</table></div>';
    }).join('');
  }
  // Table 2: the columns for one year. Each column has a cell(p) that gives {c, l, a (data attributes), on, t} or
  // null when it doesn't apply to the project. The clicks use the same saves as the activity pages.
  function psColumns(year, projs) {
    var d = state.d, t0 = today(), groups = [];
    d.Runder.filter(function (r) { return r.aar === year; }).sort(function (a, b) { return (a.dato || '9') < (b.dato || '9') ? -1 : 1; }).forEach(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return;
      var dates = runDeadlineDates(r, s), list = [];
      list.push({ label: 'Med', sub: r.dato ? fmtDate(r.dato) : 'ingen dato', cell: function (p) {
        var a = d.Deltakelse.find(function (x) { return x.prosjekt_id === p.id && x.runde_id === r.id; }), st = a && a.status;
        var at = function (v) { return 'data-psatt="' + esc(p.id + '|' + r.id + '|' + v) + '"'; };
        var sl = slotOf(r, p.id), slt = sl ? ' · ' + slotText(sl) : '';   // v27: the pitch time
        if (st === 'Deltatt') return { c: 'done', l: '✓ Deltatt' + slt, a: at(''), on: 1 };
        if (st === 'Alternativ') return { c: 'alt', l: '◆ Alternativ', a: 'data-psalt="' + esc(p.id + '|' + r.id) + '"', on: 1, t: altText(a) };
        if (st === 'Påmeldt') return { c: 'info', l: 'Påmeldt' + slt, a: at('Deltatt'), on: r.dato && r.dato > t0 ? 1 : 0 };
        return { c: 'na', l: '–', a: at(r.dato && r.dato < t0 ? 'Deltatt' : 'Påmeldt') };
      } });
      deadlineList(s).filter(function (f) { return f['for'] === 'prosjekter'; }).forEach(function (f) {
        var dt = dates[f.id], lev = (dlState(r)[f.id] || {}).levert || {}, mem = dlMembers(f, r).map(function (x) { return x.id; });
        list.push({ label: f.navn, sub: dt ? 'frist ' + fmtDate(dt) : 'ingen dato', cell: function (p) {
          if (mem.indexOf(p.id) < 0) return null;
          var a = 'data-dllev="' + esc(r.id + '|' + f.id + '|' + p.id) + '"';
          if (lev[p.id]) return { c: 'done', l: '✓ ' + fmtDate(lev[p.id]), a: a, on: 1 };
          return dt && dt < t0 ? { c: 'late', l: 'Mangler', a: a } : { c: 'na', l: '–', a: a };
        } });
      });
      groups.push({ name: s.navn + ' ' + r.aar, go: 'runde/' + r.id, cols: list });
    });
    var gt = d.Oppgaver.filter(function (t) { return t.aar === year && PROJECT_GROUPS[t.gruppe] && t.gruppe !== 'sokere'; }).map(function (t) {
      var mem = taskMembers(t).map(function (x) { return x.id; }), tk = taskTicks(t);
      return { label: t.tittel, sub: t.frist ? 'frist ' + fmtDate(t.frist) : 'gruppeoppgave', cell: function (p) {
        if (mem.indexOf(p.id) < 0) return null;
        var a = 'data-gtick="' + esc(t.id + '|' + p.id) + '"';
        if (tk[p.id]) return { c: 'done', l: '✓ ' + (String(tk[p.id]).length === 10 ? fmtDate(tk[p.id]) : 'Ferdig'), a: a, on: 1 };
        return t.frist && t.frist < t0 ? { c: 'late', l: 'Mangler', a: a } : { c: 'na', l: '–', a: a };
      } };
    });
    if (gt.length) groups.push({ name: 'Gruppeoppgaver', go: 'oppgaver', cols: gt });
    groups.forEach(function (g) { g.cols = g.cols.filter(function (c) { return projs.some(function (p) { return c.cell(p); }); }); });
    return groups.filter(function (g) { return g.cols.length; });
  }
  function psDetail(projs) {
    var d = state.d, f = state.filters;
    var years = Array.from(new Set(d.Runder.map(function (r) { return r.aar; }).concat([today().slice(0, 4)]).filter(Boolean))).sort();
    var year = f.psy || today().slice(0, 4);
    var seg = '<span class="seg">' + years.map(function (y) { return '<button type="button" data-psy="' + esc(y) + '" aria-pressed="' + (y === year) + '">' + esc(y) + '</button>'; }).join('') + '</span>';
    var groups = psColumns(year, projs);
    var count = function (c) { var a = projs.map(function (p) { return c.cell(p); }).filter(Boolean); return a.filter(function (x) { return x.on; }).length + '/' + a.length; };
    var cell = function (x) { return x ? '<td><button type="button" class="chip c-' + x.c + ' psx" ' + x.a + (x.t ? ' title="' + esc(x.t) + '"' : '') + '>' + esc(x.l) + '</button></td>' : '<td class="ps-off" title="Gjelder ikke prosjektet"></td>'; };
    var table = !groups.length ? '<div class="empty">Ingen aktiviteter, frister eller gruppeoppgaver i ' + esc(year) + '.</div>' :
      '<div class="tablewrap"><table class="t ps"><tr><th rowspan="2" class="ps-p">Prosjekt</th>' +
      groups.map(function (g) { return '<th colspan="' + g.cols.length + '" class="ps-g"><a href="#' + esc(g.go) + '">' + esc(g.name) + '</a></th>'; }).join('') + '</tr><tr>' +
      groups.map(function (g) { return g.cols.map(function (c) { return '<th class="ps-c">' + esc(c.label) + '<small>' + esc(c.sub) + ' · ' + count(c) + '</small></th>'; }).join(''); }).join('') + '</tr>' +
      projs.map(function (p) {
        return '<tr><td class="ps-p strong"><a href="#prosjekt/' + esc(p.id) + '">' + esc(p.kortnavn) + '</a> <span class="chip c-info sh">' + esc(p.fase) + '</span></td>' +
          groups.map(function (g) { return g.cols.map(function (c) { return cell(c.cell(p)); }).join(''); }).join('') + '</tr>';
      }).join('') + '</table></div>';
    return '<div class="ps-bar">' + seg + '</div>' + table +
      '<p class="ps-key"><span class="chip c-done">✓</span> gjort <span class="chip c-info">Påmeldt</span> meldt på <span class="chip c-alt">◆</span> via alternativ <span class="chip c-late">Mangler</span> fristen er passert <span class="chip c-na">–</span> ikke ennå · tom rute: gjelder ikke prosjektet · klikk en rute for å krysse av eller angre</p>';
  }


  // ---- Page: one project -------------------------------------------------------------
  // v27: the project came from an application with the same ID: "Søknad 2026" opens the applicant form.
  function appFact(p) {
    var a = byId('Søkere', p.id);
    return a ? '<div><span>Søknad</span><button type="button" class="plink" data-edit-applicant="' + esc(a.id) + '">Søknad ' + esc(a.soknadsaar || '') + '</button></div>' : '';
  }
  function pageProject() {
    var d = state.d, p = byId('Prosjekter', state.param);
    if (!p) return head('Fant ikke prosjektet') + '<a href="#prosjekter">Tilbake til prosjektene</a>';
    var tasks = d.Oppgaver.filter(function (t) { return t.prosjekt_id === p.id; });
    var open = sortTasks(tasks.filter(openTask)), done = tasks.filter(function (t) { return !openTask(t); });
    var logs = d.Logg.filter(function (l) { return l.prosjekt_id === p.id; }).sort(function (a, b) { return a.dato < b.dato ? 1 : -1; });
    var docs = d.Dokumenter.filter(function (x) { return x.prosjekt_id === p.id; });
    var delays = d.Forsinkelser.filter(function (x) { return x.prosjekt_id === p.id; });
    var hist = d.Historikk.filter(function (h) { return h.rad_id === p.id || tasks.some(function (t) { return t.id === h.rad_id; }); }).slice(-25).reverse();
    var mentors = projMentors(p).map(function (c) { return c.navn || c.epost; });   // v26

    var fact = function (l, v) { return '<div><span>' + l + '</span>' + (esc(v) || '–') + '</div>'; };
    var tools = '<button class="btn" data-act="editproject" data-id="' + esc(p.id) + '">Rediger</button>' +
      '<button class="btn" data-act="phase" data-id="' + esc(p.id) + '">Endre fase</button>' +
      '<button class="btn" data-postpone="' + esc(p.id) + '">Utsett prosjektet</button>' +
      '<button class="btn" data-export="prosjekt" data-id="' + esc(p.id) + '">Oppsummering (Doc)</button>' +
      '<button class="btn" data-invite="mentor" data-id="' + esc(p.id) + '">Inviter mentor</button>' +
      '<button class="btn primary" data-act="newtask" data-project="' + esc(p.id) + '">Ny oppgave</button>';

    return '<div class="top"><div class="ptitle"><div class="short"><a href="#prosjekter">Prosjekter</a> / ' + esc(p.kortnavn) + '</div><h1>' + esc(p.tittel || p.kortnavn) + '</h1>' +
        '<div class="sub"><span class="ph">' + esc(p.fase) + '</span> ' + (p.forsinket === 'ja' ? '<span class="chip c-late">Forsinket</span> ' : '') + esc([p.fakultet, p.enhet].filter(Boolean).join(' · ')) + '</div></div>' +
        '<div class="tools">' + tools + '</div></div>' +
      '<section class="panel"><div class="facts">' +
        '<div><span>Prosjektleder</span>' + (p.leder ? personLink(p.leder) : '–') + '</div>' + fact('E-post', p.epost || emailOf(p.leder)) + fact('Kull', p.kull) + appFact(p) + slotFacts(p) + fact('Startdato', fmtDate(p.startdato)) +
        fact('I fasen siden', fmtDate(p.fase_start)) + fact('Planlagt slutt', fmtDate(p.sluttdato)) + (p.ny_sluttdato ? fact('Ny slutt', fmtDate(p.ny_sluttdato)) : '') +
        '<div><span>Mentor</span>' + (mentors.length ? mentors.map(personLink).join(', ') : '–') + '</div>' + fact('Samarbeid', p.partnere) +
      '</div>' + (p.maal ? '<p>' + esc(p.maal) + '</p>' : '') + (p.forsinkelse_aarsak ? '<p class="empty">Forsinkelse: ' + esc(p.forsinkelse_aarsak) + '</p>' : '') + (p.merknader ? '<p class="empty">' + esc(p.merknader) + '</p>' : '') + '</section>' +
      milestonePanel(p) +
      planPanel(p) +
      '<div class="cols">' +
        '<section class="panel"><h2>Oppgaver <span class="hint">' + open.length + ' åpne</span></h2>' + phaseTasks(open) +
          (done.length ? '<details><summary class="group-h">Ferdige (' + done.length + ')</summary>' + taskList(done, { noProject: true }) + '</details>' : '') + '</section>' +
        '<div class="cols1">' +
          contactsPanel(p) +
          '<section class="panel"><h2>Logg</h2><div class="loglist">' +
            (logs.length ? logs.map(function (l) { return '<div class="logitem"><div class="d">' + esc(fmtDate(l.dato)) + ' · ' + esc(l.type || 'Notat') + '</div>' + esc(l.tekst) + '</div>'; }).join('') : '<div class="empty">Ingen notater ennå.</div>') +
            '</div><form class="addrow" data-form="log" data-id="' + esc(p.id) + '"><select id="logType">' + options(['Notat', 'Sjekk-inn', 'Mentormøte', 'E-post', 'Telefon', 'Møte'], 'Notat') + '</select><input type="text" id="logText" placeholder="Skriv et notat"><button class="btn" type="submit">Legg til</button></form></section>' +
          '<section class="panel"><h2>Dokumenter <span class="hint">lenker</span></h2>' +
            (docs.length ? docs.map(function (x) { return '<div class="logitem"><a href="' + esc(safeUrl(x.lenke)) + '" target="_blank" rel="noopener noreferrer">' + esc(x.tittel || x.lenke) + '</a> <button class="btn ghost small" data-deldoc="' + esc(x.id) + '">Fjern</button></div>'; }).join('') : '<div class="empty">Ingen dokumenter.</div>') +
            '<form class="addrow" data-form="doc" data-id="' + esc(p.id) + '"><input type="text" id="docTitle" placeholder="Navn (f.eks. Kontrakt)"><input type="text" id="docUrl" placeholder="https://…"><button class="btn" type="submit">Legg til</button></form></section>' +
          (delays.length ? '<section class="panel"><h2>Forsinkelser</h2><div class="hist">' + delays.map(function (x) { return '<div>' + esc(fmtDate(x.dato)) + ': ' + esc(x.maaneder) + ' mnd, ' + esc(x.aarsak) + ' (' + esc(x.flyttede) + ' oppgaver flyttet)</div>'; }).join('') + '</div></section>' : '') +
          '<section class="panel"><h2>Endringslogg</h2><div class="hist">' + (hist.length ? hist.map(histLine).join('') : 'Ingen endringer ennå.') + '</div></section>' +
        '</div>' +
      '</div>';
  }
  // v11: contact people for a project. The project leader (leder / epost) plus extra people in
  // Prosjekter.kontakter (JSON [{navn, epost, rolle, kopi}]). kopi = 'ja': always on copy (cc)
  // when you e-mail the project from here. Templates are filled in with the leader's name.
  function projContacts(p) { var a = []; try { a = JSON.parse(p.kontakter || '[]'); } catch (e) { a = []; } return Array.isArray(a) ? a : []; }
  // v26: a person on a project can be made inactive (aktiv = 'nei', til = date). Inactive people are kept under "Tidligere".
  function pcActive(c) { return c.aktiv !== 'nei'; }
  function projActive(p) { return projContacts(p).filter(pcActive); }
  function projMentors(p, all) { return projContacts(p).filter(function (c) { return c.rolle === 'Mentor' && (all || pcActive(c)); }); }
  function projCc(p) { return projActive(p).filter(function (c) { return c.kopi !== 'nei' && c.epost; }).map(function (c) { return c.epost; }).join(','); }
  // v14: people on a project: {navn, organisasjon, epost, rolle, tagger, kopi}. kopi = 'ja' (or missing, from
  // v11) = Kontaktperson: on copy when you e-mail the project leader. Tags come from the setting "tagger".
  var PERSON_ROLES = ['Mentor', 'Prosjektmedarbeider', 'Prosjektkoordinator', 'Samarbeidspartner', 'Annet'];   // v26: + Mentor
  function splitList(t) { return String(t || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function tagList() { return splitList(state.d.Innstillinger.tagger || 'foredragsholder, mentor, panel, samarbeidspartner'); }
  function tagsOf(x) { return splitList(x && x.tagger); }
  function tagChips(x) { return tagsOf(x).map(function (t) { return '<span class="chip c-na">' + esc(t) + '</span>'; }).join(' '); }
  function isKp(c) { return c.kopi !== 'nei'; }
  // Tick boxes for the fixed tag list, plus a box for a new tag (added to the list when saved).
  function tagPicker(cur) {
    var list = tagList(); cur.forEach(function (t) { if (list.indexOf(t) < 0) list.push(t); });
    return '<div class="cl"><span class="group-h">Tagger</span>' + list.map(function (t, i) { return '<label><input type="checkbox" name="tg_' + i + '" value="' + esc(t) + '"' + (cur.indexOf(t) >= 0 ? ' checked' : '') + '> ' + esc(t) + '</label>'; }).join('') +
      '<input type="text" name="nytagg" placeholder="Ny tagg (legges til i listen)" aria-label="Ny tagg"></div>';
  }
  function pickedTags(form) {
    var picked = [].map.call(form.querySelectorAll('[name^="tg_"]:checked'), function (c) { return c.value; });
    var fresh = splitList(val(form, 'nytagg')).filter(function (t) { return picked.indexOf(t) < 0; });
    var list = tagList(), added = fresh.filter(function (t) { return list.indexOf(t) < 0; });
    if (added.length) api('api_saveSettings', { tagger: list.concat(added).join(', ') }).then(function (st) { state.d.Innstillinger = st; }).catch(fail);
    return picked.concat(fresh).join(', ');
  }
  function editPerson(pid, idx) {
    var p = byId('Prosjekter', pid), list = projContacts(p), isNew = idx === '' || idx == null, c = isNew ? { kopi: 'nei' } : list[Number(idx)] || {};
    var roles = PERSON_ROLES.slice(); if (c.rolle && roles.indexOf(c.rolle) < 0) roles.push(c.rolle);
    openDrawer('<h2>' + (isNew ? 'Ny person' : 'Rediger person') + ': ' + esc(p.kortnavn) + '</h2><div class="grid2">' +
        '<label class="f">Navn<input type="text" name="navn" list="pkList" autocomplete="off" value="' + esc(c.navn || '') + '"></label>' + field('Organisasjon', 'organisasjon', c.organisasjon) + field('E-post', 'epost', c.epost) +
        field('Rolle', 'rolle', '', 'select', option('', c.rolle || '', '–') + roles.map(function (r) { return option(r, c.rolle || '', r); }).join('')) + '</div>' +
      tagPicker(tagsOf(c)) +
      field('Allergier eller dietter', 'allergier', c.allergier) +
      '<label class="check"><input type="checkbox" name="kopi"' + (isKp(c) ? ' checked' : '') + '> Kontaktperson: tas med på kopi når du sender e-post til prosjektlederen</label>' +
      '<div class="grid2"><label class="check"><input type="checkbox" name="inaktiv"' + (pcActive(c) ? '' : ' checked') + '> Ikke aktiv lenger</label>' +
        '<label class="f">Fra dato (valgfritt)<input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" name="til" value="' + esc(c.til || '') + '"></label></div>' +
      actions(isNew ? '' : '<button type="button" class="btn danger" data-delpc="' + esc(pid) + '|' + esc(idx) + '">Fjern</button>'),
      function (form) {
        var row = { navn: val(form, 'navn'), organisasjon: val(form, 'organisasjon'), epost: val(form, 'epost'), rolle: val(form, 'rolle'), kopi: val(form, 'kopi'), allergier: val(form, 'allergier') };
        row.aktiv = val(form, 'inaktiv') === 'ja' ? 'nei' : 'ja'; row.til = row.aktiv === 'nei' ? val(form, 'til') : '';   // v26
        if (!row.navn && !row.epost) { toast('Skriv navn eller e-post'); return; }
        if (row.epost && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.epost)) { toast('Sjekk e-postadressen'); return; }
        row.tagger = pickedTags(form);
        if (isNew) list.push(row); else list[Number(idx)] = Object.assign({}, list[Number(idx)], row);
        ensurePeople([{ navn: row.navn, epost: row.epost, allergier: row.allergier, enhet: row.organisasjon }]);   // v22
        closeDrawer(); saveContacts(pid, list).then(function () { toast('Lagret'); });
      });
    var ef = $('drawerForm'); ef.insertAdjacentHTML('beforeend', peopleDatalist());
    fillFromRegister(ef.querySelector('[name="navn"]'), { epost: ef.querySelector('[name="epost"]'), allergier: ef.querySelector('[name="allergier"]'), enhet: ef.querySelector('[name="organisasjon"]') });
  }
  function contactsPanel(p) {
    var list = projContacts(p), cc = projCc(p);
    var gen = state.d.Maler.filter(function (m) { return m.type === 'generell'; }).sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); });
    var v = { navn: p.leder || '', prosjekt: p.tittel || p.kortnavn, beskrivelse: p.maal || '', organisasjon: orgOf(p.leder) };   // v29
    return '<section class="panel"><h2>Personer</h2>' +
      '<div class="task"><span></span><div><div class="tt">' + (p.leder ? personLink(p.leder) : 'Prosjektleder ikke satt') + '</div><div class="meta">Prosjektleder' + (p.epost ? ' · ' + esc(p.epost) : '') + '</div></div></div>' +
      list.map(function (c, i) { return { c: c, i: i }; }).filter(function (x) { return pcActive(x.c); }).concat([null], list.map(function (c, i) { return { c: c, i: i }; }).filter(function (x) { return !pcActive(x.c); })).map(function (x, k, all) {
        if (!x) return all.length - 1 > k ? '<span class="group-h">Tidligere</span>' : '';
        var c = x.c, i = x.i, old = !pcActive(c);
        return '<div class="task' + (old ? ' pc-old' : '') + '"><span></span><div class="t" data-pedit="' + esc(p.id) + '|' + i + '"><div class="tt">' + (c.navn ? personLink(c.navn) : esc(c.epost)) + (isKp(c) && !old ? ' <span class="chip c-info">Kontaktperson</span>' : '') + '</div>' +
          '<div class="meta">' + esc([old && c.rolle === 'Mentor' ? 'Tidligere mentor' : c.rolle, c.organisasjon, c.epost, old && c.til ? 'til ' + fmtDate(c.til) : ''].filter(Boolean).join(' · ')) + (tagsOf(c).length ? ' ' + tagChips(c) : '') + '</div></div>' +
          '<button class="btn ghost small" data-delpc="' + esc(p.id) + '|' + i + '" aria-label="Fjern ' + esc(c.navn || c.epost) + '">✕</button></div>';
      }).join('') +
      '<div class="row wrap"><button type="button" class="btn small" data-pedit="' + esc(p.id) + '|">+ Legg til person</button></div>' +
      '<span class="group-h">E-post til prosjektet <span class="hint">til ' + esc(p.epost || 'prosjektlederen') + (cc ? ', kopi til ' + esc(cc.split(',').join(', ')) : '') + '</span></span><div class="row wrap">' +
        '<a class="btn small primary" href="' + esc(mailto(p.epost, '', '', cc)) + '">Ny e-post</a>' +
        gen.map(function (m) { return '<a class="btn small" href="' + esc(mailto(p.epost, fillTpl(m.emne, v), fillTpl(m.tekst, v), cc)) + '">' + esc(m.navn) + ' (' + esc(m.spraak.toUpperCase()) + ')</a>'; }).join('') +
      '</div></section>';
  }
  function saveContacts(pid, list) {
    var p = byId('Prosjekter', pid), json = JSON.stringify(list);
    p.kontakter = json; state.keepScroll = true; render();   // show at once; the sheet follows
    return save('Prosjekter', [{ id: pid, kontakter: json }]);
  }

  function phaseTasks(list) {
    if (!list.length) return '<div class="empty">Ingen åpne oppgaver.</div>';
    return PHASES.concat(['Felles', '']).map(function (ph) {
      var l = list.filter(function (t) { return (t.fase || '') === ph; });
      return l.length ? '<div class="group-h">' + (ph || 'Annet') + '</div>' + taskList(l, { noProject: true }) : '';
    }).join('');
  }
  function histLine(h) {
    var when = h.tid ? fmtDate(h.tid.slice(0, 10)) + ' ' + h.tid.slice(11, 16) : '';
    if (h.felt === '(ny rad)') return '<div>' + esc(when) + ' · ' + esc(h.navn) + ' opprettet</div>';
    if (h.felt === '(slettet)') return '<div>' + esc(when) + ' · ' + esc(h.navn) + ' slettet</div>';
    return '<div>' + esc(when) + ' · ' + esc(h.navn) + ': ' + esc(h.felt) + ' ' + esc(h.fra || '–') + ' → ' + esc(h.til || '–') + '</div>';
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : '#'; }


  // ---- Page: Søkere ---------------------------------------------------------------------
  function pageApplicants() { return pageApplicantsMain() + applicantRoundPanel(); }   // v23
  function pageApplicantsMain() {
    var d = state.d, f = state.filters, year = f.syear || today().slice(0, 4);
    var years = Array.from(new Set(d.Søkere.map(function (s) { return s.soknadsaar; }).concat([today().slice(0, 4)]).filter(Boolean))).sort().reverse();
    var inYear = d.Søkere.filter(function (s) { return s.soknadsaar === year; });
    var active = inYear.filter(function (s) { return s.status === 'Aktiv' || !s.status; });
    var tools = '<select id="fSyear">' + options(years, year) + '</select><a class="btn ghost" href="#automatikk">Automatikk</a><button class="btn primary" data-act="newapplicant">Ny søker</button>';   // v46

    var board = '<div class="board">' + STEPS.map(function (st) {
      var l = active.filter(function (s) { return (stepOf(s)) === st; });
      return '<div class="col"><h3>' + st + ' <span>' + l.length + '</span></h3>' + l.map(applicantCard).join('') + '</div>';
    }).join('') + '</div>';

    return head('Søkere', 'Søknadsår ' + esc(year) + ' · ' + active.length + ' aktive', tools) + board;   // v47: Avsluttet moved into Alle søknader
  }
  function applicantCard(s) {
    var i = STEPS.indexOf(stepOf(s)), last = STEPS.length - 1;
    var open = state.d.Oppgaver.filter(function (t) { return t.prosjekt_id === s.id && openTask(t); }).length;
    // v46: "→ next step" up to the decision step, which has "Ta opp i programmet"; the last step shows the start date.
    var main = i === last ? '<span class="chip c-done">' + (s.startdato ? 'starter ' + esc(fmtDate(s.startdato)) : 'startdato mangler') + '</span><button class="btn small ghost" data-admit="' + esc(s.id) + '">Endre startdato</button>' :
      i === last - 1 ? '<button class="btn small primary" data-admit="' + esc(s.id) + '">Ta opp i programmet</button>' :
      '<button class="btn small" data-step="' + esc(s.id) + '">→ ' + esc(STEPS[i + 1]) + '</button>';
    return '<div class="acard"><b>' + esc(s.kortnavn) + '</b><div class="empty">' + esc([s.fakultet, s.leder].filter(Boolean).join(' · ')) + (open ? ' · ' + open + ' oppgaver' : '') + '</div>' +
      '<div class="row">' + main + '<button class="btn small" data-edit-applicant="' + esc(s.id) + '">Åpne</button></div>' +
      '<div class="row"><button class="btn small danger" data-decline="' + esc(s.id) + '">Avslå</button></div></div>';
  }


  // ---- Page: Progress (the year template) --------------------------------------------------
  // v25: Årsplan as one list per phase, written like an activity's task list. The phase's Prosjekt milepæler are
  // headings with the per-project steps that lead to them under; the general steps (once a year, for Linn) lie under
  // their headings (the step's spor), which can be renamed in place. Each row: title, month, deadline type, "Etter",
  // ↑ ↓ ✕ and "Mer" (the full step form). Changes are kept in state.yp until "Lagre".
  var YP_PH = ['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'];
  var YP_TIMING = [['maaned', 'Månedsslutt'], ['dato', 'Fast dato'], ['etter', 'Etter opplåsing'], ['ingen', 'Ingen frist']];
  function ypEd() {
    var ph = state.filters.ypf || '1. år', E = state.yp;
    if (!E || E.ph !== ph || !E.dirty) E = state.yp = { ph: ph, del: [], dirty: false, rows: state.d.Progress.filter(function (s) { return s.fase === ph; }).map(function (s) { return Object.assign({}, s); }) };
    return E;
  }
  function ypByOrder(a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); }
  function ypGroups(E) {
    var ms = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && msHas(m, E.ph); });
    var proj = E.rows.filter(function (r) { return r.type === 'prosjekt'; }), gen = E.rows.filter(function (r) { return r.type !== 'prosjekt'; });
    var out = ms.map(function (m) { return { kind: 'ms', m: m, key: m.kilde ? '' : msKey(m), rows: m.kilde ? [] : proj.filter(function (r) { return r.spor === msKey(m); }).sort(ypByOrder) }; });
    var used = {}; out.forEach(function (g) { g.rows.forEach(function (r) { used[r.id] = 1; }); });
    var other = {}, okeys = []; proj.forEach(function (r) { if (used[r.id]) return; var k = r.spor || ''; if (!other[k]) { other[k] = []; okeys.push(k); } other[k].push(r); });
    okeys.forEach(function (k) { out.push({ kind: 'other', key: k, rows: other[k].sort(ypByOrder) }); });
    var cats = {}, ckeys = []; gen.forEach(function (r) { var k = r.spor || ''; if (!cats[k]) { cats[k] = []; ckeys.push(k); } cats[k].push(r); });
    return { proj: out, gen: ckeys.map(function (k) { return { kind: 'gen', key: k, rows: cats[k].sort(function (a, b) { return Number(a.maaned || 99) - Number(b.maaned || 99) || ypByOrder(a, b); }) }; }) };
  }
  function ypRow(E, r) {
    var mon = '<select data-yk="maaned" data-id="' + esc(r.id) + '" aria-label="Måned">' + option('', String(r.maaned || ''), '–') + MONTHS_LONG.map(function (m, i) { return option(String(i + 1), String(r.maaned || ''), m); }).join('') + '</select>';
    var tim = r.type === 'prosjekt' ? '<select data-yk="timing" data-id="' + esc(r.id) + '" aria-label="Frist">' + YP_TIMING.map(function (t) { return option(t[0], r.timing || 'maaned', t[1]); }).join('') + '</select>' : '<span class="yp-gen">hvert år</span>';
    var others = E.rows.filter(function (x) { return x.id !== r.id; }), cur = ids(r.laases_opp_av);
    var names = cur.map(function (id) { var x = E.rows.find(function (y) { return y.id === id; }) || byId('Progress', id); return x ? x.tittel : null; }).filter(Boolean);
    var pick = '<details class="tl-after"><summary>' + esc(names.length ? 'Etter: ' + names.join(', ') : 'Kan starte med en gang') + '</summary><div class="tl-pick">' +
      (others.length ? others.map(function (x) { return '<label><input type="checkbox" data-yk="etter" data-id="' + esc(r.id) + '" value="' + esc(x.id) + '"' + (cur.indexOf(x.id) >= 0 ? ' checked' : '') + '> ' + esc(x.tittel || '(uten navn)') + '</label>'; }).join('') : '<span class="empty">Ingen andre steg i fasen.</span>') + '</div></details>';
    var skip = ids(r.hopp_aar).length ? ' <span class="chip c-na">hoppet over ' + esc(ids(r.hopp_aar).join(', ')) + '</span>' : '';
    return '<div class="tl-row' + (r.aktiv === 'nei' ? ' yp-off' : '') + '"><span class="tl-ic">•</span><input type="text" class="tl-name" data-yk="tittel" data-id="' + esc(r.id) + '" value="' + esc(r.tittel) + '" placeholder="Hva skal gjøres" aria-label="Steg">' +
      '<span class="tl-when">' + mon + tim + '</span>' + pick + (r.aktiv === 'nei' ? '<span class="chip c-na">ikke aktiv</span>' : '') + skip +
      '<span class="tl-btns"><button type="button" class="btn small ghost" data-yp="up|' + esc(r.id) + '" aria-label="Flytt opp">↑</button><button type="button" class="btn small ghost" data-yp="down|' + esc(r.id) + '" aria-label="Flytt ned">↓</button><button type="button" class="btn small ghost" data-yp="del|' + esc(r.id) + '" aria-label="Slett">✕</button>' +
      (r._new ? '' : '<button type="button" class="btn small ghost" data-yp="more|' + esc(r.id) + '">Mer</button>') + '</span></div>';
  }
  function ypHead(g) {
    if (g.kind === 'ms') return '<div class="tl-row tl-g yp-g"><span class="yp-h">' + esc(g.m.navn) + '</span><span class="chip c-info">' + esc(dueText(g.m, 0)) + '</span>' +
      (g.m.kilde ? '<span class="yp-gen">nås fra oppmøte, ingen steg</span>' : '<button type="button" class="btn small tl-addin" data-yp="add|' + esc(g.key) + '|prosjekt">+ Steg under</button>') + '<button type="button" class="btn small ghost" data-msedit="' + esc(g.m.id) + '">Rediger milepæl</button></div>';
    if (g.kind === 'other') return '<div class="tl-row tl-g yp-g"><span class="yp-h">' + esc(g.key || 'Uten milepæl') + ' <span class="chip c-na">ikke en milepæl</span></span><button type="button" class="btn small tl-addin" data-yp="add|' + esc(g.key) + '|prosjekt">+ Steg under</button></div>';
    return '<div class="tl-row tl-g yp-g yp-cat"><input type="text" class="yp-h yp-catin" data-ycat="' + esc(g.key) + '" value="' + esc(g.key) + '" placeholder="Skriv navnet på overskriften" aria-label="Overskrift"><button type="button" class="btn small tl-addin" data-yp="add|' + esc(g.key) + '|generell">+ Oppgave under</button></div>';
  }
  function pageProgress() {
    var E = ypEd(), G = ypGroups(E);
    var tools = '<a class="btn primary" href="#arbeidsflyt">Arbeidsflyt →</a>' +   // v30: Arbeidsflyt opens from here
      '<button class="btn" data-act="makegeneral">Lag generelle oppgaver som mangler for ' + today().slice(0, 4) + '</button>' +
      '<a class="btn" href="#gjennomgang">Gjennomgang ved årsskiftet</a>';
    var seg = '<span class="seg">' + YP_PH.map(function (p) { return '<button type="button" data-ypf="' + esc(p) + '" aria-pressed="' + (p === E.ph) + '">' + p + '</button>'; }).join('') + '</span>';
    var list = (G.proj.length ? '<span class="group-h">' + (E.ph === 'Søknad' ? 'For hver søker' : 'For hvert prosjekt') + '</span>' + G.proj.map(function (g) { return ypHead(g) + g.rows.map(function (r) { return ypRow(E, r); }).join(''); }).join('') : '') +
      (G.gen.length ? '<span class="group-h">Generelle oppgaver (én gang i året, for deg)</span>' + G.gen.map(function (g) { return ypHead(g) + g.rows.map(function (r) { return ypRow(E, r); }).join(''); }).join('') : '') +
      (!G.proj.length && !G.gen.length ? '<div class="empty">Ingen steg i denne fasen ennå.</div>' : '');
    return head('Årsplan', 'Generelle oppgaver kommer hvert år, prosjektoppgaver når et prosjekt går inn i fasen', tools) +
      milestoneYear() +
      '<section class="panel"><h2>Steg i ' + esc(E.ph) + '</h2><div class="row wrap yp-bar">' + seg +
        (E.ph !== 'Felles' ? '<button type="button" class="btn small" data-msedit="">+ Milepæl</button>' : '') +
        '<button type="button" class="btn small" data-yp="add||generell">+ Generell oppgave</button></div>' +
        '<div class="tled yp-ed">' + list + '</div>' +
        '<div class="actions"><span class="yp-state">' + (E.dirty ? '<span class="chip c-prog">Ikke lagret</span>' : '') + '</span><span><button type="button" class="btn ghost" data-yp="undo|"' + (E.dirty ? '' : ' disabled') + '>Angre endringer</button> <button type="button" class="btn primary" data-yp="save|"' + (E.dirty ? '' : ' disabled') + '>Lagre</button></span></div></section>' +
      '<p class="empty">Endringer her gjelder nye oppgaver. Oppgaver som allerede er laget for et år, endrer du der de ligger (for eksempel på Oppgaver). Alle prosjekter starter i januar, så «mars» i 1. år er mars det første året. For generelle oppgaver er måneden bare et hint.</p>';
  }
  function initYearPlan() {
    var main = $('main'), E = state.yp; if (!main || !E) return;
    var redraw = function () { state.keepScroll = true; render(); };
    var find = function (id) { return E.rows.find(function (r) { return r.id === id; }); };
    var dirty = function () { E.dirty = true; var st = main.querySelector('.yp-state'); if (st) st.innerHTML = '<span class="chip c-prog">Ikke lagret</span>'; main.querySelectorAll('[data-yp="save|"], [data-yp="undo|"]').forEach(function (b) { b.disabled = false; }); };
    main.querySelectorAll('[data-ypf]').forEach(function (b) { b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (E.dirty && !window.confirm('Du har endringer som ikke er lagret. Bytte fase og forkaste dem?')) return;
      state.filters.ypf = b.dataset.ypf; state.yp = null; redraw();
    }); });
    var box = main.querySelector('.yp-ed'); if (!box) return;
    box.addEventListener('change', function (e) {
      var el = e.target;
      if (el.dataset.ycat !== undefined) {   // rename a heading: every general step under it gets the new name
        E.rows.forEach(function (x) { if (x.type !== 'prosjekt' && (x.spor || '') === el.dataset.ycat) { x.spor = el.value.trim(); x._ch = true; } });
        var ab = el.closest('.yp-g') && el.closest('.yp-g').querySelector('[data-yp^="add|"]');   // "+ Steg under" follows the new name
        if (ab) ab.dataset.yp = 'add|' + el.value.trim() + '|generell';
        el.dataset.ycat = el.value.trim(); dirty(); return;
      }
      var r = find(el.dataset.id), k = el.dataset.yk; if (!r || !k) return;
      if (k === 'etter') r.laases_opp_av = [].map.call(el.closest('.tl-pick').querySelectorAll('input:checked'), function (c) { return c.value; }).join(',');
      else r[k] = el.value;
      r._ch = true; dirty();
      if (k === 'etter') { var names = ids(r.laases_opp_av).map(function (id) { var x = find(id); return x ? x.tittel : ''; }).filter(Boolean); el.closest('details').querySelector('summary').textContent = names.length ? 'Etter: ' + names.join(', ') : 'Kan starte med en gang'; }
    });
    main.querySelectorAll('[data-yp]').forEach(function (b) { b.addEventListener('click', function (e) {
      e.stopPropagation();
      var p = b.dataset.yp.split('|'), act = p[0], r = find(p[1]);
      if (act === 'more' && r) { if (E.dirty) { toast('Lagre endringene først'); return; } editStep(r.id); return; }
      if (act === 'undo') { state.yp = null; redraw(); return; }
      if (act === 'save') {
        if (E.rows.some(function (x) { return x.type !== 'prosjekt' && !(x.spor || '').trim(); })) { toast('Gi overskriften et navn'); return; }
        if (E.rows.some(function (x) { return x._ch && !(x.tittel || '').trim(); })) { toast('Skriv hva som skal gjøres på alle nye steg'); return; }
        var rows = E.rows.filter(function (x) { return x._ch; }).map(function (x) { var o = Object.assign({}, x); delete o._ch; if (o._new) { delete o.id; delete o._new; } return o; });
        var newIds = {}; E.rows.forEach(function (x) { if (x._new) newIds[x.id] = 1; });
        rows.forEach(function (o) { o.laases_opp_av = ids(o.laases_opp_av).filter(function (id) { return !newIds[id]; }).join(','); });   // a lock on a step that isn't saved yet is set after (Mer)
        save('Progress', rows, E.del).then(function () { state.yp = null; toast('Lagret. Gjelder nye oppgaver.'); load(true); });
        return;
      }
      if (act === 'del' && r) {
        if (!r._new && !window.confirm('Fjerne «' + (r.tittel || 'steget') + '» fra Årsplan? Oppgaver som allerede er laget, beholdes.')) return;
        E.rows.splice(E.rows.indexOf(r), 1); if (!r._new) E.del.push(r.id);
        E.rows.forEach(function (x) { var l = ids(x.laases_opp_av); if (l.indexOf(r.id) >= 0) { x.laases_opp_av = l.filter(function (id) { return id !== r.id; }).join(','); x._ch = true; } });
        E.dirty = true; redraw(); return;
      }
      if ((act === 'up' || act === 'down') && r) {
        var G = ypGroups(E), grp = G.proj.concat(G.gen).find(function (g) { return g.rows.indexOf(r) >= 0; }), i = grp.rows.indexOf(r), j = act === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= grp.rows.length) return;
        var base = Number(grp.rows[0].rekkefolge) || 0;
        grp.rows.forEach(function (x, k) { x.rekkefolge = String(base + k); x._ch = true; });
        var o = grp.rows[j], a = r.rekkefolge; r.rekkefolge = o.rekkefolge; o.rekkefolge = a;
        E.dirty = true; redraw(); return;
      }
      if (act === 'add') {
        var m = p[2] === 'prosjekt' && msKeyOf(p[1]);
        var nr = { id: 'ny' + Date.now(), _new: true, _ch: true, tittel: '', fase: E.ph, spor: p[1], type: p[2], timing: p[2] === 'prosjekt' ? 'maaned' : 'ingen', maaned: m ? String(m.maaned) : '',
          aktiv: 'ja', flyttes_ved_forsinkelse: 'ja', notater_etter: 'nei', laases_opp_av: '', rekkefolge: String(state.d.Progress.concat(E.rows).reduce(function (n, x) { return Math.max(n, Number(x.rekkefolge) || 0); }, 0) + 10) };
        E.rows.push(nr); E.dirty = true; redraw();
        var focus = !p[1] && p[2] === 'generell' ? main.querySelector('.yp-catin[data-ycat=""]') : main.querySelector('.yp-ed input[data-id="' + nr.id + '"]');
        if (focus) focus.focus();
      }
    }); });
  }



  // ---- Page: Innboks --------------------------------------------------------------------------
  function pageInbox() {
    var list = state.d.Innboks.filter(function (i) { return i.sortert !== 'ja'; }).sort(function (a, b) { return a.opprettet < b.opprettet ? 1 : -1; });
    return head('Innboks', 'Raske notater som skal sorteres') +
      '<form class="panel addrow" data-form="inbox"><input type="text" id="inText" placeholder="Skriv noe du vil huske …"><button class="btn primary" type="submit">Legg i innboksen</button></form>' +
      '<section class="panel">' + (list.length ? list.map(function (i) {
        return '<div class="logitem"><div class="d">' + esc(fmtDate(i.opprettet)) + '</div>' + esc(i.tekst) +
          '<div class="addrow"><button class="btn small" data-in-task="' + esc(i.id) + '">Gjør til oppgave</button><button class="btn small" data-in-log="' + esc(i.id) + '">Legg i prosjektloggen</button><button class="btn small ghost" data-in-done="' + esc(i.id) + '">Ferdig</button></div></div>';
      }).join('') : '<div class="empty">Innboksen er tom.</div>') + '</section>';
  }


  // ---- Page: Innstillinger ---------------------------------------------------------------------
  function pageSettings() { return pageSettingsMain() + dataFilesPanel(); }   // v23
  function pageSettingsMain() {
    var s = state.d.Innstillinger, theme = store(THEME_KEY) || 'system';
    return head('Innstillinger') +
      '<section class="panel"><h2>Utseende</h2><span class="seg">' + ['system', 'lys', 'mørk'].map(function (t) { return '<button data-theme-set="' + t + '" aria-pressed="' + (theme === t) + '">' + t.charAt(0).toUpperCase() + t.slice(1) + '</button>'; }).join('') + '</span></section>' +
      '<form class="panel" data-form="settings"><h2>Regler</h2><div class="facts">' +
        '<label class="f">Prosjektoppgaver vises (dager før frist)<input type="number" id="sDays" value="' + esc(s.vises_dager_for) + '"></label>' +
        '<label class="f">Gjennomgang ved årsskiftet (MM-DD)<input type="text" id="sReview" value="' + esc(s.gjennomgang_dato) + '"></label>' +
        '<label class="f">Obligatoriske workshops<input type="number" id="sWs" value="' + esc(s.workshops_obligatoriske) + '"></label>' +
        '<label class="f">Mentormøter som kreves<input type="number" id="sMm" value="' + esc(s.mentormoter_kreves) + '"></label>' +
        '<label class="f">Vis i «Lenge siden sist» etter (dager uten logg)<input type="number" id="sNc" value="' + esc(s.ingen_kontakt_dager) + '"></label>' +
        '<label class="f">Prosjektmidler per prosjekt per år (kr)<input type="text" inputmode="numeric" class="money" id="sPm" value="' + esc(moneyVal(s.prosjektmidler_per_aar || '400000')) + '"></label>' +
        '<label class="f">Stillingsprosent i SPARK<input type="number" id="sSt" value="' + esc(s.stilling_spark || '20') + '"></label>' +
        '<label class="f">Frist for «Få refusjon» (dager etter betalt)<input type="number" id="sRf" value="' + esc(s.refusjon_dager || '14') + '"></label>' +
        '<label class="f">Tagger for personer og kontakter (skill med komma)<input type="text" id="sTags" value="' + esc(tagList().join(', ')) + '"></label>' +
        '<label class="f">Lengde på en pitch i agendaen (min)<input type="number" min="1" id="sPitch" value="' + esc(s.pitch_min || '30') + '"></label>' +   // v28
        '<label class="f">Panelet: gul etter (dager uten kontakt)<input type="number" min="1" id="sPanDays" value="' + esc(s.panel_dager || '7') + '"></label>' +   // v28
      '</div><div class="addrow"><button class="btn primary" type="submit">Lagre</button></div></form>' +
      // v28 (15, 16): the lists the panel form picks from
      '<section class="panel" id="setPanel"><h2>Panelet</h2>' +
        '<span class="group-h">Valg</span><div class="row wrap">' + panelValg().map(function (v) { return '<span class="chip c-na">' + esc(v) + '</span>'; }).join(' ') + '</div>' +
        '<div class="addrow"><button class="btn small" type="button" data-act="editvalg">Rediger valgene</button></div>' +
        '<span class="group-h">Kompetanse</span><div class="row wrap">' + (kompList().length ? kompList().map(function (v) { return '<span class="chip c-na">' + esc(v) + '</span>'; }).join(' ') : '<span class="empty">Ingen ennå.</span>') + '</div>' +
        '<div class="addrow"><button class="btn small" type="button" data-act="editkomp">Rediger kompetanselisten</button></div></section>' +
      '<section class="panel"><h2>Sikkerhetskopi</h2><p class="empty">Hver søndag natt lagres en kopi av regnearket og eksportene i mappen SPARK-backup (de 8 nyeste beholdes). «Last ned alt» lager én zip-fil med regnearket som Excel og et lesbart sett med Word-dokumenter (Les meg først, Årsplan, E-postmaler, ett dokument per aktivitetsår og per prosjekt, og status), til en kopi utenfor Google.</p>' +
        '<div class="addrow"><button class="btn primary" type="button" data-act="zipall">Last ned alt</button></div></section>' +
      (!(window.google && google.script && google.script.run) ? '<section class="panel"><h2>Denne enheten</h2><button class="btn danger" data-act="forget">Glem nøkkelen på denne enheten</button></section>' : '');
  }


  // ---- Drawer (edit forms) ------------------------------------------------------------------------
  function openDrawer(html, onSubmit) {
    var dr = $('drawer');
    dr.innerHTML = '<div class="dr-grip" title="Dra for å gjøre bredere"></div><button type="button" class="dr-x" data-close aria-label="Lukk">✕</button><form id="drawerForm">' + html + '</form>';
    dr.style.width = ''; setTimeout(placeGrip, 0);
    // v19: on a year's task page the form sits beside the list without darkening it.
    var side = state.view === 'rundeoppg';
    dr.classList.toggle('side', side);
    dr.hidden = false; $('drawerBg').hidden = side;
    var form = $('drawerForm');
    wrapDates(form);   // v30
    // v17: a double click or Enter + click must not save twice (that made duplicate tasks).
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (badDates(form)) return;   // v30
      if (badMoney(form)) return;   // v37
      if (form.dataset.busy) return;
      form.dataset.busy = '1'; setTimeout(function () { delete form.dataset.busy; }, 1200);
      onSubmit(form);
    });
    var first = form.querySelector('input,select,textarea'); if (first) { DT_NOFILL = true; first.focus(); DT_NOFILL = false; }   // v30: no today's date from this focus
    initPeopleFields();   // v21
    initMsField(form);    // v24
  }
  // v28 (26): drag the left edge of the form to make it wider (PC). Starts at the normal width each time.
  // The grip is fixed on the screen (the form scrolls), so it is moved along whenever the form changes width.
  function placeGrip() { var dr = $('drawer'), g = dr && dr.querySelector('.dr-grip'); if (g && !dr.hidden) g.style.right = (dr.offsetWidth - 5) + 'px'; }
  if (window.ResizeObserver) document.addEventListener('DOMContentLoaded', function () { var dr = $('drawer'); if (dr) new ResizeObserver(placeGrip).observe(dr); });
  document.addEventListener('pointerdown', function (e) {
    if (!e.target.classList || !e.target.classList.contains('dr-grip')) return;
    e.preventDefault();
    var dr = $('drawer'), move = function (ev) { dr.style.width = Math.max(320, Math.min(window.innerWidth - 40, window.innerWidth - ev.clientX)) + 'px'; placeGrip(); };
    var up = function () { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.body.classList.remove('dragging'); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.body.classList.add('dragging');
  });
  function closeDrawer() {
    $('drawer').hidden = true; $('drawerBg').hidden = true; $('drawer').innerHTML = ''; $('drawer').classList.remove('wide', 'side');
    $('drawer').style.width = '';   // v28: the width is not remembered
    // v19: the highlights on the year's task page go away with the form.
    var had = state.focusTask != null; state.focusTask = null;
    if (had && state.view === 'rundeoppg' && state.d) { state.keepScroll = true; render(); }
  }
  function val(form, name) { var el = form.querySelector('[name="' + name + '"]'); return el ? (el.type === 'checkbox' ? (el.checked ? 'ja' : 'nei') : el.classList.contains('money') ? rawMoney(el.value) : el.classList.contains('tm') ? normTime(el.value) : el.classList.contains('dt') ? normDate(el.value) : el.value.trim()) : undefined; }
  // ---- v28: times are typed as text in 24-hour format (the browser's clock box followed the computer's language) ----
  // "815", "8.15", "8:15", "0815" and "8" all become 08:15 / 08:00. Anything else is left as typed (and marked).
  function normTime(v) {
    var t = String(v == null ? '' : v).trim(); if (!t) return '';
    var m = t.match(/^(\d{1,2})(?:[:.,\s]?(\d{2}))?$/) || t.match(/^(\d{1,2})[:.,](\d)$/);
    if (!m && /^\d{3}$/.test(t)) m = [t, t.slice(0, 1), t.slice(1)];
    if (!m) return t;
    var h = Number(m[1]), mi = m[2] == null ? 0 : Number(m[2].length === 1 ? m[2] + '0' : m[2]);
    return h < 24 && mi < 60 ? String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') : t;
  }
  function timeInput(name, value, attrs) {
    return '<input type="text" class="tm" inputmode="numeric" maxlength="5" placeholder="tt:mm" autocomplete="off"' + (name ? ' name="' + name + '"' : '') + (attrs || '') + ' value="' + esc(normTime(value)) + '">';
  }
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.classList || !el.classList.contains('tm')) return;
    var n = normTime(el.value), ok = !n || /^\d\d:\d\d$/.test(n);
    el.classList.toggle('bad', !ok);
    if (!ok) { toast('Skriv klokkeslettet som tt:mm, for eksempel 08:15'); return; }
    if (n !== el.value) { el.value = n; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }, true);
  // ---- v29: dates typed as dd.mm.åååå (the browser's date box followed the computer's language: mm/dd/yyyy) ----
  // "18.11.2026", "18/11/2026", "18-11-26", "18.11" (this year) and "18112026" all become 2026-11-18. Stored as before (åååå-mm-dd).
  function normDate(v) {
    var t = String(v == null ? '' : v).trim(); if (!t || /^[_.\s]*$/.test(t)) return '';   // v30: an empty mask is blank
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    if (t.indexOf('_') >= 0) t = t.split('.').map(function (x) { return x.replace(/_/g, ''); }).join('.').replace(/\.+$/, '');   // v30: "5_.11.2026" → 5.11.2026
    var m = t.match(/^(\d{1,2})[.\/\-\s](\d{1,2})(?:[.\/\-\s](\d{2}|\d{4}))?\.?$/) || t.match(/^(\d{2})(\d{2})(\d{4}|\d{2})?$/);   // v30: also 0511 / 051126
    if (!m) return t;
    var d = Number(m[1]), mo = Number(m[2]), y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : Number(today().slice(0, 4));
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (mo < 1 || mo > 12 || dt.getUTCDate() !== d) return t;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  function okDate(v) { return !v || /^\d{4}-\d{2}-\d{2}$/.test(v); }
  function dmy(iso) { var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[3] + '.' + m[2] + '.' + m[1] : String(iso || ''); }
  function dateInput(name, value, attrs) {
    return '<input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off"' + (name ? ' name="' + name + '"' : '') + (attrs || '') + ' value="' + esc(dmy(value)) + '">';
  }
  // ---- v30: the date box as a fixed mask "__.__.____" ----
  // - Clicking into an empty box fills in today's date, all selected: type over it, or delete it to leave the box blank.
  //   (Not when a form opens and puts the cursor there by itself.)
  // - Clicking into a box selects the whole date. Double-click the day, month or year to select only that part;
  //   typing then changes only that part (e.g. 12 + Enter changes the day, month and year stay).
  // - The dots stay where they are; digits fill the blanks. Phones whose keyboard doesn't report keys get the
  //   same result after each input (the digits are put into the mask).
  var DT_POS = [0, 1, 3, 4, 6, 7, 8, 9], DT_NOFILL = false;
  function dtDigits(v) { var d = String(v || '').replace(/[^0-9_]/g, '').split(''); while (d.length < 8) d.push('_'); return d.slice(0, 8); }
  function dtText(d) { return d.every(function (x) { return x === '_'; }) ? '' : d.slice(0, 2).join('') + '.' + d.slice(2, 4).join('') + '.' + d.slice(4).join(''); }
  function dtCharToDigit(c) { var i = 0; while (i < 8 && DT_POS[i] < c) i++; return i; }
  function dtSeg(c) { return c <= 2 ? [0, 2] : c <= 5 ? [2, 4] : [4, 8]; }   // digit ranges: day, month, year
  function dtShow(el, d, cur) { NATIVE_VALUE.set.call(el, dtText(d) || (cur > 0 ? '__.__.____' : '')); var c = cur >= 8 ? 10 : DT_POS[cur]; try { el.setSelectionRange(c, c); } catch (e) {} }
  var DT_PTR = null;   // the box last pressed with the mouse / a finger (Tab through a form doesn't fill in dates)
  document.addEventListener('pointerdown', function (e) { DT_PTR = e.target; }, true);
  document.addEventListener('focusin', function (e) {
    var el = e.target; if (!el.classList || !el.classList.contains('dt')) return;
    if (!NATIVE_VALUE.get.call(el) && !DT_NOFILL && (DT_PTR === el || el._dtPrefill)) NATIVE_VALUE.set.call(el, dmy(today()));
    el._dtFresh = true;
    setTimeout(function () { if (document.activeElement === el) try { el.setSelectionRange(0, NATIVE_VALUE.get.call(el).length); } catch (x) {} }, 0);
  });
  document.addEventListener('click', function (e) {
    var el = e.target; if (!el.classList || !el.classList.contains('dt')) return;
    if (e.detail === 1) el._dtCaret = el.selectionStart;   // the second click of a double-click selects a word; keep the first
    if (el._dtFresh) { el._dtFresh = false; try { el.setSelectionRange(0, NATIVE_VALUE.get.call(el).length); } catch (x) {} }
  });
  document.addEventListener('dblclick', function (e) {
    var el = e.target; if (!el.classList || !el.classList.contains('dt') || !NATIVE_VALUE.get.call(el)) return;
    var sg = dtSeg(el._dtCaret == null ? el.selectionStart : el._dtCaret);
    try { el.setSelectionRange(DT_POS[sg[0]], DT_POS[sg[1] - 1] + 1); } catch (x) {}
  });
  document.addEventListener('keydown', function (e) {
    var el = e.target; if (!el.classList || !el.classList.contains('dt') || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key, a = el.selectionStart, b = el.selectionEnd, d = dtDigits(NATIVE_VALUE.get.call(el));
    if (/^[0-9]$/.test(k)) {
      e.preventDefault();
      var i = dtCharToDigit(a);
      if (b > a) { for (var j = dtCharToDigit(a); j < dtCharToDigit(b); j++) d[j] = '_'; }   // the selection is cleared first
      if (i >= 8) return;
      d[i] = k; dtShow(el, d, i + 1); el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (k === 'Backspace' || k === 'Delete') {
      e.preventDefault();
      if (b > a) { for (var j2 = dtCharToDigit(a); j2 < dtCharToDigit(b); j2++) d[j2] = '_'; dtShow(el, d, dtCharToDigit(a)); }
      else if (k === 'Backspace') { var i2 = dtCharToDigit(a) - 1; if (i2 < 0) return; d[i2] = '_'; dtShow(el, d, i2); }
      else { var i3 = dtCharToDigit(a); if (i3 >= 8) return; d[i3] = '_'; dtShow(el, d, i3); }
      if (!dtText(d)) NATIVE_VALUE.set.call(el, '');   // everything deleted = blank
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (k.length === 1) e.preventDefault();   // letters and other signs are not typed
  });
  document.addEventListener('input', function (e) {   // phones (and paste): put the digits into the mask
    var el = e.target; if (!el.classList || !el.classList.contains('dt') || e.isTrusted === false) return;
    var raw = NATIVE_VALUE.get.call(el); if (/^(\d\d|__|\d_)\.(\d\d|__|\d_|_\d)\.[0-9_]{4}$/.test(raw) || !raw) return;
    var iso = normDate(raw); if (okDate(iso) && iso) { NATIVE_VALUE.set.call(el, dmy(iso)); return; }
    var d = String(raw).replace(/\D/g, '').slice(0, 8).split(''), n = d.length; while (d.length < 8) d.push('_');
    dtShow(el, d, n);
  }, true);
  document.addEventListener('focusout', function (e) {
    var el = e.target; if (!el.classList || !el.classList.contains('dt')) return;
    if (/^[_.]*$/.test(NATIVE_VALUE.get.call(el))) NATIVE_VALUE.set.call(el, '');
  });
  // v30: every date box in the app is a .dt text box. wrapDates gives each one a .value that reads åååå-mm-dd
  // (or the text as typed when it isn't a date) and shows a date set from code as dd.mm.åååå, so the rest of
  // the code works with dates exactly as before. Called after drawing the page and opening a form, and by an
  // observer for boxes added in other ways.
  var NATIVE_VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  function wrapDates(root) {
    (root || document).querySelectorAll('input.dt').forEach(function (el) {
      if (el._dt) return; el._dt = true;
      var shown = NATIVE_VALUE.get.call(el); if (/^\d{4}-\d{2}-\d{2}$/.test(shown)) NATIVE_VALUE.set.call(el, dmy(shown));
      Object.defineProperty(el, 'value', { configurable: true,
        get: function () { return normDate(NATIVE_VALUE.get.call(el)); },
        set: function (v) { NATIVE_VALUE.set.call(el, /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? dmy(v) : String(v == null ? '' : v)); } });
    });
  }
  if (window.MutationObserver) new MutationObserver(function () { wrapDates(document); }).observe(document.documentElement, { childList: true, subtree: true });
  // v30: a form with a date that isn't a date is not saved (the box is marked).
  function badDates(root) {
    var bad = [].filter.call((root || document).querySelectorAll('input.dt'), function (el) { return !okDate(normDate(NATIVE_VALUE.get.call(el))); });
    bad.forEach(function (el) { el.classList.add('bad'); });
    if (bad.length) toast('Skriv datoen som dd.mm.åååå, for eksempel 18.11.2026');
    return bad.length > 0;
  }
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.classList || !el.classList.contains('dt')) return;
    var raw = NATIVE_VALUE.get.call(el), n = normDate(raw), ok = okDate(n);
    el.classList.toggle('bad', !ok);
    if (!ok) { toast('Skriv datoen som dd.mm.åååå, for eksempel 18.11.2026'); return; }
    if (n && dmy(n) !== raw) NATIVE_VALUE.set.call(el, dmy(n));
  }, true);
  function field(label, name, value, type, opts) {
    type = type || 'text';
    var input;
    if (type === 'select') input = '<select name="' + name + '">' + opts + '</select>';
    else if (type === 'textarea') input = '<textarea name="' + name + '">' + esc(value) + '</textarea>';
    else if (type === 'money') input = moneyInput(name, value);
    else if (type === 'time') input = timeInput(name, value);   // v28: a text box in 24-hour time
    else if (type === 'ddate' || type === 'date') input = dateInput(name, value);  // v29: a text box for dd.mm.åååå; v30: every date box
    else input = '<input type="' + type + '" name="' + name + '" value="' + esc(value) + '">';
    return '<label class="f">' + label + input + '</label>';
  }
  function actions(extra) { return '<div class="actions"><span>' + (extra || '') + '</span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Lagre</button></span></div>'; }

  // Kull = the year a project was admitted: 2013 up to four years from now; a new project starts on this year.
  function kullOptions(cur) {
    var y = Number(today().slice(0, 4)), out = '', pick = cur || String(y);
    for (var k = y + 4; k >= 2013; k--) out += option(String(k), pick, String(k));
    if (cur && !/^\d{4}$/.test(cur)) out = option(cur, pick, cur) + out;   // an older text value stays choosable
    return out;
  }

  // Task editor. v16: Tittel, Gjelder (general / one project / a group with projects you can leave out),
  // Frist (with a weekend warning), Status, what it waits for and what it opens; the rest under "Mer".
  // Oppgaver.gruppe = 'aktive' | 'p1' | 'p2' | 'sokere'; utenom = IDs left out; avkrysset = JSON {id: date} (done per project);
  // relatert_til = the task it was made from with "+ Relatert oppgave".
  // v21: three more kinds. 'personer' = the names in Oppgaver.personer (ticks in avkrysset, by name);
  // 'panel' / 'talere' = the year's panel candidates / speakers (Runder.panel). For those two the ticks are read
  // from the list: teller 'sendt' = e-mail sent, 'ja' = said yes. trenger = how many are needed (empty = all).
  var TASK_GROUPS = { aktive: 'Alle aktive prosjekter', p1: '1. år', p2: '2. år', sokere: 'Søkerne', personer: 'Flere personer', panel: 'Panelkandidater', talere: 'Foredragsholdere' };
  var PROJECT_GROUPS = { aktive: 1, p1: 1, p2: 1, sokere: 1 }, PANEL_GROUPS = { panel: 1, talere: 1 };
  function taskGroupAll(g, aar, t) {
    var d = state.d;
    if (g === 'personer') return whoList(t && t.personer).map(function (n) { return { id: n, kortnavn: shortPerson(n) }; });
    if (PANEL_GROUPS[g]) { var r = t && runOf(t); return r ? panelOf(r).filter(function (p) { return (p.rolle === 'taler') === (g === 'talere'); }).map(function (p) { return { id: p.id, kortnavn: shortPerson(p.navn), p: p }; }) : []; }
    if (g === 'sokere') return d.Søkere.filter(function (a) { return a.soknadsaar === (aar || today().slice(0, 4)) && (a.status === 'Aktiv' || !a.status); });
    if (g === 'valgte') return ids(t && t.personer).map(function (id) { var x = byId('Søkere', id) || byId('Prosjekter', id); return x ? { id: id, kortnavn: x.kortnavn || id, s: x } : null; }).filter(Boolean);   // v46
    if (!TASK_GROUPS[g]) return [];
    return d.Prosjekter.filter(function (p) { return g === 'p1' ? p.fase === '1. år' : g === 'p2' ? p.fase === '2. år' : ACTIVE.indexOf(p.fase) >= 0; });
  }
  function taskMembers(t) { var out = ids(t.utenom); return taskGroupAll(t.gruppe, t.aar, t).filter(function (x) { return out.indexOf(x.id) < 0; }); }
  function taskTicks(t) {
    if (PANEL_GROUPS[t.gruppe]) { var o = {}; taskGroupAll(t.gruppe, t.aar, t).forEach(function (m) { if (t.teller === 'ja' ? m.p.svar === 'Ja' : !!m.p.sendt) o[m.id] = 1; }); return o; }
    var x = jsonOf(t.avkrysset, {}); return x && typeof x === 'object' ? x : {};
  }
  function taskNeed(t, mem) { var n = Number(t.trenger) || 0; return n > 0 ? n : (mem || taskMembers(t)).length; }
  function groupReached(t) { var mem = taskMembers(t), tk = taskTicks(t), need = taskNeed(t, mem); return need > 0 && mem.filter(function (x) { return tk[x.id]; }).length >= need; }
  // v21: the line under a group task: x/y, a progress bar and a button per member (like the deadlines under Frister).
  // For panel candidates who haven't had the e-mail yet there is also a ✉ that writes to them and notes it as sent.
  function groupLine(t) {
    var mem = taskMembers(t), tk = taskTicks(t), n = mem.filter(function (x) { return tk[x.id]; }).length, need = taskNeed(t, mem);
    var what = PANEL_GROUPS[t.gruppe] ? (t.teller === 'ja' ? 'har sagt ja' : 'har fått e-post') : 'ferdig';
    if (!mem.length) return '<div class="gt"><span class="why">' + (PANEL_GROUPS[t.gruppe] ? 'Ingen på listen ennå' : 'Ingen valgt ennå') + '</span></div>' + koblingText(t);
    return '<div class="gt"><span class="gt-n">' + n + ' av ' + need + ' ' + what + '</span><span class="pbar gt-bar"><i data-w="' + (need ? Math.min(100, Math.round(n * 100 / need)) : 0) + '"></i></span></div>' +
      '<div class="gt-b">' + mem.map(function (x) {
        var on = !!tk[x.id], no = x.p && x.p.svar === 'Nei';
        return '<span class="gt-m"><button type="button" class="gt-btn' + (no ? ' no' : '') + '" data-gtick="' + esc(t.id + '|' + x.id) + '" aria-pressed="' + on + '"' + (no ? ' title="Har sagt nei"' : '') + '>' + (on ? '✓ ' : '') + esc(x.kortnavn) + '</button>' +
          (t.gruppe === 'valgte' && !on ? wfMailBtn(t, x.s) : '') +   // v46
          (x.p && t.teller !== 'ja' && !on && x.p.epost ? '<button type="button" class="gt-mail" data-gmail="' + esc(t.id + '|' + x.id) + '" aria-label="Skriv e-post til ' + esc(x.p.navn) + '" title="Skriv e-post (merkes som sendt)">✉</button>' : '') + '</span>';
      }).join('') + '</div>' + koblingText(t);
  }
  // A click on a member's button: tick / untick. For panel lists it notes "e-post sendt" or "Ja" in the list.
  // When enough are ticked, the task is done (with the animation).
  function groupTick(tid, mid, mail, quiet) {
    var t = byId('Oppgaver', tid); if (!t) return;
    state.keepScroll = true;
    if (PANEL_GROUPS[t.gruppe]) {
      var r = runOf(t), list = panelOf(r), p = list.find(function (x) { return x.id === mid; }); if (!p) return;
      // Taking a tick off changes the list (the date sent, or the Ja), so it asks first.
      if (!mail && (t.teller === 'ja' ? p.svar === 'Ja' : p.sendt) && !window.confirm(t.teller === 'ja' ? 'Fjerne «Ja» for ' + p.navn + '? Svaret blir «Venter» igjen.' : 'Fjerne «e-post sendt» (' + fmtDate(p.sendt) + ') for ' + p.navn + '?')) return;
      if (mail) { window.location.href = mailto(p.epost, runName(r), '', ''); p.sendt = today(); p.sist = today(); p.svar = p.svar || 'Venter'; }
      else if (t.teller === 'ja') { p.svar = p.svar === 'Ja' ? (p.sendt ? 'Venter' : '') : 'Ja'; p.sist = today(); }
      else if (p.sendt) { p.sendt = ''; if (p.svar === 'Venter') p.svar = ''; }
      else { p.sendt = today(); p.sist = today(); p.svar = p.svar || 'Venter'; }
      savePanel(r, list, mail ? 'Merket som sendt' : 'Lagret');
      return;
    }
    var tk = taskTicks(t), on = !tk[mid]; if (tk[mid]) delete tk[mid]; else tk[mid] = today();
    t.avkrysset = Object.keys(tk).length ? JSON.stringify(tk) : '';
    var row = { id: tid, avkrysset: t.avkrysset }, fin = groupReached(t);
    if (fin) row.status = 'Ferdig';
    // v27 (d): a group task linked to a deadline ticks the deadline too (and the milepæler linked to it).
    var k = t.kobling ? t.kobling.split('|') : null, lr = k && byId('Runder', k[0]);
    var before = lr ? linkSnap(mid, lr, 'frist', k[1]) : [], sync = k ? syncDeadlineFromGroup(t, mid, on) : { msg: [] };
    Promise.all([save('Oppgaver', [row]), sync.json ? save('Runder', [{ id: sync.r.id, frist_status: sync.json }]) : null, fin ? celebrate(tid) : null]).then(function () {
      var msg = sync.msg.concat(lr ? linkDiff(before, linkSnap(mid, lr, 'frist', k[1]), on) : []);
      if (quiet) toast('Angret');
      else if (msg.length && !mail) toast(msg.join(' · '), function () { groupTick(tid, mid, '', true); });
      else toast(fin ? 'Alle er ferdige, så oppgaven er merket som ferdig' : 'Lagret');
      render();   // v28: unlocked and refund tasks come back with the save (no full reload)
    });
  }
  function editTask(id, preset) {
    var t = id ? byId('Oppgaver', id) : Object.assign({ status: 'Ikke startet', type: 'oppgave', liste: 'Backlog', aar: today().slice(0, 4) }, preset || {});
    if (!t) return;
    // v19: on a year's task page the form opens beside the list, and the list shows what this task
    // waits for (yellow) and what it unlocks (blue).
    if (state.view === 'rundeoppg' && state.focusTask !== (id || '')) { state.focusTask = id || ''; state.keepScroll = true; render(); }
    if (isAvk(t)) { editAvk(t, id); return; }
    var projects = state.d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert'; }).concat(state.d.Søkere.filter(function (s) { return s.status === 'Aktiv' || !s.status; }));
    var cl = t.sjekkliste ? JSON.parse(t.sjekkliste) : [];
    var step = progressOf(t);
    var tRun = t.runde_id && byId('Runder', t.runde_id), tSer = tRun && byId('Serier', tRun.serie_id);
    var groupNames = tSer ? fullTaskList(tSer).filter(function (x) { return x.g; }).map(function (x) { return x.name; }).filter(function (n, i, a) { return a.indexOf(n) === i; }) : [];
    if (t.delmaal && groupNames.indexOf(t.delmaal) < 0) groupNames.push(t.delmaal);
    var gj = t.gruppe ? 'grp' : t.prosjekt_id ? 'pro' : 'gen', grp = t.gruppe || 'aktive', out = ids(t.utenom), ticks = PANEL_GROUPS[t.gruppe] ? {} : taskTicks(t), teller = t.teller || 'sendt';
    var rel = t.relatert_til && byId('Oppgaver', t.relatert_til);
    var related = id ? state.d.Oppgaver.filter(function (x) { return x.id !== id && (x.relatert_til === id || (t.relatert_til && (x.id === t.relatert_til || x.relatert_til === t.relatert_til))); }) : [];
    var opens = id ? dependents(id).map(function (x) { return x.id; }) : [];
    var openCands = sortTasks(unlockCandidates(t, id));
    var gjSeg = '<span class="seg">' + [['gen', 'Generell'], ['pro', 'Ett prosjekt'], ['grp', 'En gruppe']].map(function (x) { return '<button type="button" data-gj="' + x[0] + '" aria-pressed="' + (gj === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</span>';
    var grpSeg = '<span class="seg wrap">' + Object.keys(TASK_GROUPS).filter(function (k) { return !PANEL_GROUPS[k] || t.runde_id; }).concat(t.gruppe === 'valgte' ? ['valgte'] : []).map(function (k) { return '<button type="button" data-grp="' + k + '" aria-pressed="' + (grp === k) + '">' + esc(TASK_GROUPS[k] || 'Valgte søkere') + '</button>'; }).join('') + '</span>';   // v46: + valgte
    var memberBox = function () {
      if (grp === 'personer') return peopleField('Personer', 'personer', t.personer) + '<p class="empty">Du krysser av for hver person med knappene på oppgaven.</p>';
      if (PANEL_GROUPS[grp]) {
        var pl = taskGroupAll(grp, t.aar, t);
        return '<div class="f"><span>Teller</span><span class="seg">' + [['sendt', 'Har fått e-post'], ['ja', 'Har sagt ja']].map(function (x) { return '<button type="button" data-teller="' + x[0] + '" aria-pressed="' + (teller === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</span></div>' +
          '<p class="empty">' + (pl.length ? 'Følger listen ' + (grp === 'talere' ? 'Foredragsholdere' : 'Panel') + ' på året: ' + esc(pl.map(function (x) { return x.kortnavn; }).join(', ')) + '.' : 'Listen ' + (grp === 'talere' ? 'Foredragsholdere' : 'Panel') + ' på året er tom. Navnene kommer på oppgaven når du legger dem inn der.') + '</p>';
      }
      var all = taskGroupAll(grp, t.aar, t);   // v46: 'valgte' reads the task's own list
      if (!all.length) return '<span class="empty">Ingen i denne gruppen nå.</span>';
      return '<details class="unl"' + (out.length || Object.keys(ticks).length ? ' open' : '') + '><summary class="group-h">Avansert: hvem og hvem som er ferdige</summary><div class="cl grp-list"><span class="group-h">Hvem den gjelder (fjern haken for å ta bort et prosjekt) · ferdig for</span>' + all.map(function (x) {
        return '<div class="grp-row"><label><input type="checkbox" data-gin="' + esc(x.id) + '"' + (out.indexOf(x.id) < 0 ? ' checked' : '') + '> ' + esc(x.kortnavn) + '</label><label class="dm-m"><input type="checkbox" data-gdone="' + esc(x.id) + '"' + (ticks[x.id] ? ' checked' : '') + '> ferdig</label></div>';
      }).join('') + '</div></details>';
    };
    openDrawer('<h2>' + (id ? 'Oppgave' : 'Ny oppgave') + '</h2>' +
      (id && slKey(t) ? '<div class="row wrap sl-drow">' + slBar(t) + slGoBtn(t) + '</div>' : '') +   // v41
      (state.view === 'rundeoppg' && id ? '<div class="lk-legend"><span><i class="lk-kb"></i>må gjøres først</span><span><i class="lk-ku"></i>låses opp av denne</span></div>' : '') +
      (rel ? '<p class="empty">Relatert til <button type="button" class="plink" data-task="' + esc(rel.id) + '">' + esc(rel.tittel) + '</button></p>' : '') +
      field('Tittel', 'tittel', t.tittel) +
      '<div class="f"><span>Gjelder</span>' + gjSeg + '</div>' +
      '<div id="gjPro"' + (gj === 'pro' ? '' : ' hidden') + '>' + field('Prosjekt', 'prosjekt_id', '', 'select', option('', t.prosjekt_id || '', '–') + projects.map(function (p) { return option(p.id, t.prosjekt_id || '', p.kortnavn); }).join('')) + '</div>' +
      '<div id="gjGrp"' + (gj === 'grp' ? '' : ' hidden') + '><div class="f"><span>Gruppe</span>' + grpSeg + '</div><div id="grpMembers">' + memberBox() + '</div>' +
        '<label class="f">Trenger (tom = alle)<input type="number" min="1" name="trenger" value="' + esc(t.trenger || '') + '"></label>' +
        '<label class="f" id="koblingF"' + (PROJECT_GROUPS[grp] && grp !== 'sokere' ? '' : ' hidden') + '>Kobles til frist (kryssene følger hverandre)<select name="kobling">' + koblingOptions(t) + '</select></label></div>' +
      '<div class="grid2"><label class="f">Frist<input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" name="frist" value="' + esc(t.frist || '') + '"><span id="fristWarn" class="dm-m"></span></label>' + field('Status', 'status', '', 'select', STATUSES.map(function (x) { return option(x, t.status, statusLabel(x)); }).join('')) + '</div>' +
      unlockFields(t, id) +
      (openCands.length ? '<details class="unl"' + (opens.length ? ' open' : '') + '><summary class="group-h">Åpner' + (opens.length ? ' (' + opens.length + ')' : '') + '</summary><p class="empty">Oppgaver som er låst til denne er ferdig.</p><div class="cl scrollcl">' +
        openCands.map(function (x) { return '<label><input type="checkbox" name="opn_' + esc(x.id) + '"' + (opens.indexOf(x.id) >= 0 ? ' checked' : '') + '> ' + esc(x.tittel) + '</label>'; }).join('') + '</div></details>' : '') +
      (related.length ? '<div class="cl"><span class="group-h">Relaterte oppgaver</span>' + related.map(function (x) { return '<button type="button" class="plink" data-task="' + esc(x.id) + '">' + esc(x.tittel) + '</button>' + (openTask(x) ? '' : ' <span class="chip c-done">ferdig</span>'); }).join('<br>') + '</div>' : '') +
      '<details class="unl"><summary class="group-h">Mer</summary><div class="grid2">' +
        field('Type', 'type', '', 'select', option('oppgave', t.type, 'Oppgave') + option('epost', t.type, 'E-post å svare på') + option('notater', t.type, 'Notater til neste gang')) +
        field('Liste', 'liste', '', 'select', option('', t.liste === 'Pågående' ? '' : t.liste || '', 'Ingen (følger frist)') + option('Backlog', t.liste || '', 'Uten dato')) +
        milepaelField(t.spor) +
        field('Fase', 'fase', '', 'select', options(['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'], t.fase || '', '–')) +
        peopleField('Venter på (hvem)', 'venter_paa', t.venter_paa) +
        field('Følg opp', 'oppfolging', t.oppfolging, 'date') +
        (groupNames.length ? field('Delmål', 'delmaal', '', 'select', option('', t.delmaal || '', 'Ingen') + groupNames.map(function (n) { return option(n, t.delmaal || '', n); }).join('')) : '') +
      '</div>' +
      (cl.length ? '<div class="cl"><span class="group-h">Sjekkliste</span>' + cl.map(function (c, i) { return '<label><input type="checkbox" name="cl' + i + '"' + (c.ferdig ? ' checked' : '') + '> ' + esc(c.tekst) + '</label>'; }).join('') + '</div>' : '') +
      field('Nye punkter i sjekklisten (ett per linje)', 'nycl', '', 'textarea') +
      field('Notat', 'notat', t.notat, 'textarea') +
      (t.opprinnelig_frist && t.opprinnelig_frist !== t.frist ? '<p class="empty">Opprinnelig frist: ' + esc(fmtDate(t.opprinnelig_frist)) + '</p>' : '') +
      (step ? '<p class="empty">Fra årsplanen: ' + esc(step.tittel) + '</p>' : '') + '</details>' +
      actions(id ? '<button type="button" class="btn danger" data-deltask="' + esc(id) + '">Slett</button> <button type="button" class="btn" data-reltask="' + esc(id) + '">+ Relatert oppgave</button>' +
        (openTask(t) && t.status !== 'Venter på' ? ' <button type="button" class="btn" data-waittask="' + esc(id) + '">Venter på svar</button>' : '') +
        (PROJECT_GROUPS[t.gruppe] ? ' <button type="button" class="btn ghost" data-splittask="' + esc(id) + '">Del opp per prosjekt</button>' : '') : ''),
      function (form) {
        var newCl = cl.map(function (c, i) { return { tekst: c.tekst, ferdig: !!form.querySelector('[name="cl' + i + '"]').checked }; });
        (val(form, 'nycl') || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (s) { newCl.push({ tekst: s, ferdig: false }); });
        var isProjGrp = gj === 'grp' && PROJECT_GROUPS[grp];
        var row = { tittel: val(form, 'tittel'), prosjekt_id: gj === 'pro' ? val(form, 'prosjekt_id') : '', gruppe: gj === 'grp' ? grp : '', utenom: isProjGrp || gj === 'grp' && grp === 'valgte' ? out.join(',') : '',
          avkrysset: gj === 'grp' && !PANEL_GROUPS[grp] && Object.keys(ticks).length ? JSON.stringify(ticks) : '',
          personer: gj === 'grp' && grp === 'personer' ? val(form, 'personer') : gj === 'grp' && grp === 'valgte' ? t.personer || '' : '',   // v46 trenger: gj === 'grp' ? val(form, 'trenger') : '', teller: gj === 'grp' && PANEL_GROUPS[grp] ? teller : '',
          kobling: isProjGrp && grp !== 'sokere' ? val(form, 'kobling') || '' : /\|panel$|\|ck\||\|honorar$|^wf:/.test(t.kobling || '') ? t.kobling : '',   // v46: also honorar (v45) and Automatikk tasks   // v27 (d); v36: keeps the "Panelet er klart" link; v41: and a checklist's
          type: val(form, 'type'), status: val(form, 'status'), liste: val(form, 'liste'), spor: val(form, 'spor'),
          frist: val(form, 'frist'), fase: val(form, 'fase'), venter_paa: val(form, 'venter_paa'), oppfolging: val(form, 'oppfolging'), notat: val(form, 'notat'),
          sjekkliste: newCl.length ? JSON.stringify(newCl) : '' };
        if (!row.tittel) { toast('Skriv en tittel'); return; }
        if (gj === 'pro' && !row.prosjekt_id) { toast('Velg prosjekt'); return; }
        if (gj === 'grp' && grp === 'personer' && !row.personer) { toast('Velg minst én person'); return; }
        if (row.spor === '__ny' && !val(form, 'spor_ny')) { toast('Skriv navnet på den nye milepælen'); return; }
        ensurePeople(namesOf(row.venter_paa, row.personer));   // v22: new names go into the register
        // A group task where every project is done is done.
        var autoDone = false;
        if (gj === 'grp' && openTask({ status: row.status }) && groupReached(Object.assign({}, t, row, { avkrysset: row.avkrysset }))) { row.status = 'Ferdig'; autoDone = true; }
        row.laases_opp_av = [].map.call(form.querySelectorAll('[name^="unl_"]:checked'), function (c) { return c.name.slice(4); }).join(',');
        row.frist_dager = val(form, 'frist_dager') || '';
        if (groupNames.length) row.delmaal = val(form, 'delmaal');
        if (id) row.id = id; else { row.aar = t.aar; row.opprinnelig_frist = row.frist; if (t.progress_id) row.progress_id = t.progress_id; if (t.relatert_til) row.relatert_til = t.relatert_til; if (t.runde_id) { row.runde_id = t.runde_id; if (!row.fase) row.fase = 'Felles'; } }
        var wantOpen = openCands.filter(function (x) { var c = form.querySelector('[name="opn_' + x.id + '"]'); return c && c.checked; }).map(function (x) { return x.id; });
        var opensChanged = wantOpen.join(',') !== opens.filter(function (x) { return openCands.some(function (c) { return c.id === x; }); }).join(',');
        var reload = opensChanged || row.laases_opp_av !== (t.laases_opp_av || '') || (id && row.status !== t.status && (dependents(id).length || isRefundTask(id)));
        var msProj = row.prosjekt_id && byId('Prosjekter', row.prosjekt_id);
        msFieldSave(form, row, { project: !!msProj, fase: row.fase || (msProj ? msProj.fase : ''), month: row.frist ? row.frist.slice(5, 7) : '' }).then(function () { return save('Oppgaver', [row]); }).then(function (saved) {
          var tid = id || (saved && saved[0] && saved[0].id);
          // "Åpner": add or remove this task in the other tasks' "Låses opp av".
          var upd = !tid ? [] : openCands.map(function (x) {
            var cur = ids(x.laases_opp_av), has = cur.indexOf(tid) >= 0, want = wantOpen.indexOf(x.id) >= 0;
            if (has === want) return null;
            return { id: x.id, laases_opp_av: (want ? cur.concat([tid]) : cur.filter(function (k) { return k !== tid; })).join(',') };
          }).filter(Boolean);
          var saved0 = tid && byId('Oppgaver', tid), linked = row.kobling && row.kobling !== (t.kobling || '') && saved0;
          return (upd.length ? save('Oppgaver', upd) : Promise.resolve()).then(function () { return linked ? linkCopy(saved0, row.kobling) : ''; }).then(function (lmsg) {
            closeDrawer(); toast(lmsg || (autoDone ? 'Alle er ferdige, så oppgaven er merket som ferdig' : 'Lagret')); render();   // v28: unlocked tasks come back with the save
          });
        });
      });
    var dr = $('drawer'), form = $('drawerForm');
    var sb = $('unlSearch');
    if (sb) sb.addEventListener('input', function () {
      var v = sb.value.trim().toLowerCase();
      $('unlList').querySelectorAll('label').forEach(function (l) { l.hidden = !!v && l.textContent.toLowerCase().indexOf(v) < 0; });
    });
    var warn = function () { var v = form.querySelector('[name="frist"]').value; $('fristWarn').textContent = isWeekend(v) ? '⚠ Lander på en ' + DL_DAYS[weekday(v) - 1] : ''; };
    form.querySelector('[name="frist"]').addEventListener('input', warn); warn();
    dr.querySelectorAll('[data-gj]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation(); gj = b.dataset.gj;
        dr.querySelectorAll('[data-gj]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        $('gjPro').hidden = gj !== 'pro'; $('gjGrp').hidden = gj !== 'grp';
      });
    });
    dr.querySelectorAll('[data-grp]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation(); grp = b.dataset.grp; out = [];
        dr.querySelectorAll('[data-grp]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        if ($('koblingF')) $('koblingF').hidden = !(PROJECT_GROUPS[grp] && grp !== 'sokere');
        $('grpMembers').innerHTML = memberBox(); initPeopleFields();
      });
    });
    $('grpMembers').addEventListener('click', function (e) {
      var b = e.target.closest('[data-teller]'); if (!b) return;
      e.stopPropagation(); teller = b.dataset.teller;
      $('grpMembers').querySelectorAll('[data-teller]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    });
    $('grpMembers').addEventListener('change', function (e) {
      var el = e.target;
      if (el.dataset.gin) { out = out.filter(function (x) { return x !== el.dataset.gin; }); if (!el.checked) out.push(el.dataset.gin); }
      if (el.dataset.gdone) { if (el.checked) ticks[el.dataset.gdone] = today(); else delete ticks[el.dataset.gdone]; }
    });
  }
  // v19: the form for an avklaring: the question, who to ask, the answer, earlier answers with "Bruk dette".
  // Saving an answer ticks it (Ferdig); clearing the answer opens it again.
  function editAvk(t, id) {
    var r = runOf(t), s = r && byId('Serier', r.serie_id);
    var groupNames = s ? fullTaskList(s).filter(function (x) { return x.g; }).map(function (x) { return x.name; }).filter(function (n, i, a) { return a.indexOf(n) === i; }) : [];
    if (t.delmaal && groupNames.indexOf(t.delmaal) < 0) groupNames.push(t.delmaal);
    var ear = avkEarlier(t), opens = id ? dependents(id) : [];
    openDrawer('<div class="short">Avklaring' + (r ? ' · ' + esc(runName(r)) : '') + '</div><h2>' + (id ? esc(t.tittel) : 'Ny avklaring') + '</h2>' +
      field('Spørsmål', 'tittel', t.tittel) +
      (t.auto_svar ? '<p class="empty">Besvares når du setter ' + (t.auto_svar === 'sted' ? 'sted' : 'dato (og klokkeslett)') + ' på året.</p>' + (t.svar ? '<div class="ans">' + esc(t.svar) + '</div>' : '') +
        (r ? '<div class="row wrap"><button type="button" class="btn small" data-act="editrun" data-id="' + esc(r.id) + '">Sett på året</button></div>' : '') :
        '<div class="grid2">' + peopleField('Spør (tom = meg selv)', 'spoer', t.spoer, true) + field('Feltnavn i e-postmaler', 'felt', t.felt) + '</div>' +
        field('Svar' + (r ? ' for ' + esc(r.aar) : ''), 'svar', t.svar, 'textarea')) +
      (ear.length ? '<div class="f"><span class="group-h">Tidligere svar</span>' + ear.map(function (e, i) {
        return '<div class="prev' + (i === 0 ? ' first' : '') + '"><span class="y">' + esc(e.aar) + '</span><span class="v">' + esc(e.svar) + '</span>' + (t.auto_svar ? '' : '<button type="button" class="btn small" data-avkuse="' + i + '">Bruk dette</button>') + '</div>';
      }).join('') + '</div>' : '') +
      (groupNames.length ? field('Delmål', 'delmaal', '', 'select', option('', t.delmaal || '', 'Ingen') + groupNames.map(function (n) { return option(n, t.delmaal || '', n); }).join('')) : '') +
      (opens.length ? '<p class="empty"><span class="why">Låser opp: ' + esc(opens.map(function (x) { return x.tittel; }).join(', ')) + '</span></p>' : '') +
      actions(id ? '<button type="button" class="btn danger" data-deltask="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var row = { tittel: val(form, 'tittel'), type: 'avklaring' };
        if (!row.tittel) { toast('Skriv spørsmålet'); return; }
        if (!t.auto_svar) {
          row.spoer = val(form, 'spoer'); ensurePeople(namesOf(row.spoer));   // v22
          row.felt = (val(form, 'felt') || '').replace(/[{}\s]/g, ''); row.svar = val(form, 'svar');   // v34: this was inside the comment above, so Svar and Feltnavn weren't saved
          row.status = row.svar ? 'Ferdig' : 'Ikke startet';
        }
        if (groupNames.length) row.delmaal = val(form, 'delmaal');
        if (id) row.id = id; else { row.runde_id = t.runde_id || ''; row.aar = t.aar; row.fase = 'Felles'; row.liste = ''; if (!row.status) row.status = 'Ikke startet'; }
        var reload = id && row.status && row.status !== t.status && dependents(id).length;
        save('Oppgaver', [row]).then(function () {
          closeDrawer(); toast(row.svar && row.svar !== t.svar ? 'Svaret er lagret' : 'Lagret');
          return id && row.status === 'Ferdig' && t.status !== 'Ferdig' ? celebrate(id) : null;   // v21
        }).then(function () { render(); });   // v28
      });
    $('drawer').querySelectorAll('[data-avkuse]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); var box = document.querySelector('#drawerForm [name="svar"]'); if (box) { box.value = ear[Number(b.dataset.avkuse)].svar; box.focus(); } });
    });
  }
  // "Venter på svar": who you wait for, and a reminder after some days. The task leaves the to-do lists
  // and shows in "Venter på svar" until then; after that it comes back in Haster.
  function waitTask(id) {
    var t = byId('Oppgaver', id);
    openDrawer('<h2>Venter på svar</h2><p class="empty">' + esc(t.tittel) + '</p>' +
      '<div class="grid2">' + peopleField('Fra hvem', 'venter_paa', t.venter_paa) + field('Minn meg på etter (dager)', 'dager', '5', 'number') + '</div>' + actions(),
      function (form) {
        var n = Number(val(form, 'dager')) || 5;
        ensurePeople(namesOf(val(form, 'venter_paa')));   // v22
        save('Oppgaver', [{ id: id, status: 'Venter på', venter_paa: val(form, 'venter_paa'), oppfolging: addDays(today(), n) }]).then(function () { closeDrawer(); toast('Flyttet til «Venter på svar». Du blir minnet på det ' + fmtDateW(addDays(today(), n)) + '.'); render(); });
      });
  }
  // "Fikk svar": back on the list, or done.
  function gotAnswer(id) {
    var t = byId('Oppgaver', id);
    openDrawer('<h2>Fikk svar</h2><p class="empty">' + esc(t.tittel) + (t.venter_paa ? ' · fra ' + esc(whoList(t.venter_paa).map(shortPerson).join(', ')) : '') + '</p>' +
      '<div class="row wrap"><button type="button" class="btn" data-ans="back">Tilbake på listen</button><button type="button" class="btn primary" data-ans="done">Ferdig</button><button type="button" class="btn ghost" data-close>Avbryt</button></div>', function () {});
    $('drawer').querySelectorAll('[data-ans]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var row = b.dataset.ans === 'done' ? { id: id, status: 'Ferdig', oppfolging: '' } : { id: id, status: 'Ikke startet', oppfolging: '' };
        closeDrawer();
        save('Oppgaver', [row]).then(function () { toast(row.status === 'Ferdig' ? 'Ferdig' : 'Tilbake på listen'); render(); });   // v28
      });
    });
  }
  // A group task becomes one task per project that is not done yet; the group task is removed.
  function splitTask(id) {
    var t = byId('Oppgaver', id), ticks = taskTicks(t), rest = taskMembers(t).filter(function (x) { return !ticks[x.id]; });
    if (!rest.length) { toast('Alle er ferdige'); return; }
    if (!window.confirm('Lage ' + rest.length + ' oppgaver, én per prosjekt som ikke er ferdig, og fjerne gruppeoppgaven?')) return;
    var keep = ['tittel', 'type', 'fase', 'spor', 'frist', 'opprinnelig_frist', 'runde_id', 'delmaal', 'aar', 'notat', 'liste', 'relatert_til', 'laases_opp_av'];
    var rows = rest.map(function (x) { var r = { prosjekt_id: x.id, status: openTask(t) ? t.status : 'Ikke startet' }; keep.forEach(function (k) { if (t[k]) r[k] = t[k]; }); return r; });
    closeDrawer();
    save('Oppgaver', rows).then(function () { return save('Oppgaver', [], [id]); }).then(function () { toast(rows.length + ' oppgaver laget'); load(true); });
  }
  function relatedTask(id) {
    var t = byId('Oppgaver', id), pre = { relatert_til: id, status: 'Ikke startet', type: t.type || 'oppgave', liste: '' };
    ['prosjekt_id', 'gruppe', 'utenom', 'runde_id', 'delmaal', 'fase', 'spor', 'aar'].forEach(function (k) { if (t[k]) pre[k] = t[k]; });
    closeDrawer(); editTask(null, pre);
  }

  // v24: the "Milepæl" field (column spor, was "Gjelder"): which Prosjekt milepæl a task or project step leads to.
  // A drop-down of the Prosjekt milepæler (by phase); "Ny milepæl …" makes a new one on save. Values that are
  // not a milepæl (older names, the categories on general steps) are kept and can still be picked.
  function msKeyOf(v) { return v ? msAll().find(function (m) { return m.nivaa === 'prosjekt' && !m.kilde && msKey(m) === v; }) || null : null; }
  function msNameFor(v) { var m = msKeyOf(v); return m ? m.navn : v; }
  function milepaelField(value) {
    value = value || '';
    var ms = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && !m.kilde; });
    var other = [], add = function (v) { if (v && !msKeyOf(v) && other.indexOf(v) < 0) other.push(v); };
    add(value); state.d.Progress.forEach(function (s) { add(s.spor); });
    var labels = []; ms.forEach(function (m) { var l = msPhaseText(m) || '–'; if (labels.indexOf(l) < 0) labels.push(l); });
    var groups = labels.map(function (lb) {
      var l = ms.filter(function (m) { return (msPhaseText(m) || '–') === lb; });
      return '<optgroup label="' + esc(lb) + '">' + l.map(function (m) { return option(msKey(m), value, m.navn); }).join('') + '</optgroup>';
    }).join('');
    return '<label class="f">Milepæl<select name="spor" data-msf>' + option('', value, 'Ingen') + groups +
      (other.length ? '<optgroup label="Annet (ikke en milepæl)">' + other.map(function (v) { return option(v, value, v); }).join('') + '</optgroup>' : '') +
      option('__ny', value, 'Ny milepæl …') + '</select></label>' +
      '<label class="f" data-msnew hidden>Navn på ny milepæl<input type="text" name="spor_ny" autocomplete="off"></label>';
  }
  function initMsField(form) {
    var sel = form.querySelector('select[data-msf]'), box = form.querySelector('[data-msnew]');
    if (!sel || !box) return;
    sel.addEventListener('change', function () { box.hidden = sel.value !== '__ny'; if (!box.hidden) box.querySelector('input').focus(); });
  }
  // On save: "Ny milepæl …" uses a milepæl with that name if there is one, else makes a Prosjekt milepæl
  // (for a project task or a per-project step in 1. år / 2. år / Avslutning; otherwise the name is just kept).
  function msFieldSave(form, row, ctx) {
    if (row.spor !== '__ny') return Promise.resolve();
    var name = val(form, 'spor_ny') || '';
    var have = msKeyOf(name) || msAll().find(function (m) { return m.nivaa === 'prosjekt' && !m.kilde && m.navn === name; });
    row.spor = have ? msKey(have) : name;
    if (have || !name || !ctx.project || !(ctx.fase in PHASE_OFFSET || ctx.fase === 'Søknad')) return Promise.resolve();
    var maxR = (state.d.Milepaeler || []).reduce(function (n, x) { return Math.max(n, Number(x.rekkefolge) || 0); }, 0);
    return save('Milepaeler', [{ navn: name, nivaa: 'prosjekt', fase: ctx.fase, maaned: String(Number(ctx.month) || Number(today().slice(5, 7))), dag: '', gjelder: name,
      steg: '', serie_id: '', kilde: '', kilde_ref: '', auto: 'ja', aktiv: 'ja', rekkefolge: String(maxR + 10), merknader: '' }]).then(function () { toast('Ny milepæl: ' + name); });
  }

  // v25.1: put back (lost by mistake in v24): editProject, endFrom, changePhase, editApplicant, fillFromRegister, admit.
  // Project editor (new or existing).
  function editProject(id) {
    var y0 = today().slice(0, 4);
    var p = id ? byId('Prosjekter', id) : { fase: '1. år', forsinket: 'nei', kull: y0, startdato: y0 + '-01-01', sluttdato: endFrom(y0 + '-01-01') };
    var contacts = state.d.Kontakter;
    openDrawer('<h2>' + (id ? 'Rediger prosjekt' : 'Nytt prosjekt') + '</h2>' +
      '<div class="grid2">' + field('Kortnavn', 'kortnavn', p.kortnavn) + field('Kull', 'kull', '', 'select', kullOptions(p.kull)) + '</div>' +
      field('Full tittel', 'tittel', p.tittel) +
      '<div class="grid2">' + field('Fakultet', 'fakultet', '', 'select', options(FACULTIES, p.fakultet || '', '–')) + field('Institutt/enhet', 'enhet', p.enhet) +
        '<label class="f">Prosjektleder<input type="text" name="leder" list="pkList" autocomplete="off" value="' + esc(p.leder || '') + '"></label>' + field('E-post', 'epost', p.epost) +
        field('Prosjektleders allergier eller dietter', 'leder_allergier', p.leder_allergier) +
        field('Startdato', 'startdato', p.startdato, 'date') + field('Planlagt slutt', 'sluttdato', p.sluttdato, 'date') +
        (id ? '' : field('Fase', 'fase', '', 'select', options(ACTIVE, p.fase))) +
      '</div>' +
      field('Andre samarbeidspartnere', 'partnere', p.partnere) +
      field('Mål / kort beskrivelse', 'maal', p.maal, 'textarea') +
      field('Merknader', 'merknader', p.merknader, 'textarea') + peopleDatalist() + actions(),
      function (form) {
        var row = {}; ['kortnavn', 'kull', 'tittel', 'fakultet', 'enhet', 'leder', 'epost', 'leder_allergier', 'startdato', 'sluttdato', 'partnere', 'maal', 'merknader'].forEach(function (k) { row[k] = val(form, k); });
        if (!row.kortnavn) { toast('Skriv et kortnavn'); return; }
        ensurePeople([{ navn: row.leder, epost: row.epost, allergier: row.leder_allergier, enhet: row.enhet }]);   // v22
        if (id) { row.id = id; save('Prosjekter', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); }); return; }
        // A new project: save it, then set its phase so the phase's tasks are made.
        var fase = val(form, 'fase');
        row.forsinket = 'nei';
        save('Prosjekter', [row]).then(function (saved) {
          closeDrawer();
          return run('api_setPhase', { id: saved[0].id, fase: fase, dato: row.startdato || today() }, 'Prosjektet er lagt til');
        }).then(function () { location.hash = '#prosjekter'; });
      });
    // v11: Kull → start date 1 January that year (new projects); start date → planned end 2 years later.
    // A date is only filled in when it is empty or still the value filled in automatically.
    var form = $('drawerForm'), get = function (n) { return form.querySelector('[name="' + n + '"]'); };
    fillFromRegister(get('leder'), { epost: get('epost'), allergier: get('leder_allergier') });   // v22
    var autoStart = id ? '' : get('startdato').value, autoEnd = get('sluttdato').value === endFrom(get('startdato').value) || !get('sluttdato').value ? get('sluttdato').value : null;
    get('kull').addEventListener('change', function () {
      if (id || !/^\d{4}$/.test(this.value)) return;
      if (!get('startdato').value || get('startdato').value === autoStart) { autoStart = get('startdato').value = this.value + '-01-01'; get('startdato').dispatchEvent(new Event('change', { bubbles: true })); }
    });
    get('startdato').addEventListener('change', function () {
      var e = get('sluttdato');
      if (autoEnd !== null && (e.value === autoEnd || !e.value) && this.value) autoEnd = e.value = endFrom(this.value);
    });
  }
  // Planned end = 2 years after the start, the day before (start 1 Jan 2026 → end 31 Dec 2027).
  function endFrom(start) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) return '';
    var p = start.split('-').map(Number), t = new Date(Date.UTC(p[0] + 2, p[1] - 1, p[2]) - 86400000);
    return t.toISOString().slice(0, 10);
  }

  // Phase change.
  function changePhase(id) {
    var p = byId('Prosjekter', id);
    var next = PHASES[Math.min(PHASES.indexOf(p.fase) + 1, PHASES.length - 1)];
    openDrawer('<h2>Endre fase: ' + esc(p.kortnavn) + '</h2><p class="empty">Nå: ' + esc(p.fase) + '. Oppgavene for den nye fasen lages med frister regnet fra datoen under. Velg «Arkivert» når prosjektet er helt ferdig.</p>' +
      field('Ny fase', 'fase', '', 'select', options(PHASES.slice(1), next)) +
      field('Fra dato', 'dato', next === '2. år' || next === 'Avslutning' ? (Number(today().slice(0, 4)) + (today().slice(5) > '06-30' ? 1 : 0)) + '-01-01' : today(), 'date') + actions(),
      function (form) { closeDrawer(); run('api_setPhase', { id: id, fase: val(form, 'fase'), dato: val(form, 'dato') }, 'Fasen er endret').then(function (r) { if (r && r.summary) openDrawer('<h2>Prosjektet er arkivert</h2><p class="empty">En oppsummering er lagret i SPARK-eksport/Arkiv.</p><p><a class="btn primary" href="' + esc(safeUrl(r.summary)) + '" target="_blank" rel="noopener noreferrer">Åpne oppsummeringen</a></p><div class="actions"><span></span><button type="button" class="btn ghost" data-close>Lukk</button></div>', function () { closeDrawer(); }); }); });
  }

  // Applicant editor.
  function editApplicant(id) {
    var s = id ? byId('Søkere', id) : { soknadsaar: today().slice(0, 4), steg: STEPS[0], status: 'Aktiv' };
    openDrawer('<h2>' + (id ? esc(s.kortnavn) : 'Ny søker') + '</h2>' +
      '<div class="grid2">' + field('Kortnavn', 'kortnavn', s.kortnavn) + field('Søknadsår', 'soknadsaar', s.soknadsaar) + '</div>' +
      field('Prosjekttittel', 'tittel', s.tittel) +
      '<div class="grid2">' + field('Fakultet', 'fakultet', '', 'select', options(FACULTIES, s.fakultet || '', '–')) + field('Institutt/enhet', 'enhet', s.enhet) +
        '<label class="f">Prosjektleder<input type="text" name="leder" list="pkList" autocomplete="off" value="' + esc(s.leder || '') + '"></label>' + field('E-post', 'epost', s.epost) +
        field('Steg', 'steg', '', 'select', options(STEPS, stepOf(s))) + field('Status', 'status', '', 'select', options(['Aktiv', 'Opptatt', 'Avslått', 'Trukket'], s.status || 'Aktiv')) +
        field('Startdato (når søkeren er tatt opp)', 'startdato', s.startdato || '', 'date') + '</div>' +   // v46
      field('Merknader', 'merknader', s.merknader, 'textarea') + peopleDatalist() + actions(),
      function (form) {
        var row = {}; ['kortnavn', 'soknadsaar', 'tittel', 'fakultet', 'enhet', 'leder', 'epost', 'steg', 'status', 'merknader', 'startdato'].forEach(function (k) { row[k] = val(form, k); });
        if (!row.kortnavn) { toast('Skriv et kortnavn'); return; }
        ensurePeople([{ navn: row.leder, epost: row.epost, enhet: row.enhet }]);   // v22
        if (id) row.id = id;
        save('Søkere', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });   // v28: new phase tasks come back with the save
      });
    var sf = $('drawerForm'); fillFromRegister(sf.querySelector('[name="leder"]'), { epost: sf.querySelector('[name="epost"]') });   // v22
  }
  // v22: picking a name from the register fills in empty fields (e-mail, allergies, organisation).
  function fillFromRegister(input, targets) {
    if (!input) return;
    input.addEventListener('change', function () {
      var c = contactOf(input.value); if (!c) return;
      if (targets.epost && !targets.epost.value) targets.epost.value = c.epost || '';
      if (targets.allergier && !targets.allergier.value) targets.allergier.value = c.allergier || '';
      if (targets.enhet && !targets.enhet.value) targets.enhet.value = c.enhet || '';
    });
  }

  // Admit an applicant.
  // v46: "Ta opp i programmet" moves the applicant to the last step with a start date. The daily run makes the project
  // on that date (a date today or earlier: at once). Until then it is not among the projects.
  function admit(id) {
    var s = byId('Søkere', id); if (!s) return;
    var lastStep = STEPS[STEPS.length - 1], already = stepOf(s) === lastStep;
    openDrawer('<h2>' + (already ? 'Startdato: ' : 'Ta opp i programmet: ') + esc(s.kortnavn) + '</h2><p class="empty">Søkeren flyttes til «' + esc(lastStep) + '» og blir et prosjekt i «1. år» på startdatoen, med samme notater og oppgaver. Oppgavene for 1. år får frister regnet fra startdatoen. Fram til da er den ikke med blant prosjektene.</p>' +
      field('Startdato', 'start', s.startdato || (Number(today().slice(0, 4)) + 1) + '-01-01', 'date') +
      '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">' + (already ? 'Lagre' : 'Ta opp i programmet') + '</button></span></div>',
      function (form) {
        var start = val(form, 'start'); if (!start) { toast('Velg en startdato'); return; }
        closeDrawer();
        var before = { steg: s.steg || STEPS[0], startdato: s.startdato || '' };
        s.steg = lastStep; s.startdato = start; sqPut('Søkere', { id: id, steg: lastStep, startdato: start });
        var u = already ? null : wfRun('opptak', [id]);
        state.keepScroll = true; render();
        if (start <= today()) { sqFlush().then(function () { return run('api_admit', { id: id, startdato: start }, s.kortnavn + ' er tatt opp'); }).then(function () { location.hash = '#prosjekt/' + id; }); return; }
        toast(already ? 'Startdatoen er ' + fmtDate(start) : s.kortnavn + ' er tatt opp, starter ' + fmtDate(start) + wfMsg(u), function () { sqUndo(id, before, u); });
      });
  }

  // Decline or withdraw an applicant.
  // v46: one click. Avslått at once (saved in the background), Angre in the message; Trukket is set under Åpne → Status.
  function decline(id) {
    var s = byId('Søkere', id); if (!s) return;
    var before = { status: s.status || 'Aktiv' };
    s.status = 'Avslått'; sqPut('Søkere', { id: id, status: 'Avslått' });
    var u = wfRun('avslag', [id]);
    state.keepScroll = true; render();
    toast(s.kortnavn + ' er avslått' + wfMsg(u), function () { sqUndo(id, before, u); });
  }
  function stepNext(id) {
    var s = byId('Søkere', id); if (!s) return;
    var i = STEPS.indexOf(stepOf(s)), to = STEPS[i + 1]; if (!to) return;
    var before = { steg: s.steg || STEPS[0] };
    s.steg = to; sqPut('Søkere', { id: id, steg: to });
    var u = wfRun('steg:' + to, [id]);
    state.keepScroll = true; render();
    toast(s.kortnavn + ' → ' + to + wfMsg(u), function () { sqUndo(id, before, u); });
  }

  // ---- v46: Søkere changes are shown at once and saved together ~1 s after the last click (like the deadline ticks).
  // sqQ = the changes not sent yet ({s: Søkere rows, t: Oppgaver rows, del: task ids}); sqLatest = every change on the
  // screen until all saves are done, put back after each save step so a click made meanwhile isn't undone on the screen.
  var sqQ = null, sqChain = Promise.resolve(), sqLatest = { s: {}, t: {}, gone: {}, n: 0 };
  function sqQueue() { var q = sqQ || (sqQ = { s: {}, t: {}, del: [] }); clearTimeout(q.timer); q.timer = setTimeout(sqFlush, 1000); return q; }
  function sqPut(tab, row) {
    var q = sqQueue(), k = tab === 'Søkere' ? 's' : 't';
    q[k][row.id] = Object.assign(q[k][row.id] || {}, row);
    sqLatest[k][row.id] = Object.assign(sqLatest[k][row.id] || {}, row);
    if (k === 't') delete sqLatest.gone[row.id];
  }
  function sqDel(id) {
    var q = sqQueue(); delete q.t[id]; delete sqLatest.t[id]; sqLatest.gone[id] = 1; q.del.push(id);
    var l = state.d.Oppgaver, i = l.findIndex(function (x) { return x.id === id; }); if (i >= 0) l.splice(i, 1);
  }
  function sqKeep() {
    Object.keys(sqLatest.s).forEach(function (id) { var x = byId('Søkere', id); if (x) Object.assign(x, sqLatest.s[id]); });
    Object.keys(sqLatest.t).forEach(function (id) { var x = byId('Oppgaver', id); if (x) Object.assign(x, sqLatest.t[id]); else state.d.Oppgaver.push(Object.assign({}, sqLatest.t[id])); });
    Object.keys(sqLatest.gone).forEach(function (id) { var l = state.d.Oppgaver, i = l.findIndex(function (x) { return x.id === id; }); if (i >= 0) l.splice(i, 1); });
  }
  function sqDone() { if (--sqLatest.n <= 0 && !sqQ) sqLatest = { s: {}, t: {}, gone: {}, n: 0 }; }
  function sqFlush() {
    var q = sqQ; if (!q) return sqChain;
    sqQ = null; clearTimeout(q.timer); sqLatest.n++;
    var vals = function (o) { return Object.keys(o).map(function (k) { return o[k]; }); };
    var put = function (tab, rows, del) { return api('api_save', { tab: tab, rows: rows, remove: del || [] }).then(function (res) { applySave(tab, res, del); sqKeep(); }); };
    sqChain = sqChain.then(function () {
      var srows = vals(q.s), trows = vals(q.t);
      return (srows.length ? put('Søkere', srows) : Promise.resolve())
        .then(function () { return trows.length || q.del.length ? put('Oppgaver', trows, q.del) : null; })
        .then(function () { sqDone(); state.keepScroll = true; render(); });
    }).catch(function (e) { sqDone(); fail(e); return load(true); });   // a failed save: fetch the sheet again, so the cards show what is really saved
    return sqChain;
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && sqQ) sqFlush(); });
  // Angre: the applicant's old values back, and the applicant out of the tasks this click made or added to.
  function sqUndo(sid, before, u) {
    var s = byId('Søkere', sid); if (s) { Object.assign(s, before); sqPut('Søkere', Object.assign({ id: sid }, before)); }
    (u ? u.touched : []).forEach(function (id) {
      var t = byId('Oppgaver', id); if (!t) return;
      if (t.gruppe === 'valgte') {
        var rest = ids(t.personer).filter(function (x) { return x !== sid; });
        if (rest.length) { t.personer = rest.join(','); sqPut('Oppgaver', { id: id, personer: t.personer }); } else sqDel(id);
      } else if (t.prosjekt_id === sid) sqDel(id);
    });
    state.keepScroll = true; render(); toast('Angret');
  }

  // ---- v46: Automatikk rules (tab Automatikk): when something happens to applicants, make a task.
  // Row: {id, omraade 'sokere', naar: 'steg:<step>' | 'opptak' | 'avslag' | 'start', aktiv, tittel, samlet ('ja' = one task
  // for everyone, the applicants as ticks; 'nei' = one per applicant), mal_id (Maler), mottakere ('leder' | 'alle'),
  // frist ('' | 'd' days | 'a' working days), frist_n, rekkefolge}. 'start' is run by the back end (the project is made there).
  // A task made by a rule has kobling 'wf:<rule id>'; a shared one has gruppe 'valgte' with the ids in personer.
  function wfRules(naar) {
    return (state.d.Automatikk || []).filter(function (r) { return r.omraade === 'sokere' && (!naar || r.naar === naar) && (naar ? r.aktiv !== 'nei' && String(r.tittel || '').trim() : true); })
      .sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); });
  }
  function wfDue(r, from) {
    var n = Number(r.frist_n) || 0;
    if (r.frist === 'd') return addDays(from, n);
    if (r.frist === 'a') { var d = from, left = n; while (left > 0) { d = addDays(d, 1); if (weekday(d) <= 5) left--; } return d; }
    return '';
  }
  function wfNewId() { return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function wfRun(naar, who) {
    var u = { touched: [], names: [] }, aar = today().slice(0, 4);
    wfRules(naar).forEach(function (r) {
      var frist = wfDue(r, today()), base = { tittel: String(r.tittel).trim(), kobling: 'wf:' + r.id, fase: 'Søknad', aar: aar, status: 'Ikke startet', type: 'oppgave', frist: frist, opprinnelig_frist: frist };
      if (r.samlet !== 'nei') {
        var t = state.d.Oppgaver.find(function (x) { return x.kobling === 'wf:' + r.id && x.gruppe === 'valgte' && openTask(x); });
        if (t) {
          var have = ids(t.personer), add = who.filter(function (x) { return have.indexOf(x) < 0; });
          if (!add.length) return;
          t.personer = have.concat(add).join(','); sqPut('Oppgaver', { id: t.id, personer: t.personer }); u.touched.push(t.id);
        } else {
          var row = Object.assign({ id: wfNewId(), gruppe: 'valgte', personer: who.join(',') }, base);
          state.d.Oppgaver.push(Object.assign({}, row)); sqPut('Oppgaver', row); u.touched.push(row.id);
        }
      } else who.forEach(function (sid) {
        var row1 = Object.assign({ id: wfNewId(), prosjekt_id: sid }, base);
        state.d.Oppgaver.push(Object.assign({}, row1)); sqPut('Oppgaver', row1); u.touched.push(row1.id);
      });
      u.names.push('«' + base.tittel + '»');
    });
    return u;
  }
  function wfMsg(u) { return u && u.names.length ? ' · oppgave: ' + u.names.join(', ') : ''; }
  function wfRuleOf(t) { var m = /^wf:(.+)$/.exec((t && t.kobling) || ''); return m ? byId('Automatikk', m[1]) : null; }
  // The e-mail for one applicant (or project) on a rule's task: the rule's template filled in, to the leader
  // (and the contact people when mottakere = 'alle' and it is a project).
  function wfMailHref(r, x) {
    if (!x || !x.epost) return '';
    var m = r && r.mal_id ? byId('Maler', r.mal_id) : null, proj = byId('Prosjekter', x.id);
    var v = { navn: x.leder || '', prosjekt: x.tittel || x.kortnavn || '', beskrivelse: x.maal || '', organisasjon: orgOf(x.leder), startdato: longDate(x.startdato || '') };
    return mailto(x.epost, m ? fillTpl(m.emne, v) : '', m ? fillTpl(m.tekst, v) : '', r && r.mottakere === 'alle' && proj ? projCc(proj) : '');
  }
  function wfMailBtn(t, x) { var h = wfMailHref(wfRuleOf(t), x); return h ? '<a class="gt-mail" href="' + esc(h) + '" title="Skriv e-post til ' + esc(x.leder || x.kortnavn || '') + '" aria-label="Skriv e-post til ' + esc(x.kortnavn || '') + '">✉</a>' : ''; }

  // Progress step editor.
  function editStep(id) {
    var s = id ? byId('Progress', id) : { type: 'prosjekt', timing: 'maaned', aktiv: 'ja', flyttes_ved_forsinkelse: 'ja', notater_etter: 'nei', fase: '1. år' };
    openDrawer('<h2>' + (id ? 'Steg i årsplanen' : 'Nytt steg') + '</h2>' +
      field('Tittel', 'tittel', s.tittel) +
      '<div class="grid2">' +
        field('Fase', 'fase', '', 'select', options(['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'], s.fase)) +
        milepaelField(s.spor) +
        field('Type', 'type', '', 'select', option('generell', s.type, 'Generell (én per år, uten frist)') + option('prosjekt', s.type, 'Per prosjekt (med frist)')) +
        field('Frist', 'timing', '', 'select', option('maaned', s.timing, 'Slutten av en måned') + option('dato', s.timing, 'Fast dato (MM-DD)') + option('etter', s.timing, 'X dager etter at den låses opp') + option('ingen', s.timing, 'Ingen frist')) +
        field('Måned', 'maaned', '', 'select', option('', s.maaned || '', '–') + MONTHS_LONG.map(function (m, i) { return option(String(i + 1), String(s.maaned || ''), m); }).join('')) + field('Fast dato (MM-DD)', 'dato', s.dato) +
        field('Dager etter opplåsing', 'frist_dager', s.frist_dager, 'number') +
        field('Vises dager før frist (tom = standard)', 'vises_dager_for', s.vises_dager_for, 'number') + field('Rekkefølge', 'rekkefolge', s.rekkefolge, 'number') +
      '</div>' +
      '<label class="check"><input type="checkbox" name="flyttes_ved_forsinkelse"' + (s.flyttes_ved_forsinkelse !== 'nei' ? ' checked' : '') + '> Flyttes når prosjektet utsettes</label>' +
      '<label class="check"><input type="checkbox" name="notater_etter"' + (s.notater_etter === 'ja' ? ' checked' : '') + '> Lag «Notater til neste gang» når den er ferdig</label>' +
      '<label class="check"><input type="checkbox" name="aktiv"' + (s.aktiv !== 'nei' ? ' checked' : '') + '> Aktiv</label>' +
      stepUnlockField(s, id) +
      field('Deloppgaver (én per linje, blir sjekkliste)', 'deloppgaver', s.deloppgaver, 'textarea') +
      field('Lenke til veiledning', 'guide', s.guide) + field('Merknader', 'merknader', s.merknader, 'textarea') +
      (ids(s.hopp_aar).length ? '<p class="empty">Hoppet over i ' + esc(ids(s.hopp_aar).join(', ')) + ' (slettet det året).</p>' : '') +
      '<p class="empty">Endringer gjelder nye oppgaver. Oppgaver som allerede finnes, endres ikke.</p>' + actions(),
      function (form) {
        var row = {}; ['tittel', 'fase', 'spor', 'type', 'timing', 'maaned', 'dato', 'frist_dager', 'vises_dager_for', 'rekkefolge', 'flyttes_ved_forsinkelse', 'notater_etter', 'aktiv', 'deloppgaver', 'guide', 'merknader'].forEach(function (k) { row[k] = val(form, k); });
        row.laases_opp_av = [].map.call(form.querySelectorAll('[name^="unl_"]:checked'), function (c) { return c.name.slice(4); }).join(',');
        if (!row.tittel) { toast('Skriv en tittel'); return; }
        if (row.spor === '__ny' && !val(form, 'spor_ny')) { toast('Skriv navnet på den nye milepælen'); return; }
        if (id) row.id = id;
        msFieldSave(form, row, { project: row.type === 'prosjekt', fase: row.fase, month: row.maaned }).then(function () { return save('Progress', [row]); }).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }


  // =====================================================================
  // Step 4: phase pages, month view + year timeline, events, review, postpone
  // =====================================================================

  // Hash names for the phase pages (ASCII only).
  var PHASE_SLUG = { soknad: 'Søknad', '1': '1. år', '2': '2. år', avslutning: 'Avslutning' };
  function phaseSlug(ph) { return Object.keys(PHASE_SLUG).find(function (k) { return PHASE_SLUG[k] === ph; }) || 'soknad'; }



  // ---- Workshops: how many obligatory workshops a project has attended ----
  // A series and its later versions count as one workshop (followed through forrige_id).
  function seriesRootId(id) { return seriesRoot(byId('Serier', id)); }
  function seriesRoot(s) {
    var seen = {};
    while (s && s.forrige_id && !seen[s.id]) { seen[s.id] = 1; var prev = byId('Serier', s.forrige_id); if (!prev) break; s = prev; }
    return s ? s.id : '';
  }
  function workshopStatus(pid) {
    var need = Number(state.d.Innstillinger.workshops_obligatoriske || 3);
    var att = attendedRoots(pid), n = 0, alt = 0;
    Object.keys(att).forEach(function (root) {
      if (!state.d.Serier.some(function (s) { return seriesRoot(s) === root && s.type === 'workshop' && s.obligatorisk === 'ja'; })) return;
      n++; if (att[root].alt) alt++;
    });
    return { c: n >= need ? 'done' : n > 0 ? 'prog' : 'na', label: n + ' av ' + need, n: n, need: need, alt: alt };
  }


  // ---- Page: one phase -------------------------------------------------------
  function pagePhase() {
    var d = state.d, ph = PHASE_SLUG[state.param] || '1. år', year = today().slice(0, 4);
    var general = d.Oppgaver.filter(function (t) { return !t.prosjekt_id && t.aar === year && t.fase === ph && t.type !== 'notater' && (state.filters.showLocked || !isLocked(t)); })
      .sort(function (a, b) { var pa = progressOf(a), pb = progressOf(b); return Number(pa && pa.maaned || 99) - Number(pb && pb.maaned || 99); });
    var openGeneral = general.filter(openTask);

    // The application phase shows applicants; the others show projects.
    var members, grid;
    if (ph === 'Søknad') {
      members = d.Søkere.filter(function (s) { return s.soknadsaar === year && (s.status === 'Aktiv' || !s.status); });
      grid = members.length ? '<div class="tablewrap"><table class="t"><tr><th>Søker</th><th>Steg</th><th>Fakultet</th><th>Åpne oppgaver</th></tr>' + members.map(function (s) {
        var open = d.Oppgaver.filter(function (t) { return t.prosjekt_id === s.id && openTask(t); }).length;
        return '<tr class="click" data-edit-applicant="' + esc(s.id) + '"><td class="strong">' + esc(s.kortnavn) + '</td><td><span class="chip c-info">' + esc(stepOf(s)) + '</span></td><td>' + esc(s.fakultet) + '</td><td>' + open + '</td></tr>';
      }).join('') + '</table></div>' : '<div class="empty">Ingen aktive søkere for ' + year + '. <a href="#sokere">Gå til Søkere</a></div>';
    } else {
      members = d.Prosjekter.filter(function (p) { return p.fase === ph; });
      grid = bigGrid(members);
    }
    var projTasks = sortTasks(d.Oppgaver.filter(function (t) { return t.prosjekt_id && t.fase === ph && openTask(t) && members.some(function (m) { return m.id === t.prosjekt_id; }) && (isLocked(t) ? state.filters.showLocked : (isVisible(t) || isLate(t))); }));
    var delayed = members.filter(function (p) { return p.forsinket === 'ja'; }).length;
    var nowCount = projTasks.filter(function (t) { return !isLocked(t); }).length;

    return head(ph, (ph === 'Søknad' ? 'Søknadsår ' + year : members.length + ' prosjekter'), lockedToggle()) +   // v30: the phase tabs are on top (projTabs)
      '<div class="kpis">' + kpi(ph === 'Søknad' ? 'Aktive søkere' : 'Prosjekter', members.length) + kpi('Generelle oppgaver igjen', openGeneral.length + ' av ' + general.length) +
        kpi('Prosjektoppgaver nå', nowCount) + kpi(ph === 'Søknad' ? 'Forfalt' : 'Forsinket', ph === 'Søknad' ? projTasks.filter(isLate).length : delayed, ph !== 'Søknad' && delayed > 0) + '</div>' +
      '<section class="panel"><h2>' + (ph === 'Søknad' ? 'Søkere' : 'Prosjektene i fasen') + '</h2>' + grid + '</section>' +
      '<div class="cols">' +
        '<section class="panel"><h2>Generelle oppgaver ' + year + '</h2>' + taskList(general, { noProject: true, empty: 'Ingen generelle oppgaver i denne fasen.' }) + '</section>' +
        '<section class="panel"><h2>Oppgaver for prosjektene</h2>' + taskList(projTasks, { empty: 'Ingen prosjektoppgaver akkurat nå.' }) + '</section>' +
      '</div>' +
      (ph !== 'Søknad' ? '<section class="panel"><h2>Felles for flere faser</h2>' + taskList(d.Oppgaver.filter(function (t) { return !t.prosjekt_id && t.aar === year && t.fase === 'Felles' && openTask(t); }), { noProject: true, empty: 'Ingenting åpent.' }) + '</section>' : '');
  }


  // ---- Page: month view + year timeline -----------------------------------------
  // v30: Kalender = Måned og år + Frister as two tabs.
  function pageCalendar() {
    var fr = state.param === 'frister';
    return '<div class="seg bigtabs">' + [['', 'Måned og år'], ['frister', 'Frister']].map(function (x) {
      return '<button type="button" data-go="kalender' + (x[0] ? '/' + x[0] : '') + '" aria-pressed="' + ((x[0] === 'frister') === fr) + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      (fr ? pageDeadlines() : pageMonth());
  }
  function pageMonth() {
    var d = state.d, t = today(), year = Number(state.filters.myear || t.slice(0, 4)), month = Number(state.filters.mmonth || t.slice(5, 7));
    var mm = String(month).padStart(2, '0'), prefix = year + '-' + mm;
    var tasks = d.Oppgaver.filter(function (x) { return x.frist && x.frist.slice(0, 7) === prefix && (state.filters.showLocked || !isLocked(x)); });
    var general = d.Oppgaver.filter(function (x) { var s = progressOf(x); return !x.prosjekt_id && !x.frist && x.aar === String(year) && s && Number(s.maaned) === month && x.type !== 'notater' && (state.filters.showLocked || !isLocked(x)); });
    var runs = d.Runder.filter(function (r) { return r.dato && r.dato.slice(0, 7) === prefix; });
    var lanes = ['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'];

    var tools = '<button class="btn" data-month="-1" aria-label="Forrige måned">←</button>' +
      '<select id="fMmonth">' + MONTHS.map(function (m, i) { return option(String(i + 1), String(month), m); }).join('') + '</select>' +
      '<input type="number" id="fMyear" value="' + year + '" class="yearbox">' +
      '<button class="btn" data-month="1" aria-label="Neste måned">→</button>' +
      '<button class="btn" data-month="0">I dag</button>' + lockedToggle();

    var monthBody = lanes.map(function (ph) {
      var l = sortTasks(tasks.filter(function (x) { return (x.fase || 'Felles') === ph; }).concat(general.filter(function (x) { return x.fase === ph; })));
      return l.length ? '<div class="group-h">' + ph + '</div>' + taskList(l) : '';
    }).join('') || '<div class="empty">Ingen oppgaver med frist eller måned her.</div>';

    var runList = runs.length ? runs.sort(function (a, b) { return a.dato < b.dato ? -1 : 1; }).map(function (r) {
      var s = byId('Serier', r.serie_id);
      return '<div class="task"><span></span><div class="t" data-go="runde/' + esc(r.id) + '"><div class="tt">' + esc(s ? s.navn : 'Hendelse') + '</div><div class="meta">' + esc(r.sted || '') + ' <span class="chip ' + (r.status === 'gjennomført' ? 'c-done' : 'c-info') + '">' + esc(r.status || 'planlagt') + '</span></div></div><span class="when">' + esc(fmtDate(r.dato)) + '</span></div>';
    }).join('') : '<div class="empty">Ingen hendelser med dato denne måneden.</div>';

    return head(MONTHS[month - 1].charAt(0).toUpperCase() + MONTHS[month - 1].slice(1) + ' ' + year, 'Alle faser denne måneden', tools) +
      '<div class="cols">' +
        '<section class="panel"><h2>Oppgaver</h2>' + monthBody + '</section>' +
        '<section class="panel"><h2>Aktiviteter</h2>' + runList + '</section>' +
      '</div>' +
      '<section class="panel"><h2>Året ' + year + ' <span class="hint">én rad per fase · lys farge = fra årsplanen · klikk en måned for å åpne den</span></h2>' + yearTimeline(year, month) + '</section>';
  }

  // Year timeline: one lane per phase, one column per month. Items are the
  // Progress steps for that month (planned) plus dated event runs.
  function yearTimeline(year, curMonth) {
    var d = state.d, lanes = ['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'], nowM = Number(today().slice(5, 7)), nowY = Number(today().slice(0, 4));
    var h = '<div class="tablewrap"><div class="tl"><div></div>' + MONTHS.map(function (m, i) {
      return '<button class="mh' + (year === nowY && i + 1 === nowM ? ' now' : '') + (i + 1 === curMonth ? ' cur' : '') + '" data-setmonth="' + (i + 1) + '">' + m + '</button>';
    }).join('');
    lanes.forEach(function (ph) {
      h += '<div class="lane">' + ph + '</div>';
      for (var m = 1; m <= 12; m++) {
        var steps = d.Progress.filter(function (s) { return s.aktiv !== 'nei' && s.fase === ph && Number(s.maaned) === m; });
        var evs = steps.map(function (s) { return '<span class="ev' + (s.spor === 'Workshop' ? ' ws' : '') + '" data-step-edit="' + esc(s.id) + '" title="' + esc(s.tittel) + '">' + esc(s.tittel) + '</span>'; });
        if (ph === 'Felles') d.Runder.filter(function (r) { return r.dato && Number(r.dato.slice(0, 4)) === year && Number(r.dato.slice(5, 7)) === m; }).forEach(function (r) {
          var s = byId('Serier', r.serie_id); evs.push('<span class="ev run" data-go="runde/' + esc(r.id) + '" title="' + esc(s ? s.navn : '') + '">' + esc(s ? s.navn : 'Hendelse') + ' ' + esc(fmtDate(r.dato).split(' ')[0]) + '</span>');
        });
        h += '<div class="cell' + (year === nowY && m === nowM ? ' now' : '') + '">' + evs.join('') + '</div>';
      }
    });
    return h + '</div></div>';
  }


  // ---- Page: events (series list) -------------------------------------------------
  var TYPE_NAMES = { workshop: 'Workshop', mentormote: 'Mentormøte', intervju: 'Intervju', pitch: 'Pitch', oppstart: 'Oppstart', annet: 'Annet arrangement',
    utlysning: 'Utlysning', soknadsrunde: 'Søknadsrunde', sluttrapport: 'Rapportering', prosess: 'Annen prosess' };
  // v12: an activity (Serier row) is an "arrangement" (something that happens on a day) or a
  // "prosess" (work over a period, e.g. Ny utlysning, Første søknadsrunde). Both have years,
  // a task list, e-mail templates, budget and notes. Older rows have no art: guessed from the type.
  var PROCESS_TYPES = ['utlysning', 'soknadsrunde', 'sluttrapport', 'prosess'];
  function artOf(s) { return s && (s.art === 'prosess' || s.art === 'arrangement') ? s.art : s && PROCESS_TYPES.indexOf(s.type) >= 0 ? 'prosess' : 'arrangement'; }
  function pageEvents() {
    var d = state.d, showArch = state.filters.archSeries;
    var list = d.Serier.filter(function (s) { return showArch ? s.status === 'arkivert' : s.status !== 'arkivert'; })
      .sort(function (a, b) { return (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); });
    var active = d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    var tools = '<label class="check"><input type="checkbox" id="fArchSeries"' + (showArch ? ' checked' : '') + '> Vis arkiverte</label><button class="btn primary" data-act="newseries">Ny aktivitet</button>';

    var rowOf = function (s) {
      var runs = d.Runder.filter(function (r) { return r.serie_id === s.id; });
      var cur = runs.filter(function (r) { return r.arkivert !== 'ja'; }).sort(function (a, b) { return (a.dato || '') < (b.dato || '') ? 1 : -1; })[0];
      var missing = s.obligatorisk === 'ja' ? active.filter(function (p) { return !attendedSeries(p.id, s); }).length : null;
      return '<tr class="click" data-go="serie/' + esc(s.id) + '"><td class="strong">' + esc(s.navn) + (Number(s.versjon) > 1 ? ' <span class="ph">v' + esc(s.versjon) + '</span>' : '') + '</td><td>' + esc(TYPE_NAMES[s.type] || s.type) + '</td>' +
        '<td>' + (cur ? esc(cur.aar) + (cur.dato ? ', ' + esc(fmtDate(cur.dato)) : '') + ' <span class="chip ' + (runHeld(cur) ? 'c-done' : 'c-info') + '">' + esc(cur.status || 'planlagt') + '</span>' : '<span class="empty">Ikke planlagt</span>') + '</td>' +
        '<td>' + (missing == null ? '–' : missing ? '<span class="chip c-prog">' + missing + ' mangler</span>' : '<span class="chip c-done">Alle har vært med</span>') + '</td></tr>';
    };
    var arr = list.filter(function (s) { return artOf(s) === 'arrangement'; }), pro = list.filter(function (s) { return artOf(s) === 'prosess'; });
    var table = function (l, first, empty) { return '<div class="tablewrap">' + (l.length ? '<table class="t"><tr><th>' + first + '</th><th>Type</th><th>I år</th><th>Aktive prosjekter som ikke har vært med</th></tr>' + l.map(rowOf).join('') + '</table>' : '<div class="empty">' + empty + '</div>') + '</div>'; };
    return head('Aktiviteter', 'Arrangementer og prosesser som kommer hvert år, med egne oppgavelister, e-postmaler og budsjett', tools) +
      '<section class="panel"><h2>Arrangementer <span class="hint">workshops, oppstartsmøte, mentormøter, pitch</span></h2>' + table(arr, 'Arrangement', 'Ingen arrangementer.') + '</section>' +
      '<section class="panel"><h2>Prosesser <span class="hint">utlysning, søknadsrunder, rapportering</span></h2>' + table(pro, 'Prosess', 'Ingen prosesser ennå. Trykk «Ny aktivitet» og velg Prosess.') + '</section>';
  }
  // Has a project attended any run of this series (or of its earlier versions)?
  // v14: returns null, {alt: false} or {alt: true, text} (taken part through an alternative).
  function attendedSeries(pid, s) { return attendedRoots(pid)[seriesRoot(s)] || null; }

  // ---- v14: alternatives -------------------------------------------------------------------
  // A project can do something else instead of an activity:
  //   - take part in an activity marked "Alternativ til" that activity (Serier.alternativ_til), or
  //   - get "Alternativ" in "Hvem var med?" on the activity year, with what was done instead:
  //     another activity year (Deltakelse.via_runde_id) and/or a short text (Deltakelse.alternativ).
  // It counts as taken part, but is shown with ◆ and its own colour (chip c-alt).
  function runLabel(id) { var r = id && byId('Runder', id), s = r && byId('Serier', r.serie_id); return r ? (s ? s.navn : 'Aktivitet') + ' ' + r.aar : ''; }
  function altText(x) { return x ? [runLabel(x.via_runde_id), x.alternativ].filter(Boolean).join(': ') : ''; }
  function isAltTick(x) { return !!(x && (x.alternativ || x.via_runde_id)); }
  // Per activity (root id): {alt: false} = took part, {alt: true, text} = through an alternative.
  function attendedRoots(pid) {
    var out = {};
    var setAlt = function (root, text) { if (root && !(out[root] && !out[root].alt)) out[root] = { alt: true, text: text }; };
    state.d.Deltakelse.forEach(function (x) {
      if (x.prosjekt_id !== pid) return;
      var r = byId('Runder', x.runde_id), s = r && byId('Serier', r.serie_id);
      if (!s) return;
      if (x.status === 'Deltatt') {
        out[seriesRoot(s)] = { alt: false };
        ids(s.alternativ_til).forEach(function (id) { setAlt(seriesRootId(id), s.navn + ' ' + r.aar); });
      } else if (x.status === 'Alternativ') setAlt(seriesRoot(s), altText(x) || 'alternativ');
    });
    return out;
  }
  // The activity years to choose from as "what was done instead", newest first.
  function altFields(curRun, curText, skipRun) {
    var runs = state.d.Runder.filter(function (r) { return r.id !== skipRun; }).sort(function (a, b) { return (a.aar + (a.dato || '')) < (b.aar + (b.dato || '')) ? 1 : -1; });
    return field('Hva ble gjort i stedet?', 'via_runde_id', '', 'select', option('', curRun || '', 'Skriv selv under') + runs.map(function (r) { return option(r.id, curRun || '', runLabel(r.id) + (r.dato ? ' (' + fmtDate(r.dato) + ')' : '')); }).join('')) +
      field('Kort beskrivelse (valgfritt når du har valgt en aktivitet)', 'alternativ', curText || '');
  }
  // "Alternativ" in "Hvem var med?": what the project did instead of this activity year.
  function editAlternative(pid, rid) {
    var p = byId('Prosjekter', pid);
    var a = state.d.Deltakelse.find(function (x) { return x.prosjekt_id === pid && x.runde_id === rid; });
    openDrawer('<h2>Alternativ for ' + esc(p ? p.kortnavn : '') + '</h2><p class="empty">I stedet for ' + esc(runLabel(rid)) + '. Det teller som at prosjektet har vært med, og vises med ◆.</p>' +
      altFields(a && a.via_runde_id, a && a.alternativ, rid) + actions(a && a.status === 'Alternativ' ? '<button type="button" class="btn danger" data-altclear="' + esc(a.id) + '">Fjern alternativet</button>' : ''),
      function (form) {
        var row = { runde_id: rid, prosjekt_id: pid, status: 'Alternativ', via_runde_id: val(form, 'via_runde_id'), alternativ: val(form, 'alternativ') };
        if (!row.via_runde_id && !row.alternativ) { toast('Velg en aktivitet eller skriv hva som ble gjort'); return; }
        if (a) row.id = a.id;
        save('Deltakelse', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }


  // ---- Page: one event series --------------------------------------------------------
  // v44: one button per year at the top of an activity, from every version of it, newest first.
  // Year in bold, the date small under it; ✓ = gjennomført, the next coming year is highlighted.
  function seriesYears(s, versions) {
    var root = seriesRoot(s), t = today();
    var runs = state.d.Runder.filter(function (r) { var x = byId('Serier', r.serie_id); return x && seriesRoot(x) === root; })
      .sort(function (a, b) { return (b.aar + (b.dato || '9')) < (a.aar + (a.dato || '9')) ? -1 : 1; });
    var open = runs.filter(function (r) { return !runHeld(r) && r.status !== 'avlyst'; });
    var next = open.filter(function (r) { return !r.dato || r.dato >= t; }).sort(function (a, b) { return (a.dato || '9') < (b.dato || '9') ? -1 : 1; })[0];
    var btns = runs.map(function (r) {
      var cls = runHeld(r) ? ' done' : r.status === 'avlyst' ? ' off' : '';
      return '<button type="button" class="yr' + cls + (next && r.id === next.id ? ' next' : '') + '" data-go="runde/' + esc(r.id) + '"><b>' + esc(r.aar) + (runHeld(r) ? ' ✓' : '') + '</b><small>' + (r.status === 'avlyst' ? 'avlyst' : r.dato ? esc(fmtDate(r.dato)) : 'ingen dato') + '</small></button>';
    }).join('');
    return '<div class="yr-row">' + (btns || '<span class="empty">Ikke planlagt ennå. Klikk «Nytt år».</span>') +
      (versions.length ? '<span class="yr-v empty">Andre versjoner: ' + versions.map(function (v) { return '<button class="plink" data-go="serie/' + esc(v.id) + '">v' + esc(v.versjon) + '</button>'; }).join(', ') + '</span>' : '') + '</div>';
  }
  function pageSeries() {
    var d = state.d, s = byId('Serier', state.param);
    if (!s) return head('Fant ikke arrangementet') + '<a href="#hendelser">Tilbake</a>';
    var runs = d.Runder.filter(function (r) { return r.serie_id === s.id; }).sort(function (a, b) { return (a.aar + a.dato) < (b.aar + b.dato) ? 1 : -1; });
    var cur = runs.filter(function (r) { return r.arkivert !== 'ja'; }), old = runs.filter(function (r) { return r.arkivert === 'ja'; });
    var versions = d.Serier.filter(function (x) { return x.id !== s.id && seriesRoot(x) === seriesRoot(s); });
    var active = d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    var related = (s.relaterte || '').split(',').map(function (x) { return byId('Serier', x.trim()); }).filter(Boolean);
    var runRow = function (r) { return '<tr class="click" data-go="runde/' + esc(r.id) + '"><td class="strong">' + esc(r.aar) + '</td><td>' + esc(fmtDate(r.dato)) + '</td><td>' + esc(r.sted) + '</td><td><span class="chip ' + (r.status === 'gjennomført' ? 'c-done' : r.status === 'avlyst' ? 'c-na' : 'c-info') + '">' + esc(r.status || 'planlagt') + '</span></td><td>' + d.Deltakelse.filter(function (x) { return x.runde_id === r.id && x.status === 'Deltatt'; }).length + '</td></tr>'; };
    var tools = '<button class="btn" data-expnew="' + esc(s.id) + '|">Skriv erfaring</button><button class="btn" data-act="editseries" data-id="' + esc(s.id) + '">Rediger</button>' +
      (s.status !== 'arkivert' ? '<button class="btn" data-act="newversion" data-id="' + esc(s.id) + '">Ny versjon</button><button class="btn primary" data-act="newrun" data-id="' + esc(s.id) + '">Nytt år</button>' : '');

    return '<div class="top"><div class="ptitle"><div class="short"><a href="#hendelser">Aktiviteter</a> / ' + esc(TYPE_NAMES[s.type] || s.type) + '</div><h1>' + esc(s.navn) + '</h1>' +
        '<div class="sub">Versjon ' + esc(s.versjon || 1) + (s.status === 'arkivert' ? ' · <span class="chip c-na">arkivert</span>' : '') + (s.obligatorisk === 'ja' ? ' · obligatorisk' : '') + (s.guide ? ' · <a href="' + esc(safeUrl(s.guide)) + '" target="_blank" rel="noopener noreferrer">Egen veiledning</a>' : '') + '</div></div>' +
        '<div class="tools">' + tools + '</div></div>' +
      seriesYears(s, versions) +   // v44
      '<section class="panel"><h2>Generell info</h2>' + (s.beskrivelse ? '<p class="pre">' + esc(s.beskrivelse) + '</p>' : '<div class="empty">Ingen beskrivelse ennå. Klikk Rediger.</div>') +
        expHtml(s, '') +
        (related.length ? '<p>Knyttet til: ' + related.map(function (r) { return '<button class="plink" data-go="serie/' + esc(r.id) + '">' + esc(r.navn) + '</button>'; }).join(', ') + '</p>' : '') +
        (ids(s.alternativ_til).length ? '<p><span class="chip c-alt">◆ Alternativ til</span> ' + ids(s.alternativ_til).map(function (id) { var a = byId('Serier', id); return a ? '<button class="plink" data-go="serie/' + esc(a.id) + '">' + esc(a.navn) + '</button>' : ''; }).filter(Boolean).join(', ') + '. Å være med her teller som å ha vært med der.</p>' : '') + allExpDetails(s) + '</section>' +
      seriesDeadlinesPanel(s, cur[0] || null) +
      seriesTasksPanel(s) +
      (artOf(s) !== 'prosess' || agendasOf(s).length ? agendaPanel(s, cur[0] || null) : '') +
      (artOf(s) !== 'prosess' ? seriesMatPanel(s) : '') +
      '<div class="cols">' +
        // v44: the År table is gone; the years are buttons at the top (seriesYears)
        (s.obligatorisk === 'ja' ? '<section class="panel"><h2>Har de aktive prosjektene vært med?</h2>' + active.map(function (p) {
          var ok = attendedSeries(p.id, s);
          return '<div class="task"><span></span><div class="t" data-go="prosjekt/' + esc(p.id) + '"><div class="tt">' + esc(p.kortnavn) + '</div><div class="meta"><span class="ph">' + esc(p.fase) + '</span></div></div>' + (ok ? (ok.alt ? '<span class="chip c-alt" title="' + esc(ok.text) + '">◆ Vært med (alternativ' + (ok.text ? ': ' + esc(ok.text) : '') + ')</span>' : '<span class="chip c-done">Vært med</span>') : '<span class="chip c-prog">Mangler</span>') + '</div>';
        }).join('') + '</section>' : '') +
      '</div>' + docsPanel(s, null) + malerPanel(s, null);
  }


  // ---- Page: one run of an event --------------------------------------------------------
  // Save one attendance choice (creates, changes or removes the row).
  function saveAttendance(pid, rid, status, quiet) {
    if (status === 'Alternativ') { render(); editAlternative(pid, rid); return; }   // v14: asks what was done instead
    var a = state.d.Deltakelse.find(function (x) { return x.prosjekt_id === pid && x.runde_id === rid; });
    var r = byId('Runder', rid), before = linkSnap(pid, r, 'deltakelse'), old = a ? a.status : '';
    // v27 (b): attendance can reach a milepæl; the notice says so, and Angre puts the old status back.
    var after = function (msg) {
      var m = linkDiff(before, linkSnap(pid, r, 'deltakelse'), status === 'Deltatt');
      render();
      if (quiet) { toast('Angret'); return; }
      if (m.length) toast(m.join(' · '), function () { saveAttendance(pid, rid, old, true); }); else if (msg) toast(msg);
    };
    if (!status && a) return save('Deltakelse', [], [a.id]).then(function () { after(''); });
    if (!status) return;
    save('Deltakelse', [a ? { id: a.id, status: status, alternativ: '', via_runde_id: '' } : { runde_id: rid, prosjekt_id: pid, status: status }]).then(function () { after('Lagret'); });
  }


  // ---- v12: delmål (groups in an activity's task list) ----------------------------------------
  // The task list is text in Serier.oppgavemal, one line per row:
  //   "# Program klart | -14 | manuelt"  = a delmål (days from the date; "manuelt" = ticked by hand)
  //   "Lag program | -20 | etter: Finn foredragsholder" = a task (belongs to the delmål above it)
  function parseTaskList(text) {
    return String(text || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      var g = l.charAt(0) === '#', q = l.charAt(0) === '?';   // v19: '?' = an avklaring
      var parts = (g || q ? l.slice(1) : l).split('|').map(function (x) { return x.trim(); }), rest = parts.slice(1);
      var days = rest[0] !== undefined && rest[0] !== '' && !isNaN(Number(rest[0])) ? String(Number(rest[0])) : '';
      var opt = function (k) { return rest.filter(function (x) { return new RegExp('^' + k + '\\s*:', 'i').test(x); }).map(function (x) { return x.replace(/^[^:]*:\s*/, ''); })[0] || ''; };
      return { g: g, q: q, name: parts[0], days: days, after: opt('etter'), need: opt('trenger'), from: opt('fra'),   // fra: v15
        who: opt('spør'), felt: opt('felt'), auto: opt('auto').toLowerCase(), kob: opt('kobling'), manual: rest.some(function (x) { return /^manuelt$/i.test(x); }) };
    });
  }
  // v19: one line per row: "# Delmål | days | manuelt | etter: Other delmål",
  // "? Question | days | spør: Name | felt: key | auto: dato", "Task | days | etter: A | trenger: key | fra: Deadline".
  function taskListText(rows) {
    return rows.filter(function (r) { return r.name.trim(); }).map(function (r) {
      var opts = [];
      if (r.g && r.manual) opts.push('manuelt');
      if (r.after) opts.push('etter: ' + r.after);
      if (!r.g && r.need) opts.push('trenger: ' + r.need);
      if (r.from) opts.push('fra: ' + r.from);   // v15: counted from a named deadline
      if (r.q && r.auto) opts.push('auto: ' + r.auto);
      else if (r.q && r.who) opts.push('spør: ' + r.who);
      if (r.q && r.felt) opts.push('felt: ' + r.felt);
      if (r.kob) opts.push('kobling: ' + r.kob);   // v45: kobling: honorar
      var parts = [(r.g ? '# ' : r.q ? '? ' : '') + r.name.trim()];
      if (r.days !== '' || opts.length) parts.push(r.days);
      return parts.concat(opts).join(' | ');
    }).join('\n');
  }
  function daysText(n, from) {
    n = Number(n) || 0;
    if (from) return n < 0 ? -n + ' dager før ' + from : n === 0 ? 'på ' + from : n + ' dager etter ' + from;   // v15
    return n < 0 ? -n + ' dager før' : n === 0 ? 'samme dag' : n + ' dager etter';
  }

  // The task list editor in the activity form: one row per delmål, avklaring or task, synced to the hidden text box.
  // v19: three kinds of rows. Delmål (bold) can wait for other delmål; avklaringer (?) have who to ask, a field
  // name for e-mails and "fylles fra året"; tasks can wait for tasks ("Etter") and for answers ("Trenger").
  function initTaskListEditor(dlNames) {
    var box = $('tlEd'), ta = document.querySelector('#drawerForm [name="oppgavemal"]'), toggle = $('tlTxt');
    if (!box || !ta) return;
    var rows = parseTaskList(ta.value);
    dlNames = dlNames || [];
    // v15: count from the date or from a named deadline (shown when the activity has deadlines).
    var fromSel = function (r, i) {
      var list = dlNames.slice();
      if (r.from && list.indexOf(r.from) < 0) list.push(r.from);
      if (!list.length) return '';
      return '<select class="tl-from" data-i="' + i + '" data-k="from" aria-label="Regnes fra">' + option('', r.from, 'fra datoen') + list.map(function (n) { return option(n, r.from, 'fra ' + n); }).join('') + '</select>';
    };
    var sync = function () { ta.value = taskListText(rows); };
    var split = function (a) { return String(a || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
    // The names a row can pick from: tasks (Etter), avklaringer (Trenger, by field name if it has one) or other delmål.
    var names = function (kind, skip) {
      return rows.filter(function (r, i) { return i !== skip && r.name.trim() && (kind === 'g' ? r.g : kind === 'q' ? r.q : !r.g && !r.q); })
        .map(function (r) { return kind === 'q' && r.felt ? r.felt : r.name.trim(); });
    };
    var PICK = { after: { kind: 't', none: 'Kan starte med en gang', label: 'Etter: ', hint: 'Låst til alle avkryssede er ferdige' },
      need: { kind: 'q', none: 'Trenger ingen svar', label: 'Trenger: ', hint: 'Låst til alle avkryssede avklaringer er besvart' },
      dmafter: { kind: 'g', none: 'Starter med en gang', label: 'Etter delmål: ', hint: 'Oppgavene her er låst til de avkryssede delmålene er nådd (avklaringer kan besvares når som helst)' } };
    var pickLabel = function (r, k) { var cur = split(r[k === 'dmafter' ? 'after' : k]); return cur.length ? PICK[k].label + cur.join(', ') : PICK[k].none; };
    var pickInner = function (r, i, k) {
      var field = k === 'dmafter' ? 'after' : k, list = names(PICK[k].kind, i), cur = split(r[field]);
      cur.forEach(function (n) { if (list.indexOf(n) < 0) list.push(n); });
      return '<summary>' + esc(pickLabel(r, k)) + '</summary><div class="tl-pick">' + (list.length ? '<span class="hint">' + esc(PICK[k].hint) + '</span>' + list.map(function (n) {
        return '<label><input type="checkbox" data-i="' + i + '" data-k="pick" data-f="' + field + '" value="' + esc(n) + '"' + (cur.indexOf(n) >= 0 ? ' checked' : '') + '> ' + esc(n) + '</label>';
      }).join('') : '<span class="empty">Ingen å velge ennå.</span>') + '</div>';
    };
    var picker = function (r, i, k) { return '<details class="tl-after" data-i="' + i + '" data-pk="' + k + '">' + pickInner(r, i, k) + '</details>'; };
    var swapName = function (oldName, newName) {
      rows.forEach(function (r) { ['after', 'need'].forEach(function (f) { r[f] = split(r[f]).map(function (n) { return n === oldName ? newName : n; }).filter(Boolean).join(', '); }); });
    };
    var draw = function () {
      box.innerHTML = (rows.length ? rows.map(function (r, i) {
        var btns = '<span class="tl-btns"><button type="button" class="btn small ghost" data-tl="up|' + i + '" aria-label="Flytt opp">↑</button><button type="button" class="btn small ghost" data-tl="down|' + i + '" aria-label="Flytt ned">↓</button><button type="button" class="btn small ghost" data-tl="del|' + i + '" aria-label="Slett">✕</button></span>';
        var days = '<span class="tl-when"><input type="number" class="tl-days" data-i="' + i + '" data-k="days" value="' + esc(r.days) + '" placeholder="± dager" aria-label="Dager før (−) eller etter (+) datoen">' + fromSel(r, i) + '</span>';
        if (r.g) return '<div class="tl-row tl-g"><span class="tl-ic"></span><input type="text" class="tl-name" data-i="' + i + '" data-k="name" value="' + esc(r.name) + '" placeholder="Delmål, f.eks. Program klart" aria-label="Delmål">' + days +
          '<label class="tl-man"><input type="checkbox" data-i="' + i + '" data-k="manual"' + (r.manual ? ' checked' : '') + '> Kryss av selv</label>' + picker(r, i, 'dmafter') + btns +
          '<button type="button" class="btn small tl-addin" data-tl="addin|' + i + '">+ Oppgave under</button></div>';
        if (r.q) return '<div class="tl-row tl-q"><span class="tl-ic q">?</span><input type="text" class="tl-name" data-i="' + i + '" data-k="name" value="' + esc(r.name) + '" placeholder="Spørsmål, f.eks. Honorar for panelister" aria-label="Avklaring">' +
          '<span class="tl-when"><select data-i="' + i + '" data-k="auto" aria-label="Hvem svarer">' + option('', r.auto, 'Spør noen / meg selv') + option('dato', r.auto, 'Fylles fra året: dato og tid') + option('sted', r.auto, 'Fylles fra året: sted') + '</select>' +
          (r.auto ? '' : '<input type="text" data-i="' + i + '" data-k="who" value="' + esc(r.who) + '" placeholder="Spør (tom = meg)" aria-label="Hvem du spør">') +
          '<input type="text" data-i="' + i + '" data-k="felt" value="' + esc(r.felt) + '" placeholder="feltnavn til e-post" aria-label="Feltnavn"></span>' + btns + '</div>';
        return '<div class="tl-row"><span class="tl-ic">•</span><input type="text" class="tl-name" data-i="' + i + '" data-k="name" value="' + esc(r.name) + '" placeholder="Oppgave" aria-label="Oppgave">' + days +
          picker(r, i, 'after') + picker(r, i, 'need') + btns + '</div>';
      }).join('') : '<div class="empty">Ingen oppgaver ennå.</div>') +
        '<div class="row wrap"><button type="button" class="btn small" data-tl="addg|">+ Delmål</button><button type="button" class="btn small" data-tl="addq|">+ Avklaring</button><button type="button" class="btn small" data-tl="addt|">+ Oppgave</button></div>';
    };
    var refreshPickers = function () {
      box.querySelectorAll('details.tl-after').forEach(function (dt) { var i = Number(dt.dataset.i); dt.innerHTML = pickInner(rows[i], i, dt.dataset.pk); });
    };
    box.addEventListener('input', function (e) {
      var el = e.target, i = Number(el.dataset.i), k = el.dataset.k;
      if (!k || !rows[i]) return;
      if (k === 'manual') rows[i].manual = el.checked;
      else if (k === 'pick') {
        var dt = el.closest('details');
        rows[i][el.dataset.f] = [].map.call(dt.querySelectorAll('input:checked'), function (c) { return c.value; }).join(', ');
        dt.querySelector('summary').textContent = pickLabel(rows[i], dt.dataset.pk);
      } else if (k === 'name' || k === 'felt') {
        // A renamed task (or avklaring field) keeps the rows that wait for it.
        var old = k === 'felt' ? rows[i].felt || rows[i].name.trim() : rows[i].q && rows[i].felt ? '' : rows[i].name.trim();
        rows[i][k] = el.value;
        var now = k === 'felt' ? el.value.trim() || rows[i].name.trim() : el.value.trim();
        if (old) swapName(old, now);
      } else rows[i][k] = el.value;
      sync();
    });
    box.addEventListener('change', function (e) {
      var k = e.target.dataset.k;
      if (k === 'name' || k === 'felt') refreshPickers();
      if (k === 'auto') draw();
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tl]'); if (!b) return;
      e.stopPropagation();
      var p = b.dataset.tl.split('|'), i = Number(p[1]), blank = { name: '', days: '', after: '', need: '', from: '', who: '', felt: '', auto: '', manual: false, g: false, q: false };
      if (p[0] === 'addg') rows.push(Object.assign({}, blank, { g: true }));
      if (p[0] === 'addq') rows.push(Object.assign({}, blank, { q: true }));
      if (p[0] === 'addt') rows.push(Object.assign({}, blank));
      if (p[0] === 'addin') { var j = i + 1; while (j < rows.length && !rows[j].g) j++; rows.splice(j, 0, Object.assign({}, blank)); }
      if (p[0] === 'del') { var gone = rows[i].q && rows[i].felt ? rows[i].felt : rows[i].name.trim(); rows.splice(i, 1); if (gone) swapName(gone, ''); }
      if (p[0] === 'up' && i > 0) rows.splice(i - 1, 0, rows.splice(i, 1)[0]);
      if (p[0] === 'down' && i < rows.length - 1) rows.splice(i + 1, 0, rows.splice(i, 1)[0]);
      sync(); draw();
      var focus = p[0].indexOf('add') === 0 ? box.querySelectorAll('.tl-name')[p[0] === 'addin' ? j : rows.length - 1] : null;
      if (focus) focus.focus();
    });
    toggle.addEventListener('click', function (e) {
      e.stopPropagation();
      var text = ta.hidden;
      if (!text) rows = parseTaskList(ta.value);   // back from text: read what was typed
      ta.hidden = !text; box.hidden = text;
      toggle.textContent = text ? 'Vis som liste' : 'Vis som tekst';
      if (!text) draw();
    });
    draw();
  }

  // The delmål of one activity year: its tasks, deadline and whether it is reached.
  function runGroups(r, s) {
    var ticks = {}; try { ticks = JSON.parse(r.delmaal_ferdig || '{}') || {}; } catch (e) { ticks = {}; }
    var tasks = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; });
    var seenG = {};
    return fullTaskList(s).filter(function (x) { if (!x.g || seenG[x.name]) return false; seenG[x.name] = 1; return true; }).map(function (g) {
      var mine = sortTasks(tasks.filter(function (t) { return t.delmaal === g.name; }));
      var done = mine.filter(function (t) { return !openTask(t); });
      var base = g.from ? dlDateByName(r, s, g.from) : r.dato;   // v15
      var due = base && (g.days !== '' || g.from) ? addDays(base, Number(g.days) || 0) : '';
      var reached = ticks[g.name] || (!g.manual && mine.length && done.length === mine.length ? (done.map(function (t) { return t.ferdig_dato || ''; }).sort().pop() || today()) : '');
      return { name: g.name, after: splitNames(g.after), manual: g.manual, days: g.days, from: g.from, shared: !!g.shared, due: due, tasks: mine, done: done.length, reached: reached, ticked: !!ticks[g.name], late: !reached && due && due < today() };
    });
  }
  // v13: a board with one column per delmål (progress bar, x of y done, compact task rows).
  function runTasksGrouped(r, s, tasks, empty) {
    var groups = runGroups(r, s);
    if (!groups.length) return tasks.length ? '<div class="board"><div class="dmc">' + tasks.map(function (t) { return boardTask(t, s); }).join('') + '</div></div>' : '<div class="empty">' + esc(empty) + '</div>';
    var used = [];
    var col = function (g) {
      used = used.concat(g.tasks);
      var pct = g.tasks.length ? Math.round(g.done / g.tasks.length * 100) : (g.reached ? 100 : 0);
      var chipHtml = g.reached ? '<span class="chip c-done">Nådd' + (g.reached.length === 10 ? ' ' + esc(fmtDate(g.reached)) : '') + '</span>' : g.late ? '<span class="chip c-late">Ikke nådd</span>' : '';
      var btn = g.manual || g.ticked ? '<button type="button" class="btn small ghost" data-dmtick="' + esc(r.id) + '|' + esc(g.name) + '">' + (g.ticked ? 'Angre' : 'Merk som nådd') + '</button>' : '';
      return '<div class="dmc"><div class="dmc-h"><span class="dm-n">' + esc(g.name) + (g.shared ? ' <span class="chip c-info sh">felles</span>' : '') + '</span><span class="dm-m">' + g.done + '/' + g.tasks.length + '</span></div>' +
        '<div class="dm-m">' + (g.days !== '' || g.from ? esc(daysText(g.days, g.from)) + (g.due ? ' (' + esc(fmtDate(g.due)) + ')' : '') : '') + '</div>' +
        '<div class="pbar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' + (chipHtml || btn ? '<div class="row wrap">' + chipHtml + btn + '</div>' : '') +
        expHtml(s, 'delmaal:' + g.name) +
        (g.tasks.length ? g.tasks.map(function (t) { return boardTask(t, s); }).join('') : '<div class="empty">' + (g.manual ? 'Ingen oppgaver. Kryss av når det er på plass.' : 'Ingen oppgaver under dette delmålet.') + '</div>') + '</div>';
    };
    var html = groups.map(col).join('');
    var rest = tasks.filter(function (t) { return used.indexOf(t) < 0; });
    var all = tasks.length, done = tasks.filter(function (t) { return !openTask(t); }).length;
    return '<div class="dm-m board-sum">' + done + ' av ' + all + ' ferdig' + (tasks.some(function (t) { return t.felles === 'ja'; }) ? ' · <span class="chip c-info sh">felles</span> = fra «' + esc(typeAll(s.type)) + '»' : '') + '</div>' +
      '<div class="board">' + html + (rest.length ? '<div class="dmc"><div class="dmc-h"><span class="dm-n">Andre oppgaver</span><span class="dm-m">' + rest.filter(function (t) { return !openTask(t); }).length + '/' + rest.length + '</span></div>' + rest.map(function (t) { return boardTask(t, s); }).join('') + '</div>' : '') + '</div>';
  }
  function tickGroup(arg) {
    var i = arg.indexOf('|'), r = byId('Runder', arg.slice(0, i)), name = arg.slice(i + 1), ticks = {};
    try { ticks = JSON.parse(r.delmaal_ferdig || '{}') || {}; } catch (e) { ticks = {}; }
    if (ticks[name]) delete ticks[name]; else ticks[name] = today();
    save('Runder', [{ id: r.id, delmaal_ferdig: JSON.stringify(ticks) }]).then(function () { toast('Lagret'); render(); });
  }


  // ---- v13: shared lists per type, agenda variants, documents and experiences ------------------
  // Everything below is stored against the activity's first version (seriesRoot), so a new
  // version of an activity keeps its agendas, files and experiences.
  var TYPE_ALL = { workshop: 'Alle workshoper', mentormote: 'Alle mentormøter', intervju: 'Alle intervjuer', pitch: 'Alle pitcher', oppstart: 'Alle oppstartsmøter',
    annet: 'Alle andre arrangementer', utlysning: 'Alle utlysninger', soknadsrunde: 'Alle søknadsrunder', sluttrapport: 'All rapportering', prosess: 'Alle andre prosesser' };
  var FACTORS = { prosjekter: 'prosjekter', sokere: 'søkere', eget: '' };
  function typeAll(type) { return TYPE_ALL[type] || 'Alle av typen ' + (TYPE_NAMES[type] || type); }
  function newKey() { return 'r' + Math.random().toString(36).slice(2, 9); }
  function sameAct(serieId, s) { return !!(serieId && s && seriesRootId(serieId) === seriesRoot(s)); }

  // The shared task list for a type (Typemaler row) and the full list a year gets (shared first).
  function typeListRow(type) { return (state.d.Typemaler || []).find(function (m) { return m.type === type; }) || null; }
  function typeListText(type) { var m = typeListRow(type); return m ? m.oppgavemal || '' : ''; }
  function fullTaskList(s) {
    var shared = parseTaskList(s ? typeListText(s.type) : '').map(function (x) { x.shared = true; return x; });
    return shared.concat(parseTaskList(s && s.oppgavemal));
  }
  function editTypeList(type) {
    var m = typeListRow(type);
    openDrawer('<h2>Felles oppgaver: ' + esc(typeAll(type)) + '</h2>' +
      '<p class="empty">Hvert nytt år av alle aktiviteter av typen ' + esc(TYPE_NAMES[type] || type) + ' får disse oppgavene først, merket «felles», og deretter aktivitetens egne. En oppgave med samme navn i begge listene lages bare én gang.</p>' +
      '<div class="f"><span class="tl-head">Oppgaver <button type="button" class="btn small ghost" id="tlTxt">Vis som tekst</button></span><div id="tlEd" class="tled"></div>' +
        '<textarea name="oppgavemal" class="tall" hidden aria-label="Oppgaveliste som tekst">' + esc(m ? m.oppgavemal : '') + '</textarea></div>' + actions(),
      function (form) {
        var row = { type: type, oppgavemal: form.querySelector('[name="oppgavemal"]').value };
        if (m) row.id = m.id;
        save('Typemaler', [row]).then(function () { closeDrawer(); toast('Lagret. Gjelder nye år; trykk «Lag oppgaver fra listen» på et år for å legge til det som mangler.'); render(); });
      });
    initTaskListEditor();
  }
  // Preview of the yearly task list (series page): shared lines get a "felles" chip.
  function taskListPreview(s) {
    var list = fullTaskList(s);
    if (!list.length) return '<p class="empty">Ingen oppgaver ennå. Klikk «Rediger oppgaver og delmål» for å lage dem, så får hvert nytt år de samme oppgavene.</p>';
    return '<div class="hist">' + list.map(function (x) {
      var when = x.days !== '' || x.from ? ' · ' + daysText(x.days, x.from) : '', fl = x.shared ? ' <span class="chip c-info sh">felles</span>' : '';
      if (x.g) return '<div class="dm-n tl-gline">' + esc(x.name) + fl + when + (x.manual ? ' · krysses av selv' : '') + (x.after ? ' · etter delmål ' + esc(x.after) : '') + '</div>';
      if (x.q) return '<div><span class="tl-ic q">?</span> Avklar: ' + esc(x.name) + fl + (x.auto ? ' · fylles fra året' : x.who ? ' · spør ' + esc(x.who) : '') + (x.felt ? ' · {' + esc(x.felt) + '}' : '') + '</div>';
      return '<div>' + esc(x.name) + fl + when + (x.after ? ' · etter ' + esc(x.after) : '') + (x.need ? ' · trenger ' + esc(x.need) : '') + '</div>';
    }).join('') + '</div>';
  }

  // ---- v15/v16: named deadlines (Frister) -------------------------------------------------------
  // Serier.frister = [{id, navn, for, grupper, notat, hvordan, retning, enhet, dager, ukedag, uka, fast, fra, tid, paminnelse, purring}].
  // Runder.frister = {id: date} set by hand for one year; Runder.frist_status = {id: {utenom, levert, paminnet, purret}}.
  // Same date rules as deadlineDate_() in Kode.gs:
  //   hvordan 'fast': fast = 'MM-DD' every year.
  //   hvordan 'rel': retning 'for'/'etter', enhet 'dager' / 'uker' / 'arbeidsdager' / 'ukedag' (ukedag 1 = Monday;
  //   uka = 'ja': that weekday in the week before/after). v15 rules ('for', 'etter', 'ukedag_for', 'ukedag_etter') still work.
  //   fra = 'dato' (the date or start), 'slutt' (a process's end) or another deadline's id.
  var DL_FOR = { prosjekter: 'Prosjektene', sokere: 'Søkerne', mentorer: 'Mentorene', panelet: 'Panelet', meg: 'Meg', andre: 'Andre' };
  // v45: a deadline for the panel. pgrupper: who (panel / taler / begge / velg = picked for each year in frist_status.valgt);
  // psvar (Avansert): which answers to the invitation count (default 'ja'). honorar 'ja' = "Koble til honorar":
  // a person counts as delivered when the Honorar column has an answer (Vil ha / Vil ikke); nothing else is stored.
  var DL_PGROUPS = { panel: 'Panelistene', taler: 'Foredragsholderne', begge: 'Begge', velg: 'Velg personer' };
  var DL_PSVAR = { ja: 'Sa ja', kontaktet: 'Alle kontaktet', venter: 'Ikke svart', nei: 'Sa nei', alle: 'Alle på listen' };
  var DL_GROUPS = { aktive: 'Alle aktive', p1: '1. år', p2: '2. år', pameldt: 'Påmeldt til denne' };
  var DL_UNITS = { dager: 'dager', uker: 'uker', arbeidsdager: 'arbeidsdager', ukedag: 'ukedag' };
  var DL_DAYS = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];
  function deadlineList(s) { try { var l = JSON.parse((s && s.frister) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  function ownDeadlines(r) { try { return JSON.parse((r && r.frister) || '{}') || {}; } catch (e) { return {}; } }
  function dlState(r) { try { return JSON.parse((r && r.frist_status) || '{}') || {}; } catch (e) { return {}; } }
  function weekday(d) { var p = d.split('-').map(Number); return (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7 + 1; }
  function isWeekend(d) { return !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && weekday(d) >= 6; }
  function fmtDateW(d) { return d ? DL_DAYS[weekday(d) - 1].slice(0, 3) + '. ' + fmtDate(d) : ''; }
  function weekendWarn(d) { return isWeekend(d) ? ' <span class="chip c-late" title="Lander på en ' + DL_DAYS[weekday(d) - 1] + '">⚠ ' + DL_DAYS[weekday(d) - 1] + '</span>' : ''; }
  function dlRule(f) {
    if (f.hvordan === 'fast') return { fast: true };
    if (f.hvordan === 'rel') return { dir: f.retning === 'etter' ? 1 : -1, unit: f.enhet || 'dager', n: Number(f.dager) || 0, wd: Number(f.ukedag) || 1, week: weeksOf(f.uka) };
    return { dir: /etter$/.test(f.hvordan || '') ? 1 : -1, unit: /^ukedag/.test(f.hvordan || '') ? 'ukedag' : 'dager', n: Number(f.dager) || 0, wd: Number(f.ukedag) || 1, week: null };
  }
  // v28: a weekday rule's week: '' = the nearest such weekday (null); a number = N weeks before/after
  // (0 = the same week); 'ja' (before v28) = 1. Same as weeksOf_() in Kode.gs.
  function weeksOf(uka) { return uka === 'ja' ? 1 : /^\d+$/.test(String(uka || '')) ? Number(uka) : null; }
  function deadlineDate(f, r, refDate) {
    var x = dlRule(f);
    if (x.fast) return /^\d{2}-\d{2}$/.test(f.fast || '') && /^\d{4}$/.test(String(r.aar)) ? r.aar + '-' + f.fast : '';
    var ref = refDate(f.fra || 'dato');
    if (!ref) return '';
    if (x.unit === 'dager') return addDays(ref, x.dir * x.n);
    if (x.unit === 'uker') return addDays(ref, x.dir * 7 * x.n);
    var d = ref, i;
    if (x.unit === 'arbeidsdager') { var left = x.n; while (left > 0) { d = addDays(d, x.dir); if (weekday(d) <= 5) left--; } return d; }
    if (x.week !== null) return addDays(ref, 1 - weekday(ref) + x.dir * 7 * x.week + x.wd - 1);   // v28: N weeks
    for (i = 0; i < 7; i++) { d = addDays(d, x.dir); if (weekday(d) === x.wd) return d; }
    return '';
  }
  // {id: date} for one year; useOwn false = the standard dates (ignoring dates changed by hand).
  // extra = one deadline being edited (preview before it is saved).
  function runDeadlineDates(r, s, useOwn, extra) {
    var list = deadlineList(s), by = {}, out = {}, own = useOwn === false ? {} : ownDeadlines(r);
    list.forEach(function (f) { by[f.id] = f; });
    if (extra) by[extra.id] = extra;
    var calc = function (id, depth) {
      if (out[id] !== undefined) return out[id];
      if (depth > 20 || !by[id]) return '';
      out[id] = own[id] || deadlineDate(by[id], r, function (ref) { return ref === 'dato' ? r.dato || '' : ref === 'slutt' ? r.sluttdato || r.dato || '' : calc(ref, depth + 1); });
      return out[id];
    };
    Object.keys(by).forEach(function (id) { calc(id, 0); });
    return out;
  }
  function dlNameOf(s, id) { var f = id && deadlineList(s).find(function (x) { return x.id === id; }); return f ? f.navn : ''; }
  function dlDateByName(r, s, name) {
    var f = deadlineList(s).find(function (x) { return String(x.navn || '').trim().toLowerCase() === String(name).trim().toLowerCase(); });
    return f ? runDeadlineDates(r, s)[f.id] || '' : '';
  }
  function refName(s, fra) { return fra === 'slutt' ? 'sluttdatoen' : !fra || fra === 'dato' ? (s ? s.navn : 'datoen') : (dlNameOf(s, fra) || '(slettet frist)'); }
  function ruleText(f, s) {
    var x = dlRule(f);
    if (x.fast) { var m = String(f.fast || '').split('-'); return m.length === 2 ? 'fast ' + Number(m[1]) + '. ' + MONTHS[Number(m[0]) - 1] + ' hvert år' : 'fast dato mangler'; }
    var ref = refName(s, f.fra), side = x.dir < 0 ? 'før ' : 'etter ';
    if (x.unit === 'ukedag') return DL_DAYS[x.wd - 1] + 'en ' + (x.week === null ? side : x.week === 0 ? 'samme uke som ' : x.week === 1 ? 'i uka ' + side : x.week + ' uker ' + side) + ref;   // v28
    if (!x.n) return 'samme dag som ' + ref;
    return x.n + ' ' + (x.unit === 'uker' ? (x.n === 1 ? 'uke' : 'uker') : x.unit === 'arbeidsdager' ? (x.n === 1 ? 'arbeidsdag' : 'arbeidsdager') : (x.n === 1 ? 'dag' : 'dager')) + ' ' + side + ref;
  }
  function daysLeft(dt) { return Math.round((Date.parse(dt) - Date.parse(today())) / 864e5); }
  function dlStatus(dt) {
    if (!dt) return '<span class="chip c-na">ingen dato</span>';
    var n = daysLeft(dt);
    return n < 0 ? '<span class="chip c-done">✓ passert</span>' : n === 0 ? '<span class="chip c-late">i dag</span>' : '<span class="chip ' + (n <= 14 ? 'c-prog' : 'c-info') + '">om ' + n + (n === 1 ? ' dag' : ' dager') + '</span>';
  }
  function dlForText(f) {
    if (f['for'] === 'panelet') { var w = f.pgrupper || 'panel', sv = f.psvar || 'ja'; return 'Panelet: ' + (DL_PGROUPS[w] || w).toLowerCase() + (w === 'velg' ? '' : sv === 'ja' ? ' som sa ja' : ' (' + (DL_PSVAR[sv] || sv).toLowerCase() + ')') + (f.honorar === 'ja' ? ' · honorar' : ''); }   // v45
    return (DL_FOR[f['for']] || '') + (f['for'] === 'prosjekter' && f.grupper && f.grupper !== 'aktive' ? ': ' + (DL_GROUPS[f.grupper] || f.grupper) : '');
  }
  function dlHon(f) { return f && f['for'] === 'panelet' && f.honorar === 'ja'; }   // v45
  function dlIsProj(f) { return f && f['for'] === 'prosjekter'; }
  function dlForChip(f) { return f['for'] ? '<span class="chip c-info">' + esc(dlForText(f)) + '</span>' : ''; }
  // Who a deadline is for this year (projects or applicants), before and after the ones unticked for this year.
  function dlGroup(f, r) {
    var d = state.d;
    if (f['for'] === 'sokere') return d.Søkere.filter(function (a) { return a.soknadsaar === r.aar && (a.status === 'Aktiv' || !a.status); });
    if (f['for'] === 'mentorer') {   // v45: one tick per mentor on the active projects (id 'm:<name>')
      var seen = {}, ms = [];
      d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; }).forEach(function (p) {
        projMentors(p).forEach(function (c) { var k = 'm:' + String(c.navn || '').trim().toLowerCase(); if (!c.navn || seen[k]) return; seen[k] = 1; ms.push({ id: k, kortnavn: shortPerson(c.navn), leder: c.navn, epost: c.epost || emailOf(c.navn) }); });
      });
      return ms;
    }
    if (f['for'] === 'panelet') {   // v45: the people in the year's panel list (id = panelKey)
      var who = f.pgrupper || 'panel', sv = f.psvar || 'ja';
      return panelOf(r).filter(function (e) {
        if (!e || !e.navn) return false;
        var tal = e.rolle === 'taler';
        if (who === 'panel' && tal || who === 'taler' && !tal) return false;
        if (who === 'velg') return true;
        var v = panelSvar(e);
        return sv === 'alle' ? true : sv === 'kontaktet' ? !!v : sv === 'venter' ? v === 'Venter' : sv === 'nei' ? v === 'Nei' : v === 'Ja';
      }).map(function (e) { return { id: panelKey(e), kortnavn: shortPerson(e.navn), leder: e.navn, epost: e.epost || emailOf(e.navn), p: e }; });
    }
    if (f['for'] !== 'prosjekter') return [];
    var g = f.grupper || 'aktive';
    if (g === 'pameldt') return d.Deltakelse.filter(function (x) { return x.runde_id === r.id && ['Påmeldt', 'Deltatt', 'Alternativ'].indexOf(x.status) >= 0; }).map(function (x) { return byId('Prosjekter', x.prosjekt_id); }).filter(Boolean);
    return d.Prosjekter.filter(function (p) { return g === 'p1' ? p.fase === '1. år' : g === 'p2' ? p.fase === '2. år' : ACTIVE.indexOf(p.fase) >= 0; });
  }
  function dlMembers(f, r) {
    var st = dlState(r)[f.id] || {}, out = st.utenom || [], g = dlGroup(f, r).filter(function (x) { return out.indexOf(x.id) < 0; });
    if (f['for'] === 'panelet' && f.pgrupper === 'velg') { var v = st.valgt || []; g = g.filter(function (x) { return v.indexOf(x.id) >= 0; }); }   // v45
    return g;
  }
  // v45: who has delivered. A deadline linked to honorar reads the Honorar column instead of the stored ticks.
  function dlLev(f, r, st) {
    if (dlHon(f)) { var o = {}; panelOf(r).forEach(function (e) { if (e && (e.honorar === 'ja' || e.honorar === 'nei')) o[panelKey(e)] = e.honorar_dato || today(); }); return o; }
    return ((st || dlState(r))[f.id] || {}).levert || {};
  }
  function dlMissing(f, r) { var lev = dlLev(f, r); return dlMembers(f, r).filter(function (x) { return !lev[x.id]; }); }
  // "Navn <epost>; …" for the leaders (and contact persons) of the ones who have not delivered.
  function dlMailList(f, r) {
    var out = [], seen = {};
    var add = function (navn, epost) { epost = String(epost || '').trim(); if (epost && !seen[epost.toLowerCase()]) { seen[epost.toLowerCase()] = 1; out.push(fmtAddr({ navn: navn, epost: epost })); } };
    dlMissing(f, r).forEach(function (x) { add(x.leder, x.epost); if (x.kontakter !== undefined) projActive(x).filter(isKp).forEach(function (c) { add(c.navn, c.epost); }); });
    return out.join('; ');
  }
  // Reminders before (paminnelse, off until set) and after (purring, default the day after) a deadline,
  // for the ones who have not delivered. Shown on Oversikt and the year page until marked as done.
  function dlReminders(onlyRun) {
    var out = [], t = today();
    state.d.Runder.filter(function (r) { return r.arkivert !== 'ja' && (!onlyRun || r.id === onlyRun); }).forEach(function (r) {
      var s = byId('Serier', r.serie_id), list = deadlineList(s);
      if (!list.length) return;
      var dates = runDeadlineDates(r, s), st = dlState(r);
      list.forEach(function (f) {
        var dt = dates[f.id], my = st[f.id] || {};
        if (!dt || !dlGroup(f, r).length) return;
        var missing = dlMissing(f, r);
        if (!missing.length) return;
        if (f.paminnelse !== undefined && f.paminnelse !== '' && !my.paminnet && t >= addDays(dt, -Number(f.paminnelse)) && t <= dt) out.push({ r: r, s: s, f: f, kind: 'paminnelse', date: dt, missing: missing });
        var pd = f.purring === undefined ? '1' : f.purring;
        if (pd !== '' && !my.purret && t >= addDays(dt, Number(pd))) out.push({ r: r, s: s, f: f, kind: 'purring', date: dt, missing: missing });
      });
    });
    return out;
  }
  function dlReminderHtml(x) {
    var who = x.missing.map(function (m) { return m.kortnavn; }).join(', ');
    return '<div class="task dl-rem"><span class="lock" aria-hidden="true">' + (x.kind === 'purring' ? '⏰' : '🔔') + '</span><div class="t"><div class="tt">' + (x.kind === 'purring' ? 'Purre på' : 'Påminn om') + ' ' + esc(x.f.navn) + ' (' + esc(x.s.navn + ' ' + x.r.aar) + ')</div>' +
      '<div class="meta">Ikke levert: ' + esc(who) + ' · frist ' + esc(fmtDateW(x.date)) + '</div></div>' +
      '<div class="right row wrap"><button type="button" class="btn small" data-dlmail="' + esc(x.r.id + '|' + x.f.id) + '">Kopier e-postliste</button><button type="button" class="btn small ghost" data-dlrem="' + esc(x.r.id + '|' + x.f.id + '|' + x.kind) + '">Ferdig</button></div></div>';
  }
  function dlSaveState(r, fid, change, msg) {
    var st = dlState(r); st[fid] = Object.assign({}, st[fid] || {}, change);
    save('Runder', [{ id: r.id, frist_status: JSON.stringify(st) }]).then(function () { if (msg) toast(msg); state.keepScroll = true; render(); });
  }
  // v27: a delivery also ticks the linked group tasks (d) and milepæler (a); a notice says what, with Angre.
  // v36: a tick shows at once. The ticks of one year are saved together 1.2 s after the last click (dlFlush),
  // so several projects can be ticked in a row. dlQueue: {runId: {timer, json (frist_status), tasks: {id: row}, pam: {projectId: on}}}.
  var dlQueue = {}, dlChain = Promise.resolve();
  // v43: dlLatest {runId: {json, tasks, n}} = the newest ticks on the screen, kept until every save for that year
  // (also ones already waiting in dlChain, n of them) is done, and put back after each save step.
  var dlLatest = {};
  function dlKeep(rid) {
    var L = dlLatest[rid], r = byId('Runder', rid); if (!L || !r) return;
    r.frist_status = L.json;
    Object.keys(L.tasks).forEach(function (k) { var t = byId('Oppgaver', k); if (t) Object.assign(t, L.tasks[k]); });
  }
  function dlToggleLevert(arg, quiet) {
    var p0 = arg.split('|'), r0 = byId('Runder', p0[0]), s0 = r0 && byId('Serier', r0.serie_id), f0 = s0 && deadlineList(s0).find(function (x) { return x.id === p0[1]; });
    if (dlHon(f0)) { honorarPick(p0[0], p0.slice(2).join('|')); return; }   // v45: the tick is the honorar answer
    var p = arg.split('|'), r = byId('Runder', p[0]), s = r && byId('Serier', r.serie_id), st = dlState(r), lev = Object.assign({}, (st[p[1]] || {}).levert || {});
    if (p.length > 3) p = [p[0], p[1], p.slice(2).join('|')];   // v45: a panel key can hold '|'
    var on = !lev[p[2]], before = linkSnap(p[2], r, 'frist', p[1]);
    if (lev[p[2]]) delete lev[p[2]]; else lev[p[2]] = today();
    st[p[1]] = Object.assign({}, st[p[1]] || {}, { levert: lev });
    var g = syncGroupsFromDeadline(r, p[1], p[2], on);
    var q = dlQueue[r.id] || (dlQueue[r.id] = { tasks: {}, pam: {} });
    r.frist_status = q.json = JSON.stringify(st);
    var L = dlLatest[r.id] || (dlLatest[r.id] = { tasks: {}, n: 0 }); L.json = q.json;   // v43
    g.rows.forEach(function (row) { var t = byId('Oppgaver', row.id); if (t) Object.assign(t, row); q.tasks[row.id] = Object.assign(q.tasks[row.id] || {}, row); L.tasks[row.id] = Object.assign(L.tasks[row.id] || {}, row); });
    var msg = g.msg.concat(linkDiff(before, linkSnap(p[2], r, 'frist', p[1]), on));
    // v36: a sign-up deadline (Påmeldingsfrist) also signs the project up, and unticking takes a Påmeldt away again
    var f = s && deadlineList(s).find(function (x) { return x.id === p[1]; });
    if (f && f.pamelding === 'ja' && byId('Prosjekter', p[2])) {
      var a = state.d.Deltakelse.find(function (x) { return x.runde_id === r.id && x.prosjekt_id === p[2]; });
      q.pam[p[2]] = on;
      if (on && !a) msg.push(shortName(p[2]) + ' er meldt på');
      if (!on && a && a.status === 'Påmeldt') msg.push(shortName(p[2]) + ' er ikke påmeldt lenger');
    }
    clearTimeout(q.timer); q.timer = setTimeout(function () { dlFlush(r.id); }, 1200);
    state.keepScroll = true; render();
    if (msg.length && !quiet) toast(msg.join(' · '), function () { dlToggleLevert(arg, true); });
    else if (quiet) toast('Angret');
  }
  function dlFlush(rid) {
    var q = dlQueue[rid]; if (!q) return dlChain;
    delete dlQueue[rid]; clearTimeout(q.timer);
    if (dlLatest[rid]) dlLatest[rid].n++;   // v43
    var keep = function (x) { dlKeep(rid); return x; };
    dlChain = dlChain.then(function () {
      var d = state.d, rows = Object.keys(q.tasks).map(function (k) { return q.tasks[k]; }), add = [], del = [];
      Object.keys(q.pam).forEach(function (pid) {
        var a = d.Deltakelse.find(function (x) { return x.runde_id === rid && x.prosjekt_id === pid; });
        if (q.pam[pid] && !a) add.push({ runde_id: rid, prosjekt_id: pid, status: 'Påmeldt' });
        else if (!q.pam[pid] && a && a.status === 'Påmeldt') del.push(a.id);
      });
      return save('Runder', [{ id: rid, frist_status: q.json }]).then(keep)
        .then(function () { return rows.length ? save('Oppgaver', rows).then(keep) : null; })
        .then(function () { return add.length || del.length ? save('Deltakelse', add, del) : null; })
        .then(function () {
          // Clicks made while this was saving (v43: also ones already waiting to be saved) must not be undone on the screen.
          dlKeep(rid);
          var L = dlLatest[rid]; if (L && --L.n <= 0 && !dlQueue[rid]) delete dlLatest[rid];
          state.keepScroll = true; render();
        });
    }).catch(function () { var L = dlLatest[rid]; if (L && --L.n <= 0 && !dlQueue[rid]) delete dlLatest[rid]; });
    return dlChain;
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') Object.keys(dlQueue).forEach(dlFlush); });
  function dlReminderDone(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), ch = {};
    ch[p[2] === 'purring' ? 'purret' : 'paminnet'] = today();
    dlSaveState(r, p[1], ch, 'Merket som gjort');
  }
  function dlCopyMail(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), s = r && byId('Serier', r.serie_id), f = s && deadlineList(s).find(function (x) { return x.id === p[1]; });
    var list = f ? dlMailList(f, r) : '';
    if (!list) { toast('Ingen e-postadresser å kopiere'); return; }
    copyText(list);
  }
  // v17: the event itself as a thick line among the deadlines (a process gets one for the start and one for the end).
  function eventMarks(r, s) {
    if (!r || !r.dato) return [];
    if (artOf(s) === 'prosess') return [{ dt: r.dato, label: s.navn + ' ' + r.aar + ' starter' }].concat(r.sluttdato ? [{ dt: r.sluttdato, label: s.navn + ' ' + r.aar + ' slutter' }] : []);
    return [{ dt: r.dato, label: s.navn + ' ' + r.aar }];
  }
  function eventLine(m, link) {
    return '<div class="dl-event"><span>' + (link ? '<button class="plink" data-go="runde/' + esc(link) + '">' + esc(m.label) + '</button>' : esc(m.label)) + ' · ' + esc(fmtDateW(m.dt)) + '</span></div>';
  }
  // Deadline rows (html) and event lines merged by date; an event line comes before deadlines on the same day.
  function withEvents(rows, marks) {
    var out = [];
    rows.forEach(function (x) {
      marks.filter(function (m) { return !m.used && x.dt && m.dt <= x.dt; }).forEach(function (m) { m.used = 1; out.push(m.html); });
      out.push(x.html);
    });
    marks.filter(function (m) { return !m.used; }).forEach(function (m) { out.push(m.html); });
    return out.join('');
  }
  function sortedDeadlines(s, dates) { return deadlineList(s).slice().sort(function (a, b) { return (dates[a.id] || '9999') < (dates[b.id] || '9999') ? -1 : (dates[a.id] || '9999') > (dates[b.id] || '9999') ? 1 : 0; }); }
  // The year page: every deadline this year, sorted by date, with "levert" ticks and reminders.
  function runDeadlinesPanel(r, s) {
    var list = deadlineList(s);
    var dates = runDeadlineDates(r, s), std = runDeadlineDates(r, s, false), own = ownDeadlines(r), st = dlState(r);
    var rems = dlReminders(r.id);
    return '<section class="panel"><h2>Frister ' + esc(r.aar) + '</h2>' + (rems.length ? '<div class="tasklist">' + rems.map(dlReminderHtml).join('') + '</div>' : '') +
      (list.length ? '<div class="dl-list">' + withEvents(sortedDeadlines(s, dates).map(function (f) {
        var dt = dates[f.id], changed = own[f.id] ? ' <span class="chip c-alt">endret i år</span>' : dt !== std[f.id] ? ' <span class="chip c-alt">flyttet</span>' : '';
        var lev = dlLev(f, r, st), hon = dlHon(f), velg = f['for'] === 'panelet' && f.pgrupper === 'velg';
        var mem = dlMembers(f, r);   // v45 (also Velg personer)
        var hv = function (x) { var e = x.p || {}; return hon && lev[x.id] ? (e.honorar === 'ja' ? ' · vil ha' : ' · vil ikke') : ''; };
        // v36: when everyone has delivered, the deadline folds to one line marked done; "Vis prosjektene" opens it.
        var done = mem.length > 0 && mem.every(function (x) { return lev[x.id]; }), dk = r.id + '|' + f.id, open = !!(state.dlOpen && state.dlOpen[dk]);
        var ticks = !mem.length ? (velg ? '<small class="dl-note">Ingen er valgt for ' + esc(r.aar) + ' ennå. Trykk Rediger og velg «Bare i ' + esc(r.aar) + '».</small>' : '') : done && !open ? '<div class="dl-ticks"><button type="button" class="plink" data-dlopen="' + esc(dk) + '">' + (dlIsProj(f) ? 'Vis prosjektene' : 'Vis alle') + ' (' + mem.length + ')</button></div>' :
          '<div class="dl-ticks"><span class="dm-m">' + (hon ? 'Svart' : 'Levert') + ' ' + mem.filter(function (x) { return lev[x.id]; }).length + '/' + mem.length + ':</span> ' + mem.map(function (x) {
          return '<button type="button" class="chip ' + (lev[x.id] ? 'c-done' : 'c-na') + ' dl-tick" data-dllev="' + esc(r.id + '|' + f.id + '|' + x.id) + '" aria-pressed="' + !!lev[x.id] + '">' + (lev[x.id] ? '✓ ' : '') + esc(x.kortnavn) + esc(hv(x)) + '</button>';
        }).join(' ') + (done ? ' <button type="button" class="plink" data-dlopen="' + esc(dk) + '">Skjul</button>' : '') + '</div>';
        return '<div class="dl-item' + (done ? ' dl-done' : '') + '"><div class="dl-date"><b>' + esc(fmtDateW(dt) || '–') + '</b>' + (f.tid ? '<small>kl. ' + esc(f.tid) + '</small>' : '') + '</div>' +
          '<div class="dl-main"><b>' + esc(f.navn) + '</b>' + changed + ' ' + dlForChip(f) + weekendWarn(dt) +
          '<small class="dl-note">' + esc(ruleText(f, s)) + (own[f.id] && std[f.id] ? ' · standard: ' + esc(fmtDateW(std[f.id])) : '') + (f.notat ? ' · ' + esc(f.notat) : '') + '</small>' + linksToDeadline(s, f.id, r.id) + ticks + '</div>' +
          '<div class="dl-side">' + (done ? '<span class="chip c-done">✓ Alle ' + (hon ? 'har svart' : 'levert') + '</span>' : dlStatus(dt)) + '<button type="button" class="btn small ghost" data-dledit="' + esc(s.id + '|' + f.id + '|' + r.id) + '">Rediger</button></div></div>';
      }).map(function (html, i) { var f = sortedDeadlines(s, dates)[i]; return { dt: dates[f.id], html: html }; }), eventMarks(r, s).map(function (m) { return { dt: m.dt, html: eventLine(m) }; })) + '</div>' : '<div class="empty">Ingen frister ennå.</div>') +
      '<div class="row wrap"><button type="button" class="btn small" data-dledit="' + esc(s.id + '||' + r.id) + '">+ Ny frist</button></div></section>';
  }
  // The activity page: the rules, sorted by this year's date when there is a current year.
  function seriesDeadlinesPanel(s, r) {
    var list = deadlineList(s), dates = r ? runDeadlineDates(r, s) : {};
    var sorted = sortedDeadlines(s, dates);
    return '<section class="panel"><h2>Frister</h2>' + (list.length ? '<div class="dl-list">' + withEvents(sorted.map(function (f) {
      return '<div class="dl-item"><div class="dl-date">' + (r && dates[f.id] ? '<b>' + esc(fmtDateW(dates[f.id])) + '</b><small>' + esc(r.aar) + '</small>' : '<b>–</b>') + '</div>' +
        '<div class="dl-main"><b>' + esc(f.navn) + '</b> ' + dlForChip(f) + (r ? weekendWarn(dates[f.id]) : '') + '<small class="dl-note">' + esc(ruleText(f, s)) + (f.tid ? ' · kl. ' + esc(f.tid) : '') + (f.notat ? ' · ' + esc(f.notat) : '') + '</small></div>' +
        '<div class="dl-side"><button type="button" class="btn small ghost" data-dledit="' + esc(s.id + '|' + f.id + '|' + (r ? r.id : '')) + '">Rediger</button></div></div>';
    }).map(function (html, i) { return { dt: r ? dates[sorted[i].id] : '', html: html }; }), eventMarks(r, s).map(function (m) { return { dt: m.dt, html: eventLine(m, r.id) }; })) + '</div>' : '<div class="empty">Ingen frister ennå. Legg inn frister som påmeldingsfrist eller innleveringsfrist, så kan oppgavene regnes fra dem.</div>') +
      '<div class="row wrap"><button type="button" class="btn small" data-dledit="' + esc(s.id + '||' + (r ? r.id : '')) + '">+ Ny frist</button></div></section>';
  }

  // One deadline in a drawer, with click buttons. arg = "serieId|deadlineId (empty = new)|runId (optional)".
  // From a year page it asks first: "Bare i <år>" (default: the date and who, this year only) or "Alle år" (the rule).
  function editDeadline(arg) {
    var p = arg.split('|'), s = byId('Serier', p[0]), r = p[2] ? byId('Runder', p[2]) : null;
    if (!s) return;
    var old = p[1] ? deadlineList(s).find(function (x) { return x.id === p[1]; }) : null;
    var f = old ? Object.assign({}, old) : { id: 'f' + Date.now().toString(36), navn: '', 'for': 'prosjekter', grupper: 'aktive', notat: '', hvordan: 'rel', retning: 'for', enhet: 'dager', dager: '7', ukedag: '1', uka: '', fast: '', fra: 'dato', tid: '', paminnelse: '', purring: '1' };
    if (f.hvordan !== 'fast' && f.hvordan !== 'rel') { var x0 = dlRule(f); f.hvordan = 'rel'; f.retning = x0.dir > 0 ? 'etter' : 'for'; f.enhet = x0.unit; }   // a v15 rule opens in the v16 shape
    if (f.purring === undefined) f.purring = '1';
    if (f.paminnelse === undefined) f.paminnelse = '';
    var mode = r && old ? 'aar' : 'alle';
    var proc = artOf(s) === 'prosess';
    var own = r ? ownDeadlines(r) : {}, st = r ? dlState(r) : {}, out = ((st[f.id] || {}).utenom || []).slice(), ownDate = own[f.id] || '';
    var valgt = ((st[f.id] || {}).valgt || []).slice(), adv = 0;   // v45
    var demo = r || (state.d.Runder.filter(function (x) { return x.serie_id === s.id && x.arkivert !== 'ja'; })[0]) || null;
    var segBtns = function (key, opts, cur) { return '<span class="seg">' + Object.keys(opts).map(function (k) { return '<button type="button" data-dlk="' + key + '" data-dlv="' + esc(k) + '" aria-pressed="' + (String(cur) === k) + '">' + esc(opts[k]) + '</button>'; }).join('') + '</span>'; };
    var row = function (label, html) { return '<div class="dl-q"><span class="dl-lab">' + esc(label) + '</span><div class="row wrap">' + html + '</div></div>'; };
    var preview = function () {
      if (!demo) return '<p class="dl-preview empty">Forhåndsvisning kommer når aktiviteten har et år med dato.</p>';
      var dt = mode === 'aar' ? ownDate || runDeadlineDates(demo, s, false, f)[f.id] : runDeadlineDates(demo, s, false, f)[f.id];
      return '<p class="dl-preview">' + (dt ? 'I ' + esc(demo.aar) + ': <b>' + esc(fmtDateW(dt)) + (f.tid ? ' kl. ' + esc(f.tid) : '') + '</b> (' + (daysLeft(dt) < 0 ? 'passert' : 'om ' + daysLeft(dt) + ' dager') + ')' + (isWeekend(dt) ? ' <span class="chip c-late">⚠ Lander på en ' + DL_DAYS[weekday(dt) - 1] + '</span>' : '') : 'Ingen dato ennå' + (demo.dato ? '' : ' (året har ingen dato)')) + '</p>';
    };
    var body = function () {
      var html = r && old ? row('Endre', segBtns('mode', (function () { var o = {}; o.aar = 'Bare i ' + r.aar; o.alle = 'Alle år'; return o; })(), mode)) : '';
      if (mode === 'aar') {
        var group = dlGroup(f, r), velg = f['for'] === 'panelet' && f.pgrupper === 'velg';   // v45: Velg personer ticks who is on it
        html += '<label class="f">Dato i ' + esc(r.aar) + '<input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" data-dlk="ownDate" value="' + esc(ownDate || runDeadlineDates(r, s, false)[f.id] || '') + '"></label>' +
          (group.length ? '<div class="cl"><span class="group-h">' + (velg ? 'Velg hvem i ' : 'Gjelder i ') + esc(r.aar) + '</span>' + group.map(function (x) { return '<label><input type="checkbox" ' + (velg ? 'data-dlvalg' : 'data-dlout') + '="' + esc(x.id) + '"' + ((velg ? valgt.indexOf(x.id) >= 0 : out.indexOf(x.id) < 0) ? ' checked' : '') + '> ' + esc(x.kortnavn) + '</label>'; }).join('') + '</div>' : '');
        return html + preview();
      }
      html += '<label class="f">Navn<input type="text" data-dlk="navn" value="' + esc(f.navn) + '" placeholder="F.eks. Påmeldingsfrist"></label>' +
        row('For hvem', segBtns('for', DL_FOR, f['for'] || '')) +
        (f['for'] === 'prosjekter' ? row('Hvilke prosjekter', segBtns('grupper', DL_GROUPS, f.grupper || 'aktive')) +
          '<label class="check"><input type="checkbox" data-dlpam="1"' + (f.pamelding === 'ja' ? ' checked' : '') + '> Påmeldingsfrist: et kryss melder prosjektet på (Påmeldt)</label>' : '') +   // v36
        (f['for'] === 'panelet' ? row('Hvem i panelet', segBtns('pgrupper', DL_PGROUPS, f.pgrupper || 'panel')) +   // v45
          (f.pgrupper === 'velg' ? '<p class="empty">Du velger personene for hvert år: trykk Rediger på fristen på årssiden og velg «Bare i året».</p>' :
            !adv && (f.psvar || 'ja') === 'ja' ? '<p class="empty">Bare de som har sagt ja. <button type="button" class="plink" data-dlk="adv" data-dlv="1">Avansert</button></p>' :
            row('Svar på invitasjonen', segBtns('psvar', DL_PSVAR, f.psvar || 'ja'))) +
          '<label class="check"><input type="checkbox" data-dlhon="1"' + (f.honorar === 'ja' ? ' checked' : '') + '> Koble til honorar: et kryss er svaret på om de vil ha honorar (Vil ha / Vil ikke), det samme som Honorar-kolonnen i Panelet</label>' : '') +
        row('Når', segBtns('hvordan', { fast: 'Fast dato hvert år', rel: 'Før eller etter noe' }, f.hvordan));
      if (f.hvordan === 'fast') {
        var m = String(f.fast || '').split('-');
        html += '<label class="f">Dag og måned<input type="text" data-dlk="fast" value="' + esc(m.length === 2 ? Number(m[1]) + '.' + Number(m[0]) : '') + '" placeholder="15.3" inputmode="decimal"></label>';
      } else {
        var refs = {}; refs.dato = proc ? s.navn + ' (start)' : s.navn + ' (datoen)';
        if (proc) refs.slutt = s.navn + ' (slutt)';
        deadlineList(s).forEach(function (x) { if (x.id !== f.id && x.navn) refs[x.id] = x.navn; });
        html += row('Hvor mye', (f.enhet === 'ukedag' ? '' : '<input type="number" min="0" class="dl-n" data-dlk="dager" value="' + esc(f.dager) + '" aria-label="Antall">') + segBtns('enhet', DL_UNITS, f.enhet || 'dager')) +
          (f.enhet === 'ukedag' ? row('Hvilken dag', segBtns('ukedag', { 1: 'man', 2: 'tir', 3: 'ons', 4: 'tor', 5: 'fre', 6: 'lør', 7: 'søn' }, f.ukedag || '1')) +
            // v28: which week: nearest, same week (0), the week before/after (1), or a number of weeks
            row('Hvilken uke', (function () {
              var w = weeksOf(f.uka), side = f.retning === 'etter' ? 'etter' : 'før', cur = w === null ? '' : w <= 1 ? String(w) : 'n';
              var o = {}; o[''] = 'nærmeste'; o['0'] = 'samme uke'; o['1'] = 'uka ' + side; o.n = 'flere uker';
              return segBtns('uka', o, cur) + (cur === 'n' ? '<input type="number" min="2" class="dl-n" data-dlk="uka" value="' + esc(w) + '" aria-label="Antall uker"> uker ' + side : '');
            })()) : '') +
          row('Før / etter', segBtns('retning', { 'for': 'før', etter: 'etter' }, f.retning || 'for')) +
          row('Regnet fra', segBtns('fra', refs, f.fra || 'dato'));
      }
      html += '<div class="grid2"><label class="f">Klokkeslett (valgfritt)' + timeInput('', f.tid || '', ' data-dlk="tid"') + '</label><label class="f">Notat<input type="text" data-dlk="notat" value="' + esc(f.notat || '') + '" placeholder="Valgfritt"></label></div>';
      if (['prosjekter', 'sokere', 'mentorer', 'panelet'].indexOf(f['for']) >= 0) {   // v45: + mentors and the panel
        html += '<div class="dl-q"><span class="dl-lab">Påminnelser til de som ikke har levert</span>' +
          '<label class="check"><input type="checkbox" data-dlon="paminnelse"' + (f.paminnelse !== '' ? ' checked' : '') + '> Påminnelse før fristen, <input type="number" min="0" class="dl-n" data-dlk="paminnelse" value="' + esc(f.paminnelse === '' ? '3' : f.paminnelse) + '" aria-label="Dager før"> dager før</label>' +
          '<label class="check"><input type="checkbox" data-dlon="purring"' + (f.purring !== '' ? ' checked' : '') + '> Purring etter fristen, <input type="number" min="0" class="dl-n" data-dlk="purring" value="' + esc(f.purring === '' ? '1' : f.purring) + '" aria-label="Dager etter"> dager etter</label>' +
          '<p class="empty">Vises i Haster på Oversikt og på årssiden, med e-postlisten til dem som ikke har levert. Ingenting sendes av seg selv.</p></div>' +
          // v28: a follow-up task the morning after the deadline, only if someone hasn't delivered
          '<div class="dl-q"><span class="dl-lab">Oppfølging når fristen er ute</span>' +
          '<div class="grid2"><label class="f">Oppgave (tom = ingen)<input type="text" data-dlk="oppf_tittel" value="' + esc(f.oppf_tittel || '') + '" placeholder="F.eks. Meld på resten av prosjektene"></label>' +
          '<label class="f">Frist, dager etter fristen<input type="number" min="0" class="dl-n" data-dlk="oppf_dager" value="' + esc(f.oppf_dager === undefined || f.oppf_dager === '' ? '2' : f.oppf_dager) + '"></label></div>' +
          '<p class="empty">Lages morgenen etter fristen, bare hvis noen ikke har levert, og lister hvem. Den oppdateres når flere leverer, og lukker seg selv når alle har levert.</p></div>';
      }
      return html + preview();
    };
    openDrawer('<h2>' + (old ? esc(old.navn) : 'Ny frist') + (r && old ? ' ' + esc(r.aar) : '') + ' <small class="dm-m">' + esc(s.navn) + '</small></h2><div id="dlForm"></div>' +
      actions(old ? '<button type="button" class="btn danger" data-dldel="1">Slett fristen</button>' : ''),
      function () {
        if (mode === 'aar') {
          var std = runDeadlineDates(r, s, false)[f.id];
          if (ownDate && ownDate !== std) own[f.id] = ownDate; else delete own[f.id];
          st[f.id] = Object.assign({}, st[f.id] || {}, { utenom: out }, f['for'] === 'panelet' && f.pgrupper === 'velg' ? { valgt: valgt } : {});   // v45
          closeDrawer();
          save('Runder', [{ id: r.id, frister: JSON.stringify(own), frist_status: JSON.stringify(st) }]).then(function () { toast('Lagret for ' + r.aar + '. Oppgaver og frister som regnes fra den, er flyttet.'); render(); });
          return;
        }
        f.navn = String(f.navn || '').trim();
        if (!f.navn) { toast('Skriv et navn'); return; }
        f.oppf_tittel = String(f.oppf_tittel || '').trim();   // v28
        if (f.oppf_tittel && (f.oppf_dager === undefined || f.oppf_dager === '')) f.oppf_dager = '2';
        var list = deadlineList(s), clash = list.some(function (x) { return x.id !== f.id && String(x.navn).trim().toLowerCase() === f.navn.toLowerCase(); });
        if (clash) { toast('En annen frist heter det samme'); return; }
        if (f.hvordan === 'fast' && !f.fast) { toast('Skriv dag og måned, f.eks. 15.3'); return; }
        var i = list.findIndex(function (x) { return x.id === f.id; });
        if (i >= 0) list[i] = f; else list.push(f);
        var row2 = { id: s.id, frister: JSON.stringify(list) };
        // A renamed deadline keeps the tasks that count from it ("fra: …" in the task list).
        if (old && old.navn !== f.navn && s.oppgavemal) {
          var text = s.oppgavemal.split('\n').map(function (l) { return l.replace(/(\|\s*fra\s*:\s*)(.+)$/i, function (mm, a, b) { return b.trim() === old.navn ? a + f.navn : mm; }); }).join('\n');
          if (text !== s.oppgavemal) row2.oppgavemal = text;
        }
        closeDrawer();
        // v36: a deadline that just became a Påmeldingsfrist signs up the projects already ticked on it (years not archived)
        var pamAdd = [];
        if (f.pamelding === 'ja' && f['for'] === 'prosjekter' && !(old && old.pamelding === 'ja')) state.d.Runder.filter(function (x) { return x.serie_id === s.id && x.arkivert !== 'ja'; }).forEach(function (x) {
          Object.keys((dlState(x)[f.id] || {}).levert || {}).forEach(function (pid) {
            if (byId('Prosjekter', pid) && !state.d.Deltakelse.some(function (a) { return a.runde_id === x.id && a.prosjekt_id === pid; })) pamAdd.push({ runde_id: x.id, prosjekt_id: pid, status: 'Påmeldt' });
          });
        });
        save('Serier', [row2]).then(function () { return pamAdd.length ? save('Deltakelse', pamAdd) : null; }).then(function () {
          toast('Lagret. Åpne oppgaver flyttes etter den nye fristen.' + (pamAdd.length ? ' Meldt på: ' + pamAdd.map(function (a) { return shortName(a.prosjekt_id); }).join(', ') + '.' : '')); render();
        });
      });
    var box = $('dlForm'), dr = $('drawer');
    var draw = function () { box.innerHTML = body(); };
    var refreshPreview = function () { var pv = box.querySelector('.dl-preview'); if (pv) pv.outerHTML = preview(); };
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-dlk][data-dlv]'); if (!b) return;
      e.stopPropagation(); e.preventDefault();
      var k = b.dataset.dlk, v = b.dataset.dlv;
      if (k === 'mode') mode = v; else if (k === 'adv') adv = 1; else if (k === 'uka' && v === 'n') f.uka = weeksOf(f.uka) > 1 ? f.uka : '2'; else f[k] = v;   // v28
      draw();
    });
    box.addEventListener('input', function (e) {
      var el = e.target, k = el.dataset.dlk;
      if (el.dataset.dlpam) { f.pamelding = el.checked ? 'ja' : ''; return; }   // v36
      if (el.dataset.dlhon) { f.honorar = el.checked ? 'ja' : ''; return; }   // v45
      if (el.dataset.dlvalg) { var vid = el.dataset.dlvalg; valgt = valgt.filter(function (x) { return x !== vid; }); if (el.checked) valgt.push(vid); return; }
      if (el.dataset.dlout) {
        var id = el.dataset.dlout; out = out.filter(function (x) { return x !== id; }); if (!el.checked) out.push(id); return;
      }
      if (el.dataset.dlon) { var key = el.dataset.dlon, n = box.querySelector('input[data-dlk="' + key + '"]'); f[key] = el.checked ? (n.value || (key === 'purring' ? '1' : '3')) : ''; return; }
      if (!k) return;
      if (k === 'ownDate') ownDate = el.value;
      else if (k === 'fast') {
        var m = el.value.trim().match(/^(\d{1,2})[./-](\d{1,2})$/);
        f.fast = m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 1 && Number(m[1]) <= 31 ? ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : '';
      } else if (k === 'paminnelse' || k === 'purring') { var on = box.querySelector('input[data-dlon="' + k + '"]'); if (on && on.checked) f[k] = el.value; }
      else f[k] = el.classList.contains('tm') ? normTime(el.value) : el.value;
      refreshPreview();
    });
    var del = dr.querySelector('[data-dldel]');
    if (del) del.addEventListener('click', function (e) {
      e.stopPropagation();
      var users = deadlineList(s).filter(function (x) { return x.fra === f.id; });
      if (!window.confirm('Slette fristen «' + old.navn + '» for alle år?' + (users.length ? '\n' + users.map(function (x) { return x.navn; }).join(', ') + ' regnes fra den, og regnes da fra datoen i stedet.' : ''))) return;
      var list = deadlineList(s).filter(function (x) { return x.id !== f.id; }).map(function (x) { return x.fra === f.id ? Object.assign({}, x, { fra: 'dato' }) : x; });
      closeDrawer();
      save('Serier', [{ id: s.id, frister: JSON.stringify(list) }]).then(function () { toast('Fristen er slettet'); render(); });
    });
    draw();
  }

  // Oversikt: activities this month and next (events by date, processes that are running or start soon).
  function upcomingPanel() {
    var d = state.d, t = today(), p = t.split('-').map(Number);
    var end = new Date(Date.UTC(p[0], p[1] + 1, 0)).toISOString().slice(0, 10);   // the last day of next month
    var rows = d.Runder.filter(function (r) { return r.arkivert !== 'ja' && r.status !== 'avlyst' && r.dato; }).map(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return null;
      var proc = artOf(s) === 'prosess', stop = proc ? r.sluttdato || r.dato : r.dato;
      if (r.dato > end || stop < t) return null;
      if (!proc && runHeld(r)) return null;
      return { r: r, s: s, proc: proc, stop: stop, key: proc && r.dato <= t ? t : r.dato };
    }).filter(Boolean).sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    var rems = dlReminders();
    var body = rows.map(function (x) {
      var r = x.r, s = x.s, tasks = d.Oppgaver.filter(function (o) { return o.runde_id === r.id; }), done = tasks.filter(function (o) { return !openTask(o); }).length;
      var dates = runDeadlineDates(r, s), next = sortedDeadlines(s, dates).filter(function (f) { return dates[f.id] && dates[f.id] >= t; })[0];
      var signed = d.Deltakelse.filter(function (a) { return a.runde_id === r.id && (a.status === 'Påmeldt' || a.status === 'Deltatt'); }).length;
      var when = x.proc ? (r.dato <= t ? 'pågår, dag ' + (daysLeft(r.dato) * -1 + 1) + (r.sluttdato ? ' av ' + (Math.round((Date.parse(r.sluttdato) - Date.parse(r.dato)) / 864e5) + 1) : '') : 'starter ' + fmtDateW(r.dato)) : fmtDateW(r.dato) + (r.tid ? ' kl. ' + r.tid : '');
      var left = x.proc && r.dato <= t ? (r.sluttdato ? 'slutter ' + fmtDateW(r.sluttdato) : '') : daysLeft(r.dato) === 0 ? 'i dag' : 'om ' + daysLeft(r.dato) + ' dager';
      var meta = [esc(when), left ? esc(left) : '', x.proc ? '' : signed + ' påmeldt', tasks.length ? done + '/' + tasks.length + ' oppgaver' : '', next ? 'neste frist: ' + esc(next.navn) + ' ' + esc(fmtDateW(dates[next.id])) : ''].filter(Boolean);
      return '<div class="task"><span class="lock" aria-hidden="true">' + (x.proc ? '⟷' : '◆') + '</span><div class="t" data-go="runde/' + esc(r.id) + '"><div class="tt">' + esc(s.navn + ' ' + r.aar) + '</div><div class="meta">' + meta.join(' · ') + '</div></div></div>';
    }).join('');
    return '<section class="panel"><h2>Kommende</h2>' + (rems.length ? '<div class="tasklist">' + rems.map(dlReminderHtml).join('') + '</div>' : '') +
      (body ? '<div class="tasklist">' + body + '</div>' : '<div class="empty">Ingen aktiviteter denne eller neste måned.</div>') +
      '<div class="row wrap"><a class="btn small" href="#kalender/frister">Alle frister</a></div></section>';
  }
  // The Frister page: every deadline of every current activity year, one month at a time.
  function pageDeadlines() {
    var d = state.d, mon = state.filters.fmon || today().slice(0, 7), p = mon.split('-').map(Number);
    var shift = function (n) { var x = new Date(Date.UTC(p[0], p[1] - 1 + n, 1)); return x.toISOString().slice(0, 7); };
    var items = [];
    d.Runder.filter(function (r) { return r.arkivert !== 'ja' && r.status !== 'avlyst'; }).forEach(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return;
      var dates = runDeadlineDates(r, s);
      deadlineList(s).forEach(function (f) { if (dates[f.id] && dates[f.id].slice(0, 7) === mon) items.push({ r: r, s: s, f: f, dt: dates[f.id] }); });
    });
    items.sort(function (a, b) { return a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0; });
    var marks = [];
    d.Runder.filter(function (r) { return r.arkivert !== 'ja' && r.status !== 'avlyst'; }).forEach(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return;
      eventMarks(r, s).forEach(function (m) { if (m.dt.slice(0, 7) === mon) marks.push({ dt: m.dt, html: eventLine(m, r.id) }); });
    });
    marks.sort(function (a, b) { return a.dt < b.dt ? -1 : 1; });
    var label = MONTHS[p[1] - 1] + ' ' + p[0];
    return head('Frister', label.charAt(0).toUpperCase() + label.slice(1), '<span class="seg"><button data-fmon="' + shift(-1) + '" aria-label="Forrige måned">‹</button><button data-fmon="' + today().slice(0, 7) + '" aria-pressed="' + (mon === today().slice(0, 7)) + '">Denne måneden</button><button data-fmon="' + shift(1) + '" aria-label="Neste måned">›</button></span>') +
      '<section class="panel">' + (items.length || marks.length ? '<div class="dl-list">' + withEvents(items.map(function (x) {
        var lev = (dlState(x.r)[x.f.id] || {}).levert || {}, mem = dlMembers(x.f, x.r);
        return '<div class="dl-item"><div class="dl-date"><b>' + esc(fmtDateW(x.dt)) + '</b>' + (x.f.tid ? '<small>kl. ' + esc(x.f.tid) + '</small>' : '') + '</div>' +
          '<div class="dl-main"><b>' + esc(x.f.navn) + '</b> ' + dlForChip(x.f) + weekendWarn(x.dt) + '<small class="dl-note"><button class="plink" data-go="runde/' + esc(x.r.id) + '">' + esc(x.s.navn + ' ' + x.r.aar) + '</button> · ' + esc(ruleText(x.f, x.s)) + (mem.length ? ' · levert ' + mem.filter(function (m) { return lev[m.id]; }).length + '/' + mem.length : '') + '</small></div>' +
          '<div class="dl-side">' + dlStatus(x.dt) + '</div></div>';
      }).map(function (html, i) { return { dt: items[i].dt, html: html }; }), marks) + '</div>' : '<div class="empty">Ingen frister i ' + esc(label) + '.</div>') + '</section>';
  }

  // ---- Agenda variants (Agendaer) ----
  function agendasOf(s) {
    return (state.d.Agendaer || []).filter(function (a) { return sameAct(a.serie_id, s); })
      .sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0) || Number(a.fra || 0) - Number(b.fra || 0); });
  }
  function agRows(a) { try { return JSON.parse(a.rader || '[]') || []; } catch (e) { return []; } }
  function factorOf(s) { return s && FACTORS[s.agenda_faktor] !== undefined ? s.agenda_faktor : 'prosjekter'; }
  // This year's number: typed on the year, else the projects signed up (prosjekter) or the applicants that year (søkere).
  function runCount(r, s) {
    if (!r) return null;
    if (String(r.antall || '') !== '') return Number(r.antall);
    var f = factorOf(s);
    if (f === 'prosjekter') { var n = state.d.Deltakelse.filter(function (x) { return x.runde_id === r.id && (x.status === 'Påmeldt' || x.status === 'Deltatt'); }).length; return n || null; }
    if (f === 'sokere') { var m = state.d.Søkere.filter(function (x) { return x.soknadsaar === r.aar; }).length; return m || null; }
    return null;
  }
  function fits(a, n) { return n != null && (a.fra === '' || a.fra == null || n >= Number(a.fra)) && (a.til === '' || a.til == null || n <= Number(a.til)); }
  function pickedVariant(list, r, s) {
    if (!r || !list.length) return null;
    var chosen = r.variant && list.find(function (a) { return a.id === r.variant; });
    if (chosen) return chosen;
    var n = runCount(r, s);
    return list.find(function (a) { return fits(a, n); }) || null;
  }
  function variantLabel(a, s) {
    if (a.navn) return a.navn;
    var w = FACTORS[factorOf(s)] || '';
    var range = a.fra !== '' && a.til !== '' ? a.fra + '–' + a.til : a.fra !== '' ? 'Fra ' + a.fra : a.til !== '' ? 'Opptil ' + a.til : 'Standard';
    return range + (w ? ' ' + w : '');
  }
  function hhmm(start, add) {
    var p = String(start || '09:00').split(':').map(Number), t = (p[0] || 0) * 60 + (p[1] || 0) + add;
    return String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }
  // The agenda panel: one button per variant, a coloured time bar and the table.
  // On a year page (r) the variant that fits this year is shown first.
  // v16: the agenda is a time span for the whole event (start_tid–slutt_tid) divided into rows:
  // {id, min, hva, ansvarlig, art} where art 'pause' marks a break (the only thing that is coloured).
  // Variants for different numbers of participants are still there, under "Flere varianter".
  function agStart(a, r) { return (r && r.tid) || a.start_tid || '09:00'; }
  function toMin(hm) { var p = String(hm || '').split(':').map(Number); return p.length === 2 && !isNaN(p[0]) ? p[0] * 60 + (p[1] || 0) : null; }
  function agPlanned(a) { var x = toMin(a.start_tid), y = toMin(a.slutt_tid); return x != null && y != null && y > x ? y - x : null; }
  function agTotal(a) { return agRows(a).reduce(function (sum, x) { return sum + (Number(x.min) || 0); }, 0); }
  function agHours(a) { var m = agPlanned(a) || agTotal(a); return m ? m / 60 : null; }
  function isBreak(x) { return x.art === 'pause'; }
  // v28: row types in the agenda editor ('' = an ordinary row). Only Pause is coloured.
  var AG_ART = { '': 'Bolk', pause: 'Pause', pitch: 'Pitch' };
  // Names to pick "Ansvarlig" from (free text is fine too): me, contacts and the people on the projects.
  function peopleNames() {
    var m = me(), out = [m ? personName(m) : 'Meg'], add = function (n) { n = String(n || '').trim(); if (n && !out.some(function (x) { return sameName(x, n); })) out.push(n); };
    state.d.Kontakter.forEach(function (c) { add(personName(c)); });   // v22: the register first
    state.d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert'; }).forEach(function (p) { add(p.leder); projContacts(p).forEach(function (c) { add(c.navn); }); });
    return out;
  }
  // v37: deliveries from the year's catering rows: [{fra, text: "11:15–12:00 Levering: Lunsj"}], sorted by time.
  function foodDeliveries(r) {
    var m = r ? matOf(r) : {};
    if (m.pa === 'nei' || !Array.isArray(m.catering)) return [];
    return m.catering.filter(function (x) { return normTime(x.fra || ''); }).map(function (x) {
      var f = normTime(x.fra), t = normTime(x.til || '');
      return { fra: f, text: f + (t ? '–' + t : '') + ' Levering' + (String(x.hva || '').trim() ? ': ' + String(x.hva).trim() : '') };
    }).sort(function (a, b) { return a.fra < b.fra ? -1 : a.fra > b.fra ? 1 : 0; });
  }
  // v37: print the year's agenda as a programme (layout B). The switches are remembered in this browser.
  var PRINT_OPTS = [['ans', 'Ansvarlig'], ['who', 'Hvem som pitcher'], ['dig', 'Digitalt'], ['food', 'Matlevering'], ['place', 'Sted'], ['notes', 'Plass til notater'], ['fit', 'Tilpass til én side']];   // v40: + fit
  function printOpts() { var o = {}; try { o = JSON.parse(localStorage.getItem('spark-print') || '{}') || {}; } catch (e) { o = {}; } PRINT_OPTS.forEach(function (x) { if (o[x[0]] === undefined) o[x[0]] = true; }); return o; }
  function agendaPrintHtml(r, o) {   // v38: same layout as example B
    var s = byId('Serier', r.serie_id), list = agendasOf(s), a = pickedVariant(list, r, s) || list[0]; if (!a) return '';
    var rows = agRows(a), start = agStart(a, r), at = 0, slots = slotsOf(r), food = o.food ? foodDeliveries(r) : [], fi = 0, out = [];
    var foodLine = function (f) { return '<div class="pr-row"><span></span><span class="pr-food">' + esc(f.text) + '</span></div>'; };
    var timed = rows.map(function (x) { var f = hhmm(start, at); at += Number(x.min) || 0; return { x: x, fra: f }; });
    for (var i = 0; i < timed.length; i++) {
      var it = timed[i];
      while (fi < food.length && food[fi].fra < it.fra) out.push(foodLine(food[fi++]));
      if (isPitchRow(it.x)) {   // pitch rows next to each other become one "Pitcher" item
        var grp = [it]; while (i + 1 < timed.length && isPitchRow(timed[i + 1].x)) grp.push(timed[++i]);
        var names = [];
        grp.forEach(function (g) { slots.filter(function (y) { return y.rad === g.x.id && y.prosjekt_id; }).forEach(function (y) { names.push('<li class="pr-sans"><span class="pr-m">' + esc(g.fra) + '</span>  ' + esc(shortName(y.prosjekt_id)) + (o.dig && y.digitalt === 'ja' ? ' <span class="pr-dig">digitalt</span>' : '') + '</li>'); }); });
        out.push('<div class="pr-row"><span class="pr-tm pr-sans">' + esc(it.fra) + '</span><div><div class="pr-w">Pitcher</div>' + (o.who && names.length ? '<ul>' + names.join('') + '</ul>' : '') + '</div></div>');
        continue;
      }
      var what = String(it.x.hva || '').trim() || (isBreak(it.x) ? 'Pause' : '');
      out.push('<div class="pr-row' + (isBreak(it.x) ? ' pr-brk' : '') + '"><span class="pr-tm pr-sans">' + esc(it.fra) + '</span><div class="pr-w">' + esc(what) + (o.ans && it.x.ansvarlig ? ' <small>· ' + esc(shortPerson(it.x.ansvarlig)) + '</small>' : '') + '</div></div>');
    }
    while (fi < food.length) out.push(foodLine(food[fi++]));
    var when = r.dato ? longDate(r.dato) : '';
    return '<div class="pr-wrap"><div class="pr-sheet' + (o.fit ? ' pr-fit' : '') + '"><div><div class="pr-k pr-sans">SPARK samfunnsinnovasjon · UiO</div><div class="pr-t">' + esc(runName(r)) + '</div><div class="pr-s pr-sans">' + esc(when.charAt(0).toUpperCase() + when.slice(1)) + (o.place && r.sted ? '<br>' + esc(r.sted) : '') + '</div></div>' +
      '<div class="pr-list">' + out.join('') + '</div>' + (o.notes ? '<div class="pr-foot pr-sans"><div class="pr-notes">Notater</div><i class="pr-line"></i><i class="pr-line"></i><i class="pr-line"></i><i class="pr-line"></i></div>' : '') + '</div></div>';   // v40: lines to write on
  }
  function agendaPrint(rid) {
    var r = byId('Runder', rid); if (!r) return;
    var o = printOpts();
    openDrawer('<h2>Skriv ut agendaen</h2><p class="empty">Velg hva som skal være med. Utskriften er én A4-side.</p>' +
      '<div class="cl">' + PRINT_OPTS.map(function (x) { return '<label><input type="checkbox" data-propt="' + x[0] + '"' + (o[x[0]] ? ' checked' : '') + '> ' + esc(x[1]) + '</label>'; }).join('') + '</div>' +
      '<div class="pr-preview" id="prPreview">' + agendaPrintHtml(r, o) + '</div><p class="empty" id="prFitNote"></p>' +
      '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Lukk</button> <button class="btn primary" type="submit">Skriv ut</button></span></div>',
      function () {
        var area = $('printArea') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'printArea' }));
        area.innerHTML = agendaPrintHtml(r, o);
        var sh = area.querySelector('.pr-sheet'); if (sh) sh.style.setProperty('--pr-scale', String(scale));   // the same size as the preview
        window.print();
      });
    $('drawer').classList.add('wide');
    // v40: "Tilpass til én side": make the text smaller in steps until the preview sheet holds everything.
    // The preview has the same proportions as the printed A4 page, so the same scale is used for printing.
    var scale = 1;
    var fit = function () {
      var sh = document.querySelector('#prPreview .pr-sheet'), note = $('prFitNote'); if (!sh) return;
      scale = 1; sh.style.setProperty('--pr-scale', '1');
      if (o.fit) while (sh.scrollHeight > sh.clientHeight + 1 && scale > 0.45) { scale = Math.round((scale - 0.04) * 100) / 100; sh.style.setProperty('--pr-scale', String(scale)); }
      if (note) note.textContent = o.fit && scale < 1 ? 'Teksten er gjort ' + Math.round((1 - scale) * 100) + ' % mindre så alt får plass på én side.' : '';
    };
    setTimeout(fit, 50); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    $('drawerForm').addEventListener('change', function (e) {
      var k = e.target.dataset && e.target.dataset.propt; if (!k) return;
      o[k] = e.target.checked; try { localStorage.setItem('spark-print', JSON.stringify(o)); } catch (err) { /* not saved; fine */ }
      $('prPreview').innerHTML = agendaPrintHtml(r, o); fit();
    });
  }
  function agendaPanel(s, r) {
    var list = agendasOf(s), picked = pickedVariant(list, r, s), key = seriesRoot(s) + '|' + (r ? r.id : '');
    var sel = (state.filters.agVar || {})[key];
    var a = list.find(function (x) { return x.id === sel; }) || picked || list[0];
    var n = runCount(r, s), w = FACTORS[factorOf(s)];
    if (!a) return '<section class="panel"><h2>Agenda</h2><div class="empty">Ingen agenda ennå. Legg inn når arrangementet starter og slutter, og del dagen inn i bolker.</div><div class="row wrap"><button class="btn small" data-agedit="" data-agserie="' + esc(s.id) + '"' + (r ? ' data-agrun="' + esc(r.id) + '"' : '') + '>+ Lag agenda</button></div></section>';
    var rows = agRows(a), start = agStart(a, r), total = agTotal(a), planned = agPlanned(a), at = 0;
    var end = hhmm(start, planned != null ? planned : total);
    var span = '<p class="ag-span"><b>' + esc(start) + '–' + esc(end) + '</b>' + (planned != null && total !== planned ? (total < planned ? ' · ' + (planned - total) + ' min er ikke fordelt' : ' · <span class="chip c-late">' + (total - planned) + ' min for mye</span>') : '') + '</p>';
    var seg = list.length > 1 ? '<span class="seg">' + list.map(function (x) {
      return '<button type="button" data-agvar="' + esc(key + '|' + x.id) + '" aria-pressed="' + (x === a) + '">' + esc(variantLabel(x, s)) + '</button>';
    }).join('') + '</span>' : '';
    var note = '';
    if (r && list.length > 1) {
      if (picked && picked === a) note = '<span class="chip c-done">Brukes i ' + esc(r.aar) + (n != null && !r.variant ? ': ' + n + ' ' + esc(w || '') : r.variant ? ' (valgt)' : '') + '</span>';
      else if (!picked) note = '<span class="chip c-na">' + (n == null ? 'Skriv inn antallet på året (Rediger) for å velge variant' : 'Ingen variant passer ' + n + ' ' + esc(w || '')) + '</span>';
      if (a !== picked) note += ' <button class="btn small" data-aguse="' + esc(r.id + '|' + a.id) + '">Bruk denne i ' + esc(r.aar) + '</button>';
      if (r.variant) note += ' <button class="btn small ghost" data-aguse="' + esc(r.id + '|') + '">Velg etter antall</button>';
    }
    // v28: on a year page the agenda that year uses also shows who pitches in each Pitch row (was the Tidspunkter panel)
    var used = r && a === (picked || list[0]), pitches = used && (isPitch(s) || rows.some(isPitchRow) || slotsOf(r).length > 0);
    // v37: the catering deliveries (Levering fra–til) as small lines, placed by time
    var food = used ? foodDeliveries(r) : [], fi = 0;
    var foodRow = function (f) { return '<tr class="ag-food"><td></td><td colspan="2">' + esc(f.text) + '</td></tr>'; };
    var table = rows.length ? '<div class="tablewrap"><table class="t ag"><tr><th>Tid</th><th>Hva</th><th>Ansvarlig</th></tr>' + rows.map(function (x) {
      var from = hhmm(start, at); at += Number(x.min) || 0;
      var pre = ''; while (fi < food.length && food[fi].fra < from) pre += foodRow(food[fi++]);
      return pre + '<tr class="' + (isBreak(x) ? 'brk' : '') + '"><td class="agt">' + from + '–' + hhmm(start, at) + '</td><td' + (x.ansvarlig ? '' : ' colspan="2"') + '>' + (isBreak(x) ? '<span class="chip c-brk">Pause</span> ' : '') + esc(x.hva) + (pitches ? agendaSlotCell(r, x) : '') + expHtml(s, 'agenda:' + x.id) + '</td>' + (x.ansvarlig ? '<td>' + personLink(x.ansvarlig) + '</td>' : '') + '</tr>';   // v36: colspan
    }).join('') + food.slice(fi).map(foodRow).join('') + '</table></div>' : '<div class="empty">Ingen bolker ennå. Klikk «Rediger agendaen».</div>';
    return '<section class="panel"><h2>Agenda</h2>' + (seg || note ? '<div class="agbar"><div class="row wrap">' + seg + '</div><div class="row wrap">' + note + '</div></div>' : '') + span + table +
      (a.merknad ? '<p class="pre ag-note">' + esc(a.merknad) + '</p>' : '') + (pitches ? agendaSlotFoot(r) : '') +
      (used ? '<div class="row wrap"><button type="button" class="btn small" data-agprint="' + esc(r.id) + '">Skriv ut</button></div>' : '') +   // v37
      '<div class="row wrap"><button class="btn small" data-agedit="' + esc(a.id) + '" data-agserie="' + esc(s.id) + '"' + (r ? ' data-agrun="' + esc(r.id) + '"' : '') + '>Rediger agendaen</button><button class="btn small ghost" data-agedit="" data-agserie="' + esc(s.id) + '"' + (r ? ' data-agrun="' + esc(r.id) + '"' : '') + '>+ Variant for et annet antall</button></div></section>';
  }
  // v28: opened from a year (rid), the times are counted from that year's Klokkeslett when it has one (it was always
  // the agenda's own "Starter kl.", 09:00 if empty, so the editor and the year page could disagree). A new agenda
  // no longer gets 09:00 saved by default.
  function editAgenda(id, sid, rid) {
    var s = byId('Serier', sid), a = id ? byId('Agendaer', id) : { fra: '', til: '', rader: '[]', start_tid: '', slutt_tid: '' }, list = agendasOf(s);
    var r = rid ? byId('Runder', rid) : null, yearTid = r && toMin(normTime(r.tid)) != null ? normTime(r.tid) : '';
    var rows = agRows(a).map(function (x) { return Object.assign({}, x); }), w = FACTORS[factorOf(s)] || 'antall';
    var names = peopleNames();
    openDrawer('<h2>' + (id ? 'Rediger agendaen' : list.length ? 'Ny agendavariant' : 'Ny agenda') + '</h2>' +
      '<div class="grid2">' + field('Starter kl.', 'start_tid', a.start_tid || '', 'time') + field('Slutter kl.', 'slutt_tid', a.slutt_tid || '', 'time') + '</div>' +
      '<p class="empty">' + (yearTid ? 'Tidene under regnes fra ' + esc(yearTid) + ', klokkeslettet på ' + esc(runName(r)) + '. «Starter kl.» brukes de årene som ikke har et klokkeslett.' : 'Starttiden for et bestemt år hentes fra året hvis du har skrevet et klokkeslett der. Tomt = 09:00.') + '</p>' +
      (!id && list.length ? field('Start med en kopi av', 'kopi', '', 'select', option('', '', 'Ingen (tom)') + list.map(function (x) { return option(x.id, '', variantLabel(x, s)); }).join('')) : '') +
      '<div class="f"><span class="tl-head">Bolker</span><div id="agEd" class="tled"></div><datalist id="agPeople">' + names.map(function (nm) { return '<option value="' + esc(nm) + '"></option>'; }).join('') + '</datalist></div>' +
      field('Merknad', 'merknad', a.merknad, 'textarea') +
      '<details class="ag-var"' + (a.fra || a.til || a.navn ? ' open' : '') + '><summary class="group-h">Flere varianter etter antall deltakere</summary>' +
        '<p class="empty">Trenger du en annen agenda når det er mange eller få ' + esc(w) + ', lager du en variant til («+ Variant for et annet antall») og skriver her når denne skal brukes. Tomt = alltid.</p>' +
        '<div class="grid2">' + field('Brukes fra (antall ' + esc(w) + ')', 'fra', a.fra, 'number') + field('til (antall ' + esc(w) + ')', 'til', a.til, 'number') + '</div>' +
        field('Navn på varianten (valgfritt)', 'navn', a.navn) + '</details>' +
      actions(id ? '<button type="button" class="btn danger" data-delag="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var copy = val(form, 'kopi');
        if (copy && !rows.length) rows = agRows(byId('Agendaer', copy)).map(function (x) { return Object.assign({}, x, { id: newKey() }); });
        var row = { serie_id: seriesRoot(s), navn: val(form, 'navn'), fra: val(form, 'fra'), til: val(form, 'til'), merknad: val(form, 'merknad'), start_tid: val(form, 'start_tid'), slutt_tid: val(form, 'slutt_tid'),
          rader: JSON.stringify(rows.filter(function (x) { return String(x.hva || '').trim() || Number(x.min) || isPitchRow(x); })) };
        if (id) row.id = id; else row.rekkefolge = String(list.length * 10 + 10);
        // v28: a new name in Ansvarlig is added to Personer (like the other people fields)
        ensurePeople(rows.map(function (x) { return { navn: String(x.ansvarlig || '').trim() }; }).filter(function (x) { return x.navn; }));
        save('Agendaer', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
    var box = $('agEd'), form = $('drawerForm');
    var times = function () {
      var st = yearTid || normTime(form.querySelector('[name="start_tid"]').value) || '09:00', at = 0;
      box.querySelectorAll('.ag-at').forEach(function (el, i) { var f0 = hhmm(st, at); at += Number(rows[i] && rows[i].min) || 0; el.textContent = f0; });
      var sum = $('agSum'), plan = agPlanned({ start_tid: normTime(form.querySelector('[name="start_tid"]').value) || st, slutt_tid: normTime(form.querySelector('[name="slutt_tid"]').value) });
      if (sum) sum.textContent = 'Slutter ' + hhmm(st, at) + (plan != null ? (at < plan ? ' · ' + (plan - at) + ' min igjen å fordele' : at > plan ? ' · ' + (at - plan) + ' min for mye' : ' · går opp') : '');
    };
    var draw = function () {
      box.innerHTML = (rows.length ? rows.map(function (x, i) {
        return '<div class="ag-row2' + (isBreak(x) ? ' brk' : '') + '"><span class="ag-at"></span>' +
          '<input type="text" data-i="' + i + '" data-k="hva" value="' + esc(x.hva) + '" placeholder="Hva skjer" aria-label="Hva skjer">' +
          '<input type="number" min="0" data-i="' + i + '" data-k="min" value="' + esc(x.min) + '" placeholder="min" aria-label="Minutter">' +
          '<input type="text" list="agPeople" data-i="' + i + '" data-k="ansvarlig" value="' + esc(x.ansvarlig || '') + '" placeholder="Ansvarlig" aria-label="Ansvarlig">' +
          '<select data-i="' + i + '" data-k="art" aria-label="Type rad">' + Object.keys(AG_ART).map(function (k) { return option(k, x.art || '', AG_ART[k]); }).join('') + '</select>' +
          '<span class="tl-btns"><button type="button" class="btn small ghost" data-ag="up|' + i + '" aria-label="Flytt opp">↑</button><button type="button" class="btn small ghost" data-ag="down|' + i + '" aria-label="Flytt ned">↓</button><button type="button" class="btn small ghost" data-ag="del|' + i + '" aria-label="Slett">✕</button></span></div>';
      }).join('') : '<div class="empty">Ingen bolker ennå.</div>') + '<div class="row wrap"><button type="button" class="btn small" data-ag="add|">+ Bolk</button><button type="button" class="btn small ghost" data-ag="pit|">+ Pitch</button><button type="button" class="btn small ghost" data-ag="brk|">+ Pause</button><span class="dm-m" id="agSum"></span></div>' +
        '<p class="empty">En pitch er ' + pitchMin() + ' min. <a href="#innstillinger" class="muted-link">Endre standardlengden</a></p>';
      times();
    };
    box.addEventListener('input', function (e) {
      var el = e.target, i = Number(el.dataset.i), k = el.dataset.k;
      if (!k || !rows[i]) return;
      if (k === 'art') { rows[i].art = el.value; if (el.value === 'pitch' && !Number(rows[i].min)) rows[i].min = pitchMin(); if (el.value === 'pitch' && !String(rows[i].hva || '').trim()) rows[i].hva = 'Pitch'; draw(); return; }
      rows[i][k] = el.value;
      if (k === 'min') times();
    });
    form.addEventListener('input', function (e) { if (e.target.name === 'start_tid' || e.target.name === 'slutt_tid') times(); });
    form.addEventListener('change', function (e) { if (e.target.dataset && e.target.dataset.k === 'art') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ag]'); if (!b) return;
      e.stopPropagation();
      var p = b.dataset.ag.split('|'), i = Number(p[1]);
      if (p[0] === 'add') rows.push({ id: newKey(), min: '', hva: '', ansvarlig: '', art: '' });
      if (p[0] === 'brk') rows.push({ id: newKey(), min: '15', hva: 'Pause', ansvarlig: '', art: 'pause' });
      if (p[0] === 'pit') rows.push({ id: newKey(), min: pitchMin(), hva: 'Pitch ' + (rows.filter(isPitchRow).length + 1), ansvarlig: '', art: 'pitch' });   // v28; v29: numbered
      if (p[0] === 'del') rows.splice(i, 1);
      if (p[0] === 'up' && i > 0) rows.splice(i - 1, 0, rows.splice(i, 1)[0]);
      if (p[0] === 'down' && i < rows.length - 1) rows.splice(i + 1, 0, rows.splice(i, 1)[0]);
      draw();
      if (p[0] === 'add') { var all = box.querySelectorAll('input[data-k="hva"]'); all[all.length - 1].focus(); }
    });
    draw();
  }

  // ---- v16: food (Mat og servering) and the guest list -----------------------------------------
  // Runder.mat / Serier.mat (the standard) = {pa: 'ja'|'nei', mate: 'butikk'|'catering', antall, maltider (text, one per line),
  //   handleliste: [{vare, mengde, enhet}], leverandor, lenke, kostnad, notat,
  //   rester: [{vare, igjen, enhet}], rester_notat, faktisk_antall, timer}   (rester… only on a year)
  // Runder.gjester = [{navn, hvor, allergier}]. Allergies also live on people (Personer) and Kontakter.
  var FOOD_WAYS = { butikk: 'Butikk (handler og lager selv)', catering: 'Catering (bestiller)' };
  var FOOD_TASKS = { butikk: [['Lag handleliste', -4], ['Handle mat', -2], ['Forbered maten', -1]], catering: [['Bestill catering', -7], ['Bekreft antall og allergier med cateringen', -3]] };
  function jsonOf(v, dflt) { try { var x = JSON.parse(v || ''); return x == null ? dflt : x; } catch (e) { return dflt; } }
  function matOf(x) { var m = jsonOf(x && x.mat, {}); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
  // ---- v33: the same person twice in one year's guest list or panel list (after a merge or a rename) becomes one entry ----
  function dupGuests(gl) {
    var out = [], n = 0;
    gl.forEach(function (g) {
      var o = out.find(function (x) { return sameName(x.navn, g.navn); });
      if (!o) { out.push(g); return; }
      n++;
      ['hvor', 'allergier'].forEach(function (k) { var a = String(o[k] || '').trim(), b = String(g[k] || '').trim(); if (b && a.toLowerCase().indexOf(b.toLowerCase()) < 0) o[k] = a ? a + ', ' + b : b; });
    });
    return { list: out, n: n };
  }
  function askSvar(name, a, b) { return window.confirm(name + ' står to ganger på listen med ulike svar: «' + a + '» og «' + b + '». Trykk OK for «' + a + '», eller Avbryt for «' + b + '».') ? a : b; }
  function dupPanel(pl, ask) {
    var out = [], n = 0, ids = {};
    pl.forEach(function (e) {
      var o = out.find(function (x) { return sameName(x.navn, e.navn) && (x.rolle === 'taler') === (e.rolle === 'taler'); });
      if (!o) { out.push(e); return; }
      n++; if (e.id && o.id) ids[e.id] = o.id;
      if (o.svar && e.svar && o.svar !== e.svar) o.svar = (ask || askSvar)(o.navn, o.svar, e.svar); else o.svar = o.svar || e.svar || '';
      ['epost', 'enhet', 'valg'].forEach(function (k) { if (!o[k] && e[k]) o[k] = e[k]; });
      o.kompetanse = uniq(splitList(o.kompetanse).concat(splitList(e.kompetanse))).join(', ');
      if (e.sendt && (!o.sendt || e.sendt < o.sendt)) o.sendt = e.sendt;
      ['sist', 'purres'].forEach(function (k) { if (e[k] && (!o[k] || e[k] > o[k])) o[k] = e[k]; });
      var na = String(o.notat || '').trim(), nb = String(e.notat || '').trim(); if (nb && na.indexOf(nb) < 0) o.notat = na ? na + '\n\n' + nb : nb;
      var res = (Array.isArray(o.reserve) ? o.reserve : []).slice(); (Array.isArray(e.reserve) ? e.reserve : []).forEach(function (x) { if (!res.some(function (y) { return y.for === x.for; })) res.push(x); });
      if (res.length) o.reserve = res;
    });
    // Reserves that pointed to the removed entry point to the kept one.
    if (n) out.forEach(function (x) { if (Array.isArray(x.reserve)) x.reserve.forEach(function (rv) { if (ids[rv.for]) rv.for = ids[rv.for]; }); });
    return { list: out, n: n };
  }
  // "Rydd opp" on the year page: merges doubles that are already there.
  function dedupeRun(rid) {
    var r = byId('Runder', rid); if (!r) return;
    var g = dupGuests(guestsOf(r)), p = dupPanel(panelOf(r));
    var go = g.n ? save('Runder', [{ id: r.id, gjester: JSON.stringify(g.list) }]) : Promise.resolve();
    go.then(function () { if (p.n) return savePanel(byId('Runder', rid), p.list, 'Doble er slått sammen'); toast('Doble er slått sammen'); state.keepScroll = true; render(); }).catch(fail);
  }
  function dupNote(r, kind) {
    var gn = kind === 'g' ? dupGuests(guestsOf(r).map(function (x) { return Object.assign({}, x); })).n : 0, pn = kind === 'p' ? dupPanel(panelOf(r), function (n, a) { return a; }).n : 0;
    if (!gn && !pn) return '';
    return '<div class="banner warn dup-note"><div>' + [gn ? gn + ' ' + (gn === 1 ? 'person står' : 'personer står') + ' to ganger på Deltakere' : '', pn ? pn + ' ' + (pn === 1 ? 'person står' : 'personer står') + ' to ganger på Panelet eller Foredragsholdere' : ''].filter(Boolean).join(', og ') + '.</div>' +
      '<button type="button" class="btn small" data-dedupe="' + esc(r.id) + '">Slå sammen doble</button></div>';
  }
  function guestsOf(r) { var g = jsonOf(r && r.gjester, []); return Array.isArray(g) ? g : []; }
  function signedUp(r) { return state.d.Deltakelse.filter(function (a) { return a.runde_id === r.id && ['Påmeldt', 'Deltatt', 'Alternativ'].indexOf(a.status) >= 0; }).map(function (a) { return byId('Prosjekter', a.prosjekt_id); }).filter(Boolean); }
  function plannedCount(r) { var m = matOf(r); return Number(m.antall) || guestsOf(r).length || null; }
  function runHours(r, s) { var m = matOf(r); if (Number(m.timer)) return Number(m.timer); var a = pickedVariant(agendasOf(s), r, s) || agendasOf(s)[0]; return a ? agHours(a) : null; }
  function allergyGuests(r) { return guestsOf(r).filter(function (g) { return String(g.allergier || '').trim(); }); }
  // How much of an item to buy, from earlier years: what was used per person per hour, times this year's people and hours.
  function foodSuggest(s, r, vare) {
    var name = String(vare || '').trim().toLowerCase(); if (!name) return null;
    var people = plannedCount(r), hours = runHours(r, s);
    if (!people || !hours) return null;
    var past = state.d.Runder.filter(function (x) { return x.id !== r.id && sameAct(x.serie_id, s) && matOf(x).rester; }).sort(function (a, b) { return a.aar < b.aar ? 1 : -1; });
    for (var i = 0; i < past.length; i++) {
      var m = matOf(past[i]), bought = (m.handleliste || []).find(function (x) { return String(x.vare).trim().toLowerCase() === name; });
      if (!bought || !Number(bought.mengde)) continue;
      var left = (m.rester || []).find(function (x) { return String(x.vare).trim().toLowerCase() === name; });
      var used = Number(bought.mengde) - (left ? Number(left.igjen) || 0 : 0), n = Number(m.faktisk_antall) || Number(m.antall), h = Number(m.timer) || runHours(past[i], s);
      if (!n || !h) continue;
      var q = Math.max(0, Math.round(used / (n * h) * people * hours * 10) / 10);
      return { q: q, enhet: bought.enhet || '', text: past[i].aar + ': kjøpt ' + bought.mengde + ' ' + (bought.enhet || '') + ', igjen ' + (left ? left.igjen : 0) + ', ' + n + ' personer, ' + Math.round(h * 10) / 10 + ' t' };
    }
    return null;
  }
  // ---- v33: the food plan has both catering orders and shopping (Linn, 23 Nov) ----
  // mat JSON (Runder.mat / Serier.mat): {pa, antall, leverandor, lenke, notat, handleliste, rester, rester_notat, faktisk_antall, timer,
  //   catering: [{fra, til, hva, pris (per person), antall (ordered; empty = planned)}], butikk_kostnad (total), catering_total (old single total),
  //   maltider_flyttet: 'ja' once the old Måltider text has been moved into Notat}. Saving also writes mate (catering / butikk / begge) and
  //   kostnad (= the total) so the back end's summary Doc keeps working. Older plans (mate + kostnad) are read as before.
  function foodPlan(m, people) {
    var fresh = m.butikk_kostnad !== undefined || m.catering_total !== undefined || Array.isArray(m.catering);
    var butikk = fresh ? num(m.butikk_kostnad) : (m.mate !== 'catering' ? num(m.kostnad) : 0);
    var oldCat = fresh ? num(m.catering_total) : (m.mate === 'catering' ? num(m.kostnad) : 0);
    var rows = (Array.isArray(m.catering) ? m.catering : []).map(function (x) { var n = Number(x.antall) || Number(people) || 0; return Object.assign({}, x, { n: n, sum: num(x.pris) * n }); });
    var catSum = rows.reduce(function (a, x) { return a + x.sum; }, 0) + oldCat;
    var hasCat = rows.length > 0 || oldCat > 0 || (!fresh && m.mate === 'catering');
    var hasShop = butikk > 0 || (m.handleliste || []).length > 0 || (!fresh && m.mate === 'butikk');
    return { rows: rows, butikk: butikk, oldCat: oldCat, catSum: catSum, total: catSum + butikk, hasCat: hasCat, hasShop: hasShop, people: Number(people) || 0 };
  }
  function foodTaskList(m) {
    var f = foodPlan(m, 0), out = [];
    if (f.hasCat) out = out.concat(FOOD_TASKS.catering);
    if (f.hasShop) out = out.concat(FOOD_TASKS.butikk);
    return out;
  }
  function catLine(x) {
    return [x.fra ? x.fra + (x.til ? '–' + x.til : '') : '', x.hva || ''].filter(Boolean).map(esc).join(' · ') +
      (num(x.pris) ? ' · ' + esc(kr(num(x.pris))) + ' × ' + esc(x.n) + ' = <b>' + esc(kr(x.sum)) + '</b>' : '');
  }
  function matPanel(r, s) {
    var m = matOf(r), on = m.pa === 'ja', std = matOf(s);
    var seg = '<span class="seg"><button type="button" data-matpa="' + esc(r.id) + '|ja" aria-pressed="' + on + '">Trenger mat</button><button type="button" data-matpa="' + esc(r.id) + '|nei" aria-pressed="' + (m.pa === 'nei') + '">Ingen mat</button></span>';
    if (!on) return '<section class="panel"><h2>Mat og servering</h2><div class="row wrap">' + seg + '</div>' + (m.pa === 'nei' ? '' : '<p class="empty">Velg om det skal være mat.' + (std.mate || std.catering ? ' Standarden for aktiviteten brukes som start.' : '') + '</p>') + '</section>';
    var al = allergyGuests(r), have = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; }).map(function (t) { return t.tittel; });
    var tasks = foodTaskList(m), sugg = tasks.map(function (x, i) { return { x: x, i: i }; }).filter(function (o) { return have.indexOf(o.x[0]) < 0; });
    var list = m.handleliste || [], people = plannedCount(r), f = foodPlan(m, people);
    return '<section class="panel" id="matPanel"><h2>Mat og servering</h2><div class="row wrap">' + seg + '</div>' +
      (al.length ? '<div class="banner warn"><div>⚠ <b>Allergier:</b> ' + al.map(function (g) { return esc(g.navn) + ' (' + esc(g.allergier) + ')'; }).join(', ') + '</div></div>' : '') +
      '<p>' + [people ? people + ' personer' + (m.antall ? ' (planlagt)' : ' (deltakerlisten)') : 'Antall ikke satt', runHours(r, s) ? Math.round(runHours(r, s) * 10) / 10 + ' timer' : ''].filter(Boolean).map(esc).join(' · ') + '</p>' +
      (m.maltider && m.maltider_flyttet !== 'ja' ? '<p class="pre">' + esc(m.maltider) + '</p>' : '') +
      (f.hasCat ? '<span class="group-h">Catering</span>' +
        ((m.leverandor || m.lenke) ? '<p>' + [m.leverandor ? 'Leverandør: ' + esc(m.leverandor) : '', m.lenke ? '<a href="' + esc(safeUrl(m.lenke)) + '" target="_blank" rel="noopener noreferrer">Bestilling</a>' : ''].filter(Boolean).join(' · ') + '</p>' : '') +
        (f.rows.length ? '<ul class="cat-list">' + f.rows.map(function (x) { return '<li>' + catLine(x) + '</li>'; }).join('') + '</ul>' : '') +
        (f.oldCat ? '<p>Catering totalt (fra før): ' + esc(kr(f.oldCat)) + '</p>' : '') : '') +
      (f.hasShop ? '<span class="group-h">Butikk</span>' + (f.butikk ? '<p>' + esc(kr(f.butikk)) + (people ? ' ÷ ' + esc(people) + ' = <b>' + esc(kr(f.butikk / people)) + ' per person</b>' : '') + '</p>' : '') +
        (list.length ? '<div class="tablewrap"><table class="t"><tr><th>Vare</th><th>Mengde</th><th>Forslag</th></tr>' + list.map(function (x) {
          var sg = foodSuggest(s, r, x.vare);
          return '<tr><td>' + esc(x.vare) + '</td><td>' + esc((x.mengde || '') + ' ' + (x.enhet || '')) + '</td><td>' + (sg ? '<span title="' + esc(sg.text) + '">' + esc(sg.q + ' ' + sg.enhet) + '</span>' : '<span class="dm-m">–</span>') + '</td></tr>';
        }).join('') + '</table></div>' : '') : '') +
      (f.total ? '<p class="food-total">Totalt for maten: <b>' + esc(kr(f.total)) + '</b>' + (people ? ' · ' + esc(kr(f.total / people)) + ' per person' : '') + '</p>' : '') +
      (!f.hasCat && !f.hasShop ? '<p class="empty">Ingen catering eller handling lagt inn ennå. Trykk «Rediger matplanen».</p>' : '') +
      (m.notat ? '<p class="pre">' + esc(m.notat) + '</p>' : '') +
      (sugg.length ? '<div class="cl food-sugg"><span class="group-h">Forslag til oppgaver</span>' + sugg.map(function (o) { var x = o.x; return '<label><input type="checkbox" data-fs="' + o.i + '" checked> ' + esc(x[0]) + ' <span class="dm-m">' + esc(daysText(x[1])) + (r.dato ? ' (' + esc(fmtDateW(addDays(r.dato, x[1]))) + ')' : '') + '</span></label>'; }).join('') +
        '<div class="row wrap"><button type="button" class="btn small" data-matadd="' + esc(r.id) + '">Legg til valgte</button></div></div>' : '') +
      (m.rester ? '<span class="group-h">Rester etter ' + esc(r.aar) + '</span><p>' + (m.rester.length ? m.rester.filter(function (x) { return Number(x.igjen); }).map(function (x) { return esc(x.vare + ': ' + x.igjen + ' ' + (x.enhet || '')); }).join(', ') || 'Ingenting igjen' : 'Ingenting igjen') + (m.faktisk_antall ? ' · ' + esc(m.faktisk_antall) + ' personer kom' : '') + '</p>' + (m.rester_notat ? '<p class="pre">' + esc(m.rester_notat) + '</p>' : '') : '') +
      '<div class="row wrap"><button type="button" class="btn small" data-matedit="r|' + esc(r.id) + '">Rediger matplanen</button><button type="button" class="btn small" data-matrest="' + esc(r.id) + '">' + (m.rester ? 'Endre rester' : 'Registrer rester') + '</button><button type="button" class="btn small ghost" data-matstd="' + esc(r.id) + '">Lagre som standard</button></div></section>';
  }
  function seriesMatPanel(s) {
    var m = matOf(s), f = foodPlan(m, m.antall), any = f.hasCat || f.hasShop;
    return '<section class="panel"><h2>Mat og servering</h2>' + (any ? (m.antall ? '<p>' + esc(m.antall) + ' personer</p>' : '') +
      (f.rows.length ? '<p>Catering: ' + f.rows.map(function (x) { return esc([x.fra ? x.fra + (x.til ? '–' + x.til : '') : '', x.hva].filter(Boolean).join(' ')); }).join(', ') + '</p>' : f.hasCat ? '<p>Catering</p>' : '') +
      ((m.handleliste || []).length ? '<p>Handleliste: ' + m.handleliste.map(function (x) { return esc(x.vare + (x.mengde ? ' ' + x.mengde + ' ' + (x.enhet || '') : '')); }).join(', ') + '</p>' : f.hasShop ? '<p>Butikk</p>' : '') : '<div class="empty">Ingen standard for mat. Lag en, så brukes den som start hvert år det skal være mat.</div>') +
      '<div class="row wrap"><button type="button" class="btn small" data-matedit="s|' + esc(s.id) + '">' + (any ? 'Rediger standarden' : '+ Lag standard') + '</button></div></section>';
  }
  function setFood(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), s = byId('Serier', r.serie_id), m = matOf(r);
    if (p[1] === 'ja' && !m.mate && !Array.isArray(m.catering)) { var std = matOf(s); m = Object.assign({}, std, { pa: 'ja' }); } else m.pa = p[1];
    save('Runder', [{ id: r.id, mat: JSON.stringify(m) }]).then(function () {
      state.keepScroll = true; render();
      if (p[1] === 'ja' && allergyGuests(r).length) toast('⚠ ' + allergyGuests(r).length + ' på deltakerlisten har allergier');
    });
  }
  function addHour(t) { var m = String(t || '').match(/^(\d{2}):(\d{2})$/); if (!m) return ''; var h = (Number(m[1]) + 1) % 24; return String(h).padStart(2, '0') + ':' + m[2]; }
  // The food plan of a year (kind 'r') or the activity's standard (kind 's').
  function editMat(arg) {
    var p = arg.split('|'), isRun = p[0] === 'r', obj = byId(isRun ? 'Runder' : 'Serier', p[1]);
    var s = isRun ? byId('Serier', obj.serie_id) : obj, m = matOf(obj), list = (m.handleliste || []).map(function (x) { return Object.assign({}, x); });
    var f0 = foodPlan(m, 0), cat = (Array.isArray(m.catering) ? m.catering : []).map(function (x) { return Object.assign({}, x); });
    var people = function () { var a = Number(val($('drawerForm'), 'antall')); return a || (isRun ? guestsOf(obj).length : 0); };
    var moveText = m.maltider && m.maltider_flyttet !== 'ja' ? String(m.maltider).trim() : '';   // the old Måltider text goes into Notat
    var notat = [moveText, m.notat].filter(Boolean).join('\n\n');
    openDrawer('<h2>' + (isRun ? 'Matplan ' + esc(s.navn + ' ' + obj.aar) : 'Standard for mat: ' + esc(s.navn)) + '</h2>' +
      '<div class="grid2">' + field('Antall personer (planlagt)', 'antall', m.antall, 'number') + '</div>' +
      (isRun ? '<p class="empty">Tomt antall = antallet på deltakerlisten (' + guestsOf(obj).length + ').</p>' : '') +
      '<h3 class="food-h">Catering</h3><div class="grid2">' + field('Leverandør', 'leverandor', m.leverandor) + field('Lenke til bestilling', 'lenke', m.lenke) + '</div>' +
      '<div id="catEd" class="tled"></div>' +
      (f0.oldCat ? field('Catering, totalbeløp fra før (kr)', 'catering_total', String(f0.oldCat), 'money') : '') +
      '<h3 class="food-h">Butikk</h3>' + field('Totalkostnad (kr)', 'butikk_kostnad', f0.butikk ? String(f0.butikk) : '', 'money') + '<p class="empty" id="shopPer"></p>' +
      '<div class="f"><span class="tl-head">Handleliste</span><div id="shopEd" class="tled"></div></div>' +
      '<p class="food-total" id="foodSum"></p>' +
      field('Notat', 'notat', notat, 'textarea') + actions(),
      function (form) {
        var rows = cat.filter(function (x) { return String(x.hva || '').trim() || num(x.pris) || x.fra; }).map(function (x) { return { fra: normTime(x.fra), til: normTime(x.til), hva: String(x.hva || '').trim(), pris: rawMoney(x.pris), antall: String(x.antall || '').trim() }; });
        var out = Object.assign({}, m, { antall: val(form, 'antall'), leverandor: val(form, 'leverandor'), lenke: val(form, 'lenke'), notat: val(form, 'notat'),
          handleliste: list.filter(function (x) { return String(x.vare || '').trim(); }), catering: rows, butikk_kostnad: val(form, 'butikk_kostnad'), catering_total: f0.oldCat ? val(form, 'catering_total') : (m.catering_total || '') });
        if (moveText) out.maltider_flyttet = 'ja';   // the Måltider text itself stays in the data
        var f = foodPlan(out, Number(out.antall) || (isRun ? guestsOf(obj).length : 0));
        out.mate = f.hasCat && f.hasShop ? 'begge' : f.hasCat ? 'catering' : f.hasShop ? 'butikk' : (m.mate || '');
        out.kostnad = f.total ? String(Math.round(f.total)) : '';
        if (isRun && !out.pa) out.pa = 'ja';
        save(isRun ? 'Runder' : 'Serier', [{ id: obj.id, mat: JSON.stringify(out) }]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
    var dr = $('drawer'), box = $('shopEd'), cbox = $('catEd'), form = $('drawerForm');
    var sums = function () {
      var n = people(), shop = num(rawMoney(val(form, 'butikk_kostnad'))), old = f0.oldCat ? num(rawMoney(val(form, 'catering_total'))) : 0, c = old;
      cbox.querySelectorAll('[data-csum]').forEach(function (el) { var x = cat[Number(el.dataset.csum)], k = Number(x.antall) || n; el.textContent = num(rawMoney(x.pris)) ? kr(num(rawMoney(x.pris))) + ' × ' + k + ' = ' + kr(num(rawMoney(x.pris)) * k) : ''; c += num(rawMoney(x.pris)) * k; });
      $('shopPer').textContent = shop && n ? kr(shop) + ' ÷ ' + n + ' = ' + kr(shop / n) + ' per person' : '';
      $('foodSum').textContent = c + shop ? 'Totalt for maten: ' + kr(c + shop) + (n ? ' · ' + kr((c + shop) / n) + ' per person' : '') : '';
    };
    var drawCat = function () {
      var n = people();
      var headRow = '<div class="cat-row cat-head" aria-hidden="true"><span>Levering</span><span>til</span><span class="cat-hva">Hva</span><span data-ck="pris">Kr per person</span><span data-ck="antall">Antall</span><span></span></div>';
      cbox.innerHTML = (cat.length ? headRow + cat.map(function (x, i) {
        return '<div class="cat-row"><input type="text" inputmode="numeric" data-ci="' + i + '" data-ck="fra" value="' + esc(x.fra || '') + '" placeholder="Fra" aria-label="Levering fra (tt:mm)">' +
          '<input type="text" inputmode="numeric" data-ci="' + i + '" data-ck="til" value="' + esc(x.til || '') + '" placeholder="Til" aria-label="Levering til (tt:mm)">' +
          '<input type="text" class="cat-hva" data-ci="' + i + '" data-ck="hva" value="' + esc(x.hva || '') + '" placeholder="Hva, f.eks. lunsj" aria-label="Hva">' +
          '<input type="text" inputmode="numeric" data-ci="' + i + '" data-ck="pris" value="' + esc(x.pris ? moneyVal(x.pris) : '') + '" placeholder="kr per person" aria-label="Pris per person">' +
          '<input type="number" min="0" data-ci="' + i + '" data-ck="antall" value="' + esc(x.antall || '') + '" placeholder="' + esc(n || 'Antall') + '" aria-label="Antall bestilt">' +
          '<button type="button" class="btn small ghost" data-cr="del|' + i + '" aria-label="Slett">✕</button><span class="cat-sum" data-csum="' + i + '"></span></div>';
      }).join('') : '<div class="empty">Ingen catering ennå.</div>') + '<div class="row wrap"><button type="button" class="btn small" data-cr="add|">+ Catering</button></div>';
      sums();
    };
    cbox.addEventListener('input', function (e) { var el = e.target, i = Number(el.dataset.ci); if (el.dataset.ck && cat[i]) { cat[i][el.dataset.ck] = el.value; sums(); } });
    cbox.addEventListener('change', function (e) {
      var el = e.target, i = Number(el.dataset.ci); if (!cat[i]) return;
      if (el.dataset.ck === 'fra' || el.dataset.ck === 'til') { el.value = normTime(el.value); cat[i][el.dataset.ck] = el.value; }
      if (el.dataset.ck === 'fra' && el.value && !cat[i].til) { cat[i].til = addHour(el.value); var t = cbox.querySelector('[data-ci="' + i + '"][data-ck="til"]'); if (t) t.value = cat[i].til; }   // "til" = one hour later
      if (el.dataset.ck === 'pris') { if (cat[i].pris && !moneyOk(cat[i].pris)) { el.classList.add('bad'); toast('Skriv prisen med tall, for eksempel 45 eller 45,50'); } else { el.classList.remove('bad'); el.value = cat[i].pris ? moneyVal(rawMoney(cat[i].pris)) : ''; } }   // v37
      sums();
    });
    cbox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cr]'); if (!b) return;
      e.stopPropagation();
      var q = b.dataset.cr.split('|');
      if (q[0] === 'add') cat.push({ fra: '', til: '', hva: '', pris: '', antall: '' });
      if (q[0] === 'del') cat.splice(Number(q[1]), 1);
      drawCat();
      if (q[0] === 'add') { var all = cbox.querySelectorAll('[data-ck="fra"]'); all[all.length - 1].focus(); }
    });
    form.addEventListener('input', function (e) { if (['antall', 'butikk_kostnad', 'catering_total'].indexOf(e.target.name) >= 0) { if (e.target.name === 'antall') drawCat(); else sums(); } });
    var draw = function () {
      box.innerHTML = (list.length ? list.map(function (x, i) {
        var sg = isRun ? foodSuggest(s, obj, x.vare) : null;
        return '<div class="shop-row"><input type="text" data-i="' + i + '" data-k="vare" value="' + esc(x.vare || '') + '" placeholder="Vare" aria-label="Vare">' +
          '<input type="number" step="any" min="0" data-i="' + i + '" data-k="mengde" value="' + esc(x.mengde || '') + '" placeholder="Mengde" aria-label="Mengde">' +
          '<input type="text" data-i="' + i + '" data-k="enhet" value="' + esc(x.enhet || '') + '" placeholder="kg, stk, l" aria-label="Enhet">' +
          '<button type="button" class="btn small ghost" data-sh="del|' + i + '" aria-label="Slett">✕</button>' +
          (sg ? '<button type="button" class="btn small ghost shop-sg" data-sh="sg|' + i + '" title="' + esc(sg.text) + '">Forslag: ' + esc(sg.q + ' ' + sg.enhet) + '</button>' : '') + '</div>';
      }).join('') : '<div class="empty">Ingen varer ennå.</div>') + '<div class="row wrap"><button type="button" class="btn small" data-sh="add|">+ Vare</button></div>';
    };
    box.addEventListener('input', function (e) { var el = e.target, i = Number(el.dataset.i); if (el.dataset.k && list[i]) list[i][el.dataset.k] = el.value; });
    box.addEventListener('change', function (e) { if (e.target.dataset.k === 'vare') draw(); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-sh]'); if (!b) return;
      e.stopPropagation();
      var q = b.dataset.sh.split('|'), i = Number(q[1]);
      if (q[0] === 'add') list.push({ vare: '', mengde: '', enhet: '' });
      if (q[0] === 'del') list.splice(i, 1);
      if (q[0] === 'sg') { var sg = foodSuggest(s, obj, list[i].vare); if (sg) { list[i].mengde = String(sg.q); if (!list[i].enhet) list[i].enhet = sg.enhet; } }
      draw();
      if (q[0] === 'add') { var all = box.querySelectorAll('input[data-k="vare"]'); all[all.length - 1].focus(); }
    });
    draw(); drawCat();
    void dr;
  }
  // After the event: what was left of each item, how many came and how long it lasted.
  function editRest(rid) {
    var r = byId('Runder', rid), s = byId('Serier', r.serie_id), m = matOf(r), list = m.handleliste || [], left = m.rester || [];
    var leftOf = function (v) { var x = left.find(function (y) { return y.vare === v; }); return x ? x.igjen : ''; };
    openDrawer('<h2>Rester etter ' + esc(s.navn + ' ' + r.aar) + '</h2><p class="empty">Brukes til å foreslå mengder neste gang, regnet per person og time.</p>' +
      '<div class="grid2">' + field('Hvor mange kom', 'faktisk_antall', m.faktisk_antall || plannedCount(r) || '', 'number') + field('Hvor mange timer', 'timer', m.timer || (runHours(r, s) ? Math.round(runHours(r, s) * 10) / 10 : ''), 'number') + '</div>' +
      (list.length ? '<div class="cl"><span class="group-h">Igjen av</span>' + list.map(function (x, i) { return '<label class="rest-row">' + esc(x.vare) + ' <span class="dm-m">(kjøpt ' + esc((x.mengde || '?') + ' ' + (x.enhet || '')) + ')</span><input type="number" step="any" min="0" name="rest' + i + '" value="' + esc(leftOf(x.vare)) + '" placeholder="0" aria-label="Igjen av ' + esc(x.vare) + '"> ' + esc(x.enhet || '') + '</label>'; }).join('') + '</div>' : '<p class="empty">Ingen handleliste. Skriv det som var igjen i notatet.</p>') +
      field('Notat (hva det var for mye eller for lite av)', 'rester_notat', m.rester_notat, 'textarea') + actions(),
      function (form) {
        m.rester = list.map(function (x, i) { return { vare: x.vare, igjen: val(form, 'rest' + i) || '0', enhet: x.enhet || '' }; });
        m.rester_notat = val(form, 'rester_notat'); m.faktisk_antall = val(form, 'faktisk_antall'); m.timer = val(form, 'timer');
        save('Runder', [{ id: r.id, mat: JSON.stringify(m) }]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }
  function foodToStandard(rid) {
    var r = byId('Runder', rid), m = matOf(r);
    if (!window.confirm('Bruke matplanen fra ' + r.aar + ' som standard for aktiviteten? Rester og butikk-kostnaden tas ikke med.')) return;
    var std = { mate: m.mate, antall: m.antall, maltider: m.maltider, maltider_flyttet: m.maltider_flyttet, handleliste: m.handleliste || [], leverandor: m.leverandor, lenke: m.lenke, notat: m.notat, catering: m.catering || [] };   // v33: catering orders too
    save('Serier', [{ id: r.serie_id, mat: JSON.stringify(std) }]).then(function () { toast('Lagret som standard'); render(); });
  }
  function addFoodTasks(rid) {
    var r = byId('Runder', rid), m = matOf(r), panel = $('matPanel');
    var picked = foodTaskList(m).filter(function (x, i) { var c = panel && panel.querySelector('[data-fs="' + i + '"]'); return c && c.checked; });
    var have = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; }).map(function (t) { return t.tittel; });
    picked = picked.filter(function (x) { return have.indexOf(x[0]) < 0; });
    if (!picked.length) { toast('Ingen valgt'); return; }
    var rows = picked.map(function (x) { var due = r.dato ? addDays(r.dato, x[1]) : ''; return { tittel: x[0], runde_id: r.id, aar: r.aar, fase: 'Felles', status: 'Ikke startet', type: 'oppgave', frist: due, opprinnelig_frist: due, mal_dager: String(x[1]) }; });
    save('Oppgaver', rows).then(function () { toast(rows.length + (rows.length === 1 ? ' oppgave' : ' oppgaver') + ' lagt til'); state.keepScroll = true; render(); });
  }
  // The guest list of an event year: people from the signed-up projects, contacts, or anyone typed in.
  // v42: "Kopier e-poster": the guests' e-mails (from Personer, or a project's contacts) as "a@x.no; b@y.no".
  // Guests without an e-mail are left out and listed in a box under the list until the next copy.
  function guestMails(r) {
    var mails = [], miss = [];
    guestsOf(r).forEach(function (x) { var e = String(emailOf(x.navn) || '').trim(); if (!e) miss.push(x.navn); else if (mails.map(function (m) { return m.toLowerCase(); }).indexOf(e.toLowerCase()) < 0) mails.push(e); });
    return { mails: mails, miss: miss };
  }
  function guestNoMail(r) {
    var miss = (state.guestMiss || {})[r.id]; if (!miss) return '';
    miss = miss.filter(function (n) { return guestsOf(r).some(function (x) { return x.navn === n; }) && !emailOf(n); });
    if (!miss.length) return '';
    return '<div class="gm-miss"><b>⚠ Mangler e-post (' + miss.length + '):</b> ' + miss.map(function (n) { return personLink(n); }).join(', ') + '<br><span class="dm-m">De er ikke med i det du kopierte. Klikk et navn for å legge inn e-posten, og kopier igjen.</span></div>';
  }
  function guestPanel(r) {
    var g = guestsOf(r), on = matOf(r).pa === 'ja';
    return '<section class="panel"><h2>Deltakere</h2>' + dupNote(r, 'g') + (g.length ? '<div class="tasklist">' + g.map(function (x, i) {
      return '<div class="task"><span></span><div class="t"><div class="tt">' + personLink(x.navn) + '</div><div class="meta">' + esc(x.hvor || '') + (x.allergier ? ' <span class="chip ' + (on ? 'c-late' : 'c-prog') + '">' + (on ? '⚠ ' : '') + 'Allergi: ' + esc(x.allergier) + '</span>' : '') + '</div></div>' +
        '<div class="right"><button type="button" class="btn small ghost" data-guestedit="' + esc(r.id + '|' + i) + '">Endre</button><button type="button" class="btn small ghost" data-guestdel="' + esc(r.id + '|' + i) + '" aria-label="Fjern ' + esc(x.navn) + '">✕</button></div></div>';
    }).join('') + '</div><p class="dm-m">' + g.length + ' på listen</p>' + guestNoMail(r) : '<div class="empty">Ingen deltakere ennå.</div>') +
      '<div class="row wrap"><button type="button" class="btn small" data-guestedit="' + esc(r.id) + '|">+ Deltaker</button>' + (g.length ? '<button type="button" class="btn small ghost" data-guestcopy="' + esc(r.id) + '">Kopier listen</button><button type="button" class="btn small ghost" data-guestmail="' + esc(r.id) + '">Kopier e-poster</button>' : '') + (signedUp(r).length ? '<button type="button" class="btn small ghost" data-guestall="' + esc(r.id) + '">Legg til alle fra de påmeldte prosjektene</button>' : '') + '</div></section>';
  }
  // Everyone who can be picked as a guest, with their allergies from Personer / Kontakter.
  function guestCandidates(r) {
    var out = [];
    signedUp(r).forEach(function (p) {
      if (p.leder) out.push({ navn: p.leder, hvor: p.kortnavn + ' (leder)', allergier: p.leder_allergier || (contactOf(p.leder) || {}).allergier || '' });
      projActive(p).forEach(function (c) { if (c.navn) out.push({ navn: c.navn, hvor: p.kortnavn + (c.rolle ? ' (' + c.rolle + ')' : ''), allergier: c.allergier || '' }); });
    });
    state.d.Kontakter.forEach(function (c) { out.push({ navn: personName(c), hvor: 'Kontakt' + (c.rolle ? ': ' + c.rolle : ''), allergier: c.allergier || '' }); });
    return out;
  }
  function saveGuests(r, list, msg) {
    save('Runder', [{ id: r.id, gjester: JSON.stringify(list) }]).then(function () { if (msg) toast(msg); state.keepScroll = true; render(); });
  }
  function warnAllergy(r, added) {
    var al = added.filter(function (g) { return String(g.allergier || '').trim(); });
    return al.length && matOf(r).pa === 'ja' ? '⚠ Det skal være mat, og ' + al.map(function (g) { return g.navn + ' (' + g.allergier + ')'; }).join(', ') + ' har allergier' : '';
  }
  function editGuest(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), list = guestsOf(r), isNew = p[1] === '', g = isNew ? {} : list[Number(p[1])] || {};
    var cands = guestCandidates(r);
    openDrawer('<h2>' + (isNew ? 'Ny gjest' : 'Endre gjest') + '</h2>' +
      (isNew && cands.length ? field('Velg fra listen (eller skriv navnet under)', 'pick', '', 'select', option('', '', '–') + cands.map(function (c, i) { return option(String(i), '', c.navn + ' · ' + c.hvor); }).join('')) : '') +
      '<div class="grid2"><label class="f">Navn<input type="text" name="navn" list="pkList" autocomplete="off" value="' + esc(g.navn || '') + '"></label>' + field('Hvor fra', 'hvor', g.hvor) + '</div>' + peopleDatalist() +
      field('Allergier eller dietter', 'allergier', g.allergier) + '<p class="empty">Hentes fra personen eller kontakten hvis det er skrevet der. Endrer du det her, gjelder det bare dette arrangementet.</p>' + actions(),
      function (form) {
        var row = { navn: val(form, 'navn'), hvor: val(form, 'hvor'), allergier: val(form, 'allergier') };
        if (!row.navn) { toast('Skriv et navn'); return; }
        if (isNew) list.push(row); else list[Number(p[1])] = row;
        ensurePeople([{ navn: row.navn }]);   // v22 (the allergy here is for this event only)
        closeDrawer(); saveGuests(r, list, warnAllergy(r, [row]) || 'Lagret');
      });
    var pick = document.querySelector('#drawerForm [name="pick"]');
    if (pick) pick.addEventListener('change', function () {
      var c = cands[Number(pick.value)]; if (!c) return;
      var f = $('drawerForm'); f.querySelector('[name="navn"]').value = c.navn; f.querySelector('[name="hvor"]').value = c.hvor; f.querySelector('[name="allergier"]').value = c.allergier || '';
    });
  }
  function addAllGuests(rid) {
    var r = byId('Runder', rid), list = guestsOf(r), names = list.map(function (g) { return g.navn.toLowerCase(); });
    var add = guestCandidates(r).filter(function (c) { return c.hvor !== 'Kontakt' && c.hvor.indexOf('Kontakt:') !== 0 && names.indexOf(c.navn.toLowerCase()) < 0; });
    if (!add.length) { toast('Alle er allerede på listen'); return; }
    ensurePeople(add.map(function (g) { return { navn: g.navn, allergier: g.allergier }; }));   // v22
    saveGuests(r, list.concat(add), warnAllergy(r, add) || add.length + ' lagt til');
  }

  // ---- v16: a simple read-only workflow (columns = what can be done at the same time) ----
  // items: [{key, name, after: [keys], meta, done, group}]
  function flowHtml(items, empty) {
    if (!items.length) return '<div class="empty">' + esc(empty || 'Ingen oppgaver.') + '</div>';
    var by = {}, lv = {};
    items.forEach(function (x) { by[x.key] = x; });
    var level = function (k, depth) {
      if (lv[k] != null) return lv[k];
      if (depth > 50 || !by[k]) return 0;
      var a = (by[k].after || []).filter(function (x) { return by[x] && x !== k; });
      lv[k] = a.length ? 1 + Math.max.apply(null, a.map(function (x) { return level(x, depth + 1); })) : 0;
      return lv[k];
    };
    items.forEach(function (x) { level(x.key, 0); });
    var cardF = function (x) {
      var after = (x.after || []).map(function (k) { return by[k] ? by[k].name : ''; }).filter(Boolean);
      return '<div class="fcard' + (x.done ? ' isdone' : '') + '"' + (x.task ? ' data-task="' + esc(x.task) + '"' : '') + '><b>' + esc(x.name) + '</b>' + (x.group ? ' <span class="chip c-info sh">' + esc(x.group) + '</span>' : '') +
        (x.meta ? '<small>' + esc(x.meta) + '</small>' : '') + (after.length ? '<small>🔒 etter ' + esc(after.join(', ')) + '</small>' : '') + '</div>';
    };
    // v17: one row per separate chain; the unlinked tasks together at the end.
    return wfLanes(items.map(function (x) { return Object.assign({}, x, { id: x.key, after: (x.after || []).filter(function (a) { return by[a]; }) }); })).map(function (lane) {
      if (lane.single) return '<div class="flane"><span class="dm-m">Enkeltoppgaver</span><div class="fsingles">' + lane.items.map(function (x) { return cardF(by[x.id]); }).join('') + '</div></div>';
      var cols = [];
      lane.items.forEach(function (x) { (cols[lv[x.id]] = cols[lv[x.id]] || []).push(by[x.id]); });
      return '<div class="flane"><span class="dm-m">' + esc(lane.items[0].name) + ' →</span><div class="flow">' + cols.filter(Boolean).map(function (c) { return '<div class="fcol">' + c.map(cardF).join('') + '</div>'; }).join('') + '</div></div>';
    }).join('');
  }
  function listFlowItems(s) {
    var group = '', out = [];
    fullTaskList(s).forEach(function (x) {
      if (x.g) { group = x.name; return; }
      if (!x.name || out.some(function (o) { return o.key === x.name; })) return;
      out.push({ key: x.name, name: (x.q ? 'Avklar: ' : '') + x.name, group: group, after: splitNames(x.after), meta: x.days !== '' || x.from ? daysText(x.days, x.from) : '' });
    });
    return out;
  }
  function runFlowItems(r) {
    return state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; }).map(function (t) {
      return { key: t.id, task: t.id, name: t.tittel, group: t.delmaal || '', after: ids(t.laases_opp_av), meta: t.frist ? fmtDateW(t.frist) : '', done: !openTask(t) };
    });
  }
  // The activity page: the yearly task list as a list or as a workflow, and the button to edit it.
  function seriesTasksPanel(s) {
    var key = 's|' + s.id, view = (state.filters.tview || {})[key] || 'liste';
    return '<section class="panel"><h2>Oppgaver og delmål</h2><div class="agbar"><span class="seg"><button type="button" data-tview="' + esc(key) + '|liste" aria-pressed="' + (view === 'liste') + '">Liste</button><button type="button" data-tview="' + esc(key) + '|flyt" aria-pressed="' + (view === 'flyt') + '">Arbeidsflyt</button></span>' +
      '<div class="row wrap"><button type="button" class="btn small" data-tledit="' + esc(s.id) + '">Rediger oppgaver og delmål</button><button type="button" class="btn small ghost" data-typelist="' + esc(s.type) + '">Felles oppgaver: ' + esc(typeAll(s.type)) + '</button></div></div>' +
      (view === 'flyt' ? flowHtml(listFlowItems(s), 'Ingen oppgaver ennå. Klikk «Rediger oppgaver og delmål».') : taskListPreview(s)) +
      '<p class="empty">Hvert nytt år av aktiviteten får disse oppgavene.</p></section>';
  }
  function editTaskList(sid) {
    var s = byId('Serier', sid);
    openDrawer('<h2>Oppgaver og delmål: ' + esc(s.navn) + '</h2>' +
      '<p class="empty">Tre slags rader: delmål (fet), avklaring (?) og oppgave. Delmål samler oppgavene under seg og er nådd når de er ferdige (eller når du krysser av, hvis «Kryss av selv» er valgt); «Etter delmål» låser oppgavene til et annet delmål er nådd. En avklaring er noe som må bestemmes, og krysses av når du skriver svaret; «Fylles fra året» besvares når du setter dato eller sted på året. Feltnavnet kan brukes i e-postmaler som {feltnavn}. Dagene er før (−) eller etter (+) datoen' + (artOf(s) === 'prosess' ? ' (startdatoen)' : '') + ', eller en frist hvis du velger den. «Etter» betyr at oppgaven er låst til de avkryssede er ferdige, «Trenger» at den er låst til avklaringene er besvart.</p>' +
      '<div class="f"><span class="tl-head">Oppgaver hvert år <button type="button" class="btn small ghost" id="tlTxt">Vis som tekst</button></span><div id="tlEd" class="tled"></div>' +
        '<textarea name="oppgavemal" class="tall" hidden aria-label="Oppgaveliste som tekst" placeholder="# Program klart | -14&#10;Finn foredragsholder | -45&#10;Lag program | -20 | etter: Finn foredragsholder">' + esc(s.oppgavemal || '') + '</textarea></div>' + actions(),
      function (form) {
        save('Serier', [{ id: sid, oppgavemal: form.querySelector('[name="oppgavemal"]').value }]).then(function () { closeDrawer(); toast('Lagret. Gjelder nye år; trykk «Lag oppgaver fra listen» på et år for å legge til det som mangler.'); load(true); });
      });
    $('drawer').classList.add('wide');
    initTaskListEditor(deadlineList(s).map(function (f) { return f.navn; }));
  }

  // ---- Experiences (Erfaringer), shown next to what they are about ----
  function expsFor(s, key) {
    return (state.d.Erfaringer || []).filter(function (x) { return sameAct(x.serie_id, s) && (x.fest_til || '') === key && x.skjult !== 'ja'; })
      .sort(function (a, b) { return (b.aar + b.opprettet) < (a.aar + a.opprettet) ? -1 : 1; });
  }
  function expOne(x) {
    return '<span class="exp"><b>Erfaring ' + esc(x.aar) + ':</b> ' + esc(x.tekst) + (x.hvorfor ? ' <em>' + esc(x.hvorfor) + '</em>' : '') +
      (x.endring ? '<small>Endret: ' + esc(x.endring) + '</small>' : '') +
      '<button type="button" class="exp-x" data-exphide="' + esc(x.id) + '" aria-label="Skjul erfaringen" title="Skjul">✕</button></span>';
  }
  function expHtml(s, key) {
    var l = expsFor(s, key);
    if (!l.length) return '';
    return l.slice(0, 2).map(expOne).join('') + (l.length > 2 ? '<details class="expmore"><summary>' + (l.length - 2) + ' flere erfaringer</summary>' + l.slice(2).map(expOne).join('') + '</details>' : '');
  }
  // What an experience can be pinned to: [value, label] pairs.
  function expTargets(s, r) {
    var out = [['', 'Generelt om ' + (s.navn || 'aktiviteten')]];
    agendasOf(s).forEach(function (a) { agRows(a).forEach(function (x) { if (x.hva) out.push(['agenda:' + x.id, 'Agenda (' + variantLabel(a, s) + '): ' + x.hva]); }); });
    var seen = {};
    fullTaskList(s).forEach(function (x) {
      var k = (x.g ? 'delmaal:' : 'oppgave:') + x.name;
      if (seen[k] || !x.name) return; seen[k] = 1;
      out.push([k, (x.g ? 'Delmål: ' : 'Oppgave: ') + x.name]);
    });
    if (r) state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id && !seen['oppgave:' + t.tittel]; }).forEach(function (t) { seen['oppgave:' + t.tittel] = 1; out.push(['oppgave:' + t.tittel, 'Oppgave: ' + t.tittel]); });
    docsOf(s, r).forEach(function (x) { out.push(['dok:' + x.id, 'Dokument: ' + x.tittel]); });
    templatesOf(s).forEach(function (m) { out.push(['mal:' + m.id, 'E-postmal: ' + m.navn + ' (' + (m.spraak || '').toUpperCase() + ')']); });
    return out;
  }
  // "Skriv erfaring": the text, why, what it is pinned to, and an optional change to the
  // agenda row or task list line it is pinned to (the change is saved with the experience).
  function writeExperience(sid, rid, pin) {
    var s = byId('Serier', sid), r = rid ? byId('Runder', rid) : null;
    var targets = expTargets(s, r);
    openDrawer('<h2>Skriv erfaring</h2>' +
      field('Erfaring', 'tekst', '', 'textarea') + field('Hvorfor / mer om det', 'hvorfor', '') +
      '<div class="grid2">' + field('Fest til', 'fest_til', '', 'select', targets.map(function (t) { return option(t[0], pin || '', t[1]); }).join('')) +
        field('År', 'aar', r ? r.aar : today().slice(0, 4), 'number') + '</div>' +
      '<div id="expChange"></div>' + actions(),
      function (form) {
        var key = val(form, 'fest_til'), ch = expChangeFrom(form, s, key);
        var row = { serie_id: seriesRoot(s), runde_id: rid || '', aar: val(form, 'aar'), tekst: val(form, 'tekst'), hvorfor: val(form, 'hvorfor'), fest_til: key, endring: ch ? ch.text : '', skjult: 'nei', opprettet: today() };
        if (!row.tekst) { toast('Skriv erfaringen'); return; }
        var after = ch ? ch.apply() : Promise.resolve();
        after.then(function () { return save('Erfaringer', [row]); }).then(function () { closeDrawer(); toast(ch ? 'Lagret, og ' + ch.text : 'Lagret'); render(); });
      });
    var sel = document.querySelector('#drawerForm [name="fest_til"]');
    var drawChange = function () { $('expChange').innerHTML = expChangeFields(s, sel.value); };
    sel.addEventListener('change', drawChange);
    drawChange();
  }
  // Finds the agenda row or task list line a key points to.
  function expTarget(s, key) {
    if (key.indexOf('agenda:') === 0) {
      var rid = key.slice(7), hit = null;
      agendasOf(s).forEach(function (a) { var rows = agRows(a); rows.forEach(function (x, i) { if (x.id === rid) hit = { kind: 'agenda', a: a, rows: rows, i: i, row: x }; }); });
      return hit;
    }
    if (key.indexOf('oppgave:') === 0 || key.indexOf('delmaal:') === 0) {
      var g = key.indexOf('delmaal:') === 0, name = key.slice(8);
      var lists = [{ shared: false, rows: parseTaskList(s.oppgavemal) }, { shared: true, rows: parseTaskList(typeListText(s.type)) }];
      for (var j = 0; j < lists.length; j++) {
        var i = lists[j].rows.findIndex(function (x) { return x.g === g && x.name === name; });
        if (i >= 0) return { kind: 'list', shared: lists[j].shared, rows: lists[j].rows, i: i, row: lists[j].rows[i] };
      }
    }
    return null;
  }
  function expChangeFields(s, key) {
    var t = expTarget(s, key);
    if (!t) return key.indexOf('mal:') === 0 || key.indexOf('dok:') === 0 ? '<p class="empty">Selve malen eller dokumentet endrer du der det ligger. Erfaringen vises ved siden av det.</p>' : '';
    if (t.kind === 'agenda') return '<div class="expch"><label class="check"><input type="checkbox" name="ch_on"> Endre agendaen også</label><div class="grid2">' +
      field('Minutter (nå ' + esc(t.row.min || 0) + ')', 'ch_min', t.row.min, 'number') + field('Tekst', 'ch_hva', t.row.hva) + '</div></div>';
    return '<div class="expch"><label class="check"><input type="checkbox" name="ch_on"> Endre ' + (t.shared ? 'den felles oppgavelisten (' + esc(typeAll(s.type)) + ')' : 'oppgavelisten') + ' også</label><div class="grid2">' +
      field('Dager før (−) / etter (+) datoen (nå ' + esc(t.row.days === '' ? 'ingen' : t.row.days) + ')', 'ch_days', t.row.days, 'number') + field('Navn', 'ch_name', t.row.name) + '</div>' +
      '<p class="empty">Gjelder nye år. Oppgaver som alt er laget, endres ikke.</p></div>';
  }
  // Returns {text, apply()} for the change ticked in the form, or null.
  function expChangeFrom(form, s, key) {
    var on = form.querySelector('[name="ch_on"]');
    if (!on || !on.checked) return null;
    var t = expTarget(s, key); if (!t) return null;
    var parts = [];
    if (t.kind === 'agenda') {
      var min = val(form, 'ch_min'), hva = val(form, 'ch_hva');
      if (min !== String(t.row.min || '')) parts.push((t.row.min || 0) + ' → ' + min + ' min');
      if (hva && hva !== t.row.hva) parts.push('«' + t.row.hva + '» → «' + hva + '»');
      if (!parts.length) return null;
      var rows = t.rows.slice(); rows[t.i] = Object.assign({}, t.row, { min: min, hva: hva || t.row.hva });
      return { text: 'agendaen endret (' + variantLabel(t.a, s) + ': ' + parts.join(', ') + ')', apply: function () { return save('Agendaer', [{ id: t.a.id, rader: JSON.stringify(rows) }]); } };
    }
    var days = val(form, 'ch_days'), name = val(form, 'ch_name'), old = t.row.name;
    if (days !== t.row.days) parts.push((t.row.days === '' ? 'ingen frist' : daysText(t.row.days)) + ' → ' + (days === '' ? 'ingen frist' : daysText(days)));
    if (name && name !== old) parts.push('«' + old + '» → «' + name + '»');
    if (!parts.length) return null;
    t.rows[t.i] = Object.assign({}, t.row, { days: days === '' ? '' : String(Number(days)), name: name || old });
    if (name && name !== old) t.rows.forEach(function (x) { x.after = String(x.after || '').split(',').map(function (n) { return n.trim() === old ? name : n.trim(); }).filter(Boolean).join(', '); });
    var text = taskListText(t.rows), label = (t.row.g ? 'delmålet ' : 'oppgaven ') + '«' + old + '»: ' + parts.join(', ');
    if (t.shared) { var m = typeListRow(s.type); return { text: 'den felles listen endret (' + label + ')', apply: function () { return save('Typemaler', [{ id: m.id, oppgavemal: text }]); } }; }
    return { text: 'oppgavelisten endret (' + label + ')', apply: function () { return save('Serier', [{ id: s.id, oppgavemal: text }]); } };
  }

  // All experiences for an activity (series page), with what each is pinned to; hidden ones can be shown again.
  function allExpDetails(s) {
    var l = (state.d.Erfaringer || []).filter(function (x) { return sameAct(x.serie_id, s); }).sort(function (a, b) { return (b.aar + b.opprettet) < (a.aar + a.opprettet) ? -1 : 1; });
    if (!l.length) return '';
    var names = {}; expTargets(s, null).forEach(function (t) { names[t[0]] = t[1]; });
    return '<details class="expall"><summary class="group-h">Alle erfaringer (' + l.length + ')</summary><div class="hist">' + l.map(function (x) {
      var where = names[x.fest_til || ''] || (x.fest_til ? x.fest_til.replace(/^\w+:/, '') : 'Generelt');
      return '<div><b>' + esc(x.aar) + '</b> · ' + esc(where) + ': ' + esc(x.tekst) + (x.hvorfor ? ' (' + esc(x.hvorfor) + ')' : '') + (x.endring ? ' · endret: ' + esc(x.endring) : '') +
        (x.skjult === 'ja' ? ' <button type="button" class="btn small ghost" data-expshow="' + esc(x.id) + '">Vis igjen</button>' : '') + '</div>';
    }).join('') + '</div></details>';
  }

  // ---- Documents and e-mail templates for an activity ----
  // Faste filer: Dokumenter.serie_id (every year). Årets filer: Dokumenter.runde_id (one year).
  function docsOf(s, r) {
    return (state.d.Dokumenter || []).filter(function (x) { return (!x.runde_id && sameAct(x.serie_id, s)) || (r && x.runde_id === r.id); });
  }
  // v28: which activities a template is shown on. Maler.serier = the activities' first-version ids, comma separated;
  // 'alle' = Generell (shown on every activity). Until setup has added the column, the old link fields are used.
  function tplActs(m) { return String(m.serier || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function tplAll(m) { return m.serier !== undefined ? tplActs(m).indexOf('alle') >= 0 : (m.type === 'generell' && !m.serie_id && !m.serie_type); }
  function tplRoots(m) {
    if (m.serier !== undefined) return tplActs(m).filter(function (x) { return x !== 'alle'; });
    var r = m.serie_id && seriesRootId(m.serie_id); return r ? [r] : [];
  }
  function tplOn(m, s) {
    if (m.serier === undefined) return sameAct(m.serie_id, s) || !!(m.serie_type && m.serie_type === s.type);
    return tplAll(m) || tplRoots(m).indexOf(seriesRoot(s)) >= 0;
  }
  // The templates ticked for the activity (and the Generell ones).
  function templatesOf(s) {
    var byOrder = function (a, b) { return (tplAll(a) - tplAll(b)) || Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); };
    return state.d.Maler.filter(function (m) { return tplOn(m, s); }).sort(byOrder);
  }
  // v28: template variants. The main text is emne/tekst; Maler.varianter = JSON [{id, emne, tekst, kommentar}].
  // tplVariants gives all of them, the main one first (number 1).
  function tplVariants(m) {
    var l = jsonOf(m && m.varianter, []);
    return [{ id: '', emne: m.emne, tekst: m.tekst, kommentar: m.kommentar || '' }].concat(Array.isArray(l) ? l : []);
  }
  // The variant picked with the arrows (remembered while the app is open), else the main one.
  function tplPick(m) {
    var l = tplVariants(m), i = Number(((state.filters.tplVar || {})[m.id]) || 0);
    return l[i] ? Object.assign({ n: i + 1, of: l.length }, l[i]) : Object.assign({ n: 1, of: l.length }, l[0]);
  }
  // ‹ 2/3 › next to a template that has variants (the comment shows on hover and under the name).
  function tplArrows(m) {
    var v = tplPick(m); if (v.of < 2) return '';
    return '<span class="tv-nav"><button type="button" class="btn small ghost" data-tvar="' + esc(m.id + '|-1') + '" aria-label="Forrige variant">←</button><span class="tv-n">' + v.n + '/' + v.of + '</span>' +
      '<button type="button" class="btn small ghost" data-tvar="' + esc(m.id + '|1') + '" aria-label="Neste variant">→</button></span>';
  }
  function docRow(s, x) {
    return '<div class="drow"><div><b>' + esc(x.tittel || x.lenke) + '</b>' + (x.type ? '<small>' + esc(x.type) + '</small>' : '') + '</div>' +
      '<span class="row wrap"><a class="btn small" href="' + esc(safeUrl(x.lenke)) + '" target="_blank" rel="noopener noreferrer">Åpne</a><button class="btn small ghost" data-docedit="' + esc(x.id) + '" aria-label="Rediger ' + esc(x.tittel) + '">Rediger</button></span>' +
      expHtml(s, 'dok:' + x.id) + '</div>';
  }
  // v28: Dokumenter and E-postmaler are two panels (they were one). "Egen veiledning" moved here from "Til denne aktiviteten".
  function docsPanel(s, r) {
    var docs = docsOf(s, r), fixed = docs.filter(function (x) { return !x.runde_id; }), yearly = docs.filter(function (x) { return x.runde_id; });
    var addDoc = '<button class="btn small" data-docnew="' + esc(s.id + '|' + (r ? r.id : '')) + '">+ Fil</button>';
    return '<section class="panel"><h2>Dokumenter</h2>' +
      '<span class="group-h">Faste filer</span>' + (fixed.length ? fixed.map(function (x) { return docRow(s, x); }).join('') : '<div class="empty">Ingen faste filer. Faste filer følger aktiviteten hvert år, for eksempel et påmeldingsskjema.</div>') +
      (r ? '<span class="group-h">Årets filer (' + esc(r.aar) + ')</span>' + (yearly.length ? yearly.map(function (x) { return docRow(s, x); }).join('') : '<div class="empty">Ingen filer for ' + esc(r.aar) + ' ennå, for eksempel årets kjøreplan.</div>') : '') +
      (s.guide ? '<div class="drow"><div><b>Egen veiledning</b></div><span class="row wrap"><a class="btn small" href="' + esc(safeUrl(s.guide)) + '" target="_blank" rel="noopener noreferrer">Åpne</a></span></div>' : '') +
      '<div class="row wrap">' + addDoc + '</div></section>';
  }
  function malerPanel(s, r) {
    var v = Object.assign({ arrangement: s.navn, dato: '', tid: r ? r.tid || '' : '', sted: r ? r.sted || '' : '' }, avkVars(r), r && slotsOf(r).length ? { tidsplan: scheduleText(r) } : {});   // v19: + answers to avklaringer; v27: + {tidsplan}
    var tpls = templatesOf(s);
    var tplRow = function (m) {
      var vv = Object.assign({}, v, { dato: r ? longDate(r.dato, m.spraak) : '' });
      var pv = tplPick(m);
      var miss = r ? missingFields(pv.emne + ' ' + pv.tekst, vv).filter(function (k) { return k !== 'navn' && k !== 'lenke'; }) : [];
      return '<div class="drow"><div><b>' + esc(m.navn) + '</b> <span class="chip c-na">' + esc((m.spraak || 'no').toUpperCase()) + '</span>' + miss.map(function (k) { return ' <span class="chip c-q">mangler ' + esc(k) + '</span>'; }).join('') + (tplAll(m) ? ' <span class="chip c-info">generell</span>' : '') +
        '<small>' + esc(TPL_TYPES[m.type] || '') + (pv.of > 1 ? ' · variant ' + pv.n + (pv.kommentar ? ': ' + esc(pv.kommentar) : pv.n === 1 ? ' (hovedmal)' : '') : '') + '</small></div>' +
        '<span class="row wrap">' + tplArrows(m) + '<a class="btn small" href="' + esc(mailto('', fillTpl(pv.emne, vv), fillTpl(pv.tekst, vv))) + '">Åpne i e-post</a><button class="btn small ghost" data-tedit="' + esc(m.id) + '" aria-label="Rediger ' + esc(m.navn) + '">Rediger</button></span>' +
        expHtml(s, 'mal:' + m.id) + '</div>';
    };
    return '<section class="panel"><h2>E-postmaler</h2>' + (tpls.length ? tpls.map(tplRow).join('') : '<div class="empty">Ingen e-postmaler for denne aktiviteten ennå.</div>') +
      '<div class="row wrap"><button class="btn small" data-tedit="" data-tserie="' + esc(s.id) + '">+ E-postmal</button><a class="btn small ghost" href="#maler">Alle e-postmaler</a></div></section>';
  }
  function editDoc(id, ctx) {
    var x = id ? byId('Dokumenter', id) : { serie_id: '', runde_id: '' }, p = String(ctx || '').split('|');
    var sid = id ? x.serie_id : p[0], rid = id ? x.runde_id : p[1], r = rid ? byId('Runder', rid) : null, s = byId('Serier', sid) || (r && byId('Serier', r.serie_id));
    if (!s) return;
    var kinds = ['Google Docs', 'Google Sheets', 'Google Forms', 'PDF', 'Nettside', 'Annet'];
    openDrawer('<h2>' + (id ? 'Rediger fil' : 'Ny fil: ' + esc(s.navn)) + '</h2>' + field('Tittel', 'tittel', x.tittel) + field('Lenke', 'lenke', x.lenke, 'url') +
      '<div class="grid2">' + field('Slag', 'type', '', 'select', options(kinds.indexOf(x.type || '') < 0 && x.type ? kinds.concat([x.type]) : kinds, x.type || 'Google Docs')) +
        (r ? field('Gjelder', 'hvor', '', 'select', option('fast', id && !x.runde_id ? 'fast' : 'aar', 'Hvert år (fast fil)') + option('aar', id && !x.runde_id ? 'fast' : 'aar', 'Bare ' + r.aar)) : '') + '</div>' +
      actions(id ? '<button type="button" class="btn danger" data-delsdoc="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var u = val(form, 'lenke');
        if (!/^https?:\/\//i.test(u)) { toast('Lenken må starte med https://'); return; }
        var yearOnly = r && val(form, 'hvor') === 'aar';
        var row = { tittel: val(form, 'tittel'), lenke: u, type: val(form, 'type'), serie_id: seriesRoot(s), runde_id: yearOnly ? r.id : '' };
        if (id) row.id = id;
        save('Dokumenter', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }

  // ---- The delmål board on a year page: one column per delmål ----
  function boardTask(t, s) {
    var locked = isLocked(t), done = t.status === 'Ferdig', ring = done ? 'done' : (t.status === 'Pågående' || t.status === 'Venter på') ? 'started' : '';
    var when = t.mal_dager !== '' && t.mal_dager != null ? daysText(t.mal_dager, dlNameOf(s, t.mal_fra)) + (t.frist ? ' (' + fmtDate(t.frist) + ')' : '') : t.frist ? fmtDate(t.frist) : '';
    var meta = [];
    if (when) meta.push('<span class="' + (isLate(t) ? 'late' : '') + '">' + esc(when) + '</span>' + (openTask(t) ? weekendWarn(t.frist) : ''));
    if (locked) meta.push('etter ' + blockers(t).map(function (b) { return '«' + esc(b.tittel) + '»'; }).join(' og '));
    return '<div class="bt' + (locked ? ' locked' : '') + (done ? ' isdone' : '') + '">' +
      (locked ? '<span class="lock" aria-label="Låst" title="Låst">🔒</span>' : '<button class="ring ' + ring + '" data-done="' + esc(t.id) + '" aria-label="Merk som ferdig" title="Ferdig"></button>') +
      '<div class="t" data-task="' + esc(t.id) + '"><span class="tt">' + esc(t.tittel) + '</span>' + (t.felles === 'ja' ? ' <span class="chip c-info sh">felles</span>' : '') +
      (meta.length ? '<small>' + meta.join(' · ') + '</small>' : '') + '</div>' + expHtml(s, 'oppgave:' + t.tittel) + '</div>';
  }


  // ---- v12: Milepæler (goals) ------------------------------------------------------------------
  // A project goal sits in the project's 1st, 2nd or 3rd calendar year (all projects start in
  // January) at the end of its month. It is reached when the project's tasks with that Gjelder are
  // done (unless auto is off), or when ticked by hand (a Milepaelstatus row). A program goal is one
  // per year, reached when the tasks from its Årsplan steps and/or its activity that year are done.
  // The goal months do not move when a project is postponed.
  var PHASE_OFFSET = { '1. år': 0, '2. år': 1, 'Avslutning': 2 };
  function msAll() {
    return (state.d.Milepaeler || []).filter(function (m) { return m.aktiv !== 'nei'; })
      .sort(function (a, b) { return Number(a.maaned) - Number(b.maaned) || Number(a.dag || 99) - Number(b.dag || 99) || Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); });
  }
  // v24: the deadline is the exact date when the milepæl has a day (dag), otherwise the end of its month.
  function msDue(m, y) {
    if (!y) return '';
    var end = monthEnd(y, m.maaned);
    return m.dag ? end.slice(0, 8) + ('0' + Math.min(Number(m.dag) || 1, Number(end.slice(8)))).slice(-2) : end;
  }
  function dueText(m, y) { return (m.dag ? Number(m.dag) + '. ' + monthName(m.maaned) : 'slutten av ' + monthName(m.maaned)) + (y ? ' ' + y : ''); }
  function dueShort(m) { return (m.dag ? Number(m.dag) + '. ' : '') + MONTHS[Number(m.maaned) - 1]; }
  function msKey(m) { return m.gjelder || m.navn; }
  // What reaches a milepæl automatically, in words (the milepæl's own drawer).
  function msSourceText(m) {
    if (m.auto === 'nei') return 'krysses av selv';
    if (m.kilde === 'workshops') return 'nås når prosjektet har vært på nok workshops';
    if (m.kilde === 'mentormoter') return 'nås når prosjektet har hatt nok mentormøter';
    if (m.kilde === 'frist' || m.kilde === 'deltakelse') return msLinkText(m);   // v27
    if (m.kilde === 'prosjekter') { var pm = byId('Milepaeler', m.kilde_ref); return pm ? 'nås når alle prosjektene har nådd «' + pm.navn + '»' : 'velg prosjektmilepælen den følger'; }
    if (m.kilde === 'delmaal') { var s = byId('Serier', m.serie_id); return 'nås når delmålet «' + (m.kilde_ref || '?') + '»' + (s ? ' i ' + s.navn : '') + ' er nådd'; }
    return m.nivaa === 'prosjekt' ? 'nås når oppgavene med Milepæl «' + m.navn + '» er ferdige' : 'nås når oppgavene fra stegene eller aktiviteten er ferdige';
  }
  // v25: a Prosjekt milepæl can have several phases (fase = "1. år, 2. år"); Søknad = one per søker (year = søknadsår).
  // bare_aar = only that year; hopp_aar = years it is skipped (comma list).
  function msPhases(m) { return String(m.fase || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function msHas(m, ph) { return msPhases(m).indexOf(ph) >= 0; }
  function msActiveIn(m, y) { return !(m.bare_aar && m.bare_aar !== String(y)) && ids(m.hopp_aar).indexOf(String(y)) < 0; }
  function msSubjYear(p, ph) { return ph === 'Søknad' ? Number(p.soknadsaar) || 0 : projStartYear(p) ? projStartYear(p) + (PHASE_OFFSET[ph] || 0) : 0; }
  // Which of the milepæl's phases applies to p: a phase name, a year (the phase that falls in it) or nothing (p's own phase).
  function msPhaseOf(m, p, at) {
    var phs = msPhases(m), isApp = !!p.soknadsaar && !p.kull && !p.startdato;
    if (typeof at === 'string' && at) return at;
    if (typeof at === 'number') return phs.find(function (ph) { return (ph === 'Søknad') === isApp && msSubjYear(p, ph) === at; }) || '';
    return phs.indexOf(p.fase) >= 0 ? p.fase : phs.find(function (ph) { return (ph === 'Søknad') === isApp; }) || phs[0] || '';
  }
  function msPhaseText(m) { return msPhases(m).map(function (ph) { return ph === 'Søknad' ? 'søkere' : ph; }).join(', '); }
  function projStartYear(p) { return Number(String(p.startdato || '').slice(0, 4)) || Number(p.kull) || 0; }
  function monthEnd(y, m) { return new Date(Date.UTC(y, Number(m), 0)).toISOString().slice(0, 10); }
  function msTickRow(mid, pid, y) {
    return (state.d.Milepaelstatus || []).find(function (x) { return x.milepael_id === mid && (pid ? x.prosjekt_id === pid && (!y || !x.aar || x.aar === String(y)) : !x.prosjekt_id && x.aar === String(y)); }) || null;
  }
  function msState(m, y, due, tasks, tick) {
    var done = tasks.filter(function (t) { return !openTask(t); });
    var auto = m.auto !== 'nei' && tasks.length > 0 && done.length === tasks.length;
    var reached = tick ? (tick.dato || today()) : auto ? (done.map(function (t) { return t.ferdig_dato || ''; }).sort().pop() || today()) : '';
    return { m: m, y: y, due: due, tasks: tasks, done: done.length, reached: reached, tick: tick, late: !reached && !!due && due < today() };
  }
  // v27: a project's own deadline for a milepæl (from "Utsett prosjektet" or "Endre frist") replaces the usual one.
  function msProject(m, p, at) {
    var st = msProjectBase(m, p, at), own = st.y && !st.skipped ? msOwnDue(p, m.id, st.y) : '';
    if (own) { st.due = own; st.moved = true; st.late = !st.reached && own < today(); }
    return st;
  }
  function msProjectBase(m, p, at) {
    var ph = msPhaseOf(m, p, at), y = msSubjYear(p, ph), due = msDue(m, y), tick = msTickRow(m.id, p.id, y);
    if (y && !msActiveIn(m, y)) { var sk = msState(m, y, '', [], null); sk.skipped = true; sk.info = 'hoppet over i ' + y; return sk; }   // v25
    if (m.kilde === 'workshops' || m.kilde === 'mentormoter') {   // v24: from attendance
      var c = m.kilde === 'workshops' ? workshopStatus(p.id) : mentorStatus(p.id), st = msState(m, y, due, [], tick);
      if (!st.reached && m.auto !== 'nei' && c.n >= c.need) st.reached = 'ja';
      st.late = !st.reached && !!due && due < today();
      st.count = { n: c.n, need: c.need }; st.info = c.n + ' av ' + c.need + (m.kilde === 'workshops' ? ' workshops' : ' mentormøter');
      return st;
    }
    if (m.kilde === 'frist' || m.kilde === 'deltakelse') {   // v27 (a, b): from a deadline delivery or attendance
      var ls = msState(m, y, due, [], tick), hit = !ls.reached && m.auto !== 'nei' ? msLinkReached(m, p, ph) : null;
      if (hit) { ls.reached = hit.date; ls.via = hit.via; ls.late = false; }
      ls.info = ls.via ? 'nådd via ' + ls.via : msLinkText(m);
      return ls;
    }
    var key = msKey(m), tasks = key ? state.d.Oppgaver.filter(function (t) { return t.prosjekt_id === p.id && t.spor === key; }) : [];
    return msState(m, y, due, tasks, tick);
  }
  function msProgram(m, y) {
    var tick = msTickRow(m.id, '', y), due = msDue(m, y), st;
    if (!msActiveIn(m, y)) { st = msState(m, y, '', [], null); st.skipped = true; st.info = 'hoppet over i ' + y; return st; }   // v25
    if (m.kilde === 'prosjekter') {   // v24: every project has reached a Prosjekt milepæl
      var pm = byId('Milepaeler', m.kilde_ref), sts = pm ? msProjects(pm, y).map(function (pr) { return msProject(pm, pr, y); }) : [];
      var got = sts.filter(function (x) { return x.reached; });
      st = msState(m, y, due, [], tick);
      if (!st.reached && m.auto !== 'nei' && sts.length && got.length === sts.length) {
        var ds = got.map(function (x) { return x.reached; }).filter(function (d) { return d.length === 10; }).sort();
        st.reached = ds.length === got.length ? ds.pop() : 'ja';
      }
      st.count = { n: got.length, need: sts.length }; st.info = pm ? got.length + ' av ' + sts.length + ' prosjekter har «' + pm.navn + '»' : 'ingen prosjektmilepæl valgt';
    } else if (m.kilde === 'delmaal') {   // v24: a delmål in the activity that year
      var g = null;
      if (m.serie_id) state.d.Runder.forEach(function (r) {
        if (r.aar !== String(y) || seriesRootId(r.serie_id) !== seriesRootId(m.serie_id)) return;
        var s = byId('Serier', r.serie_id), x = s && runGroups(r, s).find(function (z) { return z.name === m.kilde_ref; });
        if (x && (!g || x.reached)) g = x;
      });
      st = msState(m, y, due, [], tick);
      if (g) { st.tasks = g.tasks; st.done = g.done; if (!st.reached && m.auto !== 'nei' && g.reached) st.reached = g.reached; }
      st.info = 'delmålet «' + (m.kilde_ref || '?') + '»' + (g ? '' : ', ikke funnet i ' + y);
    } else {
      var steps = ids(m.steg);
      var runs = m.serie_id ? state.d.Runder.filter(function (r) { return r.aar === String(y) && seriesRootId(r.serie_id) === seriesRootId(m.serie_id); }).map(function (r) { return r.id; }) : [];
      var tasks = state.d.Oppgaver.filter(function (t) { return t.aar === String(y) && ((t.progress_id && steps.indexOf(t.progress_id) >= 0 && !t.prosjekt_id) || (t.runde_id && runs.indexOf(t.runde_id) >= 0)); });
      return msState(m, y, due, tasks, tick);
    }
    st.late = !st.reached && !!due && due < today();
    return st;
  }
  // The projects (and, for Søknad, the søkere) a project goal applies to in year y (archived projects too, for the count).
  function msProjects(m, y) {
    if (!msActiveIn(m, y)) return [];
    var phs = msPhases(m).filter(function (ph) { return ph !== 'Søknad'; });
    var out = state.d.Prosjekter.filter(function (p) { return p.fase !== 'Søknad' && projStartYear(p) && phs.some(function (ph) { return msSubjYear(p, ph) === y; }); });
    if (msHas(m, 'Søknad')) out = out.concat(state.d.Søkere.filter(function (a) { return Number(a.soknadsaar) === y; }));
    return out;
  }
  function msChip(st) {
    if (st.reached && isAltTick(st.tick)) return '<span class="chip c-alt" title="' + esc(altText(st.tick)) + '">◆ Nådd (alternativ)</span>';
    return st.reached ? '<span class="chip c-done">Nådd' + (st.reached.length === 10 ? ' ' + esc(fmtDate(st.reached)) : '') + '</span>' : st.late ? '<span class="chip c-late">Ikke nådd</span>' : '<span class="chip c-info">Kommer</span>';
  }
  function msRow(st, pid, label) {
    var btn = st.tick ? '<button type="button" class="btn small ghost" data-mstick="' + esc(st.m.id) + '|' + esc(pid || '') + '|' + st.y + '">Angre</button>' :
      !st.reached ? '<button type="button" class="btn small ghost" data-mstick="' + esc(st.m.id) + '|' + esc(pid || '') + '|' + st.y + '">Merk som nådd</button>' +
        '<button type="button" class="btn small ghost" data-msalt="' + esc(st.m.id) + '|' + esc(pid || '') + '|' + st.y + '">Via alternativ</button>' : '';
    var first = pid && st.tasks.length ? (st.tasks.filter(openTask)[0] || st.tasks[0]) : null;   // v24: the text opens the task
    return '<div class="task ms"><div' + (first ? ' class="t" data-task="' + esc(first.id) + '"' : '') + '><div class="tt">' + esc(label || st.m.navn) + '</div><div class="meta">' +
      (st.due ? (st.moved ? 'Frist flyttet til ' + esc(fmtDate(st.due)) : esc(dueText(st.m, st.y))) + ' · ' : '') +
      (st.info ? esc(st.info) + (st.tasks.length ? ' · ' + st.done + ' av ' + st.tasks.length + ' oppgaver ferdig' : '') : st.tasks.length ? st.done + ' av ' + st.tasks.length + ' oppgaver ferdig' : 'ingen oppgaver, kryss av selv') + (st.m.auto === 'nei' && st.tasks.length ? ' · krysses av selv' : '') + (isAltTick(st.tick) ? ' · ◆ ' + esc(altText(st.tick)) : '') + '</div></div>' +
      '<span class="ms-r">' + msChip(st) + btn + (pid && !st.reached && st.due && byId('Prosjekter', pid) ? '<button type="button" class="btn small ghost" data-msdue="' + esc(st.m.id) + '|' + esc(pid) + '|' + st.y + '">Endre frist</button>' : '') + '</span></div>';
  }
  // v14: "Via alternativ": reached through something else (an activity year and/or a short text).
  function msAlt(arg) {
    var p = arg.split('|'), m = byId('Milepaeler', p[0]), pr = p[1] && byId('Prosjekter', p[1]), tick = msTickRow(p[0], p[1], p[2]);
    openDrawer('<h2>' + esc(m ? m.navn : 'Milepæl') + (pr ? ': ' + esc(pr.kortnavn) : ' ' + esc(p[2])) + '</h2><p class="empty">Nådd gjennom et alternativ. Den teller som nådd, og vises med ◆.</p>' +
      altFields(tick && tick.via_runde_id, tick && tick.alternativ, '') + actions(),
      function (form) {
        var row = { milepael_id: p[0], prosjekt_id: p[1] || '', aar: p[2], dato: (tick && tick.dato) || today(), via_runde_id: val(form, 'via_runde_id'), alternativ: val(form, 'alternativ') };
        if (!row.via_runde_id && !row.alternativ) { toast('Velg en aktivitet eller skriv hva som ble gjort'); return; }
        if (tick) row.id = tick.id;
        save('Milepaelstatus', [row]).then(function () { toast('Lagret'); closeDrawer(); render(); });
      });
  }
  function msToggle(arg) {
    var p = arg.split('|'), tick = msTickRow(p[0], p[1], p[2]);
    var done = function () { toast('Lagret'); closeDrawer(); render(); };
    if (tick) save('Milepaelstatus', [], [tick.id]).then(done);
    else save('Milepaelstatus', [{ milepael_id: p[0], prosjekt_id: p[1] || '', aar: p[2], dato: today() }]).then(done);
  }

  // Project page: v24: one Milepæler panel. The project's year first, then what is not reached from earlier
  // years; the other years are folded. Workshops / Mentormøter counters when the year has no such milepæl.
  function milestonePanel(p) {
    if (p.fase === 'Søknad') return '';
    var y0 = projStartYear(p), phases = ['1. år', '2. år', 'Avslutning'], cur = phases.indexOf(p.fase);
    var row = function (c) {
      if (c.m) return msRow(c.ms, p.id);
      var t = c.tasks.filter(openTask)[0] || c.tasks[0];
      return '<div class="task ms"><div class="t" data-task="' + esc(t.id) + '"><div class="tt">' + esc(c.name) + '</div><div class="meta">' + esc(c.st.detail) + ' · ikke i Milepæler-listen</div></div><span class="ms-r">' + chip(c.st) + '</span></div>';
    };
    var parts = [], curBlock = '', co = cur > 0 ? carryOver(p) : [];
    phases.forEach(function (ph, i) {
      var list = checkpoints(p.id, ph); if (!list.length) return;
      var n = list.filter(function (c) { return c.st.state === 'done'; }).length;
      var title = ph + (y0 ? ' (' + (y0 + i) + ')' : '') + ' · ' + n + ' av ' + list.length;
      var html = list.map(row).join('');
      var block = i === cur || cur < 0 ? '<span class="group-h">' + esc(title) + '</span>' + html : '<details><summary class="group-h">' + esc(title) + '</summary>' + html + '</details>';
      if (i === cur) curBlock = block; else parts.push(block);
    });
    if (co.length) parts.unshift('<span class="group-h">Fra ' + (cur > 1 ? 'tidligere år' : '1. år') + ', ikke nådd · ' + co.length + '</span>' + co.map(row).join(''));
    if (curBlock) parts.unshift(curBlock);
    var counter = function (label, st) {
      var pips = ''; for (var i = 0; i < st.need; i++) pips += '<i' + (i < st.n ? ' class="on"' : '') + '></i>';
      return '<div class="cpcount"><span class="dot ' + (st.n >= st.need ? 'done' : st.n ? 'prog' : '') + '"></span><div><b>' + label + '</b><small>' + st.n + ' av ' + st.need + (st.alt ? ' · ◆ ' + st.alt + ' alternativ' : '') + '</small><div class="pips">' + pips + '</div></div></div>';
    };
    var hasKind = function (k) { return msAll().some(function (m) { return m.nivaa === 'prosjekt' && msHas(m, p.fase) && m.kilde === k; }); };
    var counters = cur < 0 ? '' : (hasKind('workshops') ? '' : counter('Workshops', workshopStatus(p.id))) + (p.fase === '2. år' && !hasKind('mentormoter') ? counter('Mentormøter', mentorStatus(p.id)) : '');
    return '<section class="panel"><h2>Milepæler</h2>' + (parts.join('') || '<div class="empty">Ingen milepæler for prosjektet ennå.</div>') +
      (counters ? '<div class="cpcounts">' + counters + '</div>' : '') + '<a class="plink" href="#progress">Alle milepæler</a></section>';
  }

  // Årsplan: the year view, January to December.
  function milestoneYear() {
    var Y = Number(state.filters.msYear) || Number(today().slice(0, 4)), list = msAll();
    var cells = MONTHS_LONG.map(function (mn, k) {
      var items = list.filter(function (m) { return Number(m.maaned) === k + 1; }).map(function (m) {
        if (m.nivaa === 'program') {
          var st = msProgram(m, Y);
          if (m.bare_aar && m.bare_aar !== String(Y)) return '';
          if (st.skipped) return '<button type="button" class="msi none" data-msopen="' + esc(m.id) + '|' + Y + '"><span class="msi-n">' + esc(m.navn) + '</span><small>Programmet</small><span class="chip c-na">Hoppet over i ' + Y + '</span></button>';
          if (m.bare_aar && m.bare_aar !== String(Y)) return '';
          return '<button type="button" class="msi" data-msopen="' + esc(m.id) + '|' + Y + '"><span class="msi-n">' + esc(m.navn) + '</span><small>Programmet' + (m.dag ? ' · ' + Number(m.dag) + '.' : '') + (m.bare_aar ? ' · bare i ' + esc(m.bare_aar) : '') + '</small>' + msChip(st) + '</button>';
        }
        if (m.bare_aar && m.bare_aar !== String(Y)) return '';
        var small = '<small>' + esc(msPhaseText(m)) + (m.dag ? ' · ' + Number(m.dag) + '.' : '') + (m.bare_aar ? ' · bare i ' + esc(m.bare_aar) : '') + '</small>';
        if (!msActiveIn(m, Y)) return '<button type="button" class="msi none" data-msopen="' + esc(m.id) + '|' + Y + '"><span class="msi-n">' + esc(m.navn) + '</span>' + small + '<span class="chip c-na">Hoppet over i ' + Y + '</span></button>';
        var who = msProjects(m, Y), sts = who.map(function (p) { return msProject(m, p, Y); }), n = sts.filter(function (st) { return st.reached; }).length, late = msDue(m, Y) < today() && n < who.length;
        var nAlt = sts.filter(function (st) { return st.reached && isAltTick(st.tick); }).length, word = msPhases(m).join() === 'Søknad' ? 'søkere' : 'prosjekter';
        return '<button type="button" class="msi' + (who.length ? '' : ' none') + '" data-msopen="' + esc(m.id) + '|' + Y + '"><span class="msi-n">' + esc(m.navn) + '</span>' + small +
          (who.length ? '<span class="chip ' + (n === who.length ? 'c-done' : late ? 'c-late' : 'c-info') + '">' + n + ' av ' + who.length + ' ' + word + (nAlt ? ' (◆ ' + nAlt + ')' : '') + '</span>' : '<span class="chip c-na">ingen ' + word + '</span>') + '</button>';
      });
      items = items.filter(Boolean);
      return '<div class="mcell' + (Y === Number(today().slice(0, 4)) && k + 1 === Number(today().slice(5, 7)) ? ' now' : '') + '"><h3>' + esc(mn.charAt(0).toUpperCase() + mn.slice(1)) + '</h3>' + (items.join('') || '<span class="empty">–</span>') + '</div>';
    }).join('');
    return '<section class="panel"><h2>Milepæler ' + Y + ' <span class="row wrap"><button type="button" class="btn small" data-msyear="' + (Y - 1) + '">← ' + (Y - 1) + '</button><button type="button" class="btn small" data-msyear="' + (Y + 1) + '">' + (Y + 1) + ' →</button><button type="button" class="btn small primary" data-msedit="">+ Milepæl</button></span></h2>' +
      (list.length ? '<div class="mgrid">' + cells + '</div>' : '<div class="empty">Ingen milepæler ennå. Kjør migrateV12 i Apps Script, eller trykk «+ Milepæl».</div>') +
      '<p class="empty">Trykk på en milepæl for å se prosjektene og krysse av, eller for å hoppe over den i ' + Y + '. Prosjektmilepæler ligger i prosjektets 1., 2. eller 3. år (søkere: søknadsåret); programmilepæler gjelder SPARK hvert år.</p></section>';
  }
  // One goal in one year: the projects (or the program) with status and a tick button.
  function msOpen(arg) {
    var p = arg.split('|'), m = byId('Milepaeler', p[0]), Y = Number(p[1]);
    if (!m) return;
    var skipped = !msActiveIn(m, Y);
    var body = skipped ? '<div class="empty">Hoppet over i ' + Y + '. Den gjelder som vanlig andre år.</div>' : m.nivaa === 'program' ? msRow(msProgram(m, Y), '') :
      (msProjects(m, Y).map(function (pr) { return msRow(msProject(m, pr, Y), pr.id, pr.kortnavn); }).join('') || '<div class="empty">Ingen prosjekter eller søkere har denne milepælen i ' + Y + '.</div>');
    var skipBtn = m.bare_aar ? '' : '<button type="button" class="btn" data-msskip="' + esc(m.id) + '|' + Y + '">' + (skipped ? 'Ta med i ' + Y + ' igjen' : 'Hopp over i ' + Y) + '</button> ';
    openDrawer('<h2>' + esc(m.navn) + ' ' + Y + '</h2><p class="empty">' + (m.nivaa === 'program' ? 'Programmet' : esc(msPhaseText(m))) + ' · ' + esc(dueText(m, 0)) + ' · ' + esc(msSourceText(m)) + (m.bare_aar ? ' · bare i ' + esc(m.bare_aar) : '') + '</p>' + body +
      '<div class="actions"><span>' + skipBtn + '<button type="button" class="btn" data-msedit="' + esc(m.id) + '">Rediger milepælen</button></span><span><button type="button" class="btn ghost" data-close>Lukk</button></span></div>', function () { closeDrawer(); });
  }
  // v25: skip a milepæl in one year, or take it back.
  function msSkip(arg) {
    var p = arg.split('|'), m = byId('Milepaeler', p[0]); if (!m) return;
    var years = ids(m.hopp_aar), i = years.indexOf(p[1]);
    if (i >= 0) years.splice(i, 1); else years.push(p[1]);
    save('Milepaeler', [{ id: m.id, hopp_aar: years.sort().join(',') }]).then(function () { toast(i >= 0 ? 'Tatt med i ' + p[1] + ' igjen' : 'Hoppet over i ' + p[1]); msOpen(arg); render(); });
  }
  function editMilestone(id) {
    var m = id ? byId('Milepaeler', id) : { nivaa: 'prosjekt', fase: '1. år', maaned: '1', auto: 'ja', aktiv: 'ja' };
    var msY = String(Number(state.filters.msYear) || Number(today().slice(0, 4)));
    var spor = []; state.d.Progress.forEach(function (s) { if (s.spor && spor.indexOf(s.spor) < 0) spor.push(s.spor); });
    var general = state.d.Progress.filter(function (s) { return s.type === 'generell'; }).sort(function (a, b) { return Number(a.maaned || 99) - Number(b.maaned || 99); });
    var chosen = ids(m.steg);
    var series = state.d.Serier.filter(function (s) { return s.status !== 'arkivert'; });
    var projMs = msAll().filter(function (x) { return x.nivaa === 'prosjekt' && x.id !== id; });
    var dmNames = []; series.forEach(function (s) { fullTaskList(s).forEach(function (x) { if (x.g && dmNames.indexOf(x.name) < 0) dmNames.push(x.name); }); });
    var k = m.kilde || '';
    // v27: every named deadline for projects, as "activity|deadline".
    var frOpts = option('', k === 'frist' ? (m.serie_id || '') + '|' + (m.kilde_ref || '') : '', '–') + series.map(function (s) {
      return deadlineList(s).filter(function (f) { return f['for'] === 'prosjekter'; }).map(function (f) { return option(s.id + '|' + f.id, k === 'frist' ? (m.serie_id || '') + '|' + (m.kilde_ref || '') : '', s.navn + ': ' + f.navn); }).join('');
    }).join('');
    var kildeOpts = option('', k, 'Oppgavene er ferdige') +
      '<optgroup label="Prosjekt">' + option('workshops', k, 'Nok workshops') + option('mentormoter', k, 'Nok mentormøter') +
        option('frist', k, 'Prosjektet har levert til en frist') + option('deltakelse', k, 'Prosjektet har vært med på aktiviteten') + '</optgroup>' +
      '<optgroup label="Program">' + option('prosjekter', k, 'Alle prosjektene har nådd en prosjektmilepæl') + option('delmaal', k, 'Et delmål i aktiviteten er nådd') + '</optgroup>';
    openDrawer('<h2>' + (id ? 'Rediger milepæl' : 'Ny milepæl') + '</h2>' + field('Navn', 'navn', m.navn) +
      '<div class="grid2">' + field('Type', 'nivaa', '', 'select', option('prosjekt', m.nivaa, 'Prosjekt (for hvert prosjekt)') + option('program', m.nivaa, 'Program (én per år)')) +
        '<div class="f" id="msPh"' + (m.nivaa === 'program' ? ' hidden' : '') + '><span>Faser</span><span class="row wrap">' + ['Søknad', '1. år', '2. år', 'Avslutning'].map(function (ph) {
          return '<label class="check"><input type="checkbox" name="ph_' + esc(ph) + '"' + (msHas(m, ph) ? ' checked' : '') + '> ' + (ph === 'Søknad' ? 'Søknad (hver søker)' : esc(ph)) + '</label>'; }).join('') + '</span></div>' +
        field('Måned', 'maaned', '', 'select', MONTHS_LONG.map(function (mn, i) { return option(String(i + 1), String(m.maaned), mn); }).join('')) +
        '<label class="f">Dag (valgfritt, tom = slutten av måneden)<input type="number" min="1" max="31" name="dag" value="' + esc(m.dag || '') + '"></label>' +
        field('Nås når', 'kilde', '', 'select', kildeOpts) +
        '<label class="f">Navn i oppgavenes Milepæl-felt (prosjekt)<input type="text" name="gjelder" list="msSpor" value="' + esc(m.gjelder) + '" placeholder="tom = samme som navnet"><datalist id="msSpor">' + spor.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist></label>' +
        field('Prosjektmilepælen den følger (program)', 'ref_ms', '', 'select', option('', k === 'prosjekter' ? m.kilde_ref || '' : '', '–') + projMs.map(function (x) { return option(x.id, k === 'prosjekter' ? m.kilde_ref || '' : '', x.navn + ' (' + x.fase + ')'); }).join('')) +
        '<label class="f">Delmål (program, i aktiviteten under)<input type="text" name="ref_dm" list="msDm" value="' + esc(k === 'delmaal' ? m.kilde_ref || '' : '') + '"><datalist id="msDm">' + dmNames.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist></label></div>' +
      field('Fristen (prosjekt: «levert til en frist»)', 'ref_fr', '', 'select', frOpts) +
      field('Aktivitet (program, og prosjekt: «vært med på aktiviteten»)', 'serie_id', '', 'select', option('', m.serie_id || '', 'Ingen') + series.map(function (s) { return option(s.id, m.serie_id || '', s.navn); }).join('')) +
      '<details' + (chosen.length ? ' open' : '') + '><summary class="group-h">Steg i Årsplan som fører hit (program)</summary><div class="cl scrollcl">' +
        general.map(function (s) { return '<label><input type="checkbox" name="st_' + esc(s.id) + '"' + (chosen.indexOf(s.id) >= 0 ? ' checked' : '') + '> ' + esc(s.tittel) + (s.maaned ? ' <small>(' + esc(monthName(s.maaned)) + ')</small>' : '') + '</label>'; }).join('') + '</div></details>' +
      '<label class="check"><input type="checkbox" name="auto"' + (m.auto !== 'nei' ? ' checked' : '') + '> Merk som nådd automatisk</label>' +
      '<label class="check"><input type="checkbox" name="aktiv"' + (m.aktiv !== 'nei' ? ' checked' : '') + '> Aktiv</label>' +
      '<label class="check"><input type="checkbox" name="flyttes"' + (m.flyttes === 'ja' ? ' checked' : '') + '> Flyttes ved forsinkelse (krysset av når du utsetter et prosjekt)</label>' +
      '<label class="check"><input type="checkbox" name="bare"' + (m.bare_aar ? ' checked' : '') + '> Bare i ' + esc(m.bare_aar || msY) + ' (ellers hvert år)</label>' +
      (ids(m.hopp_aar).length ? '<p class="empty">Hoppet over i ' + esc(ids(m.hopp_aar).join(', ')) + '. Trykk på milepælen i kalenderen for å ta den med igjen.</p>' : '') +
      field('Merknader', 'merknader', m.merknader, 'textarea') +
      '<p class="empty">Uten dag er fristen slutten av måneden. Prosjekt: oppgavene som har denne milepælen i Milepæl-feltet fører hit, eller nok workshops / mentormøter. Program: oppgavene fra de valgte stegene og/eller aktiviteten det året, alle prosjektene har nådd en prosjektmilepæl, eller et delmål i aktiviteten. Levert til en frist / vært med på aktiviteten: det aktivitetsåret som faller i milepælens fase for prosjektet teller (for et forsinket prosjekt: fasen det faktisk var i). Det krysses av automatisk, og du får beskjed når det skjer. Du kan alltid krysse av selv.</p>' +
      actions(id ? '<button type="button" class="btn danger" data-delms="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var niv = val(form, 'nivaa'), kil = val(form, 'kilde'), dag = val(form, 'dag');
        var phs = ['Søknad', '1. år', '2. år', 'Avslutning'].filter(function (ph) { var c = form.querySelector('[name="ph_' + ph + '"]'); return c && c.checked; });
        if (niv === 'prosjekt' && !phs.length) { toast('Kryss av for minst én fase'); return; }
        var row = { navn: val(form, 'navn'), nivaa: niv, fase: niv === 'program' ? '' : phs.join(', '), bare_aar: val(form, 'bare') === 'ja' ? (m.bare_aar || msY) : '', maaned: val(form, 'maaned'), dag: dag ? String(Math.max(1, Math.min(31, Number(dag) || 1))) : '',
          gjelder: niv === 'prosjekt' && !kil ? (val(form, 'gjelder') || val(form, 'navn')) : val(form, 'gjelder'), serie_id: val(form, 'serie_id'), auto: val(form, 'auto'), aktiv: val(form, 'aktiv'), merknader: val(form, 'merknader'),
          kilde: kil, kilde_ref: kil === 'prosjekter' ? val(form, 'ref_ms') : kil === 'delmaal' ? val(form, 'ref_dm') : kil === 'frist' ? String(val(form, 'ref_fr') || '').split('|')[1] || '' : '',
          flyttes: val(form, 'flyttes') === 'ja' ? 'ja' : '',
          steg: general.filter(function (s) { return form.querySelector('[name="st_' + s.id + '"]').checked; }).map(function (s) { return s.id; }).join(',') };
        if (!row.navn) { toast('Skriv et navn'); return; }
        if ((kil === 'workshops' || kil === 'mentormoter' || kil === 'frist' || kil === 'deltakelse') && niv !== 'prosjekt') { toast('Dette valget gjelder prosjektmilepæler'); return; }
        if (kil === 'frist') { if (!row.kilde_ref) { toast('Velg fristen'); return; } row.serie_id = String(val(form, 'ref_fr')).split('|')[0]; row.gjelder = val(form, 'gjelder'); }   // v27
        if (kil === 'deltakelse') { if (!row.serie_id) { toast('Velg aktiviteten'); return; } row.gjelder = val(form, 'gjelder'); }
        if ((kil === 'prosjekter' || kil === 'delmaal') && niv !== 'program') { toast('Dette valget gjelder programmilepæler'); return; }
        if (kil === 'prosjekter' && !row.kilde_ref) { toast('Velg prosjektmilepælen den følger'); return; }
        if (kil === 'delmaal' && (!row.kilde_ref || !row.serie_id)) { toast('Velg aktivitet og skriv delmålet'); return; }
        if (id) row.id = id; else row.rekkefolge = String((state.d.Milepaeler || []).reduce(function (n, x) { return Math.max(n, Number(x.rekkefolge) || 0); }, 0) + 10);
        save('Milepaeler', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
    var nivSel = document.querySelector('#drawerForm [name="nivaa"]');   // v25: no phases for Program
    if (nivSel) nivSel.addEventListener('change', function () { $('msPh').hidden = nivSel.value === 'program'; });
  }
  // Oversikt: this year's goals whose month has passed without being reached.
  function lateMilestonesPanel() {
    var Y = Number(today().slice(0, 4)), out = [];
    msAll().forEach(function (m) {
      if (m.nivaa === 'program') { var st = msProgram(m, Y); if (st.late && !st.skipped) out.push('<div class="task ms"><div class="t" data-msopen="' + esc(m.id) + '|' + Y + '"><div class="tt">' + esc(m.navn) + '</div><div class="meta">Programmet · frist ' + esc(dueText(m, 0)) + '</div></div><span class="chip c-late">Ikke nådd</span></div>'); return; }
      if (msDue(m, Y) >= today()) return;
      var miss = msProjects(m, Y).filter(function (p) { var st = msProject(m, p, Y); return p.fase !== 'Arkivert' && !st.reached && (!st.moved || st.late); });   // v27: a moved deadline counts
      if (miss.length) out.push('<div class="task ms"><div class="t" data-msopen="' + esc(m.id) + '|' + Y + '"><div class="tt">' + esc(m.navn) + '</div><div class="meta">' + esc(msPhaseText(m)) + ' · frist ' + esc(dueText(m, 0)) + ' · ' + esc(miss.map(function (p) { return p.kortnavn; }).join(', ')) + '</div></div><span class="chip c-late">' + miss.length + ' mangler</span></div>');
    });
    return out.length ? '<section class="panel"><h2>Milepæler som ikke er nådd <span class="hint"><a href="#progress">årsoversikt</a></span></h2><div class="tasklist">' + out.join('') + '</div></section>' : '';
  }


  // ---- Event editors -----------------------------------------------------------------------
  function editSeries(id) {
    var s = id ? byId('Serier', id) : { type: 'workshop', art: 'arrangement', obligatorisk: 'nei', status: 'aktiv', versjon: '1' };
    var others = state.d.Serier.filter(function (x) { return x.id !== id && x.status !== 'arkivert'; });
    var rel = (s.relaterte || '').split(',').map(function (x) { return x.trim(); });
    var typeOpts = '<optgroup label="Arrangement">' + Object.keys(TYPE_NAMES).filter(function (k) { return PROCESS_TYPES.indexOf(k) < 0; }).map(function (k) { return option(k, s.type, TYPE_NAMES[k]); }).join('') + '</optgroup>' +
      '<optgroup label="Prosess">' + PROCESS_TYPES.map(function (k) { return option(k, s.type, TYPE_NAMES[k]); }).join('') + '</optgroup>';
    openDrawer('<h2>' + (id ? 'Rediger aktivitet' : 'Ny aktivitet') + '</h2>' + field('Navn', 'navn', s.navn) +
      '<div class="f"><span>Type</span><span class="seg seg-radio"><label><input type="radio" name="art" value="arrangement"' + (artOf(s) !== 'prosess' ? ' checked' : '') + '> Arrangement (én dag)</label><label><input type="radio" name="art" value="prosess"' + (artOf(s) === 'prosess' ? ' checked' : '') + '> Prosess (en periode)</label></span></div>' +
      '<div class="grid2">' + field('Kategori', 'type', '', 'select', typeOpts) + field('Rekkefølge', 'rekkefolge', s.rekkefolge, 'number') +
        field('Agendaen velges etter antall', 'agenda_faktor', '', 'select', option('prosjekter', factorOf(s), 'prosjekter') + option('sokere', factorOf(s), 'søkere') + option('eget', factorOf(s), 'eget (skrives på året)')) + '</div>' +
      '<label class="check"><input type="checkbox" name="obligatorisk"' + (s.obligatorisk === 'ja' ? ' checked' : '') + '> Obligatorisk (alle prosjekter må være med minst én gang)</label>' +
      panelPicker(s) + seriesTplTicks(s) +
      field('Generell info (gjelder alle år)', 'beskrivelse', s.beskrivelse, 'textarea') +
      field('Lenke til egen veiledning', 'guide', s.guide) +
      '<p class="empty">Oppgaver, delmål, frister, agenda og mat legges inn i hvert sitt felt på aktivitetssiden.</p>' +
      (others.length ? '<div class="cl"><span class="group-h">Knyttet til</span>' + others.map(function (o) { return '<label><input type="checkbox" name="rel_' + esc(o.id) + '"' + (rel.indexOf(o.id) >= 0 ? ' checked' : '') + '> ' + esc(o.navn) + '</label>'; }).join('') + '</div>' : '') +
      (others.length ? '<details' + (ids(s.alternativ_til).length ? ' open' : '') + '><summary class="group-h">◆ Alternativ til</summary><p class="empty">Kryss av hvis denne aktiviteten er et alternativ til en annen (for eksempel et eget møte i stedet for Mentormøte 2). Prosjekter som er med her, regnes som at de har vært med på den andre, og vises med ◆.</p><div class="cl">' +
        others.map(function (o) { return '<label><input type="checkbox" name="alt_' + esc(o.id) + '"' + (ids(s.alternativ_til).indexOf(o.id) >= 0 ? ' checked' : '') + '> ' + esc(o.navn) + '</label>'; }).join('') + '</div></details>' : '') + actions(),
      function (form) {
        var artIn = form.querySelector('[name="art"]:checked');
        var row = { navn: val(form, 'navn'), art: artIn ? artIn.value : 'arrangement', type: val(form, 'type'), rekkefolge: val(form, 'rekkefolge'), agenda_faktor: val(form, 'agenda_faktor'), obligatorisk: val(form, 'obligatorisk'), beskrivelse: val(form, 'beskrivelse'), guide: val(form, 'guide'),
          relaterte: others.filter(function (o) { return form.querySelector('[name="rel_' + o.id + '"]').checked; }).map(function (o) { return o.id; }).join(','),
          alternativ_til: others.filter(function (o) { return form.querySelector('[name="alt_' + o.id + '"]').checked; }).map(function (o) { return o.id; }).join(',') };
        if (!row.navn) { toast('Skriv et navn'); return; }
        var pl = pnRead(), pj = panelJson(pl);   // v20: same as the type's standard = follow the type
        row.paneler = pj === panelJson(typePanels(row.type)) ? '' : pj;
        row.panel = pl.some(function (p) { return p.k === 'panel' && p.on; }) ? 'ja' : '';
        if (id) row.id = id; else { row.status = 'aktiv'; row.versjon = '1'; }
        var ticks = Array.prototype.map.call(form.querySelectorAll('[name="stpl"]'), function (x) { return { id: x.value, on: x.checked }; });
        save('Serier', [row]).then(function (saved) {
          // v28: the e-mail templates ticked here are shown on the activity (the same tick as "Vises på" in the template)
          var root = id ? seriesRoot(s) : saved[0].id, ch = [];
          ticks.forEach(function (t) {
            var m = byId('Maler', t.id); if (!m) return;
            var l = m.serier !== undefined ? tplActs(m) : tplAll(m) ? ['alle'] : tplRoots(m), has = l.indexOf(root) >= 0;
            if (t.on === has) return;
            l = t.on ? l.concat([root]) : l.filter(function (x) { return x !== root; });
            ch.push({ id: m.id, serier: l.join(',') });
          });
          return (ch.length ? save('Maler', ch) : Promise.resolve()).then(function () { closeDrawer(); toast('Lagret'); if (!id) location.hash = '#serie/' + saved[0].id; else render(); });
        });
      });
    initPanelPicker();
  }
  // v28: tick boxes for the e-mail templates in the activity form. Generell ones are always shown, so they are not listed.
  function seriesTplTicks(s) {
    var root = s.id ? seriesRoot(s) : '', list = state.d.Maler.filter(function (m) { return !tplAll(m); }).sort(function (a, b) { return a.navn < b.navn ? -1 : 1; });
    if (!list.length) return '';
    return '<details class="f"' + (root && list.some(function (m) { return tplRoots(m).indexOf(root) >= 0; }) ? ' open' : '') + '><summary class="group-h">E-postmaler på aktiviteten</summary><div class="tick-grid">' +
      list.map(function (m) { return '<label class="check"><input type="checkbox" name="stpl" value="' + esc(m.id) + '"' + (root && tplOn(m, s) ? ' checked' : '') + '> ' + esc(m.navn) + ' (' + esc((m.spraak || 'no').toUpperCase()) + ')</label>'; }).join('') +
      '</div><p class="empty">Generelle maler vises på alle aktiviteter.</p></details>';
  }
  function newRun(sid) {
    var s = byId('Serier', sid);
    openDrawer('<h2>Nytt år: ' + esc(s.navn) + '</h2><p class="empty">Den generelle infoen beholdes. Tidligere år arkiveres (de ligger fortsatt på arrangementssiden).</p>' +
      '<div class="grid2">' + field('År', 'aar', today().slice(0, 4), 'number') + field('Dato', 'dato', '', 'date') + '</div>' + actions(),
      function (form) { closeDrawer(); run('api_newRun', { serie_id: sid, aar: val(form, 'aar'), dato: val(form, 'dato') }, 'Nytt år laget').then(function (r) { if (r && r.id) location.hash = '#runde/' + r.id; }); });
  }
  function newVersion(sid) {
    var s = byId('Serier', sid);
    openDrawer('<h2>Ny versjon: ' + esc(s.navn) + '</h2><p class="empty">Bruk dette når innholdet er endret. Det gamle arrangementet arkiveres med alle årene sine, og det nye starter med en kopi av den generelle infoen. Deltakelse i den gamle versjonen teller fortsatt.</p>' +
      field('Navn på den nye versjonen', 'navn', s.navn) + actions(),
      function (form) { closeDrawer(); run('api_newVersion', { serie_id: sid, navn: val(form, 'navn') }, 'Ny versjon laget').then(function (n) { if (n && n.id) location.hash = '#serie/' + n.id; }); });
  }
  // Delete one year of an event (asks first). Done tasks and expenses stay.
  function deleteRun(rid) {
    var r = byId('Runder', rid), s = r && byId('Serier', r.serie_id);
    if (!r) return;
    var open = state.d.Oppgaver.filter(function (t) { return t.runde_id === rid && t.status !== 'Ferdig'; }).length;
    var att = state.d.Deltakelse.filter(function (x) { return x.runde_id === rid; }).length;
    if (!window.confirm('Slette ' + (s ? s.navn : 'arrangementet') + ' ' + r.aar + '?' + (open ? '\n' + open + ' oppgaver som ikke er ferdige slettes også.' : '') + (att ? '\nPåmeldinger og deltakelse (' + att + ') slettes.' : '') + '\nFerdige oppgaver og utgifter beholdes.')) return;
    closeDrawer();
    run('api_deleteRun', { runde_id: rid }, 'Året er slettet').then(function () { location.hash = s ? '#serie/' + s.id : '#hendelser'; });
  }
  function editRun(rid) {
    var r = byId('Runder', rid);
    var rs = byId('Serier', r.serie_id), proc = artOf(rs) === 'prosess';
    var ags = rs ? agendasOf(rs) : [], auto = runCount(Object.assign({}, r, { antall: '' }), rs);
    openDrawer('<h2>Rediger året</h2><div class="grid2">' + field('År', 'aar', r.aar, 'number') + field(proc ? 'Fra (startdato)' : 'Dato', 'dato', r.dato, 'date') +
      (proc ? field('Til (sluttdato)', 'sluttdato', r.sluttdato, 'date') : field('Klokkeslett', 'tid', r.tid, 'time')) + field('Sted', 'sted', r.sted) +
      field('Status', 'status', '', 'select', options(['planlagt', 'gjennomført', 'ferdig', 'avlyst'], r.status || 'planlagt')) +
      (ags.length ? field('Antall ' + esc(FACTORS[factorOf(rs)] || '(velger agenda)') + (auto != null ? ' (tomt = ' + auto + ' talt)' : ''), 'antall', r.antall, 'number') +
        field('Agendavariant', 'variant', '', 'select', option('', r.variant || '', 'Velg etter antall') + ags.map(function (a) { return option(a.id, r.variant || '', variantLabel(a, rs)); }).join('')) : '') + '</div>' +
      field('Notater for dette året', 'notater', r.notater, 'textarea') + actions('<button type="button" class="btn danger" data-act="delrun" data-id="' + esc(rid) + '">Slett året</button>'),
      function (form) {
        var row = { id: rid, aar: val(form, 'aar'), dato: val(form, 'dato'), sluttdato: proc ? val(form, 'sluttdato') : r.sluttdato || '', tid: proc ? r.tid || '' : val(form, 'tid'), sted: val(form, 'sted'), status: val(form, 'status'), notater: val(form, 'notater') };
        if (ags.length) { row.antall = val(form, 'antall'); row.variant = val(form, 'variant'); }
        save('Runder', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });   // v28: moved deadlines etc. come back with the save
      });
  }


  // ---- Postpone (Utsett) --------------------------------------------------------------------
  // v27: each row (tasks and, new, the project's milepæler not yet reached) has its own date, filled in with
  // N months later. Change a date, or untick a row to leave it. Milepæler with "Flyttes ved forsinkelse" are ticked.
  function postpone(pid) {
    var p = byId('Prosjekter', pid);
    var open = sortTasks(state.d.Oppgaver.filter(function (t) { return t.prosjekt_id === pid && openTask(t) && t.frist; }));
    var moves = function (t) { var s = progressOf(t); return s ? s.flyttes_ved_forsinkelse !== 'nei' : true; };
    var mss = postponeMilestones(p);
    var later = function (d, n) { return d ? monthEnd(Number(addMonthsC(d, n).slice(0, 4)), Number(addMonthsC(d, n).slice(5, 7))) : ''; };
    var row = function (kind, key, on, label, from) {
      return '<div class="pz-row"><label><input type="checkbox" name="' + kind + '_' + esc(key) + '"' + (on ? ' checked' : '') + '> ' + esc(label) + ' <span class="when">' + esc(fmtDate(from)) + '</span></label>' +
        '<input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" name="d' + kind + '_' + esc(key) + '" data-from="' + esc(from) + '" value="' + esc(later(from, 6)) + '" aria-label="Ny frist for ' + esc(label) + '"></div>';
    };
    openDrawer('<h2>Utsett ' + esc(p.kortnavn) + '</h2><p class="empty">Flytter de avkryssede fristene og sluttdatoen, merker prosjektet som forsinket og lagrer det i forsinkelsesloggen. Fasen endres ikke: prosjektet blir der det er til du flytter det. Hver frist får antall måneder lagt til; du kan skrive en annen dato på hver rad.</p>' +
      '<div class="grid2">' + field('Antall måneder', 'mnd', '6', 'number') + field('Årsak', 'aarsak', '') + '</div>' +
      '<div class="cl"><span class="group-h">Frister som flyttes</span>' + (open.length ? open.map(function (t) { return row('mv', t.id, moves(t), t.tittel, t.frist); }).join('') : '<span class="empty">Ingen åpne oppgaver med frist.</span>') + '</div>' +
      '<div class="cl"><span class="group-h">Milepæler som flyttes (bare for dette prosjektet)</span>' + (mss.length ? mss.map(function (x) { return row('ms', x.m.id + '|' + x.y, x.m.flyttes === 'ja', x.m.navn + ' (' + x.ph + ')', x.due); }).join('') : '<span class="empty">Ingen milepæler som ikke er nådd.</span>') + '</div>' +
      '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Utsett</button></span></div>',
      function (form) {
        var months = Number(val(form, 'mnd'));
        if (!months) { toast('Skriv antall måneder'); return; }
        var on = function (name) { var c = form.querySelector('[name="' + name + '"]'); return c && c.checked; };
        var dateOf = function (name) { var el = form.querySelector('[name="' + name + '"]'); return el ? { v: el.value, auto: el.dataset.auto !== 'nei' } : { v: '', auto: true }; };
        var ids = [], datoer = {}, msd = {};
        open.forEach(function (t) { if (!on('mv_' + t.id)) return; ids.push(t.id); var d = dateOf('dmv_' + t.id); if (d.v && !d.auto) datoer[t.id] = d.v; });
        mss.forEach(function (x) { var k = x.m.id + '|' + x.y; if (!on('ms_' + k)) return; var d = dateOf('dms_' + k); if (d.v) msd[k] = d.v; });
        closeDrawer();
        run('api_postpone', { id: pid, maaneder: months, aarsak: val(form, 'aarsak'), oppgaver: ids, datoer: datoer, milepaeler: msd }, 'Utsatt ' + months + ' mnd' + (Object.keys(msd).length ? ', og ' + Object.keys(msd).length + ' milepæler flyttet' : ''));
      });
    // The dates follow the number of months until you change one by hand.
    var form = $('drawerForm'), mnd = form.querySelector('[name="mnd"]');
    var dates = form.querySelectorAll('.pz-row input.dt');
    dates.forEach(function (el) { el.dataset.auto = 'ja'; el.addEventListener('input', function () { el.dataset.auto = 'nei'; }); });
    mnd.addEventListener('input', function () { var n = Number(mnd.value) || 0; dates.forEach(function (el) { if (el.dataset.auto !== 'nei') el.value = later(el.dataset.from, n); }); });
  }


  // ---- Page: new-year review -------------------------------------------------------------------
  function pageReview() {
    var d = state.d, year = today().slice(0, 4), done = state.reviewed || {};
    var list = d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; }).sort(function (a, b) { return ACTIVE.indexOf(a.fase) - ACTIVE.indexOf(b.fase); });
    var accepted = [];   // v46: admitted applicants become projects by themselves on their start date (the daily run)
    var suggest = { '1. år': '2. år', '2. år': 'Avslutning', 'Avslutning': 'Arkivert' };
    var startDate = year + '-01-01';

    var rows = list.map(function (p) {
      var next = suggest[p.fase];
      var openN = d.Oppgaver.filter(function (t) { return t.prosjekt_id === p.id && openTask(t) && t.fase === p.fase; }).length;
      var others = PHASES.slice(1).filter(function (x) { return x !== next && x !== p.fase; });
      return '<div class="rev' + (done[p.id] ? ' isdone' : '') + '"><div><b>' + esc(p.kortnavn) + '</b> <span class="ph">' + esc(p.fase) + '</span>' + (p.forsinket === 'ja' ? ' <span class="chip c-late">Forsinket</span>' : '') +
        '<div class="empty">' + openN + ' åpne oppgaver i fasen' + (done[p.id] ? ' · ' + esc(done[p.id]) : '') + '</div></div>' +
        '<div class="row"><button class="btn primary small" data-promote="' + esc(p.id) + '" data-to="' + esc(next) + '">' + (next === 'Arkivert' ? 'Arkiver' : 'Flytt til ' + esc(next)) + '</button>' +
        '<button class="btn small" data-postpone="' + esc(p.id) + '">Forsinket, utsett</button>' +
        '<button class="btn small ghost" data-keep="' + esc(p.id) + '">Ingen endring</button>' +
        '<select data-promote-sel="' + esc(p.id) + '" aria-label="Annen fase">' + option('', '', 'Annet …') + others.map(function (o) { return option(o, ''); }).join('') + '</select></div></div>';
    }).join('');

    return head('Gjennomgang ved årsskiftet ' + year, 'Velg neste steg for hvert prosjekt. Nye faser starter ' + fmtDate(startDate) + ', og fasens oppgaver lages med frister fra den datoen.', '<button class="btn primary" data-act="reviewdone">Ferdig med gjennomgangen</button>') +
      (accepted.length ? '<section class="panel"><h2>Søkere som har takket ja <span class="hint">ta dem opp som prosjekter</span></h2>' + accepted.map(function (s) { return '<div class="rev"><div><b>' + esc(s.kortnavn) + '</b> <span class="ph">Søknad ' + esc(s.soknadsaar) + '</span></div><div class="row"><button class="btn small primary" data-admit="' + esc(s.id) + '">Ta opp i programmet</button></div></div>'; }).join('') + '</section>' : '') +
      '<section class="panel"><h2>Prosjektene</h2>' + (rows || '<div class="empty">Ingen aktive prosjekter.</div>') + '</section>' +
      reviewBudgetPanel(year);
  }
  function shiftMonth(n) {
    var t = today();
    if (n === 0) { state.filters.myear = t.slice(0, 4); state.filters.mmonth = String(Number(t.slice(5, 7))); render(); return; }
    var y = Number(state.filters.myear || t.slice(0, 4)), m = Number(state.filters.mmonth || t.slice(5, 7)) + n;
    if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
    state.filters.myear = String(y); state.filters.mmonth = String(m); render();
  }
  function promote(pid, to) {
    var p = byId('Prosjekter', pid), year = today().slice(0, 4);
    run('api_setPhase', { id: pid, fase: to, dato: year + '-01-01' }, p.kortnavn + ': ' + to).then(function () {
      state.reviewed = state.reviewed || {}; state.reviewed[pid] = 'flyttet til ' + to; render();
    });
  }


  // =====================================================================
  // Step 5: Status, Kunnskap (contacts + notes), Søk, export, no-contact flags
  // =====================================================================

  // Projects with no log entry for a while (setting ingen_kontakt_dager).
  function lastContact(pid) {
    var dates = state.d.Logg.filter(function (l) { return l.prosjekt_id === pid; }).map(function (l) { return l.dato; }).sort();
    return dates.length ? dates[dates.length - 1] : '';
  }
  function quietProjects() {
    var days = Number(state.d.Innstillinger.ingen_kontakt_dager || 60), t = today();
    return state.d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; }).map(function (p) {
      var last = lastContact(p.id) || p.fase_start || p.startdato || '';
      return { p: p, last: last, days: last ? daysBetween(last, t) : null };
    }).filter(function (x) { return x.days == null || x.days >= days; });
  }
  function quietPanel() {
    var q = quietProjects();
    if (!q.length) return '';
    return '<section class="panel"><h2>Lenge siden sist <span class="hint">ingen logg på ' + esc(state.d.Innstillinger.ingen_kontakt_dager || 60) + ' dager eller mer</span></h2>' +
      q.map(function (x) { return '<div class="task"><span></span><div class="t" data-go="prosjekt/' + esc(x.p.id) + '"><div class="tt">' + esc(x.p.kortnavn) + '</div><div class="meta"><span class="ph">' + esc(x.p.fase) + '</span></div></div><span class="when">' + (x.last ? 'sist ' + esc(fmtDate(x.last)) : 'ingen logg') + '</span></div>'; }).join('') + '</section>';
  }


  // ---- Page: Ukentlig gjennomgang ------------------------------------------------
  // One page for wrapping up the week: what got done, what is still open from this
  // week (or earlier), and what is coming next week. Opened from a button on
  // Oppgaver and Oversikt (nothing opens by itself).
  function weekStart(d) { var p = d.split('-').map(Number); var wd = (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7; return addDays(d, -wd); }
  function isoWeek(d) {
    var p = d.split('-').map(Number), x = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    x.setUTCDate(x.getUTCDate() + 3 - ((x.getUTCDay() + 6) % 7));
    var y = new Date(Date.UTC(x.getUTCFullYear(), 0, 4));
    return { year: x.getUTCFullYear(), week: 1 + Math.round(((x - y) / 86400000 - 3 + ((y.getUTCDay() + 6) % 7)) / 7) };
  }
  function weekDays() {
    var mon = weekStart(today());
    return { mon: mon, sun: addDays(mon, 6), nextMon: addDays(mon, 7), nextSun: addDays(mon, 13) };
  }
  function weekRange(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    var mn = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
    return pa[1] === pb[1] ? pa[2] + '.–' + pb[2] + '. ' + mn[pb[1] - 1] : pa[2] + '. ' + mn[pa[1] - 1] + ' – ' + pb[2] + '. ' + mn[pb[1] - 1];
  }
  var WEEKDAYS = ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'];
  function dayName(d) { var p = d.split('-').map(Number); return WEEKDAYS[(new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7]; }
  // The same weekday next week (from the date, or Monday if none).
  function sameDayNextWeek(d) { var w = weekDays(); if (!d) return w.nextMon; return addDays(w.nextMon, daysBetween(weekStart(d), d)); }
  function taskWhere(t) {
    if (t.prosjekt_id) return esc(shortName(t.prosjekt_id)) + (t.spor ? ' · ' + esc(msNameFor(t.spor)) : '');
    if (t.runde_id) { var r = byId('Runder', t.runde_id), s = r ? byId('Serier', r.serie_id) : null; return esc(s ? s.navn + ' ' + (r.aar || '') : 'Arrangement'); }
    return 'Generelt';
  }
  function wkRow(dot, title, sub, acts, attrs) {
    return '<div class="wrow"' + (attrs || '') + '><span class="dot ' + dot + '"></span><div><b>' + title + '</b><small>' + sub + '</small>' + (acts ? '<div class="acts">' + acts + '</div>' : '') + '</div></div>';
  }

  function weekData() {
    var d = state.d, w = weekDays();
    var inWeek = function (x, a, b) { return x && x >= a && x <= b; };
    var done = d.Oppgaver.filter(function (t) { return t.status === 'Ferdig' && inWeek(t.ferdig_dato, w.mon, w.sun); });
    var runsDone = d.Runder.filter(function (r) { return runHeld(r) && inWeek(r.dato, w.mon, w.sun); });
    var open = d.Oppgaver.filter(function (t) { return openTask(t) && !isLocked(t); });
    var due = function (t) { return t.status === 'Venter på' && t.oppfolging ? t.oppfolging : t.frist; };
    var notDone = sortTasks(open.filter(function (t) { var x = due(t); return x && x <= w.sun; }));
    var next = open.filter(function (t) { return inWeek(due(t), w.nextMon, w.nextSun); }).sort(function (a, b) { return due(a) < due(b) ? -1 : 1; });
    var runsNext = d.Runder.filter(function (r) { return !runHeld(r) && r.status !== 'avlyst' && inWeek(r.dato, w.nextMon, w.nextSun); });
    return { w: w, done: done, runsDone: runsDone, notDone: notDone, next: next, runsNext: runsNext, due: due, quiet: quietProjects() };
  }

  function pageWeek() {
    var d = state.d, x = weekData(), w = x.w, t = today(), wk = isoWeek(w.mon), nwk = isoWeek(w.nextMon);
    var showAll = state.filters.wkAll, CAP = 8;

    // Gjort denne uka, grouped.
    var groups = [
      ['Prosjekter', x.done.filter(function (k) { return k.prosjekt_id; })],
      ['Arrangementer', x.done.filter(function (k) { return !k.prosjekt_id && k.runde_id; })],
      ['Generelt', x.done.filter(function (k) { return !k.prosjekt_id && !k.runde_id; })]
    ];
    var shown = 0, hidden = 0;
    var doneHtml = groups.map(function (g) {
      var rows = g[1].map(function (k) { return wkRow('done', esc(k.tittel), taskWhere(k), '', ' data-task="' + esc(k.id) + '"'); });
      if (g[0] === 'Arrangementer') rows = x.runsDone.map(function (r) {
        var s = byId('Serier', r.serie_id), n = d.Deltakelse.filter(function (a) { return a.runde_id === r.id && a.status === 'Deltatt'; }).length;
        return wkRow('done', esc((s ? s.navn : 'Arrangement') + ' gjennomført'), n + ' prosjekter var med', '', ' data-go="runde/' + esc(r.id) + '"');
      }).concat(rows);
      if (!rows.length) return '';
      if (!showAll) { var room = Math.max(0, CAP - shown); hidden += Math.max(0, rows.length - room); rows = rows.slice(0, room); }
      shown += rows.length;
      return rows.length ? '<div class="grp">' + g[0] + '</div>' + rows.join('') : '';
    }).join('');
    if (hidden) doneHtml += '<button class="plink wkmore" type="button" data-wk-all="1">Vis alle (' + hidden + ' til)</button>';
    else if (showAll && shown > CAP) doneHtml += '<button class="plink wkmore" type="button" data-wk-all="1">Vis færre</button>';
    var doneCount = x.done.length + x.runsDone.length;

    // Ikke ferdig.
    var notDoneHtml = x.notDone.map(function (k) {
      var dd = x.due(k), over = dd < t ? daysBetween(dd, t) : 0;
      var sub = taskWhere(k) + ' · ' + (k.status === 'Venter på' ? 'følg opp ' : 'frist ') + esc(fmtDate(dd)) + (over ? ' <span class="chip c-miss">' + over + (over === 1 ? ' dag' : ' dager') + ' over</span>' : '');
      var acts = '<button class="btn small" data-wk-next="' + esc(k.id) + '">Neste uke</button><button class="btn small" data-wk-later="' + esc(k.id) + '">Utsett …</button><button class="btn small" data-done="' + esc(k.id) + '">Ferdig</button>';
      return wkRow(over ? 'late' : '', '<span class="wlink" data-task="' + esc(k.id) + '">' + esc(k.tittel) + '</span>', sub, acts);
    }).join('');

    // Neste uke.
    var nextHtml = x.next.map(function (k) {
      var dd = x.due(k);
      return wkRow('', esc(k.tittel), taskWhere(k) + ' · ' + dayName(dd) + ' ' + esc(fmtDate(dd)) + (k.status === 'Venter på' ? ' · følg opp' : ''), '', ' data-task="' + esc(k.id) + '"');
    }).concat(x.runsNext.map(function (r) {
      var s = byId('Serier', r.serie_id);
      return wkRow('', esc(s ? s.navn : 'Arrangement'), 'Arrangement · ' + dayName(r.dato) + ' ' + esc(fmtDate(r.dato)) + (r.sted ? ' · ' + esc(r.sted) : ''), '', ' data-go="runde/' + esc(r.id) + '"');
    })).join('');
    var quietHtml = x.quiet.map(function (q) {
      var planned = d.Oppgaver.some(function (k) { return openTask(k) && k.prosjekt_id === q.p.id && k.frist && k.frist >= w.nextMon && k.frist <= w.nextSun && /^Følg opp/.test(k.tittel); });
      var acts = (planned ? '<span class="chip c-info">Følges opp neste uke</span>' : '<button class="btn small" data-wk-follow="' + esc(q.p.id) + '">Følg opp neste uke</button>') + '<button class="btn small" data-wk-log="' + esc(q.p.id) + '">Logg kontakt</button>';
      return wkRow('quiet', '<span class="wlink" data-go="prosjekt/' + esc(q.p.id) + '">' + esc(q.p.kortnavn) + '</span>', q.days == null ? 'Ingen logg ennå' : 'Ingen logg på ' + q.days + ' dager', acts);
    }).join('');

    var last = d.Historikk.filter(function (h) { return h.fane === 'Uke'; }).map(function (h) { return h.rad_id; }).sort().pop();
    var thisId = 'uke-' + wk.year + '-' + String(wk.week).padStart(2, '0');
    var sub = 'Uke ' + wk.week + ' · ' + weekRange(w.mon, w.sun) + ' → planlegg uke ' + nwk.week + ' · ' + weekRange(w.nextMon, w.nextSun) +
      (last === thisId ? ' · <span class="chip c-done">Ferdig med uka</span>' : '');

    return head('Ukentlig gjennomgang', sub) +
      '<div class="kpis">' + kpi('Gjort denne uka', doneCount) + kpi('Ikke ferdig', x.notDone.length, x.notDone.length > 0) + kpi('Frister neste uke', x.next.length + x.runsNext.length) + kpi('Lenge siden sist', x.quiet.length) + '</div>' +
      '<div class="wkgrid">' +
        '<section class="panel"><h2>Gjort denne uka <span class="hint">' + doneCount + (doneCount === 1 ? ' oppgave' : ' oppgaver') + '</span></h2>' + (doneHtml || '<div class="empty">Ingenting merket som ferdig denne uka.</div>') + '</section>' +
        '<section class="panel"><h2>Ikke ferdig <span class="hint">frist denne uka eller før</span></h2>' + (notDoneHtml || '<div class="empty">Alt med frist denne uka er gjort.</div>') + '</section>' +
        '<section class="panel"><h2>Neste uke <span class="hint">' + weekRange(w.nextMon, w.nextSun) + '</span></h2>' +
          '<div class="grp">Frister</div>' + (nextHtml || '<div class="empty">Ingen frister neste uke.</div>') +
          (quietHtml ? '<div class="grp">Lenge siden sist</div>' + quietHtml : '') +
          '<form class="wkadd" data-form="wkadd"><input type="text" id="wkText" placeholder="Legg til oppgave for neste uke …" aria-label="Ny oppgave for neste uke"><input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" id="wkDate" value="' + w.nextMon + '" aria-label="Frist"><button class="btn" type="submit">Legg til</button></form>' +
        '</section>' +
      '</div>' +
      '<section class="panel wkfinish"><div><h2>Notat for uka <span class="hint">valgfritt</span></h2><textarea id="wkNote" placeholder="Noe å huske fra denne uka?"></textarea></div><button class="btn primary" data-act="weekdone">Ferdig med uka</button></section>';
  }

  // "Neste uke": the same weekday next week (follow-up date for Venter på).
  function wkMoveNext(id) {
    var k = byId('Oppgaver', id), dd = k.status === 'Venter på' && k.oppfolging ? k.oppfolging : k.frist, to = sameDayNextWeek(dd);
    var row = { id: id };
    if (k.status === 'Venter på' && k.oppfolging) row.oppfolging = to; else { row.frist = to; if (!k.opprinnelig_frist && k.frist) row.opprinnelig_frist = k.frist; }
    save('Oppgaver', [row]).then(function () { toast('Flyttet til ' + dayName(to) + ' ' + fmtDate(to)); render(); });
  }
  function wkPostpone(id) {
    var k = byId('Oppgaver', id), waiting = k.status === 'Venter på' && k.oppfolging;
    openDrawer('<h2>Utsett</h2><p class="empty">' + esc(k.tittel) + '</p>' + field(waiting ? 'Ny dato for oppfølging' : 'Ny frist', 'dato', addDays(weekDays().nextMon, 7), 'date') + actions(),
      function (form) {
        var to = val(form, 'dato'); if (!to) { toast('Velg en dato'); return; }
        var row = { id: id };
        if (waiting) row.oppfolging = to; else { row.frist = to; if (!k.opprinnelig_frist && k.frist) row.opprinnelig_frist = k.frist; }
        save('Oppgaver', [row]).then(function () { closeDrawer(); toast('Utsatt til ' + fmtDate(to)); render(); });
      });
  }
  function wkFollow(pid) {
    var p = byId('Prosjekter', pid), to = weekDays().nextMon;
    save('Oppgaver', [{ tittel: 'Følg opp ' + p.kortnavn, prosjekt_id: pid, fase: p.fase, type: 'oppgave', status: 'Ikke startet', frist: to, opprinnelig_frist: to, aar: today().slice(0, 4) }])
      .then(function () { toast('Lagt til for ' + fmtDate(to)); render(); });
  }
  function wkLog(pid) {
    var p = byId('Prosjekter', pid);
    openDrawer('<h2>Logg kontakt</h2><p class="empty">' + esc(p.kortnavn) + '</p><div class="grid2">' + field('Type', 'type', '', 'select', options(['Sjekk-inn', 'E-post', 'Telefon', 'Møte', 'Mentormøte', 'Notat'], 'Sjekk-inn')) + field('Dato', 'dato', today(), 'date') + '</div>' + field('Notat', 'tekst', '', 'textarea') + actions(),
      function (form) {
        save('Logg', [{ prosjekt_id: pid, dato: val(form, 'dato') || today(), type: val(form, 'type'), tekst: val(form, 'tekst') }]).then(function () { closeDrawer(); toast('Logget'); render(); });
      });
  }
  function wkFinish() {
    var x = weekData(), wk = isoWeek(x.w.mon), note = ($('wkNote') && $('wkNote').value.trim()) || '';
    var tekst = 'Gjort: ' + (x.done.length + x.runsDone.length) + '. Ikke ferdig: ' + x.notDone.length + '. Frister neste uke: ' + (x.next.length + x.runsNext.length) + '. Lenge siden sist: ' + x.quiet.length + '.' + (note ? ' Notat: ' + note : '');
    run('api_weekDone', { aar: wk.year, uke: wk.week, tekst: tekst }, 'Ferdig med uke ' + wk.week);
  }


  // ---- Page: Status ------------------------------------------------------------
  // v23: the Status page is gone. Its project parts are on Prosjekter and Statistikk; these two panels moved.
  // Søknadsrunden (this year's applicants per step) → bottom of Søkere.
  function applicantRoundPanel() {   // v47: "Alle søknader <år>" = every applicant of the year in one table (replaces Avsluttet + Søknadsrunden)
    var d = state.d, year = state.filters.syear || today().slice(0, 4), last = STEPS.length - 1;
    var apps = d.Søkere.filter(function (s) { return s.soknadsaar === year; });
    var act = function (s) { return !s.status || s.status === 'Aktiv'; };
    var admitted = function (s) { return s.status === 'Opptatt' || (act(s) && STEPS.indexOf(stepOf(s)) === last); };
    var rank = function (s) { return (admitted(s) ? 1 : act(s) ? 0 : 2) * 100 + STEPS.indexOf(stepOf(s)); };
    apps.sort(function (a, b) { return rank(a) - rank(b) || String(a.kortnavn).localeCompare(String(b.kortnavn)); });
    var n = function (f) { return apps.filter(f).length; };
    var tr = n(function (s) { return s.status === 'Trukket'; });
    var sum = apps.length + ' søkere · ' + n(function (s) { return act(s) && !admitted(s); }) + ' underveis · ' + n(admitted) + ' tatt opp · ' + n(function (s) { return s.status === 'Avslått'; }) + ' avslått' + (tr ? ' · ' + tr + ' trukket' : '');
    var utfall = function (s) {
      if (admitted(s)) return 'Tatt opp' + (s.status !== 'Opptatt' && s.startdato ? ', starter ' + esc(fmtDate(s.startdato)) : '');
      if (!act(s)) return esc(s.status);
      return 'Underveis';
    };
    return '<section class="panel"><h2>Alle søknader ' + esc(year) + '</h2>' +
      (apps.length ? '<p class="muted-link">' + sum + '</p><div class="tablewrap"><table class="t"><tr><th>Prosjekt</th><th>Fakultet</th><th>Prosjektleder</th><th>Steg</th><th>Utfall</th></tr>' + apps.map(function (s) {
        var go = s.status === 'Opptatt' && byId('Prosjekter', s.id) ? ' class="click" data-go="prosjekt/' + esc(s.id) + '"' : ' class="click" data-edit-applicant="' + esc(s.id) + '"';
        return '<tr' + go + '><td class="strong">' + esc(s.kortnavn) + '</td><td>' + esc(s.fakultet) + '</td><td>' + (s.leder ? personLink(s.leder) : '') + '</td><td>' + esc(stepOf(s)) + '</td><td>' + utfall(s) + '</td></tr>';
      }).join('') + '</table></div>' : '<div class="empty">Ingen søknader ennå.</div>') + '</section>';
  }
  // Data og filer (open the sheet, Excel, CSV per tab) → bottom of Innstillinger.
  function dataFilesPanel() {
    var d = state.d;
    return '<section class="panel"><h2>Data og filer</h2><div class="addrow">' +
      (d.sheetUrl ? '<a class="btn" href="' + esc(safeUrl(d.sheetUrl)) + '" target="_blank" rel="noopener noreferrer">Åpne regnearket</a>' : '') +
      (d.sheetUrl ? '<a class="btn" href="' + esc(safeUrl(d.sheetUrl.replace(/\/edit.*$/, '') + '/export?format=xlsx')) + '" target="_blank" rel="noopener noreferrer">Last ned som Excel</a>' : '') +
      '<select id="csvTab" aria-label="Fane til CSV">' + ['Prosjekter', 'Søkere', 'Oppgaver', 'Progress', 'Kontakter', 'Kunnskap', 'Logg', 'Serier', 'Runder', 'Deltakelse', 'Dokumenter', 'Forsinkelser', 'Budsjett', 'Utgifter', 'Maler', 'Typemaler', 'Agendaer', 'Erfaringer'].map(function (t) { return option(t, 'Prosjekter'); }).join('') + '</select>' +
      '<button class="btn" data-act="csv">Last ned CSV</button></div></section>';
  }

  // CSV of one tab, downloaded in the browser.
  function downloadCsv(tab) {
    var rows = state.d[tab] || [];
    var cols = rows.length ? Object.keys(rows[0]) : ['id'];
    var q = function (v) { v = String(v == null ? '' : v); return /[";\n,]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var csv = '﻿' + [cols.join(';')].concat(rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(';'); })).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'SPARK-' + tab + '-' + today() + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  // Make a Doc on the server and show its link.
  function makeDoc(kind, id) {
    toast('Lager dokumentet …');
    api('api_export', { kind: kind, id: id }).then(function (r) {
      openDrawer('<h2>Dokumentet er klart</h2><p class="empty">Lagret i mappen SPARK-eksport ved siden av regnearket.</p><p><a class="btn primary" href="' + esc(safeUrl(r.url)) + '" target="_blank" rel="noopener noreferrer">Åpne dokumentet</a></p><div class="actions"><span></span><button type="button" class="btn ghost" data-close>Lukk</button></div>', function () { closeDrawer(); });
    }).catch(fail);
  }


  // "Last ned alt": the server makes one zip (Excel + Word) and we show its links.
  function downloadAll() {
    toast('Lager zip-filen … det kan ta et par minutter');   // v27: many Word files now
    api('api_downloadAll').then(function (r) {
      openDrawer('<h2>Zip-filen er klar</h2><p class="empty">' + esc(r.files) + ' filer. Lagret i SPARK-backup/Nedlasting (de 3 nyeste beholdes). Last den ned og legg den på PC-en eller OneDrive.</p>' +
        '<p class="addrow"><a class="btn primary" href="' + esc(safeUrl(r.download)) + '" target="_blank" rel="noopener noreferrer">Last ned zip</a>' +
        '<a class="btn" href="' + esc(safeUrl(r.url)) + '" target="_blank" rel="noopener noreferrer">Åpne i Drive</a></p>' +
        '<div class="actions"><span></span><button type="button" class="btn ghost" data-close>Lukk</button></div>', function () { closeDrawer(); });
    }).catch(fail);
  }

  // ---- v22: Personer (the register) and the person page ----------------------------------
  // Filters: search, tag, kind (where they are used: Prosjektleder, Panel …), year, open things.
  function pagePeople() {
    var d = state.d, f = state.filters, q = (f.peq || '').toLowerCase();
    var rows = d.Kontakter.map(function (c) { var n = personName(c); return { c: c, n: n, w: personWhere(n), it: personItems(n) }; });
    var years = uniq([].concat.apply([], rows.map(function (r) { return r.w.map(function (w) { return w.y; }); }))).sort().reverse();
    var tags = uniq(tagList().concat([].concat.apply([], d.Kontakter.map(tagsOf))));
    var list = rows.filter(function (r) {
      var c = r.c;
      if (q && [r.n, c.enhet, c.rolle, c.epost, c.emner, c.kjenner_via, c.notater, c.tagger].concat(r.w.map(function (w) { return w.n; })).join(' ').toLowerCase().indexOf(q) < 0) return false;
      if (f.petag && tagsOf(c).indexOf(f.petag) < 0) return false;
      if (f.pekind && !r.w.some(function (w) { return w.k === f.pekind && (!f.peyear || w.y === f.peyear); })) return false;
      if (f.peyear && !f.pekind && !r.w.some(function (w) { return w.y === f.peyear; })) return false;
      if (f.peopen === 'venter' && !r.it.waits.length) return false;
      if (f.peopen === 'spor' && !r.it.asks.length) return false;
      return true;
    }).sort(function (a, b) { return a.n.localeCompare(b.n, 'nb', { sensitivity: 'base' }); });   // v33: by first name (the full name A–Å)
    var missing = gatherList().length;
    var mm = !!state.mergeMode, msel = state.mergeSel || {}, nSel = Object.keys(msel).filter(function (k) { return msel[k] && byId('Kontakter', k); }).length;   // v32
    var sel = function (id, cur, blank, opts) { return '<select id="' + id + '" aria-label="' + esc(blank) + '">' + option('', cur || '', blank) + opts.map(function (o) { return option(o, cur || '', o); }).join('') + '</select>'; };
    var tools = '<input type="text" class="search" id="fPeq" placeholder="Søk etter navn, organisasjon, tema …" value="' + esc(f.peq || '') + '">' +
      sel('fPetag', f.petag, 'Alle tagger', tags) + sel('fPekind', f.pekind, 'Alle roller', PERSON_KINDS) + sel('fPeyear', f.peyear, 'Alle år', years) +
      '<select id="fPeopen" aria-label="Åpne ting">' + option('', f.peopen || '', 'Alle') + option('venter', f.peopen || '', 'Venter på noe fra') + option('spor', f.peopen || '', 'Har noe å spørre om') + '</select>' +
      '<button class="btn" data-act="edittags">Rediger tagger</button>' + (missing ? '<button class="btn" data-act="gather">Samle personer (' + missing + ')</button>' : '') +
      (mm ? '<button class="btn" data-act="mergeoff">Avbryt</button><button class="btn primary" data-act="mergego"' + (nSel < 2 ? ' disabled' : '') + '>Slå sammen (' + nSel + ')</button>'   // v32
          : '<button class="btn" data-act="mergeon">Slå sammen personer</button><button class="btn primary" data-act="newcontact">Ny person</button>');
    var body = list.length ? '<div class="panel tablewrap"><table class="t peeps' + (mm ? ' merging' : '') + '"><tr>' + (mm ? '<th><span class="sr">Velg</span></th>' : '') + '<th>Navn</th><th>Er med som</th><th>Tagger</th><th>Organisasjon</th><th>E-post</th><th>Venter på</th><th>Spør</th></tr>' + list.map(function (r) {
      var c = r.c;
      return '<tr class="click' + (mm && msel[c.id] ? ' picked' : '') + '"' + (mm ? ' data-mergerow="' + esc(c.id) + '"' : ' data-go="person/' + esc(c.id) + '"') + '>' + (mm ? '<td><input type="checkbox" tabindex="-1" aria-label="Velg ' + esc(r.n) + '"' + (msel[c.id] ? ' checked' : '') + '></td>' : '') + '<td class="strong">' + esc(r.n) + (c.meg === 'ja' ? ' <span class="chip c-na">deg</span>' : '') + '</td><td>' + autoChips(r.w, 3) + '</td><td>' + tagChips(c) + '</td><td>' + esc(c.enhet) + '</td><td>' + esc(c.epost) + '</td>' +
        '<td>' + (r.it.waits.length ? '<span class="chip c-prog">' + r.it.waits.length + '</span>' : '') + '</td><td>' + (r.it.asks.length ? '<span class="chip c-q">' + r.it.asks.length + '</span>' : '') + '</td></tr>';
    }).join('') + '</table></div>' : '<div class="panel empty">' + (d.Kontakter.length ? 'Ingen personer passer filteret.' : 'Ingen i registeret ennå. «Samle personer» henter navnene som allerede står i appen.') + '</div>';
    // v32: a warning when two or more people in the register have the same e-mail address.
    var byMail = {}; d.Kontakter.forEach(function (c) { var m = String(c.epost || '').trim().toLowerCase(); if (m) (byMail[m] = byMail[m] || []).push(personName(c)); });
    var same = Object.keys(byMail).filter(function (m) { return byMail[m].length > 1; });
    var warn = same.length ? '<div class="panel same-mail"><b>Samme e-post på flere personer</b>' + same.map(function (m) { return '<div>' + esc(byMail[m].join(' og ')) + ' <span class="dm-m">' + esc(m) + '</span></div>'; }).join('') + '</div>' : '';
    var help = mm ? '<div class="panel merge-help">Huk av to eller flere som er samme person, og trykk «Slå sammen (2)».</div>' : '';
    return head('Personer', list.length + ' av ' + d.Kontakter.length + ' personer' + (missing ? ' · ' + missing + ' navn i appen er ikke i registeret ennå' : ''), tools) + warn + help + body;
  }
  // ---- v32: Slå sammen. Two or more register entries that are the same person become one. ----
  // The kept entry gets the others' information where its own is empty; notes are put together; tags,
  // kompetanse, temaer and Vurdering are combined. The others' names are changed to the kept name everywhere
  // they are used (as in Samle personer), and the other entries are deleted from Personer.
  function mergeFilled(c) { return ['epost', 'telefon', 'enhet', 'rolle', 'allergier', 'emner', 'kjenner_via', 'notater', 'tagger', 'kompetanse', 'vurdering'].filter(function (k) { return c[k]; }).length; }
  function mergeResult(keep, others) {
    var row = { id: keep.id }, all = [keep].concat(others);
    ['epost', 'telefon', 'enhet', 'rolle', 'kjenner_via', 'prosjekter'].forEach(function (k) { if (!keep[k]) { var o = others.find(function (x) { return x[k]; }); if (o) row[k] = o[k]; } });
    var join = function (k, sep) { var l = []; all.forEach(function (x) { var v = String(x[k] || '').trim(); if (v && !l.some(function (y) { return y.toLowerCase() === v.toLowerCase(); })) l.push(v); }); var t = l.join(sep); if (t !== String(keep[k] || '').trim()) row[k] = t; };
    join('notater', '\n\n'); join('allergier', ', ');
    var lists = function (k) { var t = uniq([].concat.apply([], all.map(function (x) { return splitList(x[k]); }))).join(', '); if (t !== splitList(keep[k]).join(', ')) row[k] = t; };
    lists('tagger'); lists('kompetanse'); lists('emner');
    var sk = all.map(function (x) { return x.sist_kontakt || ''; }).sort().pop(); if (sk && sk !== keep.sist_kontakt) row.sist_kontakt = sk;
    if (keep.meg !== 'ja' && others.some(function (x) { return x.meg === 'ja'; })) row.meg = 'ja';
    var v = vurdOf(keep).slice(); others.forEach(function (x) { vurdOf(x).forEach(function (n) { if (!v.some(function (m) { return m.rolle === n.rolle && vurdKey(m) === vurdKey(n); })) v.push(n); }); });
    if (v.length !== vurdOf(keep).length) row.vurdering = JSON.stringify(v);
    return row;
  }
  var MERGE_LABEL = { epost: 'E-post', telefon: 'Telefon', enhet: 'Organisasjon', rolle: 'Rolle', kjenner_via: 'Kjenner via', prosjekter: 'Prosjekter', notater: 'Notater', allergier: 'Allergier', tagger: 'Tagger', kompetanse: 'Kompetanse', emner: 'Temaer', sist_kontakt: 'Sist kontakt', meg: 'Dette er meg', vurdering: 'Vurdering' };
  function mergePeople(ids) {
    var people = ids.map(function (id) { return byId('Kontakter', id); }).filter(Boolean); if (people.length < 2) return;
    var best = people.slice().sort(function (a, b) { return mergeFilled(b) - mergeFilled(a); })[0];
    var card = function (c) {
      var w = personWhere(personName(c));
      return '<label class="mg-card"><input type="radio" name="keep" value="' + esc(c.id) + '"' + (c === best ? ' checked' : '') + '><span><b>' + esc(personName(c)) + '</b>' +
        '<small class="was">' + esc([c.epost, c.enhet, c.telefon].filter(Boolean).join(' · ') || 'Ingen e-post eller organisasjon') + '</small>' +
        (w.length ? '<small class="was">' + esc(whereTags(w).join(', ')) + '</small>' : '') + '</span></label>';
    };
    openDrawer('<h2>Slå sammen ' + people.length + ' personer</h2><p class="empty">Velg hvem du vil beholde. Det navnet brukes overalt etterpå.</p>' +
      '<div class="mg-list">' + people.map(card).join('') + '</div><div id="mgSum"></div>' + actions(''),
      function (form) {
        var keep = byId('Kontakter', (form.querySelector('[name="keep"]:checked') || {}).value), others = people.filter(function (x) { return x !== keep; });
        var row = mergeResult(keep, others), kn = personName(keep);
        var renames = others.filter(function (o) { return !sameName(personName(o), kn); });
        save('Kontakter', [row]).then(function () {
          var n = 0;
          return renames.reduce(function (pr, o) { return pr.then(function () { return propagatePerson({ navn: personName(o) }, byId('Kontakter', keep.id) || keep).then(function (k) { n += k || 0; }); }); }, Promise.resolve()).then(function () { return n; });
        }).then(function (n) {
          return save('Kontakter', [], others.map(function (o) { return o.id; })).then(function () { return n; });
        }).then(function (n) {
          closeDrawer(); state.mergeMode = false; state.mergeSel = {};
          toast(others.length + (others.length === 1 ? ' person' : ' personer') + ' slått sammen med ' + kn + (n ? ', ' + n + (n === 1 ? ' sted' : ' steder') + ' endret' : ''));
          return load(true);
        }).catch(fail);
      });
    // What happens, for the chosen one (updates when another is chosen).
    var form = $('drawerForm'), sum = function () {
      var keep = byId('Kontakter', (form.querySelector('[name="keep"]:checked') || {}).value), others = people.filter(function (x) { return x !== keep; }), row = mergeResult(keep, others), kn = personName(keep);
      var gets = Object.keys(row).filter(function (k) { return k !== 'id'; }).map(function (k) { return MERGE_LABEL[k] || k; });
      $('mgSum').innerHTML = '<div class="mg-sum"><b>Det som skjer når du lagrer</b><ul>' +
        '<li>' + esc(kn) + ' beholdes' + (gets.length ? ' og får med: ' + esc(gets.join(', ')) : '') + '.</li>' +
        others.map(function (o) {
          var lost = ['epost', 'telefon', 'enhet', 'rolle', 'kjenner_via'].filter(function (k) { return o[k] && keep[k] && String(o[k]).trim().toLowerCase() !== String(keep[k]).trim().toLowerCase(); }).map(function (k) { return MERGE_LABEL[k] + ' ' + o[k]; });   // v32: kept person's own value wins
          return (lost.length ? '<li class="err">Går tapt fra ' + esc(personName(o)) + ': ' + esc(lost.join(', ')) + '. Vil du ta vare på det, trykk Avbryt og skriv det inn hos ' + esc(personName(keep)) + ' først.</li>' : '') +
            '<li>' + esc(personName(o)) + ' slettes fra Personer' + (sameName(personName(o), kn) ? '' : ', og navnet byttes til ' + esc(kn) + ' overalt der det er brukt') + '.</li>'; }).join('') +
        '</ul></div>';
    };
    form.addEventListener('change', function (e) { if (e.target.name === 'keep') sum(); });
    sum();
  }
  function pagePerson() {
    var c = byId('Kontakter', state.param);
    if (!c) return head('Personer', '<a href="#personer">← Personer</a>') + '<div class="panel empty">Fant ikke personen.</div>';
    var x = personParts(personName(c), true);
    state.ppTexts = x.texts;
    var sub = [c.rolle, c.enhet].filter(Boolean).map(esc).join(' · ');
    return '<div class="top"><div class="ptitle"><div class="short"><a href="#personer">Personer</a> / ' + esc(x.name) + '</div><h1>' + esc(x.name) + '</h1>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' +
      '<div class="tools">' + (c.epost ? '<a class="btn" href="' + esc(mailto(c.epost, '', '', '')) + '">E-post</a>' : '') + '<button class="btn primary" data-contact-edit="' + esc(c.id) + '">Rediger</button></div></div>' +
      '<div class="ppage">' + x.parts.map(function (p, i) { return '<section class="panel' + (i === 0 ? ' pp-gen' : '') + '"><h2>' + esc(p[1]) + '</h2>' + p[2] + '</section>'; }).join('') + '</div>';
  }

  // ---- v22: Rediger tagger: rename, merge (rename to a tag that exists) or delete; applies to everyone ----
  function editTags() {
    var d = state.d, count = {};
    var bump = function (t) { count[t] = (count[t] || 0) + 1; };
    d.Kontakter.forEach(function (c) { tagsOf(c).forEach(bump); });
    d.Prosjekter.forEach(function (p) { projContacts(p).forEach(function (c) { tagsOf(c).forEach(bump); }); });
    var all = uniq(tagList().concat(Object.keys(count)));
    openDrawer('<h2>Rediger tagger</h2><p class="empty">Endre navnet for å gi en tagg nytt navn. Gi den samme navn som en annen tagg for å slå dem sammen. Endringen gjelder alle som har taggen.</p>' +
      '<div class="tagedit">' + all.map(function (t, i) {
        return '<div class="tg-row"><input type="text" name="tg_' + i + '" value="' + esc(t) + '" aria-label="Tagg ' + esc(t) + '"><span class="dm-m">' + (count[t] || 0) + ' ' + ((count[t] || 0) === 1 ? 'person' : 'personer') + '</span><label class="dm-m"><input type="checkbox" name="tgdel_' + i + '"> Slett</label></div>';
      }).join('') + '</div>' + field('Nye tagger (skill med komma)', 'nye', '') + actions(),
      function (form) {
        var map = {}, gone = [];
        all.forEach(function (t, i) {
          var del = form.querySelector('[name="tgdel_' + i + '"]').checked, nv = val(form, 'tg_' + i);
          map[t] = del || !nv ? '' : nv;
          if (!map[t] && count[t]) gone.push(t + ' (' + count[t] + ')');
        });
        if (gone.length && !window.confirm('Taggen blir tatt bort fra alle som har den: ' + gone.join(', ') + '. Fortsette?')) return;
        var fix = function (v) { var l = uniq(splitList(v).map(function (t) { return map[t] === undefined ? t : map[t]; })); return l.join(', '); };
        var kRows = d.Kontakter.filter(function (c) { return fix(c.tagger) !== tagsOf(c).join(', '); }).map(function (c) { return { id: c.id, tagger: fix(c.tagger) }; });
        var pRows = d.Prosjekter.map(function (p) {
          var l = projContacts(p), ch = false;
          l.forEach(function (c) { var nv = fix(c.tagger); if (nv !== tagsOf(c).join(', ')) { c.tagger = nv; ch = true; } });
          return ch ? { id: p.id, kontakter: JSON.stringify(l) } : null;
        }).filter(Boolean);
        var newList = uniq(all.map(function (t) { return map[t]; }).concat(splitList(val(form, 'nye')))).filter(Boolean);
        api('api_saveSettings', { tagger: newList.join(', ') }).then(function (st) { if (st) state.d.Innstillinger = st; })
          .then(function () { return kRows.length ? save('Kontakter', kRows) : null; })
          .then(function () { return pRows.length ? save('Prosjekter', pRows) : null; })
          .then(function () { closeDrawer(); toast('Taggene er lagret' + (kRows.length + pRows.length ? ' (' + (kRows.length + pRows.length) + ' endret)' : '')); render(); }).catch(fail);
      });
  }

  // ---- v28: edit the Valg options or the Kompetanse list (Innstillinger → Panelet) ----
  // Rename = change the text; the same name as another merges them; Slett takes it away. ↑ ↓ set the order (Valg).
  // A renamed or deleted value is changed everywhere it is used (panel entries for Valg; people and entries for Kompetanse).
  function editListSetting(kind) {
    var d = state.d, valg = kind === 'valg', all = valg ? panelValg() : kompList(), count = {};
    var bump = function (t) { t = String(t || '').trim(); if (t) count[t] = (count[t] || 0) + 1; };
    d.Runder.forEach(function (r) { panelOf(r).forEach(function (p) { if (valg) bump(p.valg); else if (p.rolle !== 'taler' && !contactOf(p.navn)) splitList(p.kompetanse).forEach(bump); }); });
    if (!valg) d.Kontakter.forEach(function (c) { splitList(c.kompetanse).forEach(bump); });
    all = uniq(all.concat(Object.keys(count)));
    var rowHtml = function (t, i) {
      return '<div class="tg-row" data-i="' + i + '"><input type="text" name="tg_' + i + '" value="' + esc(t) + '" aria-label="' + esc(t) + '"><span class="dm-m">' + (count[t] || 0) + ' i bruk</span>' +
        (valg ? '<span class="pn-mv"><button type="button" class="btn small ghost" data-lsmv="-1" aria-label="Flytt opp">↑</button><button type="button" class="btn small ghost" data-lsmv="1" aria-label="Flytt ned">↓</button></span>' : '') +
        '<label class="dm-m"><input type="checkbox" name="tgdel_' + i + '"> Slett</label></div>';
    };
    openDrawer('<h2>' + (valg ? 'Valg i panelet' : 'Kompetanse') + '</h2><p class="empty">' + (valg ? 'Rekkefølgen her er rekkefølgen i panellisten (Førstevalg står alltid først blant dem som ikke har fått e-post).' : 'Kompetansen lagres på personen i Personer.') + ' Endre navnet for å gi nytt navn; samme navn som en annen slår dem sammen.</p>' +
      '<div class="tagedit" id="lsRows">' + all.map(rowHtml).join('') + '</div>' + field('Nye (skill med komma)', 'nye', '') + actions(),
      function (form) {
        var map = {}, gone = [], order = [];
        form.querySelectorAll('#lsRows .tg-row').forEach(function (row) {
          var i = Number(row.dataset.i), t = all[i], del = form.querySelector('[name="tgdel_' + i + '"]').checked, nv = val(form, 'tg_' + i);
          map[t] = del || !nv ? '' : nv; if (map[t]) order.push(map[t]);
          if (!map[t] && count[t]) gone.push(t + ' (' + count[t] + ')');
        });
        if (gone.length && !window.confirm('Blir tatt bort der den er brukt: ' + gone.join(', ') + '. Fortsette?')) return;
        var newList = uniq(order.concat(splitList(val(form, 'nye')))).filter(Boolean);
        var fixL = function (v) { return uniq(splitList(v).map(function (t) { return map[t] === undefined ? t : map[t]; })).filter(Boolean).join(', '); };
        var rRows = d.Runder.map(function (r) {
          var l = panelOf(r), ch = false;
          l.forEach(function (p) {
            if (valg) { if (p.valg && map[p.valg] !== undefined && map[p.valg] !== p.valg) { p.valg = map[p.valg]; ch = true; } }
            else if (p.rolle !== 'taler') { var nv = fixL(p.kompetanse); if (nv !== splitList(p.kompetanse).join(', ')) { p.kompetanse = nv; ch = true; } }
          });
          return ch ? { id: r.id, panel: JSON.stringify(l) } : null;
        }).filter(Boolean);
        var kRows = valg ? [] : d.Kontakter.filter(function (c) { return fixL(c.kompetanse) !== splitList(c.kompetanse).join(', '); }).map(function (c) { return { id: c.id, kompetanse: fixL(c.kompetanse) }; });
        var set = {}; set[valg ? 'panel_valg' : 'kompetanse'] = newList.join(', ');
        api('api_saveSettings', set).then(function (st) { if (st) state.d.Innstillinger = st; })
          .then(function () { return rRows.length ? save('Runder', rRows) : null; })
          .then(function () { return kRows.length ? save('Kontakter', kRows) : null; })
          .then(function () { closeDrawer(); toast('Lagret' + (rRows.length + kRows.length ? ' (' + (rRows.length + kRows.length) + ' endret)' : '')); render(); }).catch(fail);
      });
    $('lsRows').addEventListener('click', function (e) {
      var b = e.target.closest('[data-lsmv]'); if (!b) return;
      e.stopPropagation();
      var row = b.closest('.tg-row'), up = b.dataset.lsmv === '-1', other = up ? row.previousElementSibling : row.nextElementSibling;
      if (!other) return;
      if (up) row.parentNode.insertBefore(row, other); else row.parentNode.insertBefore(other, row);
      b.focus();
    });
  }

  // ---- v22: Samle personer: names used in the app that aren't in the register yet ----
  // Returns [{navn, from: [where], epost, allergier, enhet}], one per name.
  function gatherList() {
    var d = state.d, by = {}, order = [];
    // v28 (27): each place also has a page to go to (go = the hash), shown as a link in the list.
    var add = function (n, from, x, go) {
      n = String(n || '').trim(); if (!n || /[{}]/.test(n) || sameName(n, 'Meg') || contactOf(n)) return;   // {felt} placeholders are not people
      var k = n.toLowerCase();
      if (!by[k]) { by[k] = { navn: n, from: [], links: [], epost: '', allergier: '', enhet: '' }; order.push(k); }
      var g = by[k]; if (g.from.indexOf(from) < 0) { g.from.push(from); g.links.push({ t: from, go: go || '' }); }
      x = x || {}; ['epost', 'allergier', 'enhet'].forEach(function (f) { if (!g[f] && x[f]) g[f] = x[f]; });
    };
    d.Prosjekter.forEach(function (p) {
      add(p.leder, 'Prosjektleder ' + p.kortnavn, { epost: p.epost, allergier: p.leder_allergier, enhet: p.enhet }, 'prosjekt/' + p.id);
      projContacts(p).forEach(function (c) { add(c.navn, (c.rolle || 'Person') + ' i ' + p.kortnavn, { epost: c.epost, allergier: c.allergier, enhet: c.organisasjon }, 'prosjekt/' + p.id); });
    });
    d.Søkere.forEach(function (a) { add(a.leder, 'Søker ' + a.kortnavn + ' ' + (a.soknadsaar || ''), { epost: a.epost, enhet: a.enhet }, 'sokere'); });
    d.Runder.forEach(function (r) {
      panelOf(r).forEach(function (x) { add(x.navn, (x.rolle === 'taler' ? 'Foredragsholder ' : 'Panel ') + runName(r), { epost: x.epost, enhet: x.enhet }, 'runde/' + r.id); });
      guestsOf(r).forEach(function (g) { add(g.navn, 'Deltaker ' + runName(r), { allergier: g.allergier }, 'runde/' + r.id); });
    });
    var taskGo = function (t) { return t.runde_id ? 'rundeoppg/' + t.runde_id : t.prosjekt_id ? 'prosjekt/' + t.prosjekt_id : 'oppgaver'; };
    d.Oppgaver.forEach(function (t) {
      whoList(t.venter_paa).forEach(function (n) { add(n, 'Venter på: ' + t.tittel, null, taskGo(t)); });
      whoList(t.personer).forEach(function (n) { add(n, 'Oppgave: ' + t.tittel, null, taskGo(t)); });
      if (isAvk(t)) add(avkWho(t), 'Spør: ' + t.tittel, null, taskGo(t));
    });
    (d.Agendaer || []).forEach(function (ag) { var as = byId('Serier', ag.serie_id); agRows(ag).forEach(function (x) { add(x.ansvarlig, 'Agenda: ' + (as ? as.navn : '') + (ag.navn ? ' (' + ag.navn + ')' : ''), null, as ? 'serie/' + as.id : ''); }); });
    return order.map(function (k) { return by[k]; });
  }
  // The preview: tick who to add; or say a name is the same person as someone else (then that name is used everywhere).
  function gatherPeople() {
    var list = gatherList(), m = me();
    var reg = state.d.Kontakter.map(personName);
    var like = function (n) {   // names that may be the same person: same first word or same last word
      var w = n.toLowerCase().split(/\s+/), f = w[0], l = w[w.length - 1];
      return reg.concat(list.map(function (x) { return x.navn; })).filter(function (o) { if (sameName(o, n)) return false; var v = o.toLowerCase().split(/\s+/); return v[0] === f || (w.length > 1 && v[v.length - 1] === l); });
    };
    openDrawer('<h2>Samle personer</h2><p class="empty">Navnene under står i appen, men ikke i registeret. Huk av dem du vil legge til. Er et navn den samme personen som en annen, velg det til høyre: da brukes det navnet overalt. Ingenting lagres før du trykker Lagre.</p>' +
      (m ? '' : '<div class="f"><span class="group-h">Deg selv</span><div class="grid2">' + field('Ditt fornavn', 'meg_fornavn', 'Linn') + field('Ditt etternavn', 'meg_etternavn', '') + '</div><p class="empty">Du vises med dette navnet der det står «Meg» (for eksempel Ansvarlig i agendaer).</p></div>') +
      (list.length ? '<div class="gather">' + list.map(function (x, i) {
        var opts = like(x.navn);
        return '<div class="ga-row"><label class="ga-n"><input type="checkbox" name="ga_' + i + '" checked> <b>' + esc(x.navn) + '</b>' + (x.epost ? ' <span class="dm-m">' + esc(x.epost) + '</span>' : '') + '</label><small class="was ga-links">' + x.links.map(function (l) { return l.go ? '<button type="button" class="plink" data-gago="' + esc(l.go) + '">' + esc(l.t) + '</button>' : esc(l.t); }).join(' · ') + '</small>' +
          '<select name="gs_' + i + '" aria-label="Samme person som"><option value="">Ny person</option>' + opts.map(function (o) { return option(o, '', 'Samme som ' + o); }).join('') + '<option value="__other">Samme som …</option></select></div>';
      }).join('') + '</div>' : '<p class="empty">Alle navnene i appen er allerede i registeret.</p>') + actions(),
      function (form) {
        var create = [], merges = [];
        if (!m) { var mf = val(form, 'meg_fornavn'), me2 = val(form, 'meg_etternavn'); if (mf) create.push({ navn: [mf, me2].filter(Boolean).join(' '), fornavn: mf, etternavn: me2, meg: 'ja', bare_fornavn: 'ja' }); }
        list.forEach(function (x, i) {
          var sel = form.querySelector('[name="gs_' + i + '"]'), same = sel.value === '__other' ? (sel.dataset.other || '') : sel.value;
          if (same) { merges.push({ from: x.navn, to: same }); return; }
          if (!form.querySelector('[name="ga_' + i + '"]').checked) return;
          var nm = splitName(x.navn), fm = firstMap()[x.navn.toLowerCase()];
          create.push({ navn: x.navn, fornavn: nm.fornavn, etternavn: nm.etternavn, epost: x.epost, allergier: x.allergier, enhet: x.enhet, bare_fornavn: fm || (leaderOf(x.navn).length ? 'ja' : '') });
        });
        if (!create.length && !merges.length) { closeDrawer(); return; }
        var n = 0;
        (create.length ? save('Kontakter', create) : Promise.resolve()).then(function () {
          return merges.reduce(function (pr, g) { return pr.then(function () { return propagatePerson({ navn: g.from }, contactOf(g.to) || { navn: g.to }).then(function (k) { n += k || 0; }); }); }, Promise.resolve());
        }).then(function () {
          closeDrawer(); toast(create.length + ' lagt i registeret' + (merges.length ? ', ' + merges.length + ' slått sammen (' + n + ' steder endret)' : ''));
          load(true);
        });
      });
    // v28 (27): a link closes the form and goes to the page where the name is used
    $('drawer').addEventListener('click', function (e) { var b = e.target.closest('[data-gago]'); if (!b) return; e.preventDefault(); e.stopPropagation(); closeDrawer(); location.hash = '#' + b.dataset.gago; });
    $('drawer').querySelectorAll('select[name^="gs_"]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (sel.value !== '__other') return;
        var v = window.prompt('Hvilket navn er det samme som? (skriv navnet slik det står i registeret)');
        if (!v) { sel.value = ''; return; }
        sel.dataset.other = v.trim(); sel.options[sel.selectedIndex].textContent = 'Samme som ' + v.trim();
      });
    });
  }

  // ---- Page: Kunnskap (contacts, notes, guides) ---------------------------------------
  function pageKnowledge() {
    var d = state.d, f = state.filters, q = (f.kq || '').trim().toLowerCase();   // v27: notes only (Veiledninger removed); the box searches everything
    var match = function (o, keys) { return !q || keys.some(function (k) { return String(o[k] || '').toLowerCase().indexOf(q) >= 0; }); };
    var tools = '<input type="text" class="search" id="fKq" placeholder="Søk i alt" value="' + esc(f.kq || '') + '">' +
      '<button class="btn primary" data-act="newnote">Nytt notat</button>';
    var ns = d.Kunnskap.filter(function (k) { return match(k, ['tittel', 'emne', 'tekst', 'tagger']); }).sort(function (a, b) { return (a.emne + a.tittel) < (b.emne + b.tittel) ? -1 : 1; });
    var body = ns.length ? '<div class="cards">' + ns.map(function (k) {
      return '<button class="pcard" type="button" data-note="' + esc(k.id) + '"><div class="h"><b>' + esc(k.tittel) + '</b>' + (k.emne ? '<span class="ph">' + esc(k.emne) + '</span>' : '') + '</div><div class="who">' + esc(String(k.tekst || '').slice(0, 160)) + (String(k.tekst || '').length > 160 ? ' …' : '') + '</div>' + (k.tagger ? '<div class="who">' + esc(k.tagger) + '</div>' : '') + '</button>';
    }).join('') + '</div>' : '<div class="panel empty">Ingen notater' + (q ? ' som passer søket' : ' ennå') + '.</div>';
    // v27: with two or more letters, hits from the rest of SPARK come under the notes.
    var other = q.length >= 2 ? searchPanels(searchGroups(q).filter(function (g) { return g[0] !== 'Kunnskap'; })) : '';
    return head('Kunnskapsbank', 'Notater · personene er under <a href="#personer">Personer</a>', tools) + body +
      (other ? '<h2 class="group-h">Treff andre steder i SPARK</h2>' + other : '');
  }

  // v22: the person form. Fornavn and Etternavn are separate (double first names), plus "Bruk bare fornavn" and
  // "Dette er meg". Saving a change of name, e-mail or allergies copies it to every place the person is used.
  function editContact(id, preset) {
    var c = id ? byId('Kontakter', id) : Object.assign({}, preset || {});
    if (!c) return;
    var nm = c.fornavn || c.etternavn ? { fornavn: c.fornavn || '', etternavn: c.etternavn || '' } : splitName(c.navn);
    var before = id ? { navn: personName(c), epost: c.epost || '', allergier: c.allergier || '' } : null;
    // v31: Vurdering som mentor, one line per project where the person is (or was) a mentor.
    var mHist = id ? vurdHist(personName(c), 'mentor', null).filter(function (h) { return byId('Prosjekter', h.key); }) : [];
    var mentorBox = function () {
      if (!mHist.length) return '';
      return '<section class="vurd"><h3>Vurdering som mentor</h3>' + mHist.map(function (h, n) {
        var v = h.v || {};
        return '<div class="vrev"><div><b>' + esc(h.akt) + '</b><small class="was">' + esc(h.st) + '</small></div>' +
          '<label class="f">Kontakt igjen?' + vurdSelect('v_ki_' + n, v.ki) + '</label><label class="f">Notat<input type="text" name="v_no_' + n + '" value="' + esc(v.notat || '') + '"></label></div>';
      }).join('') + '</section>';
    };
    openDrawer('<h2>' + (id ? esc(personName(c)) : 'Ny person') + '</h2>' +
      '<div class="grid2">' + field('Fornavn', 'fornavn', nm.fornavn) + field('Etternavn', 'etternavn', nm.etternavn) + '</div>' +
      '<label class="check"><input type="checkbox" name="bare_fornavn"' + (id ? (firstOnly(personName(c)) ? ' checked' : '') : (c.bare_fornavn === 'ja' ? ' checked' : '')) + '> Bruk bare fornavn i appen</label>' +
      '<label class="check"><input type="checkbox" name="meg"' + (c.meg === 'ja' ? ' checked' : '') + '> Dette er meg (vises i stedet for «Meg»)</label>' +
      '<div class="grid2">' + field('E-post', 'epost', c.epost) + field('Telefon', 'telefon', c.telefon) +
        field('Organisasjon / enhet', 'enhet', c.enhet) + field('Rolle eller stilling', 'rolle', c.rolle) +
        field('Allergier eller dietter', 'allergier', c.allergier) + field('Sist kontakt', 'sist_kontakt', c.sist_kontakt, 'date') + '</div>' +
      field('Temaer (skill med komma)', 'emner', c.emner) + field('Kjenner via', 'kjenner_via', c.kjenner_via) +
      // v28: Kompetanse (for the panel), from the list in Innstillinger
      '<div class="f"><span>Kompetanse</span><div class="tick-grid">' + uniq(kompList().concat(splitList(c.kompetanse))).map(function (k) { return '<label class="check"><input type="checkbox" name="komp" value="' + esc(k) + '"' + (splitList(c.kompetanse).indexOf(k) >= 0 ? ' checked' : '') + '> ' + esc(k) + '</label>'; }).join('') + '</div>' +
        '<input type="text" name="komp_ny" placeholder="Ny kompetanse (skill med komma)" aria-label="Ny kompetanse"><a href="#innstillinger" class="muted-link">Rediger kompetanselisten</a></div>' +
      tagPicker(tagsOf(c)) +
      field('Notater (jobbrelatert)', 'notater', c.notater, 'textarea') +
      mentorBox() +   // v31
      '<p class="empty">Prosjektleder, mentor, panel, gjest og lignende kommer av seg selv fra der personen er brukt, med år. Legg personen til i et prosjekt fra prosjektets Personer.</p>' +
      actions((id ? '<button type="button" class="btn danger" data-delcontact="' + esc(id) + '">Slett</button> ' : '') + '<button type="button" class="btn" data-contacttoday="1">Snakket med i dag</button>'),
      function (form) {
        var row = {}; ['fornavn', 'etternavn', 'rolle', 'enhet', 'epost', 'telefon', 'sist_kontakt', 'emner', 'kjenner_via', 'notater', 'allergier'].forEach(function (k) { row[k] = val(form, k); });
        row.navn = [row.fornavn, row.etternavn].filter(Boolean).join(' ');
        if (!row.navn) { toast('Skriv fornavn'); return; }
        var other = state.d.Kontakter.find(function (x) { return x.id !== id && sameName(personName(x), row.navn); });
        if (other) { toast(row.navn + ' finnes allerede i registeret'); return; }
        row.bare_fornavn = val(form, 'bare_fornavn'); row.meg = val(form, 'meg') === 'ja' ? 'ja' : '';
        row.tagger = pickedTags(form);
        var kp = Array.prototype.filter.call(form.querySelectorAll('[name="komp"]'), function (el) { return el.checked; }).map(function (el) { return el.value; }), kn = splitList(val(form, 'komp_ny')).filter(function (k) { return kp.indexOf(k) < 0; });
        row.kompetanse = kp.concat(kn).join(', ');   // v28
        if (kn.length) api('api_saveSettings', { kompetanse: uniq(kompList().concat(kn)).join(', ') }).then(function (st) { if (st) state.d.Innstillinger = st; }).catch(fail);
        if (id) row.id = id;
        if (mHist.length) { var vj = c.vurdering || ''; mHist.forEach(function (h, n) { var nj = vurdNext({ vurdering: vj }, 'mentor', { prosjekt_id: h.key }, val(form, 'v_ki_' + n), val(form, 'v_no_' + n), h.akt); if (nj !== null) vj = nj; }); if (vj !== (c.vurdering || '')) row.vurdering = vj; }   // v31
        // Only one person can be "meg".
        var oldMe = row.meg === 'ja' ? state.d.Kontakter.filter(function (x) { return x.meg === 'ja' && x.id !== id; }).map(function (x) { return { id: x.id, meg: '' }; }) : [];
        save('Kontakter', [row].concat(oldMe)).then(function () {
          return before ? propagatePerson(before, row) : 0;
        }).then(function (n) {
          closeDrawer(); toast(n ? 'Lagret, og endret ' + n + (n === 1 ? ' sted' : ' steder') + ' der personen er brukt' : 'Lagret');
          if (n) load(true); else render();
        });
      });
  }
  function editNote(id) {
    var k = id ? byId('Kunnskap', id) : {};
    openDrawer('<h2>' + (id ? 'Notat' : 'Nytt notat') + '</h2>' + field('Tittel', 'tittel', k.tittel) +
      '<div class="grid2">' + field('Emne', 'emne', k.emne) + field('Stikkord', 'tagger', k.tagger) + '</div>' +
      field('Tekst', 'tekst', k.tekst, 'textarea') + field('Lenke', 'lenke', k.lenke) +
      actions(id ? '<button type="button" class="btn danger" data-delnote="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var row = {}; ['tittel', 'emne', 'tagger', 'tekst', 'lenke'].forEach(function (x) { row[x] = val(form, x); });
        if (!row.tittel) { toast('Skriv en tittel'); return; }
        if (id) row.id = id;
        save('Kunnskap', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }


  // ---- Page: Søk (everything) -----------------------------------------------------------------
  // v27: one search over everything (Søk and the Kunnskapsbank box use the same list).
  function searchGroups(q) {
    var d = state.d, has = function (o, keys) { return keys.some(function (k) { return String(o[k] || '').toLowerCase().indexOf(q) >= 0; }); };
    var serName = function (id) { var s = byId('Serier', id); return s ? s.navn : ''; };
    return [
      ['Prosjekter', d.Prosjekter.filter(function (p) { return has(p, ['kortnavn', 'tittel', 'leder', 'enhet', 'maal', 'merknader']); }).map(function (p) { return ['prosjekt/' + p.id, p.kortnavn, p.fase]; })],
      ['Søkere', d.Søkere.filter(function (s) { return has(s, ['kortnavn', 'tittel', 'leder', 'enhet', 'merknader']); }).map(function (s) { return ['@app:' + s.id, s.kortnavn, s.soknadsaar + ' · ' + (s.status || 'Aktiv')]; })],
      ['Oppgaver', d.Oppgaver.filter(function (t) { return has(t, ['tittel', 'notat', 'venter_paa']); }).map(function (t) { return ['@task:' + t.id, t.tittel, (t.prosjekt_id ? shortName(t.prosjekt_id) + ' · ' : '') + t.status]; })],
      ['Kontakter', d.Kontakter.filter(function (c) { return has(c, ['navn', 'rolle', 'enhet', 'emner', 'notater', 'kjenner_via']); }).map(function (c) { return ['@contact:' + c.id, c.navn, c.rolle]; })],
      ['Kunnskap', d.Kunnskap.filter(function (k) { return has(k, ['tittel', 'emne', 'tekst', 'tagger']); }).map(function (k) { return ['@note:' + k.id, k.tittel, k.emne]; })],
      ['Logg', d.Logg.filter(function (l) { return has(l, ['tekst']); }).map(function (l) { return ['prosjekt/' + l.prosjekt_id, String(l.tekst).slice(0, 90), shortName(l.prosjekt_id) + ' · ' + fmtDate(l.dato)]; })],
      ['Aktiviteter', d.Serier.filter(function (s) { return has(s, ['navn', 'beskrivelse']); }).map(function (s) { return ['serie/' + s.id, s.navn, s.status]; })
        .concat(d.Runder.filter(function (r) { return has(r, ['notater', 'sted']); }).map(function (r) { var s = byId('Serier', r.serie_id); return ['runde/' + r.id, (s ? s.navn : 'Runde') + ' ' + r.aar, String(r.notater || '').slice(0, 60)]; }))],
      ['Erfaringer', (d.Erfaringer || []).filter(function (x) { return x.skjult !== 'ja' && has(x, ['tekst', 'hvorfor', 'endring']); }).map(function (x) { return [x.runde_id && byId('Runder', x.runde_id) ? 'runde/' + x.runde_id : 'serie/' + x.serie_id, String(x.tekst || '').slice(0, 90), [serName(x.serie_id), x.aar].filter(Boolean).join(' ')]; })],
      ['Dokumenter', d.Dokumenter.filter(function (x) { return has(x, ['tittel', 'lenke', 'type']); }).map(function (x) { return [x.prosjekt_id ? 'prosjekt/' + x.prosjekt_id : x.serie_id ? 'serie/' + x.serie_id : x.runde_id ? 'runde/' + x.runde_id : 'sok', x.tittel || x.lenke, x.prosjekt_id ? shortName(x.prosjekt_id) : serName(x.serie_id)]; })],
      ['Årsplan', d.Progress.filter(function (s) { return has(s, ['tittel', 'deloppgaver', 'merknader']); }).map(function (s) { return ['@step:' + s.id, s.tittel, s.fase]; })]
    ];
  }
  function searchPanels(groups) {
    return groups.filter(function (g) { return g[1].length; }).map(function (g) {
      return '<section class="panel"><h2>' + g[0] + ' <span class="hint">' + g[1].length + '</span></h2>' + g[1].slice(0, 30).map(function (r) {
        var attr = r[0].charAt(0) === '@' ? 'data-hit="' + esc(r[0]) + '"' : 'data-go="' + esc(r[0]) + '"';
        return '<div class="task"><span></span><div class="t" ' + attr + '><div class="tt">' + esc(r[1]) + '</div><div class="meta">' + esc(r[2] || '') + '</div></div><span></span></div>';
      }).join('') + '</section>';
    }).join('');
  }
  function pageSearch() {
    var q = (state.filters.gq || '').trim().toLowerCase();
    var box = '<input type="text" class="search" id="fGq" placeholder="Søk i alt: prosjekter, søkere, oppgaver, personer, notater, logg, aktiviteter, erfaringer, dokumenter" value="' + esc(state.filters.gq || '') + '">';
    if (q.length < 2) return head('Søk', '', box) + '<div class="panel empty">Skriv minst to bokstaver.</div>';
    var groups = searchGroups(q), total = groups.reduce(function (n, g) { return n + g[1].length; }, 0);
    return head('Søk', total + ' treff', box) + (searchPanels(groups) || '<div class="panel empty">Ingen treff.</div>');
  }
  function openHit(h) {
    var kind = h.slice(1, h.indexOf(':')), id = h.slice(h.indexOf(':') + 1);
    if (kind === 'app') editApplicant(id);
    if (kind === 'task') editTask(id);
    if (kind === 'contact') editContact(id);
    if (kind === 'note') editNote(id);
    if (kind === 'step') editStep(id);
  }

  // =====================================================================
  // Version 8: plan vs actual, workflows, statistics, budget, e-mail templates
  // =====================================================================

  // Sets the positions written as data attributes (the security policy blocks
  // style="..." in the page code, but setting them from here is allowed).
  //   data-x = left in %, data-w = width in %, data-y = top in px, data-h = height in %, data-hpx = height in px.
  function applyPos(root) {
    [].forEach.call(root.querySelectorAll('[data-x],[data-w],[data-y],[data-h],[data-hpx]'), function (el) {
      var d = el.dataset;
      if (d.x != null) el.style.left = d.x + '%';
      if (d.w != null) el.style.width = d.w + '%';
      if (d.y != null) el.style.top = d.y + 'px';
      if (d.h != null) el.style.height = d.h + '%';
      if (d.hpx != null) el.style.height = d.hpx + 'px';
    });
  }
  function pct(n) { return Math.round(n * 100) / 100; }
  function monthsBetween(a, b) { return daysBetween(a, b) / 30.44; }
  function addMonthsC(d, n) { var p = d.split('-').map(Number), tot = p[0] * 12 + p[1] - 1 + n, y = Math.floor(tot / 12), m = tot % 12 + 1; var dim = new Date(Date.UTC(y, m, 0)).getUTCDate(); return y + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(p[2], dim)).padStart(2, '0'); }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; }
  // Numbers with a space between thousands (10 000, 1 250 000) and a decimal comma.
  // The space is a non-breaking one, so a number never wraps over two lines.
  function fmtNum(n, dec) {
    n = Number(n) || 0;
    var f = Math.pow(10, dec || 0), r = Math.round(Math.abs(n) * f) / f;
    var parts = String(r).split('.');
    return (n < 0 && r ? '−' : '') + parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (parts[1] ? ',' + parts[1] : '');
  }
  function kr(n) { return fmtNum(Math.round(n)) + ' kr'; }
  // Amount fields are text boxes (a number box can't show spaces): shown as 10 000, saved as 10000.
  function moneyVal(v) { return v === '' || v == null ? '' : fmtNum(num(v)); }
  function moneyInput(name, value, attrs) { return '<input type="text" inputmode="numeric" class="money" name="' + name + '" value="' + esc(moneyVal(value)) + '"' + (attrs || '') + '>'; }
  // v37: also reads "1250 kr", "kr 1 250", "1 250,-", "1.250,50" and "1,250.50". Anything else stays as typed, so
  // badMoney() can mark it instead of it becoming 0.
  function rawMoney(text) {
    var t = String(text || '').toLowerCase().replace(/[\s\u00a0']/g, '').replace(/^(kr|nok)\.?/, '').replace(/(kr|nok)\.?$/, '').replace(/[.,]-+$/, '').replace(/-+$/, '');
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return t.replace(/\./g, '').replace(',', '.');
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return t.replace(/,/g, '');
    return t.replace(',', '.');
  }
  function moneyOk(text) { var t = rawMoney(text); return t === '' || !isNaN(Number(t)); }
  function badMoney(root) {
    var bad = [].filter.call((root || document).querySelectorAll('input.money'), function (el) { return !moneyOk(el.value); });
    bad.forEach(function (el) { el.classList.add('bad'); });
    if (bad.length) toast('Skriv beløpet med tall, for eksempel 1250, 1 250 eller 1250,50');
    return bad.length > 0;
  }
  function segBtns(list, cur, attr) { return '<span class="seg">' + list.map(function (z) { return '<button type="button" ' + attr + '="' + z[0] + '" aria-pressed="' + (cur === z[0]) + '">' + z[1] + '</button>'; }).join('') + '</span>'; }


  // ---- Unlock fields in the task and step forms --------------------------------------
  // The tasks a task can wait for: same project (or same event year, or the same year's
  // general tasks). Tasks that already wait for this one are left out, so there are no loops.
  function unlockCandidates(t, id) {
    var later = {};
    (function mark(x) { dependents(x).forEach(function (d) { if (!later[d.id]) { later[d.id] = 1; mark(d.id); } }); })(id || '');
    return state.d.Oppgaver.filter(function (x) {
      if (x.id === id || later[x.id] || x.type === 'notater') return false;
      if (t.prosjekt_id) return x.prosjekt_id === t.prosjekt_id;
      if (t.runde_id) return x.runde_id === t.runde_id;
      return !x.prosjekt_id && !x.runde_id && x.aar === (t.aar || today().slice(0, 4));
    });
  }
  function unlockFields(t, id) {
    var cur = ids(t.laases_opp_av), list = sortTasks(unlockCandidates(t, id));
    // v19: a task in an activity year: "Venter på oppgaver" (with a search field) and "Trenger svar på" (avklaringer).
    if (t.runde_id) {
      var lab = function (x) { return '<label><input type="checkbox" name="unl_' + esc(x.id) + '"' + (cur.indexOf(x.id) >= 0 ? ' checked' : '') + '> ' + (isAvk(x) ? 'Avklar: ' : '') + esc(x.tittel) + (openTask(x) ? '' : ' <span class="chip c-done">' + (isAvk(x) ? 'besvart' : 'ferdig') + '</span>') + '</label>'; };
      var tl = list.filter(function (x) { return !isAvk(x); }), ql = list.filter(isAvk);
      return '<div class="f"><span class="group-h">Venter på oppgaver</span>' + (tl.length ? '<input type="search" class="lk-search" id="unlSearch" placeholder="Søk i oppgavene" aria-label="Søk i oppgavene"><div class="cl scrollcl lk-checks" id="unlList">' + tl.map(lab).join('') + '</div>' : '<span class="empty">Ingen andre oppgaver i året.</span>') + '</div>' +
        (ql.length ? '<div class="f"><span class="group-h">Trenger svar på</span><div class="cl lk-checks">' + ql.map(lab).join('') + '</div></div>' : '') +
        '<details class="unl"' + (t.frist_dager ? ' open' : '') + '><summary class="group-h">Frist etter at den låses opp</summary>' + field('Dager (tom = bruk fristen over)', 'frist_dager', t.frist_dager, 'number') + '</details>';
    }
    var box = list.length ? list.map(function (x) {
      return '<label><input type="checkbox" name="unl_' + esc(x.id) + '"' + (cur.indexOf(x.id) >= 0 ? ' checked' : '') + '> ' + esc(x.tittel) + (openTask(x) ? '' : ' <span class="chip c-done">ferdig</span>') + '</label>';
    }).join('') : '<span class="empty">Ingen andre oppgaver å velge (velg prosjekt først og lagre).</span>';
    return '<details class="unl"' + (cur.length ? ' open' : '') + '><summary class="group-h">Låses opp av' + (cur.length ? ' (' + cur.length + ')' : '') + '</summary>' +
      '<p class="empty">Oppgaven vises først når alle avkryssede er ferdige. Til da ligger den låst på prosjektsiden.</p><div class="cl scrollcl">' + box + '</div>' +
      field('Frist etter at den låses opp (dager, tom = bruk fristen over)', 'frist_dager', t.frist_dager, 'number') + '</details>';
  }
  function stepUnlockField(s, id) {
    var cur = ids(s.laases_opp_av);
    var list = state.d.Progress.filter(function (x) { return x.id !== id && x.type === (s.type || 'prosjekt') && x.fase === s.fase; })
      .sort(function (a, b) { return Number(a.maaned || 99) - Number(b.maaned || 99) || Number(a.rekkefolge) - Number(b.rekkefolge); });
    if (!list.length) return '';
    return '<details class="unl"' + (cur.length ? ' open' : '') + '><summary class="group-h">Låses opp av' + (cur.length ? ' (' + cur.length + ')' : '') + '</summary>' +
      '<p class="empty">Steg i samme fase. Oppgaven vises når alle avkryssede er ferdige. Velg fristen «X dager etter at den låses opp» over, eller behold en fast frist.</p><div class="cl scrollcl">' +
      list.map(function (x) { return '<label><input type="checkbox" name="unl_' + esc(x.id) + '"' + (cur.indexOf(x.id) >= 0 ? ' checked' : '') + '> ' + esc(x.tittel) + '</label>'; }).join('') + '</div></details>';
  }


  // ---- Plan og faktisk: milestones of a project ------------------------------------------
  // A milestone is a checkpoint (the project's tasks with the same "Gjelder"), or an event
  // the project is signed up for or took part in.
  //   plan = the latest original deadline (opprinnelig_frist, else frist)
  //   now  = the latest done date, or the deadline of what is still open
  var TL_TYPES = [['kontrakt', 'Kontrakt'], ['utbetaling', 'Utbetaling'], ['rapport', 'Rapporter'], ['intervju', 'Intervjuer'], ['arr', 'Arrangementer'], ['mentor', 'Mentor'], ['annet', 'Annet']];
  function msType(name) {
    var n = String(name).toLowerCase();
    if (/mentor/.test(n)) return 'mentor';
    if (/kontrakt/.test(n)) return 'kontrakt';
    if (/utbetal/.test(n)) return 'utbetaling';
    if (/rapport/.test(n)) return 'rapport';
    if (/intervju/.test(n)) return 'intervju';
    if (/workshop|møte|oppstart|pitch|arrangement|seminar/.test(n)) return 'arr';
    return 'annet';
  }
  function milestones(p, withEvents) {
    var groups = {}, order = [], out = [];
    state.d.Oppgaver.forEach(function (t) {
      if (t.prosjekt_id !== p.id || !t.spor || t.type === 'notater' || t.status === 'Ikke aktuelt') return;
      if (!groups[t.spor]) { groups[t.spor] = []; order.push(t.spor); }
      groups[t.spor].push(t);
    });
    order.forEach(function (name) {
      var ts = groups[name], plan = '', now = '', done = ts.every(function (t) { return !openTask(t); });
      ts.forEach(function (t) {
        var pl = t.opprinnelig_frist || t.frist, nw = openTask(t) ? t.frist : (t.ferdig_dato || t.frist);
        if (pl && pl > plan) plan = pl;
        if (nw && nw > now) now = nw;
      });
      if (!plan && !now) return;
      var first = ts.filter(openTask)[0] || ts[0];
      out.push({ name: msNameFor(name), ty: msType(name), plan: plan || now, now: now || plan, done: done, task: first.id });
    });
    if (withEvents) state.d.Deltakelse.forEach(function (a) {
      if (a.prosjekt_id !== p.id || (a.status !== 'Deltatt' && a.status !== 'Påmeldt')) return;
      var r = byId('Runder', a.runde_id), s = r && byId('Serier', r.serie_id);
      if (!r || !r.dato || !s) return;
      out.push({ name: s.navn, ty: s.type === 'mentormote' ? 'mentor' : 'arr', plan: r.dato, now: r.dato, done: a.status === 'Deltatt', run: r.id });
    });
    return out.sort(function (a, b) { return a.plan < b.plan ? -1 : a.plan > b.plan ? 1 : 0; });
  }
  function delayText(m) { var mo = Math.round(m); return mo >= 1 ? '+' + mo + ' mnd' : mo <= -1 ? mo + ' mnd' : 'i rute'; }
  function inR(d, a, b) { return d >= a && d <= b; }
  function xPos(d, a, b) { return pct(daysBetween(a, d) / Math.max(1, daysBetween(a, b)) * 100); }
  // Axis ticks: weeks for short ranges, else months (every 3rd for long ranges).
  function dateTicks(a, b) {
    var days = daysBetween(a, b), out = [], d;
    if (days <= 45) { d = a; while (d <= b) { out.push([d, Number(d.slice(8)) + '. ' + MONTHS[Number(d.slice(5, 7)) - 1]]); d = addDays(d, 7); } return out; }
    var step = days > 500 ? 3 : 1, y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
    for (;;) {
      m++; if (m > 12) { m = 1; y++; }
      d = y + '-' + String(m).padStart(2, '0') + '-01'; if (d > b) break;
      if ((m - 1) % step === 0) out.push([d, m === 1 || (step > 1 && m <= 3) ? MONTHS[m - 1] + ' ' + String(y).slice(2) : MONTHS[m - 1]]);
    }
    return out;
  }
  var TL_ZOOMS = [['alt', 'Alt'], ['fase', 'Per fase'], ['aar', '1 år'], ['m6', '6 mnd'], ['m3', '3 mnd'], ['w4', '4 uker']];
  function tlRange(p, ms, z) {
    var t = today(), span = { aar: 365, m6: 182, m3: 91, w4: 28 }[z];
    if (span) return [addDays(t, -Math.round(span * 0.3)), addDays(t, Math.round(span * 0.7))];
    var all = ms.map(function (m) { return m.plan; }).concat(ms.map(function (m) { return m.now; })).sort();
    if (z === 'fase') { var fs = p.fase_start || p.startdato || all[0] || t; return [fs, addDays(addMonthsC(fs, 12), -1)]; }
    var a = p.startdato && p.startdato < all[0] ? p.startdato : all[0];
    var b = [p.ny_sluttdato || '', p.sluttdato || '', all[all.length - 1]].sort().pop();
    return [addDays(a, -10), addDays(b, 10)];
  }

  // Project page panel: one row per milestone, plan (dashed) and now (solid) on the same row.
  function planPanel(p) {
    var ms = milestones(p, true);
    if (!ms.length) return '';
    var z = state.filters.tlz || 'fase', r = tlRange(p, ms, z), a = r[0], b = r[1], t = today();
    var rows = ms.filter(function (m) { return inR(m.plan, a, b) || inR(m.now, a, b) || (m.plan < a && m.now > b); });
    var tk = dateTicks(a, b), td = inR(t, a, b) ? xPos(t, a, b) : null;
    var endDelay = p.ny_sluttdato && p.sluttdato ? Math.round(monthsBetween(p.sluttdato, p.ny_sluttdato)) : 0;
    var grid = tk.map(function (k) { return '<span class="gv" data-x="' + xPos(k[0], a, b) + '"></span>'; }).join('');
    var mark = function (m, which) {
      var d = which === 'plan' ? m.plan : m.now, cls = 'mk ty-' + m.ty;
      if (!inR(d, a, b)) return '';
      if (which === 'plan') cls += ' plan';
      else if (m.done) cls += ' done';
      else if (m.now < t) cls += ' late';
      var moved = m.plan !== m.now, mo = monthsBetween(m.plan, m.now);
      var tip = m.name + (which === 'plan' ? ': opprinnelig plan ' + fmtDate(m.plan) : ': ' + (m.done ? 'ferdig ' : 'frist ') + fmtDate(m.now) + (moved ? ' (plan ' + fmtDate(m.plan) + ', ' + delayText(mo) + ')' : ''));
      return '<span class="' + cls + '" data-x="' + xPos(d, a, b) + '" data-tip="' + esc(tip) + '" title="' + esc(tip) + '"></span>';
    };
    var lanes = rows.map(function (m, i) {
      var l = Math.max(0, Math.min(xPos(m.plan, a, b), xPos(m.now, a, b))), rr = Math.min(100, Math.max(xPos(m.plan, a, b), xPos(m.now, a, b)));
      var mo = monthsBetween(m.plan, m.now);
      var nameAttr = m.task ? ' data-task="' + esc(m.task) + '"' : m.run ? ' data-go="runde/' + esc(m.run) + '"' : '';
      return '<div class="pl-lane"><div class="pl-nm"' + nameAttr + '><i class="ty-' + m.ty + '"></i><span>' + esc(m.name) + '</span>' + (Math.round(mo) >= 1 ? '<small>' + delayText(mo) + '</small>' : '<small class="ok">i rute</small>') + '</div>' +
        '<div class="pl-track">' + grid + (td != null ? '<span class="today" data-x="' + td + '">' + (i === 0 ? '<em>i dag</em>' : '') + '</span>' : '') +
        (rr > l ? '<span class="link ty-' + m.ty + '" data-x="' + l + '" data-w="' + pct(rr - l) + '"></span>' : '') +
        (m.plan !== m.now ? mark(m, 'plan') : '') + mark(m, 'now') + '</div></div>';
    }).join('');
    var used = {}; ms.forEach(function (m) { used[m.ty] = 1; });
    var legend = TL_TYPES.filter(function (x) { return used[x[0]]; }).map(function (x) { return '<span><i class="ty-' + x[0] + '"></i>' + x[1] + '</span>'; }).join('') +
      '<span class="sep"></span><span><i class="plan"></i>Opprinnelig plan</span><span><i class="solid"></i>Nå (frist eller ferdig)</span><span><i class="late"></i>Forfalt</span><span>✓ ferdig</span>';
    return '<section class="panel"><div class="tlbar"><h2>Plan og faktisk <span class="hint">' + (endDelay >= 1 ? '+' + endDelay + ' mnd totalt' : 'sluttdato i rute') + '</span></h2>' + segBtns(TL_ZOOMS, z, 'data-tlz') + '</div>' +
      '<div class="tablewrap"><div class="pltl">' +
        '<div class="pl-axis">' + tk.map(function (k) { return '<span data-x="' + xPos(k[0], a, b) + '">' + k[1] + '</span>'; }).join('') + '</div>' +
        (lanes || '<div class="empty">Ingen milepæler i dette utsnittet. Velg en annen zoom.</div>') +
      '</div></div><div class="legend">' + legend + '</div>' +
      '<p class="empty">Planen er den første fristen en oppgave fikk. Trykk på en prikk for detaljer, eller på navnet for å åpne oppgaven.</p></section>';
  }

  // All projects: one row per milestone, x axis = months since each project's start.
  // One dashed dot for the plan, one dot per project (solid = reached, open = not yet).
  var A_ZOOMS = [['alt', 'Alt'], ['y1', '1. år'], ['y2', '2. år'], ['end', 'Avslutning']];
  var N_COLOURS = 12;  // project colours .pc1–.pc12; with more projects the colours repeat.
  // Colours 7–12 are harder to tell apart, so hovering a dot or a name (or tapping a dot
  // on the phone) highlights that project's dots and fades the rest (tlFocus below).
  function pageTimeline() {
    var d = state.d, f = state.filters;
    var all = d.Prosjekter.filter(function (p) { return (f.tlArch ? p.fase !== 'Søknad' : ACTIVE.indexOf(p.fase) >= 0) && p.startdato; })
      .sort(function (a, b) { return a.startdato < b.startdato ? -1 : a.startdato > b.startdato ? 1 : (a.kortnavn < b.kortnavn ? -1 : 1); });
    // All projects are shown to begin with; a name button hides or shows one.
    // The colour follows the project's place in the full list, so it stays put when others are hidden.
    var hide = f.tlHide = f.tlHide || {}, col = {};
    all.forEach(function (p, i) { col[p.id] = i % N_COLOURS; });
    var shown = all.filter(function (p) { return !hide[p.id]; });
    var z = f.tlaz || 'alt';

    var chips = all.map(function (p) {
      var on = !hide[p.id];
      return '<button type="button" class="pchip pc' + (col[p.id] + 1) + (on ? ' on' : '') + '" data-tlp="' + esc(p.id) + '" data-tpid="' + esc(p.id) + '" aria-pressed="' + on + '"><i></i>' + esc(p.kortnavn) + '</button>';
    }).join('');
    var tools = '<label class="check"><input type="checkbox" id="fTlArch"' + (f.tlArch ? ' checked' : '') + '> Ta med arkiverte</label><a class="btn" href="#prosjekter">Tilbake til prosjektene</a>';

    // Each shown project's milestones as months since its start.
    var rows = {}, order = [];
    shown.forEach(function (p) {
      milestones(p, false).forEach(function (m) {
        if (!rows[m.name]) { rows[m.name] = { name: m.name, ty: m.ty, plans: [], dots: [] }; order.push(m.name); }
        var pl = monthsBetween(p.startdato, m.plan), nw = monthsBetween(p.startdato, m.now);
        rows[m.name].plans.push(pl);
        rows[m.name].dots.push({ p: p, at: nw, delay: nw - pl, done: m.done });
      });
    });
    var median = function (l) { var s = l.slice().sort(function (a, b) { return a - b; }); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    order.forEach(function (n) { rows[n].plan = median(rows[n].plans); });
    order.sort(function (a, b) { return rows[a].plan - rows[b].plan; });
    var maxM = Math.max.apply(null, [26].concat(order.map(function (n) { return Math.max.apply(null, rows[n].dots.map(function (x) { return x.at; }).concat([rows[n].plan])) + 1; })));
    var rg = { alt: [0, maxM], y1: [0, 12.5], y2: [11.5, 24.5], end: [22, maxM] }[z], a = rg[0], b = rg[1];
    var X = function (m) { return pct((m - a) / (b - a) * 100); }, IN = function (m) { return m >= a && m <= b; };
    var step = b - a > 16 ? 3 : 1, tk = []; for (var m = Math.ceil(a / step) * step; m <= b; m += step) tk.push(m);
    var mlabel = function (m) { return m === 0 ? 'start' : m % 12 === 0 ? (m / 12) + ' år' : m + ' mnd'; };
    var grid = tk.map(function (m) { return '<span class="gv" data-x="' + X(m) + '"></span>'; }).join('');
    var GAP = 8, trackH = Math.max(40, 12 + shown.length * GAP);

    var lanes = order.filter(function (n) { return IN(rows[n].plan) || rows[n].dots.some(function (x) { return IN(x.at); }); }).map(function (n) {
      var r = rows[n], late = r.dots.filter(function (x) { return x.delay >= 1; }).length;
      var html = grid + (IN(r.plan) ? '<span class="pln ty-' + r.ty + '" data-x="' + X(r.plan) + '" data-tip="' + esc(n + ': plan ' + Math.round(r.plan) + ' mnd etter start') + '" title="' + esc(n + ': plan ' + Math.round(r.plan) + ' mnd etter start') + '"></span>' : '');
      r.dots.forEach(function (x) {
        if (!IN(x.at)) return;
        var i = shown.indexOf(x.p);
        var tip = x.p.kortnavn + ': ' + (x.done ? 'nådd ' : 'frist ') + Math.round(x.at) + ' mnd etter start (' + delayText(x.delay) + ')';
        html += '<span class="pdot pc' + (col[x.p.id] + 1) + (x.done ? '' : ' open') + '" data-tpid="' + esc(x.p.id) + '" data-x="' + X(x.at) + '" data-y="' + (6 + i * GAP) + '" data-tip="' + esc(tip) + '" title="' + esc(tip) + '"></span>';
      });
      return '<div class="pl-lane"><div class="pl-nm"><i class="ty-' + r.ty + '"></i><span>' + esc(n) + '</span>' + (late ? '<small>' + late + ' forsinket</small>' : '<small class="ok">alle i rute</small>') + '</div><div class="pl-track tall" data-hpx="' + trackH + '">' + html + '</div></div>';
    }).join('');

    return head('Tidslinje for alle prosjekter', 'Milepælene for hvert prosjekt, regnet i måneder etter prosjektstart', tools) +
      '<section class="panel"><div class="tlbar"><h2>Prosjekter <span class="hint">trykk for å skjule eller vise · pek på et navn eller en prikk for å fremheve</span></h2>' + (shown.length < all.length ? '<button type="button" class="btn" data-act="tlall">Vis alle</button>' : '') + '</div><div class="pchips" id="tlChips">' + (chips || '<span class="empty">Ingen aktive prosjekter med startdato.</span>') + '</div></section>' +
      '<section class="panel"><div class="tlbar"><h2>Milepæler <span class="hint">måneder etter prosjektstart</span></h2>' + segBtns(A_ZOOMS, z, 'data-tlaz') + '</div>' +
        '<div class="tablewrap"><div class="pltl" id="tlAll">' +
          '<div class="pl-axis">' + tk.map(function (m) { return '<span data-x="' + X(m) + '">' + mlabel(m) + '</span>'; }).join('') + '</div>' +
          (lanes || '<div class="empty">Ingen milepæler å vise ennå.</div>') +
        '</div></div>' +
        '<div class="legend"><span><i class="plan"></i>Planlagt (vanligst i årsplanen)</span><span><i class="solid"></i>Nådd</span><span><i class="hollow"></i>Ikke nådd ennå (nåværende frist)</span></div>' +
        '<p class="empty">«Forsinket» betyr minst én måned etter prosjektets egen plan. Pek på en prikk eller et navn for å fremheve prosjektet (på mobilen: trykk på en prikk, trykk igjen for å slå av).</p></section>';
  }
  function toggleTlProject(pid) {
    var hide = state.filters.tlHide = state.filters.tlHide || {};
    if (hide[pid]) delete hide[pid]; else hide[pid] = 1;
    if (state.filters.tlFocus === pid) state.filters.tlFocus = null;
    render();
  }
  // Highlight one project: its dots and name stay in full colour, everything else fades.
  // Hover = for as long as the pointer is there; tap on a dot = stays until tapped again.
  function tlFocus(pid) {
    var box = document.getElementById('tlAll'), chips = document.getElementById('tlChips');
    pid = pid || state.filters.tlFocus || null;
    [box, chips].forEach(function (el) {
      if (!el) return;
      el.classList.toggle('focus', !!pid);
      el.querySelectorAll('[data-tpid]').forEach(function (d) { d.classList.toggle('hl', d.dataset.tpid === pid); });
    });
  }
  document.addEventListener('mouseover', function (e) {
    if (state.view !== 'tidslinje') return;
    var t = e.target.closest && e.target.closest('[data-tpid]');
    tlFocus(t ? t.dataset.tpid : null);
  });


  // ---- v46: Page: Automatikk (button on Søkere) ------------------------------------------------
  // One place for what happens by itself: the applicant steps and the Søkere rules (stored here: Innstillinger.sokersteg
  // and the Automatikk tab), and an overview of the activities' and projects' workflows, which stay where they are
  // (each activity's task list, deadlines and checklists; the shared lists per type; Årsplan) with their own editors.
  var AU_SAMLET = { ja: 'Én oppgave for alle', nei: 'Én per søker' }, AU_TO = { leder: 'Prosjektleder', alle: 'Leder + kontaktpersoner' }, AU_DUE = { '': 'Ingen frist', d: 'dager etter', a: 'arbeidsdager etter' };
  function auWhen() {
    var o = []; STEPS.slice(1, -1).forEach(function (st) { o.push(['steg:' + st, 'Flyttet til ' + st]); });
    return o.concat([['opptak', 'Tatt opp i programmet'], ['avslag', 'Avslått'], ['start', 'Prosjektet starter (startdatoen)']]);
  }
  function pageAutomation() {
    var d = state.d, ed = state.auSteps || (state.auSteps = STEPS.map(function (x) { return { old: x, name: x }; }));
    var cnt = function (st) { return d.Søkere.filter(function (s) { return (s.status === 'Aktiv' || !s.status) && stepOf(s) === st; }).length; };
    var steps = '<section class="panel"><h2>Søkere: stegene</h2><div class="au-steps">' + ed.map(function (x, i) {
      var n = x.old ? cnt(x.old) : 0, note = i === ed.length - 1 ? 'tatt opp, venter på startdatoen' : i === ed.length - 2 ? 'har «Ta opp i programmet»' : '';
      return '<div class="au-step"><span class="dm-m">' + (i + 1) + '.</span><input type="text" data-austep="' + i + '" value="' + esc(x.name) + '" aria-label="Steg ' + (i + 1) + '">' +
        '<small class="dm-m">' + (n ? n + ' aktive' : '') + (n && note ? ' · ' : '') + esc(note) + '</small>' +
        '<span class="row"><button type="button" class="btn small ghost" data-au="up|' + i + '"' + (i ? '' : ' disabled') + ' aria-label="Flytt opp">↑</button><button type="button" class="btn small ghost" data-au="down|' + i + '"' + (i < ed.length - 1 ? '' : ' disabled') + ' aria-label="Flytt ned">↓</button>' +
        '<button type="button" class="btn small ghost" data-au="delstep|' + i + '"' + (ed.length > 2 ? '' : ' disabled') + ' aria-label="Slett steget">✕</button></span></div>';
    }).join('') + '</div><div class="row wrap"><button type="button" class="btn small" data-au="addstep|">+ Nytt steg</button><button type="button" class="btn small primary" data-au="savesteps|">Lagre stegene</button>' +
      (state.auDirty ? '<button type="button" class="btn small ghost" data-au="resetsteps|">Angre endringene</button>' : '') + '</div>' +
      '<p class="empty">Det nest siste steget har «Ta opp i programmet». Det siste er søkerne som er tatt opp og blir prosjekter på startdatoen. Søkere i et steg som får nytt navn, flyttes med; søkere i et steg som slettes, flyttes til steget før.</p></section>';
    var mals = d.Maler.slice().sort(function (a, b) { return String(a.navn).localeCompare(String(b.navn)); });
    var sel = function (id, k, opts, cur) { return '<select data-auf="' + esc(id + '|' + k) + '" aria-label="' + esc(k) + '">' + opts.map(function (o) { return option(o[0], cur || '', o[1]); }).join('') + '</select>'; };
    var pairs = function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }); };
    var rules = wfRules(null);
    var ruleRows = rules.map(function (r) {
      var whenOpts = auWhen(); if (!whenOpts.some(function (o) { return o[0] === r.naar; })) whenOpts.push([r.naar, (r.naar || '').replace(/^steg:/, 'Flyttet til ') + ' (steget finnes ikke)']);
      var lab = function (t, html) { return '<label class="f"><span>' + t + '</span>' + html + '</label>'; };
      return '<div class="au-rule' + (r.aktiv === 'nei' ? ' au-off' : '') + '"><div class="au-rh"><label class="check"><input type="checkbox" data-auf="' + esc(r.id) + '|aktiv"' + (r.aktiv !== 'nei' ? ' checked' : '') + '> På</label>' +
          '<button type="button" class="btn small ghost" data-au="delrule|' + esc(r.id) + '" aria-label="Slett regelen">✕</button></div><div class="au-grid">' +
        lab('Når', sel(r.id, 'naar', whenOpts, r.naar)) +
        lab('Oppgave', '<input type="text" data-auf="' + esc(r.id) + '|tittel" value="' + esc(r.tittel || '') + '" placeholder="Tittel på oppgaven">') +
        lab('Hvordan', sel(r.id, 'samlet', pairs(AU_SAMLET), r.samlet === 'nei' ? 'nei' : 'ja')) +
        lab('E-postmal', sel(r.id, 'mal_id', [['', 'Ingen']].concat(mals.map(function (m) { return [m.id, m.navn + (m.spraak ? ' (' + m.spraak.toUpperCase() + ')' : '')]; })), r.mal_id)) +
        lab('Til', sel(r.id, 'mottakere', pairs(AU_TO), r.mottakere || 'leder')) +
        lab('Frist', '<span class="row">' + (r.frist ? '<input type="number" min="0" class="dl-n" data-auf="' + esc(r.id) + '|frist_n" value="' + esc(r.frist_n || '0') + '" aria-label="Antall">' : '') + sel(r.id, 'frist', pairs(AU_DUE), r.frist || '') + '</span>') +
        '</div></div>';
    }).join('');
    var rulesHtml = '<section class="panel"><h2>Søkere: oppgaver som lages av seg selv</h2>' +
      (rules.length ? '<div class="au-rules">' + ruleRows + '</div>' : '<div class="empty">Ingen regler ennå.</div>') +
      '<div class="row wrap"><button type="button" class="btn small" data-au="addrule|">+ Ny regel</button></div>' +
      '<p class="empty">«Én oppgave for alle» samler søkerne i én oppgave med en hake og ✉ per søker; nye søkere legges til så lenge den er åpen. ✉ åpner e-posten med malen fylt ut ({navn}, {prosjekt}, {startdato} …). «Prosjektet starter» kjøres av den daglige kjøringen om morgenen på startdatoen.</p></section>';
    var series = d.Serier.filter(function (x) { return x.status !== 'arkivert'; }).sort(function (a, b) { return (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || String(a.navn).localeCompare(String(b.navn)); });
    var types = series.map(function (x) { return x.type; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    var acts = '<section class="panel"><h2>Aktiviteter</h2><div class="tablewrap"><table class="t"><thead><tr><th>Aktivitet</th><th>Type</th><th>Oppgaver</th><th>Frister</th><th>Sjekklister</th></tr></thead><tbody>' + series.map(function (x) {
      return '<tr class="click" data-go="serie/' + esc(x.id) + '"><td class="strong">' + esc(x.navn) + '</td><td>' + esc(TYPE_NAMES[x.type] || x.type || '') + '</td><td>' + parseTaskList(x.oppgavemal).filter(function (y) { return !y.g; }).length + '</td><td>' + deadlineList(x).length + '</td><td>' + slTemplates(x).length + '</td></tr>';
    }).join('') + '</tbody></table></div><div class="row wrap">' + types.map(function (ty) { return '<button type="button" class="btn small ghost" data-typelist="' + esc(ty) + '">Felles oppgaver: ' + esc(TYPE_NAMES[ty] || ty) + ' (' + parseTaskList(typeListText(ty)).filter(function (y) { return !y.g; }).length + ')</button>'; }).join('') + '</div>' +
      '<p class="empty">Hver aktivitet har sin egen oppgaveliste, frister og sjekklister (åpne aktiviteten for å endre dem). «Felles oppgaver» gjelder alle aktiviteter av typen. Nye år får dem; eksisterende år med «Oppdater fra listen».</p></section>';
    var proj = '<section class="panel"><h2>Prosjekter</h2><div class="row wrap"><a class="btn small" href="#progress">Årsplan (oppgavene for hver fase)</a><a class="btn small ghost" href="#arbeidsflyt">Arbeidsflyt (rekkefølgen oppgaver låses opp i)</a></div></section>';
    return head('Automatikk', 'Stegene for søkerne og hva som skjer av seg selv') + steps + rulesHtml + acts + proj;
  }
  function auClick(el) {
    var a = el.dataset.au.split('|'), ed = state.auSteps || [], i = Number(a[1]);
    if (a[0] === 'up' && i > 0) { var x = ed.splice(i, 1)[0]; ed.splice(i - 1, 0, x); state.auDirty = 1; }
    else if (a[0] === 'down' && i < ed.length - 1) { var y = ed.splice(i, 1)[0]; ed.splice(i + 1, 0, y); state.auDirty = 1; }
    else if (a[0] === 'delstep' && ed.length > 2) { ed.splice(i, 1); state.auDirty = 1; }
    else if (a[0] === 'addstep') { ed.splice(Math.max(0, ed.length - 1), 0, { old: '', name: 'Nytt steg' }); state.auDirty = 1; }
    else if (a[0] === 'resetsteps') { state.auSteps = null; state.auDirty = 0; }
    else if (a[0] === 'savesteps') { auSaveSteps(); return; }
    else if (a[0] === 'addrule') { save('Automatikk', [{ id: wfNewId(), omraade: 'sokere', naar: 'avslag', aktiv: 'ja', tittel: '', samlet: 'ja', mal_id: '', mottakere: 'leder', frist: '', frist_n: '', rekkefolge: String((wfRules(null).length + 1) * 10) }]).then(function () { state.keepScroll = true; render(); }); return; }
    else if (a[0] === 'delrule') { var rr = byId('Automatikk', a[1]); if (rr && window.confirm('Slette regelen «' + (rr.tittel || 'uten tittel') + '»? Oppgaver den allerede har laget, blir stående.')) save('Automatikk', [], [a[1]]).then(function () { state.keepScroll = true; render(); }); return; }
    state.keepScroll = true; render();
  }
  document.addEventListener('input', function (e) { var el = e.target; if (el && el.dataset && el.dataset.austep !== undefined && state.auSteps) { state.auSteps[Number(el.dataset.austep)].name = el.value; state.auDirty = 1; } });
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.dataset || !el.dataset.auf) return;
    var a = el.dataset.auf.split('|'), row = { id: a[0] };
    row[a[1]] = el.type === 'checkbox' ? (el.checked ? 'ja' : 'nei') : el.value.trim();
    if (a[1] === 'frist' && row.frist && !(byId('Automatikk', a[0]) || {}).frist_n) row.frist_n = '2';
    save('Automatikk', [row]).then(function () { toast('Lagret'); state.keepScroll = true; render(); });
  });
  // Saving the steps: the new list in Innstillinger, applicants in a renamed step follow it, applicants in a deleted
  // step go to the step before (or the first), and rules for a renamed step follow it.
  function auSaveSteps() {
    var ed = state.auSteps || [], names = ed.map(function (x) { return String(x.name || '').trim(); });
    if (names.some(function (n) { return !n; })) { toast('Alle stegene må ha et navn'); return; }
    if (names.some(function (n, i) { return names.indexOf(n) !== i; })) { toast('To steg har samme navn'); return; }
    var map = {}; ed.forEach(function (x) { if (x.old) map[x.old] = String(x.name).trim(); });
    var moves = [], moved = 0;
    state.d.Søkere.forEach(function (s) {
      var cur = stepOf(s), to = map[cur];
      if (to === undefined && STEPS.indexOf(cur) >= 0) {
        for (var j = STEPS.indexOf(cur) - 1; j >= 0 && to === undefined; j--) to = map[STEPS[j]];
        if (to === undefined) to = names[0];
        if (s.status === 'Aktiv' || !s.status) moved++;
      }
      if (to !== undefined && to !== cur) moves.push({ id: s.id, steg: to });
    });
    if (moved && !window.confirm(moved + ' aktive søkere står i steg som slettes, og flyttes til steget før. Fortsette?')) return;
    var rules = (state.d.Automatikk || []).filter(function (r) { var m = /^steg:(.+)$/.exec(r.naar || ''); return m && map[m[1]] !== undefined && map[m[1]] !== m[1]; })
      .map(function (r) { return { id: r.id, naar: 'steg:' + map[r.naar.slice(5)] }; });
    api('api_saveSettings', { sokersteg: JSON.stringify(names) }).then(function (st) { if (st) state.d.Innstillinger = st; })
      .then(function () { return moves.length ? save('Søkere', moves) : null; })
      .then(function () { return rules.length ? save('Automatikk', rules) : null; })
      .then(function () { state.auSteps = null; state.auDirty = 0; toast('Stegene er lagret' + (moves.length ? ', ' + moves.length + ' søkere flyttet med' : '')); render(); }).catch(fail);
  }

  // ---- Page: Arbeidsflyt (Mer → Arbeidsflyt) -------------------------------------------
  // A workflow is the tasks with the same "Gjelder" in one place: a phase of the Progress
  // template ("Mal"), one project, or this year's general tasks. Columns are steps:
  // a task sits one step after the last task it waits for. Arrows show "låses opp av".
  //   key format: p|fase|gjelder (template), o|projectId|gjelder (project), g|year|gjelder (general)
  function wfGroups() {
    var d = state.d, year = today().slice(0, 4), out = [], seen = {};
    var add = function (key, label, group) { if (!seen[key]) { seen[key] = 1; out.push({ key: key, label: label, group: group }); } };
    d.Progress.filter(function (s) { return s.spor; }).sort(function (a, b) { return PHASES.indexOf(a.fase) - PHASES.indexOf(b.fase) || (a.spor < b.spor ? -1 : 1); })
      .forEach(function (s) { add('p|' + s.fase + '|' + s.spor, 'Mal: ' + s.spor + ' (' + s.fase + ')', 'Maler i årsplanen'); });
    d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; }).forEach(function (p) {
      d.Oppgaver.filter(function (t) { return t.prosjekt_id === p.id && t.spor && t.type !== 'notater'; })
        .forEach(function (t) { add('o|' + p.id + '|' + t.spor, p.kortnavn + ': ' + t.spor, 'Prosjekter'); });
    });
    d.Oppgaver.filter(function (t) { return !t.prosjekt_id && !t.runde_id && t.aar === year && t.spor && t.type !== 'notater'; })
      .forEach(function (t) { add('g|' + year + '|' + t.spor, 'Generelt ' + year + ': ' + t.spor, 'Generelle oppgaver'); });
    // v12: one flow per current activity year. v18: also years with no tasks yet, so "Åpne i Arbeidsflyt" on a new
    // year opens that year (before, the page fell back to the first flow in the list, e.g. "Mal: Workshop (Felles)").
    d.Runder.filter(function (r) { return r.arkivert !== 'ja' || r.id === wfParse(state.filters.wfKey || 'x||').where; })
      .forEach(function (r) { add('r|' + r.id + '|', seriesName(r.serie_id) + ' ' + r.aar, 'Aktiviteter'); });
    return out;
  }
  function wfParse(key) { var i = key.indexOf('|'), j = key.indexOf('|', i + 1); return { kind: key.slice(0, i), where: key.slice(i + 1, j), spor: key.slice(j + 1) }; }
  function wfItems(key) {
    var k = wfParse(key), d = state.d;
    if (k.kind === 'p') return d.Progress.filter(function (s) { return s.fase === k.where && s.spor === k.spor; })
      .sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); })
      .map(function (s) { return { id: s.id, row: s, name: s.tittel, after: ids(s.laases_opp_av) }; });
    return d.Oppgaver.filter(function (t) {
      if (t.type === 'notater') return false;
      if (k.kind === 'r') return t.runde_id === k.where;
      if (t.spor !== k.spor) return false;
      return k.kind === 'o' ? t.prosjekt_id === k.where : (!t.prosjekt_id && !t.runde_id && t.aar === k.where);
    }).sort(function (a, b) { return (a.opprettet || '') < (b.opprettet || '') ? -1 : 1; })
      .map(function (t) { return { id: t.id, row: t, name: t.tittel, after: ids(t.laases_opp_av) }; });
  }
  function wfLevels(items) {
    var byKey = {}, lv = {};
    items.forEach(function (it) { byKey[it.id] = it; });
    var level = function (it, depth) {
      if (lv[it.id] != null) return lv[it.id];
      if (depth > 50) return 0;   // safety against loops
      var pre = it.after.filter(function (id) { return byKey[id]; });
      lv[it.id] = pre.length ? 1 + Math.max.apply(null, pre.map(function (id) { return level(byKey[id], depth + 1); })) : 0;
      return lv[it.id];
    };
    items.forEach(function (it) { level(it, 0); });
    return lv;
  }
  // v17: split into chains: tasks linked by "låses opp av" (either way) belong together. items need {id, after}.
  // Returns [{items, single}] with the longest chains first and the unlinked tasks last (single = true).
  function wfLanes(items) {
    var byId2 = {}, link = {}, seen = {}, lanes = [], singles = [];
    items.forEach(function (it) { byId2[it.id] = it; link[it.id] = []; });
    items.forEach(function (it) { it.after.forEach(function (a) { if (byId2[a] && a !== it.id) { link[it.id].push(a); link[a].push(it.id); } }); });
    items.forEach(function (it) {
      if (seen[it.id]) return;
      var comp = [], stack = [it.id];
      while (stack.length) { var x = stack.pop(); if (seen[x]) continue; seen[x] = 1; comp.push(byId2[x]); link[x].forEach(function (y) { if (!seen[y]) stack.push(y); }); }
      if (comp.length === 1) singles.push(comp[0]); else lanes.push(comp.sort(function (a, b) { return items.indexOf(a) - items.indexOf(b); }));
    });
    lanes.sort(function (a, b) { return b.length - a.length; });
    var out = lanes.map(function (l) { return { items: l, single: false }; });
    if (singles.length) out.push({ items: singles, single: true });
    return out;
  }
  // v17: delete a card in the workflow. Tasks that waited for it no longer do.
  function wfDelete(id) {
    var k = wfParse(state.filters.wfKey), tab = k.kind === 'p' ? 'Progress' : 'Oppgaver', row = byId(tab, id);
    if (!row || !window.confirm('Slette «' + row.tittel + '»?')) return;
    var waiting = state.d[tab].filter(function (x) { return ids(x.laases_opp_av).indexOf(id) >= 0; })
      .map(function (x) { return { id: x.id, laases_opp_av: ids(x.laases_opp_av).filter(function (y) { return y !== id; }).concat(ids(row.laases_opp_av)).filter(function (y, i, a) { return a.indexOf(y) === i; }).join(',') }; });
    state.filters.wfSel = (state.filters.wfSel || []).filter(function (x) { return x !== id; });
    (waiting.length ? save(tab, waiting) : Promise.resolve()).then(function () { return save(tab, [], [id]); }).then(function () { toast('Slettet'); load(true); });
  }
  function wfCardInfo(kind, row) {
    if (kind === 'p') {
      var when = row.timing === 'etter' ? (row.frist_dager || 7) + ' dager etter' : row.timing === 'maaned' ? 'slutten av ' + monthName(row.maaned) : row.timing === 'dato' ? 'fast ' + row.dato : 'ingen frist';
      return '<span class="chip c-info">Mal</span> · ' + esc(when);
    }
    if (!openTask(row)) return '<span class="chip c-done">Ferdig</span> · ' + esc(fmtDate(row.ferdig_dato));
    if (isLocked(row)) return '<span class="chip c-na">Låst</span> · ' + (row.frist_dager ? '+' + esc(row.frist_dager) + ' dager' : row.frist ? 'frist ' + esc(fmtDate(row.frist)) : 'ingen frist');
    return '<span class="chip c-prog">Åpen</span> · ' + (row.frist ? 'frist ' + esc(fmtDate(row.frist)) : 'ingen frist');
  }
  function pageWorkflow() {
    var groups = wfGroups(), f = state.filters;
    if (!f.wfKey || !groups.some(function (g) { return g.key === f.wfKey; })) {
      var withLinks = groups.filter(function (g) { return wfItems(g.key).some(function (it) { return it.after.length; }); })[0];
      f.wfKey = withLinks ? withLinks.key : (groups[0] ? groups[0].key : '');
      f.wfSel = [];
    }
    var sel = f.wfSel = (f.wfSel || []);
    var opts = '', lastGroup = '';
    groups.forEach(function (g) {
      if (g.group !== lastGroup) { opts += (lastGroup ? '</optgroup>' : '') + '<optgroup label="' + esc(g.group) + '">'; lastGroup = g.group; }
      opts += option(g.key, f.wfKey, g.label);
    });
    if (lastGroup) opts += '</optgroup>';
    var kindName = { p: 'Mal i årsplanen', o: 'Prosjekt', g: 'Generelle oppgaver', r: 'Aktivitet' }[wfParse(f.wfKey || 'x||').kind] || '';
    var tools = (kindName ? '<span class="chip c-info">' + esc(kindName) + '</span>' : '') + '<select id="fWf" aria-label="Arbeidsflyt">' + opts + '<option value="__new">Ny arbeidsflyt …</option></select>' +
      (f.wfKey ? '<button class="btn" data-wf-add="start">+ Ny oppgave i flyten</button>' : '');
    if (!f.wfKey) return head('Arbeidsflyt', 'Rekkefølgen oppgaver låses opp i', tools) + '<div class="panel empty">Ingen oppgaver med «Milepæl» ennå. Velg «Ny arbeidsflyt …».</div>';

    var k = wfParse(f.wfKey), items = wfItems(f.wfKey), lv = wfLevels(items);
    // v17: each separate chain of tasks gets its own row (lane); tasks that wait for nothing and open nothing share one row.
    var card = function (it) {
          var st = k.kind === 'p' ? 'tpl' : !openTask(it.row) ? 'done' : isLocked(it.row) ? 'locked' : 'open';
        var inGroup = it.after.filter(function (id) { return items.some(function (x) { return x.id === id; }); });
        return '<div class="wfcard ' + st + (inGroup.length > 1 ? ' join' : '') + (sel.indexOf(it.id) >= 0 ? ' sel' : '') + '" data-wf="' + esc(it.id) + '" data-after="' + esc(inGroup.join(',')) + '" tabindex="0">' +
          (inGroup.length > 1 ? '<span class="jointag">' + (inGroup.length === 2 ? 'begge' : 'alle') + ' må være ferdige</span>' : '') +
          '<b>' + esc(it.name) + '</b><small>' + wfCardInfo(k.kind, it.row) + '</small>' +
          '<div class="acts"><button class="btn small" data-wf-add="next" data-id="' + esc(it.id) + '">+ Neste</button><button class="btn small" data-wf-add="branch" data-id="' + esc(it.id) + '">+ Gren</button><button class="btn small ghost" data-wf-edit="' + esc(it.id) + '">Rediger</button><button class="btn small ghost" data-wf-del="' + esc(it.id) + '" aria-label="Slett ' + esc(it.name) + '">✕</button></div></div>';
    };
    var canvas = wfLanes(items).map(function (lane) {
      if (lane.single) return '<div class="wflane"><h3>Enkeltoppgaver</h3><div class="wfsingles">' + lane.items.map(card).join('') + '</div></div>';
      var cols = [];
      lane.items.forEach(function (it) { (cols[lv[it.id]] = cols[lv[it.id]] || []).push(it); });
      return '<div class="wflane"><h3>' + esc(lane.items[0].name) + ' →</h3><div class="wfrow">' + cols.filter(Boolean).map(function (c) { return '<div class="wfcol">' + c.map(card).join('') + '</div>'; }).join('') + '</div></div>';
    }).join('');
    var selbar = sel.length ?
      '<span>' + sel.length + ' valgt.</span><button class="btn small primary" data-wf-add="join"' + (sel.length < 2 ? ' disabled' : '') + '>+ Ny oppgave etter alle valgte</button><button class="btn small" data-wf-clear="1">Fjern valg</button>' :
      '<span><b>+ Neste</b> lager en oppgave som låses opp av denne. <b>+ Gren</b> lager en til ved siden av (samme forrige steg). Trykk på to eller flere kort og velg <b>«Ny oppgave etter alle valgte»</b> for en som krever at alle er ferdige.</span>';
    var where = k.kind === 'p' ? 'Malen i årsplanen: nye prosjekter i «' + esc(k.where) + '» får denne flyten. Prosjekter som allerede har oppgavene, endres ikke.' :
      k.kind === 'o' ? 'Bare dette prosjektet. Låste oppgaver vises bare på prosjektsiden til de låses opp.' : 'De generelle oppgavene for ' + esc(k.where) + '.';
    return head('Arbeidsflyt', 'Rekkefølgen oppgaver låses opp i · ' + where, tools) +
      '<section class="panel"><div class="selbar">' + selbar + '</div><div class="wfwrap"><div class="wfcanvas" id="wfCanvas">' + (canvas || '<div class="empty">Ingen oppgaver i flyten ennå.</div>') + '<svg class="wfarrows" id="wfArrows" aria-hidden="true"></svg></div></div></section>';
  }
  // Arrows from each card to the cards it unlocks (drawn after the page is on screen).
  function drawArrows() {
    var cv = $('wfCanvas'), svg = $('wfArrows');
    if (!cv || !svg) return;
    var box = cv.getBoundingClientRect(), paths = '';
    svg.setAttribute('width', cv.scrollWidth); svg.setAttribute('height', cv.scrollHeight);
    svg.setAttribute('viewBox', '0 0 ' + cv.scrollWidth + ' ' + cv.scrollHeight);
    [].forEach.call(cv.querySelectorAll('.wfcard[data-after]'), function (to) {
      ids(to.dataset.after).forEach(function (id) {
        var fr = cv.querySelector('.wfcard[data-wf="' + id + '"]');
        if (!fr) return;
        var a = fr.getBoundingClientRect(), b = to.getBoundingClientRect();
        var x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top, x2 = b.left - box.left - 4, y2 = b.top + b.height / 2 - box.top, mx = (x1 + x2) / 2;
        paths += '<path d="M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2 + '"/><path d="M' + (x2 - 6) + ' ' + (y2 - 5) + ' L' + x2 + ' ' + y2 + ' L' + (x2 - 6) + ' ' + (y2 + 5) + '"/>';
      });
    });
    svg.innerHTML = paths;
  }
  window.addEventListener('resize', function () { if (state.view === 'arbeidsflyt') drawArrows(); });

  // Adds a step to the workflow: "next" (after one card), "branch" (beside it), "join" (after all selected), "start".
  function wfAdd(mode, srcId) {
    var f = state.filters, k = wfParse(f.wfKey), items = wfItems(f.wfKey);
    var src = items.find(function (it) { return it.id === srcId; });
    var after = mode === 'next' ? [srcId] : mode === 'branch' ? src.after.slice() : mode === 'join' ? f.wfSel.slice() : [];
    var names = after.map(function (id) { var it = items.find(function (x) { return x.id === id; }); return it ? '«' + esc(it.name) + '»' : ''; }).filter(Boolean);
    var isTpl = k.kind === 'p';
    if (!isTpl) {
      // v17: the full task form (all the normal options); "Låses opp av" is filled in, no deadline unless you add one.
      var base0 = src ? src.row : (items[0] ? items[0].row : {}), p0 = k.kind === 'o' ? byId('Prosjekter', k.where) : null, rn0 = k.kind === 'r' ? byId('Runder', k.where) : null;
      f.wfSel = [];
      editTask(null, { tittel: '', prosjekt_id: p0 ? p0.id : '', runde_id: rn0 ? rn0.id : '', fase: base0.fase || (p0 ? p0.fase : 'Felles'), spor: rn0 ? (base0.spor || '') : k.spor,
        aar: rn0 ? rn0.aar : p0 ? today().slice(0, 4) : k.where, type: 'oppgave', status: 'Ikke startet', liste: '', delmaal: base0.delmaal || '', laases_opp_av: after.join(',') });
      return;
    }
    openDrawer('<h2>Ny oppgave i flyten</h2><p class="empty">' + (names.length ? 'Låses opp når ' + names.join(' og ') + (names.length > 1 ? ' er ferdige.' : ' er ferdig.') : 'Første oppgave (venter ikke på noe).') + '</p>' +
      field('Tittel', 'tittel', '') +
      (after.length ? field('Frist: dager etter at den låses opp (tomt = ingen frist)', 'dager', '', 'number') : '') +
      (isTpl ? '<p class="empty">Milepæl «' + esc(msNameFor(k.spor)) + '» i ' + esc(k.where) + '. Nye prosjekter i fasen får oppgaven.</p>' : '') + actions(),
      function (form) {
        var title = val(form, 'tittel'); if (!title) { toast('Skriv en tittel'); return; }
        var base = src ? src.row : (items[0] ? items[0].row : {});
        var days = after.length ? (val(form, 'dager') || '') : '';
        if (isTpl) {
          var maxR = Math.max.apply(null, [0].concat(state.d.Progress.map(function (s) { return Number(s.rekkefolge) || 0; })));
          var copyTiming = !after.length && src;
          save('Progress', [{ tittel: title, fase: k.where, spor: k.spor, type: base.type || 'prosjekt', aktiv: 'ja', flyttes_ved_forsinkelse: 'ja', notater_etter: 'nei',
            timing: after.length ? 'etter' : copyTiming ? src.row.timing : 'ingen', maaned: copyTiming ? src.row.maaned : '', dato: copyTiming ? src.row.dato : '',
            frist_dager: days, laases_opp_av: after.join(','), rekkefolge: String(maxR + 10) }])
            .then(function () { f.wfSel = []; closeDrawer(); toast('Lagt til i malen'); render(); });
          return;
        }
        var p = k.kind === 'o' ? byId('Prosjekter', k.where) : null, due = after.length ? '' : (val(form, 'frist') || '');
        var rn = k.kind === 'r' ? byId('Runder', k.where) : null;
        save('Oppgaver', [{ tittel: title, prosjekt_id: p ? p.id : '', runde_id: rn ? rn.id : '', fase: base.fase || (p ? p.fase : 'Felles'), spor: rn ? (base.spor || '') : k.spor, aar: rn ? rn.aar : p ? today().slice(0, 4) : k.where,
          type: 'oppgave', status: 'Ikke startet', liste: '', frist: due, opprinnelig_frist: due, frist_dager: days, laases_opp_av: after.join(',') }])
          .then(function () { f.wfSel = []; closeDrawer(); toast('Lagt til'); return load(true); });
      });
  }
  // "Ny arbeidsflyt …": a first task with a new "Gjelder" name, in a template phase, a project or this year's general tasks.
  function wfNew() {
    var year = today().slice(0, 4), projects = state.d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    openDrawer('<h2>Ny arbeidsflyt</h2>' +
      field('Hvor', 'hvor', '', 'select', '<optgroup label="Mal i årsplanen">' + ['Søknad', '1. år', '2. år', 'Avslutning', 'Felles'].map(function (ph) { return option('p|' + ph, '', 'Mal: ' + ph + ' (per prosjekt)'); }).join('') + '</optgroup>' +
        '<optgroup label="Ett prosjekt">' + projects.map(function (p) { return option('o|' + p.id, '', p.kortnavn); }).join('') + '</optgroup>' + option('g|' + year, '', 'Generelle oppgaver ' + year)) +
      field('Navn på flyten (Milepæl)', 'spor', '') + field('Første oppgave', 'tittel', '') + actions(),
      function (form) {
        var hvor = val(form, 'hvor'), spor = val(form, 'spor'), title = val(form, 'tittel');
        if (!spor || !title) { toast('Fyll ut navn og første oppgave'); return; }
        var kind = hvor.slice(0, 1), where = hvor.slice(2);
        state.filters.wfKey = kind + '|' + where + '|' + spor; state.filters.wfSel = [];
        if (kind === 'p') {
          var maxR = Math.max.apply(null, [0].concat(state.d.Progress.map(function (s) { return Number(s.rekkefolge) || 0; })));
          save('Progress', [{ tittel: title, fase: where, spor: spor, type: 'prosjekt', timing: 'ingen', aktiv: 'ja', flyttes_ved_forsinkelse: 'ja', notater_etter: 'nei', rekkefolge: String(maxR + 10) }])
            .then(function () { closeDrawer(); render(); });
          return;
        }
        var p = kind === 'o' ? byId('Prosjekter', where) : null;
        save('Oppgaver', [{ tittel: title, prosjekt_id: p ? p.id : '', fase: p ? p.fase : 'Felles', spor: spor, aar: p ? year : where, type: 'oppgave', status: 'Ikke startet', liste: '' }])
          .then(function () { closeDrawer(); render(); });
      });
  }
  function wfToggle(id) {
    var sel = state.filters.wfSel = state.filters.wfSel || [], i = sel.indexOf(id);
    if (i >= 0) sel.splice(i, 1); else sel.push(id);
    state.keepScroll = true; render();
  }


  // ---- Page: Statistikk (Mer → Statistikk) ----------------------------------------------
  // Charts only. Tap or click a bar to see the exact numbers under the chart.
  // Bars are plain HTML (heights set by applyPos), so text stays readable on a phone.
  // Series colours: the six slots .pc1–.pc6 (checked for colour-blind safety in light and dark).

  // Vertical bars, one group per category. series = [{name, vals: [...]}].
  // fmt formats a value; info(i) can give a longer text for the info line.
  function vbars(id, cats, series, opts) {
    opts = opts || {};
    var fmtV = opts.fmt || function (v) { return fmtNum(v, 1); };
    var max = Math.max.apply(null, [opts.max || 0].concat(series.map(function (s) { return Math.max.apply(null, s.vals.concat([0])); })));
    if (!max) return '<div class="empty">Ingen data ennå.</div>';
    var nice = opts.max || niceMax(max), ticks = [0, nice / 2, nice];
    var info = function (i) { return opts.info ? opts.info(i) : cats[i] + ': ' + series.map(function (s) { return (series.length > 1 ? s.name + ' ' : '') + fmtV(s.vals[i]); }).join(' · '); };
    return '<div class="chart">' +
      (series.length > 1 ? '<div class="ch-legend">' + series.map(function (s, k) { return '<span><i class="pc' + (k + 1) + '"></i>' + esc(s.name) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="ch-plot">' + ticks.map(function (t) { return '<span class="ch-grid" data-h="' + pct(t / nice * 100) + '"><em>' + esc(fmtV(t)) + '</em></span>'; }).join('') +
      '<div class="ch-cols">' + cats.map(function (c, i) {
        return '<button type="button" class="ch-col" data-chart="' + id + '" data-info="' + esc(info(i)) + '"><span class="ch-bars">' +
          series.map(function (s, k) { return '<i class="pc' + (k + 1) + '" data-h="' + pct(s.vals[i] / nice * 100) + '" data-num="' + esc((series.length > 1 ? s.name + ': ' : '') + fmtV(s.vals[i])) + '"></i>'; }).join('') +
          '</span><span class="ch-lab">' + esc(c) + '</span></button>';
      }).join('') + '</div></div>' +
      '<div class="ch-info" id="ci-' + id + '"></div></div>';
  }
  // Horizontal bars for a ranked list: rows = [[label, value], ...].
  function hbars(id, rows, opts) {
    opts = opts || {};
    if (!rows.length) return '<div class="empty">' + (opts.empty || 'Ingen data ennå.') + '</div>';
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; })) || 1;
    return '<div class="chart">' + rows.map(function (r) {
      return '<button type="button" class="hb" data-chart="' + id + '" data-info="' + esc(r[0] + ': ' + (opts.fmt ? opts.fmt(r[1]) : r[1]) + (opts.extra ? opts.extra(r) : '')) + '"><span class="hb-l">' + esc(r[0]) + '</span><span class="hb-t"><i class="pc1" data-w="' + pct(r[1] / max * 100) + '" data-x="0" data-num="' + esc(opts.fmt ? opts.fmt(r[1]) : r[1]) + '"></i></span></button>';
    }).join('') + '<div class="ch-info" id="ci-' + id + '"></div></div>';
  }
  function niceMax(v) { var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

  // When was a project in which phase? From the phase changes in Historikk (Fasehistorikk).
  function phaseSpans(p) {
    var ev = (state.d.Fasehistorikk || []).filter(function (h) { return h.id === p.id; }).sort(function (a, b) { return a.tid < b.tid ? -1 : 1; });
    var spans = [], cur = ev.length ? ev[0].fra : p.fase, from = p.startdato || (p.opprettet || '').slice(0, 10) || today();
    ev.forEach(function (h) { var at = h.tid.slice(0, 10); if (cur) spans.push([cur, from, at]); cur = h.til; from = at; });
    if (cur) spans.push([cur, from, '9999-12-31']);
    return spans;
  }
  function inPhaseDuring(p, ph, y) {
    var a = y + '-01-01', b = y + '-12-31';
    return phaseSpans(p).some(function (s) { return s[0] === ph && s[1] <= b && s[2] >= a && s[1] <= today(); });
  }

  function pageStats() {
    var d = state.d, cy = Number(today().slice(0, 4)), f = state.filters;
    var all = [];
    d.Søkere.forEach(function (s) { all.push(Number(s.soknadsaar)); });
    d.Prosjekter.forEach(function (p) { all.push(Number((p.startdato || '').slice(0, 4))); });
    all = all.filter(function (y) { return y > 2000 && y <= cy; });
    var first = Math.max(Math.min.apply(null, all.concat([cy])), cy - 5), years = [];
    for (var y = first; y <= cy; y++) years.push(y);
    var Y = Number(f.stYear || cy), labels = years.map(String);
    var yearSel = '<select id="fStYear" aria-label="År">' + years.slice().reverse().map(function (y) { return option(String(y), String(Y)); }).join('') + '</select>';

    // 1. Applicants, by faculty and by how far they got.
    var appsIn = function (y) { return d.Søkere.filter(function (s) { return Number(s.soknadsaar) === y; }); };
    var apps = appsIn(Y);
    var byFac = FACULTIES.map(function (fk) { return [fk, apps.filter(function (s) { return s.fakultet === fk; }).length]; }).filter(function (r) { return r[1]; }).sort(function (a, b) { return b[1] - a[1]; });
    var noFac = apps.filter(function (s) { return !s.fakultet; }).length; if (noFac) byFac.push(['Ikke oppgitt', noFac]);
    var funnel = STEPS.map(function (st, i) { return [st, apps.filter(function (s) { return s.status === 'Opptatt' || STEPS.indexOf(stepOf(s)) >= i; }).length]; });

    // 2. Admitted and admission rate.
    var admitted = years.map(function (y) { return Math.max(appsIn(y).filter(function (s) { return s.status === 'Opptatt'; }).length, d.Prosjekter.filter(function (p) { return p.kull === String(y + 1); }).length); });   // v23: kull = the year a project starts, the year after it applied
    var nApps = years.map(function (y) { return appsIn(y).length; });
    var rate = years.map(function (y, i) { return nApps[i] ? Math.round(admitted[i] / nApps[i] * 100) : 0; });

    // 3. Active projects per phase (in that phase at any time during the year).
    var phaseSeries = ACTIVE.map(function (ph) { return { name: ph, vals: years.map(function (y) { return d.Prosjekter.filter(function (p) { return inPhaseDuring(p, ph, y); }).length; }) }; });

    // 4. Delays: count, average months, reasons.
    var delaysIn = function (y) { return d.Forsinkelser.filter(function (x) { return Number((x.dato || '').slice(0, 4)) === y; }); };
    var dCount = years.map(function (y) { return delaysIn(y).length; });
    var dAvg = years.map(function (y) { var l = delaysIn(y); return l.length ? Math.round(l.reduce(function (n, x) { return n + num(x.maaneder); }, 0) / l.length * 10) / 10 : 0; });
    var reasons = {}; delaysIn(Y).forEach(function (x) { var k = String(x.aarsak || '').trim() || 'Ingen årsak oppgitt'; var key = k.toLowerCase(); reasons[key] = reasons[key] || [k, 0]; reasons[key][1]++; });
    var reasonRows = Object.keys(reasons).map(function (k) { return reasons[k]; }).sort(function (a, b) { return b[1] - a[1]; });

    // 5. Milestones on time: done in the planned month or earlier. Counted in the year of the plan,
    //    once the plan date has passed or the milestone is done.
    var onTime = {}, counted = {};
    d.Prosjekter.forEach(function (p) {
      milestones(p, false).forEach(function (m) {
        var y = Number(m.plan.slice(0, 4));
        if (!m.done && m.plan >= today()) return;
        counted[y] = (counted[y] || 0) + 1;
        if (m.done && m.now.slice(0, 7) <= m.plan.slice(0, 7)) onTime[y] = (onTime[y] || 0) + 1;
      });
    });
    var onTimePct = years.map(function (y) { return counted[y] ? Math.round((onTime[y] || 0) / counted[y] * 100) : 0; });

    // 6. Workshops held and attendance; 7. mentor meetings held vs required.
    var runsOf = function (type, y) { return d.Runder.filter(function (r) { var s = byId('Serier', r.serie_id); return s && s.type === type && Number(r.aar) === y && runHeld(r); }); };
    var attended = function (runs) { return d.Deltakelse.filter(function (a) { return a.status === 'Deltatt' && runs.some(function (r) { return r.id === a.runde_id; }); }).length; };
    var wsHeld = years.map(function (y) { return runsOf('workshop', y).length; });
    var wsAtt = years.map(function (y) { return attended(runsOf('workshop', y)); });
    var need = Number(d.Innstillinger.mentormoter_kreves || 1);
    var mmHeld = years.map(function (y) { return attended(runsOf('mentormote', y)); });
    var mmNeed = years.map(function (y) { return d.Prosjekter.filter(function (p) { return inPhaseDuring(p, '2. år', y); }).length * need; });

    // 8. Tasks done per month, this year and the year before.
    var doneIn = function (y) { return MONTHS.map(function (m, i) { var pre = y + '-' + String(i + 1).padStart(2, '0'); return d.Oppgaver.filter(function (t) { return t.status === 'Ferdig' && (t.ferdig_dato || '').slice(0, 7) === pre; }).length; }); };

    var yi = years.indexOf(Y);
    var card = function (title, hint, body, wide) { return '<section class="panel' + (wide ? ' wide' : '') + '"><h2>' + title + (hint ? ' <span class="hint">' + hint + '</span>' : '') + '</h2>' + body + '</section>'; };
    var pctF = function (v) { return v + ' %'; };
    return head('Statistikk', 'Tall per år og år for år', yearSel) +
      '<div class="kpis">' + kpi('Søkere ' + Y, apps.length) + kpi('Tatt opp ' + Y, yi >= 0 ? admitted[yi] + (nApps[yi] ? ' (' + rate[yi] + ' %)' : '') : 0) +
        kpi('Forsinkelser ' + Y, yi >= 0 ? dCount[yi] : 0) + kpi('Milepæler i rute ' + Y, yi >= 0 && counted[Y] ? onTimePct[yi] + ' %' : '–') + '</div>' +
      facultyTable() +
      '<div class="stgrid st-two">' + card('Søkere per år', '', vbars('apps', labels, [{ name: 'Søkere', vals: nApps }])) + facultyChart(years) + '</div>' +
      '<div class="stgrid">' +
        card('Tatt opp per år', '', vbars('adm', labels, [{ name: 'Tatt opp', vals: admitted }], { info: function (i) { return labels[i] + ': ' + admitted[i] + ' tatt opp av ' + nApps[i] + ' søkere'; } })) +
        card('Opptaksrate', 'andel av søkerne som ble tatt opp', vbars('rate', labels, [{ name: 'Opptaksrate', vals: rate }], { max: 100, fmt: pctF, info: function (i) { return labels[i] + ': ' + rate[i] + ' % (' + admitted[i] + ' av ' + nApps[i] + ')'; } })) +
        card('Aktive prosjekter per fase', 'i fasen en gang i løpet av året', vbars('phase', labels, phaseSeries)) +
        card('Forsinkelser per år', 'antall utsettelser', vbars('dcount', labels, [{ name: 'Forsinkelser', vals: dCount }])) +
        card('Gjennomsnittlig forsinkelse', 'måneder per utsettelse', vbars('davg', labels, [{ name: 'Måneder', vals: dAvg }], { fmt: function (v) { return v + ' mnd'; } })) +
        card('Årsaker til forsinkelse ' + Y, '', hbars('reasons', reasonRows, { empty: 'Ingen forsinkelser i ' + Y + '.' })) +
        card('Milepæler i rute', 'ferdig innen planlagt måned', vbars('ontime', labels, [{ name: 'I rute', vals: onTimePct }], { max: 100, fmt: pctF, info: function (i) { var y = years[i]; return labels[i] + ': ' + onTimePct[i] + ' % (' + (onTime[y] || 0) + ' av ' + (counted[y] || 0) + ' milepæler)'; } })) +
        card('Workshops', 'holdt og deltakelse', vbars('ws', labels, [{ name: 'Workshops holdt', vals: wsHeld }, { name: 'Prosjekter som deltok', vals: wsAtt }])) +
        card('Mentormøter', 'deltakelser mot det som kreves', vbars('mm', labels, [{ name: 'Holdt', vals: mmHeld }, { name: 'Kreves', vals: mmNeed }], { info: function (i) { return labels[i] + ': ' + mmHeld[i] + ' mentormøter holdt, ' + mmNeed[i] + ' kreves (2.-årsprosjekter × ' + need + ')'; } })) +
        card('Oppgaver fullført per måned', Y - 1 + ' mot ' + Y, vbars('tasks', MONTHS, [{ name: String(Y - 1), vals: doneIn(Y - 1) }, { name: String(Y), vals: doneIn(Y) }]), true) +
      '</div>' +
      '<p class="empty">Fasene per år regnes ut fra fasebyttene i historikken. Prosjekter som ble lagt inn før v8 regnes fra startdatoen og fasen de har nå.</p>';
  }
  // v23: applicants and projects per faculty, all years together. Sorted by projects, then applicants.
  function facultyTable() {
    var d = state.d, apps = d.Søkere, projs = d.Prosjekter.filter(function (p) { return p.fase !== 'Søknad'; });
    if (!apps.length && !projs.length) return '';
    var facOf = function (x) { return x.fakultet || 'Ikke oppgitt'; };
    var facs = Array.from(new Set(apps.map(facOf).concat(projs.map(facOf))));
    var nA = function (f) { return apps.filter(function (s) { return facOf(s) === f; }).length; }, nP = function (f) { return projs.filter(function (p) { return facOf(p) === f; }).length; };
    var pc = function (n, all) { return all ? Math.round(n / all * 100) + ' %' : '–'; };
    facs.sort(function (x, y) { return nP(y) - nP(x) || nA(y) - nA(x) || (x < y ? -1 : 1); });
    var row = function (label, a, p, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td class="strong">' + label + '</td><td class="numc">' + a + '</td><td class="numc">' + pc(a, apps.length) + '</td><td class="numc">' + p + '</td><td class="numc">' + pc(p, projs.length) + '</td></tr>'; };
    return '<section class="panel"><h2>Søkere og prosjekter per fakultet</h2><div class="tablewrap"><table class="t fx">' +
      '<tr><th>Fakultet</th><th class="numc">Søkere</th><th class="numc">% søkere</th><th class="numc">Prosjekter</th><th class="numc">% prosjekter</th></tr>' +
      facs.map(function (f) { return row(esc(f), nA(f), nP(f)); }).join('') + row('Alle', apps.length, projs.length, 'fx-sum') + '</table></div></section>';
  }
  // v23: applicants per faculty, grouped by faculty, one colour per year (the last five years, the 7 largest faculties + Andre).
  function facultyChart(years) {
    var d = state.d, ys = years.filter(function (y) { return d.Søkere.some(function (s) { return Number(s.soknadsaar) === y; }); }).slice(-5);
    if (!ys.length) return '<section class="panel"><h2>Søkere per fakultet per år</h2><div class="empty">Ingen søkere ennå.</div></section>';
    var facOf = function (s) { return s.fakultet || 'Ikke oppgitt'; }, tot = {};
    d.Søkere.forEach(function (s) { if (ys.indexOf(Number(s.soknadsaar)) >= 0) tot[facOf(s)] = (tot[facOf(s)] || 0) + 1; });
    var facs = Object.keys(tot).sort(function (a, b) { return tot[b] - tot[a] || (a < b ? -1 : 1); }), top = facs.length > 8 ? facs.slice(0, 7) : facs;
    var cats = top.concat(facs.length > top.length ? ['Andre'] : []);
    var series = ys.map(function (y) { return { name: String(y), vals: cats.map(function (c) {
      return d.Søkere.filter(function (s) { return Number(s.soknadsaar) === y && (c === 'Andre' ? top.indexOf(facOf(s)) < 0 : facOf(s) === c); }).length; }) }; });
    return '<section class="panel"><h2>Søkere per fakultet per år</h2>' + vbars('facyear', cats, series) + '</section>';
  }
  // v23: hovering a bar shows its number in a small box next to the mouse (a tap still shows it under the chart).
  function chartTip(e) {
    var t = e.target.closest && e.target.closest('[data-num]'), tip = $('chartTip');
    if (!t) { if (tip) tip.hidden = true; return; }
    if (!tip) { tip = document.createElement('div'); tip.id = 'chartTip'; tip.className = 'charttip'; document.body.appendChild(tip); }
    tip.textContent = t.dataset.num; tip.hidden = false;
    tip.style.left = Math.max(8, Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 10) + 'px';
  }
  document.addEventListener('mousemove', chartTip);
  function showChartInfo(btn) {
    var id = btn.dataset.chart, box = $('ci-' + id);
    if (!box) return;
    [].forEach.call(document.querySelectorAll('[data-chart="' + id + '"].sel'), function (x) { x.classList.remove('sel'); });
    btn.classList.add('sel');
    box.textContent = btn.dataset.info;
  }


  // ---- Budget (Mer → Budsjett) -----------------------------------------------------------
  // One SPARK budget per year, in one table with a heading per part:
  //   Lønn           the "lonn" row in Budsjett: stillingsprosent, yearly salary at 100 %, day rate,
  //                  and the SPARK days per month (dager_plan = the plan, dager = now). No dates.
  //   Prosjektmidler worked out, nothing typed: every project gets prosjektmidler_per_aar
  //                  (400 000 kr) in its start year (payment 1) and in the year after (payment 2),
  //                  also when the project is delayed. A payment is "betalt" when the project's task
  //                  "Utbetaling år 1/2" is Ferdig (date = done date), or when it is marked paid on
  //                  the budget page (a Budsjett row of type "utbetaling" with betalt_dato).
  //   Arrangementer  "post" rows tied to an event series: a rough planned amount; actual = the
  //                  expense lines on it. Expenses on an event with no post show as "Uten post".
  //   Annet          other "post" rows.
  // Utgifter tab: dato = paid date. utlegg = 'ja' when Linn paid herself: the back end then makes a
  // "Få refusjon" task, and refundert_dato and that task follow each other (refreshRefunds_ in Kode.gs).
  // Salary (v9): the month numbers are WHOLE workdays (not SPARK days). SPARK hours =
  // workdays × 7.5 h × stillingsprosent, plus 7.5 h for each extra whole SPARK day.
  // Cost = SPARK hours × hourly rate (yearly salary at 100 % / 1950 h, or your own rate).
  var HOURS_DAY = 7.5, HOURS_YEAR = 1950;   // 260 workdays × 7.5 h
  var POST_CATS = ['Arrangementer', 'Annet'];
  function budgetRows(y) { return state.d.Budsjett.filter(function (b) { return b.aar === String(y); }); }
  function budgetPosts(y) { return budgetRows(y).filter(function (b) { return b.type === 'post' || !b.type; }); }
  function salaryRow(y) { return budgetRows(y).find(function (b) { return b.type === 'lonn'; }) || null; }
  function hourRate(l) { return l ? (num(l.timesats) || num(l.aarslonn) / HOURS_YEAR) : 0; }
  function pctOf(l) { return num(l && l.stilling || state.d.Innstillinger.stilling_spark || 20); }
  // SPARK hours for each month: from the workdays and extra days lists.
  function sparkHours(l, work, extra) {
    var pct = pctOf(l) / 100;
    return work.map(function (w, i) { return (w + (extra ? extra[i] : 0)) * HOURS_DAY * pct; });   // an extra day counts like any workday (20 %)
  }
  function hrs(h) { return fmtNum(h, 1) + ' t'; }
  function dayList(text) { var a = []; try { a = JSON.parse(text || '[]'); } catch (e) { a = []; } var out = []; for (var i = 0; i < 12; i++) out.push(num(a[i])); return out; }
  function sum(list) { return list.reduce(function (n, v) { return n + v; }, 0); }
  function spentOn(postId) { return sum(state.d.Utgifter.filter(function (u) { return u.post_id === postId; }).map(function (u) { return num(u.beloep); })); }
  function seriesName(id) { var s = id && byId('Serier', id); return s ? s.navn : ''; }
  function postCat(p) { return p.kategori === 'Annet' ? 'Annet' : p.kategori === 'Arrangementer' || p.serie_id ? 'Arrangementer' : 'Annet'; }
  function waitingRefund(u) { return u.utlegg === 'ja' && !u.refundert_dato; }
  function isRefundTask(id) { return state.d.Utgifter.some(function (u) { return u.oppgave_id === id; }); }
  // Workdays (Mon–Fri) in each month of a year, minus Norwegian public holidays.
  // Holidays: 1 Jan, Skjærtorsdag, Langfredag, 2. påskedag, 1 May, 17 May, Kristi himmelfart,
  // 2. pinsedag, 25 and 26 Dec. Holiday weeks (ferie) are not taken out: lower those months yourself.
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, month - 1, day);
  }
  function workdaysIn(Y) {
    var E = easter(Y), DAY = 86400000, key = function (t) { return new Date(t).toISOString().slice(0, 10); };
    var off = {};
    [E - 3 * DAY, E - 2 * DAY, E + DAY, E + 39 * DAY, E + 50 * DAY, Date.UTC(Y, 0, 1), Date.UTC(Y, 4, 1), Date.UTC(Y, 4, 17), Date.UTC(Y, 11, 25), Date.UTC(Y, 11, 26)]
      .forEach(function (t) { off[key(t)] = 1; });
    var out = [];
    for (var m = 0; m < 12; m++) {
      var n = 0;
      for (var t = Date.UTC(Y, m, 1); new Date(t).getUTCMonth() === m; t += DAY) {
        var wd = new Date(t).getUTCDay();
        if (wd !== 0 && wd !== 6 && !off[key(t)]) n++;
      }
      out.push(n);
    }
    return out;
  }

  // Project money for a year: one line per project and payment.
  function projectPayments(Y) {
    var d = state.d, amount = num(d.Innstillinger.prosjektmidler_per_aar) || 400000;
    var out = [];
    d.Prosjekter.forEach(function (p) {
      if (!p.startdato || p.fase === 'Søknad') return;
      var nr = Y - Number(p.startdato.slice(0, 4)) + 1;
      if (nr !== 1 && nr !== 2) return;
      var task = d.Oppgaver.find(function (t) { return t.prosjekt_id === p.id && /utbetaling/i.test(t.tittel) && new RegExp('år\\s*' + nr + '\\b', 'i').test(t.tittel); });
      var manual = budgetRows(Y).find(function (b) { return b.type === 'utbetaling' && b.prosjekt_id === p.id; });
      var byTask = task && task.status === 'Ferdig';
      out.push({ p: p, nr: nr, amount: amount, task: task, manual: manual, paid: byTask || !!(manual && manual.betalt_dato),
        date: byTask ? task.ferdig_dato : manual ? manual.betalt_dato : '', byTask: byTask });
    });
    return out.sort(function (a, b) { return a.nr - b.nr || (a.p.kortnavn < b.p.kortnavn ? -1 : 1); });
  }

  function pageBudget() {
    var d = state.d, cy = Number(today().slice(0, 4)), Y = Number(state.filters.bYear || cy);
    var years = Array.from(new Set(d.Budsjett.map(function (b) { return Number(b.aar); }).concat([cy, cy + 1]))).filter(Boolean).sort().reverse();
    var posts = budgetPosts(Y).sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0) || (a.navn < b.navn ? -1 : 1); });
    var l = salaryRow(Y), rate = hourRate(l), work = dayList(l && l.arbeidsdager), plan = dayList(l && l.arbeidsdager_plan), extra = dayList(l && l.ekstra);
    var hNow = sparkHours(l, work, extra), hPlan = sparkHours(l, plan, null);
    var monthsSoFar = Y < cy ? 12 : Y > cy ? 0 : Number(today().slice(5, 7));
    var salPlan = sum(hPlan) * rate, salSoFar = sum(hNow.slice(0, monthsSoFar)) * rate;
    var oldSalary = l && !l.arbeidsdager_plan && l.dager_plan;   // set up before v9: needs to be set up again
    var pays = projectPayments(Y);
    var yearExp = d.Utgifter.filter(function (u) { return u.aar === String(Y); });
    var loose = yearExp.filter(function (u) { return !posts.some(function (p) { return p.id === u.post_id; }); });
    var looseSum = sum(loose.map(function (u) { return num(u.beloep); }));
    var waiting = yearExp.filter(waitingRefund), waitSum = sum(waiting.map(function (u) { return num(u.beloep); }));
    var tools = '<select id="fBYear" aria-label="År">' + years.map(function (y) { return option(String(y), String(Y)); }).join('') + '</select>' +
      '<button class="btn" data-act="newexpense">+ Ny utgift</button><button class="btn primary" data-act="newpost">+ Ny post</button>';

    var money = function (planned, actual) { var left = planned - actual; return '<td class="numc">' + kr(planned) + '</td><td class="numc">' + kr(actual) + '</td><td class="numc' + (left < 0 ? ' neg' : '') + '">' + kr(left) + '</td>'; };
    var catHead = function (name, planned, actual) { return '<tr class="cat"><td colspan="2">' + name + '</td>' + money(planned, actual) + '</tr>'; };
    var none = function (text) { return '<tr><td colspan="5" class="empty">' + text + '</td></tr>'; };

    // Lønn
    var body = catHead('Lønn', salPlan, salSoFar) + (oldSalary
      ? '<tr class="click" data-act="editsalary"><td colspan="5" class="empty">Lønnen for ' + Y + ' ble satt opp med SPARK-dager. Trykk her og lagre på nytt med arbeidsdager.</td></tr>'
      : l
      ? '<tr class="click" data-act="editsalary"><td class="strong">Lønn, ' + pctOf(l) + ' % · ' + hrs(sum(hPlan)) + (Math.abs(sum(hPlan) - sum(hNow)) > 0.05 ? ' (nå ' + hrs(sum(hNow)) + ')' : '') + '</td><td>' + sum(work) + ' arbeidsdager' + (sum(extra) ? ' + ' + sum(extra) + ' ekstra' : '') + ' · ' + kr(rate) + '/t</td>' + money(salPlan, salSoFar) + '</tr>'
      : '<tr class="click" data-act="editsalary"><td colspan="5" class="empty">Ingen lønn satt opp for ' + Y + '. Trykk her, eller gjør det i Gjennomgang ved årsskiftet.</td></tr>');

    // Prosjektmidler
    var pmPlan = sum(pays.map(function (x) { return x.amount; })), pmPaid = sum(pays.filter(function (x) { return x.paid; }).map(function (x) { return x.amount; }));
    body += catHead('Prosjektmidler', pmPlan, pmPaid) + (pays.length ? pays.map(function (x) {
      var status = x.paid ? '<span class="chip c-done">betalt ' + esc(fmtDate(x.date)) + '</span>' : '<span class="chip c-na">ikke betalt</span>';
      return '<tr class="click" data-pay="' + esc(x.p.id) + '"><td class="strong">' + esc(x.p.kortnavn) + ' · utbetaling ' + x.nr + '</td><td>' + status + '</td>' + money(x.amount, x.paid ? x.amount : 0) + '</tr>';
    }).join('') : none('Ingen prosjekter i 1. eller 2. år i ' + Y + '.'));

    // Arrangementer and Annet
    var totPlan = salPlan + pmPlan, totActual = salSoFar + pmPaid;
    POST_CATS.forEach(function (c) {
      var mine = posts.filter(function (p) { return postCat(p) === c; });
      var cPlan = sum(mine.map(function (p) { return num(p.planlagt); })), cActual = sum(mine.map(function (p) { return spentOn(p.id); })) + (c === 'Arrangementer' ? looseSum : 0);
      totPlan += cPlan; totActual += cActual;
      body += catHead(c, cPlan, cActual) + mine.map(function (p) {
        var w = d.Utgifter.filter(function (u) { return u.post_id === p.id && waitingRefund(u); }).length;
        return '<tr class="click" data-post="' + esc(p.id) + '"><td class="strong">' + esc(p.navn) + (w ? ' <span class="chip refund">' + w + ' venter på refusjon</span>' : '') + '</td><td>' + esc(seriesName(p.serie_id) || '–') + '</td>' + money(num(p.planlagt), spentOn(p.id)) + '</tr>';
      }).join('') +
      (c === 'Arrangementer' && loose.length ? '<tr><td class="strong">Uten post</td><td>' + loose.length + ' utgifter</td><td class="numc">–</td><td class="numc">' + kr(looseSum) + '</td><td></td></tr>' : '') +
      (!mine.length && !(c === 'Arrangementer' && loose.length) ? none('Ingen poster.') : '');
    });
    body += '<tr class="total"><td colspan="2">Totalt ' + Y + '</td>' + money(totPlan, totActual) + '</tr>';

    // One tile per month: workdays (− / +), extra whole SPARK days (− / +), SPARK hours and cost.
    var tiles = MONTHS.map(function (m, i) {
      return '<div class="mtile' + (Y === cy && i + 1 === Number(today().slice(5, 7)) ? ' now' : '') + '"><div class="mt-h">' + m + '</div>' +
        '<div class="mt-row"><span class="mt-n">' + work[i] + '</span><span class="mt-l">arbeids-<br>dager</span></div>' +
        '<div class="mt-s"><button type="button" class="btn small" data-bday="work|' + i + '|-1" aria-label="Én arbeidsdag mindre i ' + m + '">−</button><button type="button" class="btn small" data-bday="work|' + i + '|1" aria-label="Én arbeidsdag mer i ' + m + '">+</button></div>' +
        '<div class="mt-row"><span class="mt-x">' + extra[i] + '</span><span class="mt-l">ekstra hele<br>SPARK-dager</span></div>' +
        '<div class="mt-s"><button type="button" class="btn small" data-bday="extra|' + i + '|-1" aria-label="Én ekstra dag mindre i ' + m + '">−</button><button type="button" class="btn small" data-bday="extra|' + i + '|1" aria-label="Én ekstra dag mer i ' + m + '">+</button></div>' +
        '<small>' + hrs(hNow[i]) + ' · ' + kr(hNow[i] * rate) + (plan[i] !== work[i] ? '<br>plan ' + plan[i] + ' dager' : '') + '</small></div>';
    }).join('');

    var expRows = yearExp.slice().sort(function (a, b) { return (a.dato || '') < (b.dato || '') ? 1 : -1; }).map(function (u) {
      var r = byId('Runder', u.runde_id), post = byId('Budsjett', u.post_id);
      var ref = u.utlegg !== 'ja' ? '–' : u.refundert_dato ? esc(fmtDate(u.refundert_dato)) : '<span class="chip refund">venter</span>';
      return '<tr class="click' + (waitingRefund(u) ? ' refund' : '') + '" data-expense="' + esc(u.id) + '"><td>' + esc(fmtDate(u.dato)) + '</td><td class="strong">' + esc(u.hva) + '</td><td>' + esc(post ? post.navn : r ? seriesName(r.serie_id) + ' (uten post)' : 'Uten post') + '</td><td class="numc">' + kr(num(u.beloep)) + '</td><td>' + ref + '</td><td>' + (u.kvittering ? '<a href="' + esc(safeUrl(u.kvittering)) + '" target="_blank" rel="noopener noreferrer">Kvittering</a>' : '') + '</td></tr>';
    }).join('');

    return head('Budsjett ' + Y, 'Hele SPARK-budsjettet · lønn, prosjektmidler, arrangementer og annet', tools) +
      '<section class="panel"><h2>Budsjett ' + Y + ' <span class="hint">trykk en rad for å endre · lønn: SPARK-timene hittil i år · prosjektmidler: betalte utbetalinger</span></h2>' +
        '<div class="tablewrap"><table class="t budget"><tr><th>Post</th><th>Gjelder / status</th><th class="numc">Planlagt</th><th class="numc">Faktisk</th><th class="numc">Igjen</th></tr>' + body + '</table></div></section>' +
      // v37: the totals under the budget instead of at the top
      '<div class="kpis">' + kpi('Planlagt totalt', kr(totPlan)) + kpi('Brukt ' + (Y === cy ? 'hittil i år' : 'i ' + Y), kr(totActual)) +
        kpi('Igjen', kr(totPlan - totActual), totPlan - totActual < 0) + kpi('Venter på refusjon', kr(waitSum), waitSum > 0) + '</div>' +
      (l && !oldSalary ? '<section class="panel"><h2>Lønn per måned <span class="hint">arbeidsdager × 7,5 t × ' + pctOf(l) + ' %, ekstra dager telles likt</span><button class="btn small" data-act="editsalary">Rediger lønn</button></h2>' +
        '<div class="mtiles">' + tiles + '</div></section>' : '') +
      '<section class="panel"><h2>Utgifter ' + Y + ' <span class="hint">farget = lagt ut selv, venter på refusjon</span></h2>' +
        (expRows ? '<div class="tablewrap"><table class="t"><tr><th>Betalt</th><th>Hva</th><th>Post</th><th class="numc">Beløp</th><th>Refundert</th><th></th></tr>' + expRows + '</table></div>' : '<div class="empty">Ingen utgifter ennå. Legg dem inn med «+ Ny utgift», eller på arrangementet (Arrangementer → året → Utgifter).</div>') + '</section>';
  }

  // Tap a project-money line: mark it paid (with a date) or not paid.
  // A payment set by a Ferdig "Utbetaling år N" task is changed on that task.
  function editPayment(pid) {
    var Y = Number(state.filters.bYear || today().slice(0, 4)), x = projectPayments(Y).find(function (q) { return q.p.id === pid; });
    if (!x) return;
    if (x.byTask) { toast('Betalt fordi «' + x.task.tittel + '» er ferdig (' + fmtDate(x.date) + '). Åpne oppgaven igjen for å endre.'); return; }
    openDrawer('<h2>' + esc(x.p.kortnavn) + ': utbetaling ' + x.nr + '</h2><p class="empty">' + kr(x.amount) + ' i ' + Y + '.' + (x.task ? ' Blir også betalt når «' + esc(x.task.tittel) + '» markeres som ferdig.' : '') + '</p>' +
      field('Betalt dato (tom = ikke betalt)', 'betalt_dato', x.manual ? x.manual.betalt_dato : today(), 'date') + actions(),
      function (form) {
        var date = val(form, 'betalt_dato');
        var done = function () { closeDrawer(); toast(date ? 'Merket som betalt' : 'Merket som ikke betalt'); render(); };
        if (!date) { if (x.manual) save('Budsjett', [], [x.manual.id]).then(done); else done(); return; }
        var row = { aar: String(Y), type: 'utbetaling', prosjekt_id: pid, navn: 'Prosjektmidler ' + x.p.kortnavn + ' ' + x.nr, betalt_dato: date };
        if (x.manual) row.id = x.manual.id;
        save('Budsjett', [row]).then(done);
      });
  }

  // − / + on a month tile: changes this year's workdays or extra SPARK days (the plan stays).
  function stepDay(arg) {
    var Y = Number(state.filters.bYear || today().slice(0, 4)), l = salaryRow(Y);
    if (!l) return;
    var parts = arg.split('|'), col = parts[0] === 'extra' ? 'ekstra' : 'arbeidsdager', i = Number(parts[1]), list = dayList(l[col]);
    list[i] = Math.max(0, Math.min(23, list[i] + Number(parts[2])));
    l[col] = JSON.stringify(list);   // show at once; the sheet follows
    state.keepScroll = true; render();
    var row = { id: l.id }; row[col] = l[col];
    save('Budsjett', [row]);
  }

  // Salary set-up for a year, and (withPosts: the new-year review) the whole year's budget:
  // salary, project money (shown, worked out by itself), one planned amount per event series,
  // and other posts (last year's to copy, plus new ones).
  function editSalary(Y, withPosts) {
    var d = state.d, l = salaryRow(Y), last = salaryRow(Y - 1);
    var pct = l && l.stilling || last && last.stilling || d.Innstillinger.stilling_spark || '20';
    var salary = l ? l.aarslonn : last ? last.aarslonn : '';
    var ownRate = l ? l.timesats : last ? last.timesats : '';
    var plan = l && l.arbeidsdager_plan ? dayList(l.arbeidsdager_plan) : workdaysIn(Y);
    var have = budgetPosts(Y), lastPosts = budgetPosts(Y - 1);
    var html = '<h2>Budsjett ' + Y + (withPosts ? '' : ': lønn') + '</h2>' +
      (withPosts ? '<span class="group-h">Lønn</span>' : '') +
      '<div class="grid2">' + field('Stillingsprosent i SPARK', 'stilling', pct, 'number') + field('Årslønn ved 100 % (kr)', 'aarslonn', salary, 'money') +
        field('Timesats (kr, tom = årslønn / ' + HOURS_YEAR + ' t)', 'timesats', ownRate, 'money') + '</div>' +
      '<span class="group-h">Arbeidsdager per måned (hele dager du jobber, plan)</span>' +
      '<p class="empty">' + (l && l.arbeidsdager_plan ? 'Det du lagret sist.' : 'Hverdager minus helligdager i ' + Y + '.') + ' Trekk fra ferie og fri selv. SPARK-timene regnes ut som arbeidsdager × 7,5 t × stillingsprosent.</p>' +
      '<div class="daygrid">' + MONTHS.map(function (m, i) { return '<label class="f">' + m + '<input type="number" min="0" max="23" name="d' + i + '" value="' + plan[i] + '"></label>'; }).join('') + '</div>' +
      '<p class="empty" id="rateHint"></p>' +
      (l && l.arbeidsdager_plan ? '<label class="check"><input type="checkbox" name="resetnow"> Sett også «nå»-dagene lik planen (og ekstra dager til 0)</label>' : '');

    var series = [], others = [];
    if (withPosts) {
      // Project money: worked out, nothing to type.
      var pays = projectPayments(Y), amount = num(d.Innstillinger.prosjektmidler_per_aar) || 400000;
      html += '<span class="group-h">Prosjektmidler</span><p class="empty">' + (pays.length ? pays.length + ' utbetalinger à ' + kr(amount) + ' = ' + kr(pays.length * amount) + ': ' + pays.map(function (x) { return esc(x.p.kortnavn) + ' (' + x.nr + ')'; }).join(', ') + '.' : 'Ingen prosjekter i 1. eller 2. år i ' + Y + '.') + ' Regnes ut av seg selv.</p>';
      // Events: one line per active series, with a rough planned amount.
      series = d.Serier.filter(function (x) { return x.status !== 'arkivert'; }).map(function (x) {
        var mine = have.find(function (p) { return p.serie_id === x.id; }), prev = lastPosts.find(function (p) { return p.serie_id === x.id; });
        var runs = d.Runder.filter(function (r) { return r.serie_id === x.id && r.aar === String(Y); }).length;
        return { s: x, post: mine, value: mine ? mine.planlagt : prev ? prev.planlagt : '', on: !!(mine || prev || runs), runs: runs };
      });
      html += '<span class="group-h">Arrangementer <span class="hint">omtrentlig beløp per arrangement</span></span><div class="cl">' + (series.length ? series.map(function (x) {
        return '<label class="postcopy"><input type="checkbox" name="se_' + esc(x.s.id) + '"' + (x.on ? ' checked' : '') + (x.post ? ' disabled' : '') + '> <span>' + esc(x.s.navn) + (x.runs ? ' <small>(' + x.runs + ' i ' + Y + ')</small>' : '') + (x.post ? ' <small>(finnes)</small>' : '') + '</span>' + moneyInput('sev_' + esc(x.s.id), x.value, ' placeholder="kr" aria-label="Planlagt ' + esc(x.s.navn) + '"') + '</label>';
      }).join('') : '<p class="empty">Ingen aktive arrangementer. Lag dem under Arrangementer.</p>') + '</div>';
      // Other posts: this year's (amount can be changed), last year's to copy, and three empty lines.
      others = have.filter(function (p) { return postCat(p) === 'Annet'; }).map(function (p) { return { post: p, name: p.navn, value: p.planlagt, on: true }; })
        .concat(lastPosts.filter(function (p) { return postCat(p) === 'Annet' && !have.some(function (h) { return h.navn === p.navn; }); }).map(function (p) { return { copy: p, name: p.navn, value: p.planlagt, on: true }; }));
      html += '<span class="group-h">Annet <span class="hint">andre utgifter i året</span></span><div class="cl">' + others.map(function (o, k) {
        return '<label class="postcopy"><input type="checkbox" name="an_' + k + '"' + (o.on ? ' checked' : '') + (o.post ? ' disabled' : '') + '> <span>' + esc(o.name) + (o.copy ? ' <small>(fra ' + (Y - 1) + ')</small>' : '') + '</span>' + moneyInput('anv_' + k, o.value, ' placeholder="kr" aria-label="Planlagt ' + esc(o.name) + '"') + '</label>';
      }).join('') + [0, 1, 2].map(function (k) {
        return '<div class="postnew"><input type="text" name="nyn_' + k + '" placeholder="Ny post (f.eks. materiell)" aria-label="Ny post"><input type="text" inputmode="numeric" class="money" name="nyv_' + k + '" placeholder="kr" aria-label="Planlagt beløp"></div>';
      }).join('') + '</div>';
    }

    openDrawer(html + actions(), function (form) {
      var dl = []; for (var i = 0; i < 12; i++) dl.push(num(val(form, 'd' + i)));
      var row = { aar: String(Y), type: 'lonn', navn: 'Lønn', stilling: val(form, 'stilling'), aarslonn: val(form, 'aarslonn'), timesats: val(form, 'timesats'), arbeidsdager_plan: JSON.stringify(dl) };
      var reset = !l || !l.arbeidsdager_plan || (form.querySelector('[name="resetnow"]') && form.querySelector('[name="resetnow"]').checked);
      if (reset) { row.arbeidsdager = row.arbeidsdager_plan; row.ekstra = JSON.stringify([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); }
      if (l) row.id = l.id;
      var maxR = Math.max.apply(null, [0].concat(d.Budsjett.map(function (b) { return Number(b.rekkefolge) || 0; }))), k2 = 0;
      var next = function () { k2++; return String(maxR + 10 * k2); };
      var rows = [row];
      series.forEach(function (x) {
        var v = val(form, 'sev_' + x.s.id);
        if (x.post) { if (v !== x.post.planlagt) rows.push({ id: x.post.id, planlagt: v }); return; }
        if (form.querySelector('[name="se_' + x.s.id + '"]').checked) rows.push({ aar: String(Y), type: 'post', kategori: 'Arrangementer', navn: x.s.navn, serie_id: x.s.id, planlagt: v, rekkefolge: next() });
      });
      others.forEach(function (o, k) {
        var v = val(form, 'anv_' + k);
        if (o.post) { if (v !== o.post.planlagt) rows.push({ id: o.post.id, planlagt: v }); return; }
        if (form.querySelector('[name="an_' + k + '"]').checked) rows.push({ aar: String(Y), type: 'post', kategori: 'Annet', navn: o.name, planlagt: v, merknader: o.copy.merknader, rekkefolge: next() });
      });
      if (withPosts) [0, 1, 2].forEach(function (k) {
        var n = val(form, 'nyn_' + k);
        if (n) rows.push({ aar: String(Y), type: 'post', kategori: 'Annet', navn: n, planlagt: val(form, 'nyv_' + k), rekkefolge: next() });
      });
      save('Budsjett', rows).then(function () { closeDrawer(); toast('Budsjettet for ' + Y + ' er lagret'); render(); });
    });
    var upd = function () {
      var f = $('drawerForm'); if (!f) return;
      var s2 = num(val(f, 'aarslonn')), own = num(val(f, 'timesats')), r = own || s2 / HOURS_YEAR, p2 = num(val(f, 'stilling')) / 100;
      var dsum = 0; for (var i = 0; i < 12; i++) dsum += num(val(f, 'd' + i));
      var h = dsum * HOURS_DAY * p2;
      $('rateHint').textContent = 'Timesats: ' + kr(s2 / HOURS_YEAR) + (own ? ' (du bruker ' + kr(own) + ')' : '') + ' · ' + dsum + ' arbeidsdager × 7,5 t × ' + Math.round(p2 * 100) + ' % = ' + hrs(h) + ' SPARK = ' + kr(h * r) + ' i lønn.';
    };
    $('drawerForm').addEventListener('input', upd); upd();
  }

  // A post: Arrangementer (tied to an event series, a rough planned amount) or Annet.
  function editPost(id) {
    var Y = String(state.filters.bYear || today().slice(0, 4)), p = id ? byId('Budsjett', id) : { aar: Y, type: 'post' };
    var series = state.d.Serier.filter(function (s) { return s.status !== 'arkivert' || s.id === p.serie_id; });
    var exp = id ? state.d.Utgifter.filter(function (u) { return u.post_id === id; }) : [];
    openDrawer('<h2>' + (id ? esc(p.navn) : 'Ny post ' + esc(Y)) + '</h2>' + field('Navn (tom = arrangementets navn)', 'navn', p.navn) +
      '<div class="grid2">' + field('Kategori', 'kategori', '', 'select', POST_CATS.map(function (c) { return option(c, id ? postCat(p) : 'Arrangementer', c); }).join('')) +
        field('Arrangement', 'serie_id', '', 'select', option('', p.serie_id || '', '– Ikke et arrangement') + series.map(function (s) { return option(s.id, p.serie_id || '', s.navn); }).join('')) +
        field('Planlagt, omtrent (kr)', 'planlagt', p.planlagt, 'money') + field('År', 'aar', p.aar, 'number') + '</div>' +
      field('Merknader', 'merknader', p.merknader, 'textarea') +
      (exp.length ? '<span class="group-h">Utgifter på posten (' + kr(sum(exp.map(function (u) { return num(u.beloep); }))) + ')</span><div class="hist">' + exp.map(function (u) { return '<div>' + esc(fmtDate(u.dato)) + ' · ' + esc(u.hva) + ' · ' + kr(num(u.beloep)) + (waitingRefund(u) ? ' · venter på refusjon' : '') + '</div>'; }).join('') + '</div>' : '') +
      actions(id ? '<button type="button" class="btn danger" data-delpost="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var row = { navn: val(form, 'navn'), kategori: val(form, 'kategori'), serie_id: val(form, 'serie_id'), planlagt: val(form, 'planlagt'), aar: val(form, 'aar'), merknader: val(form, 'merknader'), type: 'post' };
        if (!row.navn) { var s = byId('Serier', row.serie_id); if (s) row.navn = s.navn; else { toast('Skriv et navn'); return; } }
        if (id) row.id = id;
        save('Budsjett', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
  }

  // Expense lines on an arrangement year (page for one run).
  function expensePanel(r) {
    var lines = state.d.Utgifter.filter(function (u) { return u.runde_id === r.id; });
    var posts = budgetPosts(r.aar);
    var mine = posts.find(function (p) { return p.serie_id === r.serie_id; });
    var postOpts = option('', mine ? mine.id : '', 'Uten post') + posts.map(function (p) { return option(p.id, mine ? mine.id : '', p.navn); }).join('') + (!mine ? option('__new', '', 'Ny post: ' + seriesName(r.serie_id)) : '');
    var post = mine;   // v28: the budget line moved here from "Til denne aktiviteten"
    return '<section class="panel"><h2>Utgifter <span class="hint">' + kr(sum(lines.map(function (u) { return num(u.beloep); }))) + ' · telles i budsjettet for ' + esc(r.aar) + '</span></h2>' +
      '<p class="meta"><a href="#budsjett">Budsjett' + (post ? ': ' + kr(num(post.planlagt)) + ' planlagt, ' + kr(spentOn(post.id)) + ' brukt' : ' (ingen post ennå)') + '</a></p>' +
      (lines.length ? lines.map(function (u) {
        var post = byId('Budsjett', u.post_id);
        var ref = u.utlegg !== 'ja' ? '' : u.refundert_dato ? ' · refundert ' + esc(fmtDate(u.refundert_dato)) : ' · <span class="chip refund">venter på refusjon</span>';
        return '<div class="task"><span></span><div class="t" data-expense="' + esc(u.id) + '"><div class="tt">' + esc(u.hva || 'Utgift') + '</div><div class="meta">' + esc(post ? post.navn : 'Uten post') + ' · betalt ' + esc(fmtDate(u.dato)) + ref + (u.kvittering ? ' · <a href="' + esc(safeUrl(u.kvittering)) + '" target="_blank" rel="noopener noreferrer">kvittering</a>' : '') + '</div></div><span class="when">' + kr(num(u.beloep)) + '</span></div>';
      }).join('') : '<div class="empty">Ingen utgifter ennå (f.eks. servering, reise, honorar).</div>') +
      '<form class="expadd" data-form="expense" data-run="' + esc(r.id) + '"><input type="text" inputmode="numeric" class="money" id="exAmt" placeholder="Beløp" aria-label="Beløp"><input type="text" id="exWhat" placeholder="Hva (f.eks. servering)" aria-label="Hva">' +
        '<select id="exPost" aria-label="Post">' + postOpts + '</select><input type="text" class="dt" inputmode="numeric" maxlength="10" placeholder="dd.mm.åååå" autocomplete="off" id="exDate" value="' + today() + '" aria-label="Betalt dato"><input type="text" id="exLink" placeholder="Lenke til kvittering (valgfritt)" aria-label="Kvittering">' +
        '<label class="check"><input type="checkbox" id="exOwn"> Lagt ut selv (må refunderes)</label><button class="btn" type="submit">Legg til</button></form></section>';
  }
  function addExpense(form) {
    var r = byId('Runder', form.dataset.run), amt = rawMoney($('exAmt').value), what = $('exWhat').value.trim(), post = $('exPost').value, link = $('exLink').value.trim();
    if (badDates($('exDate').parentNode)) return;   // v30
    if (badMoney($('exAmt').parentNode)) return;   // v37
    var date = $('exDate').value || today(), own = $('exOwn').checked ? 'ja' : '';
    if (!amt) { toast('Skriv beløpet'); return; }
    if (link && !/^https?:\/\//i.test(link)) { toast('Lenken må starte med https://'); return; }
    // A refund task is made on the server, so reload after.
    var add = function (postId) { return save('Utgifter', [{ runde_id: r.id, aar: r.aar, post_id: postId, dato: date, beloep: amt, hva: what, kvittering: link, utlegg: own }]).then(function () { toast(own ? 'Lagt til, og oppgaven «Få refusjon» er laget' : 'Lagt til'); return render(); }); };   // v28: the refund task comes back with the save
    if (post !== '__new') { add(post); return; }
    save('Budsjett', [{ aar: r.aar, type: 'post', kategori: 'Arrangementer', navn: seriesName(r.serie_id), serie_id: r.serie_id, planlagt: '' }]).then(function (s) { add(s[0].id); });
  }
  // Also used for "+ Ny utgift" on the budget page (id empty): an expense on any post.
  function editExpense(id) {
    var u = id ? byId('Utgifter', id) : { aar: String(state.filters.bYear || today().slice(0, 4)), dato: today() };
    var posts = budgetPosts(u.aar), r = byId('Runder', u.runde_id);
    var postOpts = option('', u.post_id || '', 'Uten post') + POST_CATS.map(function (c) {
      var l = posts.filter(function (p) { return postCat(p) === c; });
      return l.length ? '<optgroup label="' + c + '">' + l.map(function (p) { return option(p.id, u.post_id || '', p.navn); }).join('') + '</optgroup>' : '';
    }).join('');
    var task = u.oppgave_id && byId('Oppgaver', u.oppgave_id);
    openDrawer('<h2>' + (id ? 'Utgift' : 'Ny utgift ' + esc(u.aar)) + '</h2>' + (r ? '<p class="empty">' + esc(seriesName(r.serie_id) + ' ' + r.aar) + '</p>' : '') +
      '<div class="grid2">' + field('Beløp (kr)', 'beloep', u.beloep, 'money') + field('Betalt dato', 'dato', u.dato, 'date') + '</div>' +
      field('Hva', 'hva', u.hva) + field('Post', 'post_id', '', 'select', postOpts) +
      '<label class="check"><input type="checkbox" name="utlegg"' + (u.utlegg === 'ja' ? ' checked' : '') + '> Lagt ut selv (må refunderes). Lager oppgaven «Få refusjon».</label>' +
      field('Refundert dato (fylles inn når «Få refusjon» er ferdig)', 'refundert_dato', u.refundert_dato, 'date') +
      (task ? '<p class="empty">Oppgave: «' + esc(task.tittel) + '» (' + esc(task.status) + ')</p>' : '') +
      field('Lenke til kvittering', 'kvittering', u.kvittering) + actions(id ? '<button type="button" class="btn danger" data-delexpense="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        var link = val(form, 'kvittering'); if (link && !/^https?:\/\//i.test(link)) { toast('Lenken må starte med https://'); return; }
        if (!val(form, 'beloep')) { toast('Skriv beløpet'); return; }
        var own = val(form, 'utlegg') === 'ja' ? 'ja' : '';
        var row = { beloep: val(form, 'beloep'), dato: val(form, 'dato'), hva: val(form, 'hva'), post_id: val(form, 'post_id'), kvittering: link, utlegg: own, refundert_dato: own ? val(form, 'refundert_dato') : '' };
        if (id) row.id = id; else row.aar = u.aar;
        // The server makes, closes or finishes the refund task, so reload when that can happen.
        var reload = own || u.utlegg === 'ja';
        save('Utgifter', [row]).then(function () { closeDrawer(); toast('Lagret'); return render(); });   // v28
      });
  }
  // New-year review: the budget step.
  function reviewBudgetPanel(year) {
    var l = salaryRow(year), posts = budgetPosts(year);
    return '<section class="panel"><h2>Budsjett for ' + year + '</h2>' +
      '<div class="rev"><div>' + (l && l.arbeidsdager_plan ? '<b>Satt opp</b> · ' + pctOf(l) + ' % av ' + sum(dayList(l.arbeidsdager_plan)) + ' arbeidsdager · ' + posts.length + ' poster' : '<b>Ikke satt opp ennå</b> · lønn, prosjektmidler, arrangementer og andre poster') + '</div>' +
      '<div class="row"><button class="btn small' + (l ? '' : ' primary') + '" data-budyear="' + year + '">' + (l ? 'Endre' : 'Sett opp budsjettet') + '</button><a class="btn small" href="#budsjett">Åpne budsjettet</a></div></div></section>';
  }


  // ---- E-mail templates (Mer → E-postmaler) and the invite buttons ----------------------------
  // Maler tab: navn, type (foredragsholder | mentor | generell), spraak (no | en), emne, tekst.
  // Fields in {curly brackets} are filled in: {navn} {organisasjon} {arrangement} {dato} {tid} {sted} {prosjekt} {beskrivelse}.
  var TPL_TYPES = { foredragsholder: 'Inviter foredragsholder', mentor: 'Inviter mentor', generell: 'Generell', soker: 'Søkere (avslag, opptak)' };   // v46: + soker
  var LANGS = { no: 'Norsk', en: 'English' };
  // v28 (1): the body is tidied before it is sent to the e-mail program: no spaces at the end of a line, no more than
  // one empty line in a row, no empty lines at the start or end. (Outlook classic showed extra gaps; it may also
  // add its own spacing when it turns the text into its format, which SPARK can't control.)
  function tidyBody(t) { return String(t || '').replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, ''); }
  function mailto(to, subject, body, cc) {
    body = tidyBody(body).replace(/^$/gm, '\u00a0'); subject = String(subject || '').replace(/\s+/g, ' ').trim();   // v47: an empty line holds a no-break space, so Outlook shows one normal blank line (not a paragraph gap + a line)
    var enc = function (s) { return encodeURIComponent(String(s || '').replace(/\r?\n/g, '\r\n')); };
    var addr = function (s) { return encodeURIComponent(s || '').replace(/%40/g, '@').replace(/%2C/g, ','); };
    return 'mailto:' + addr(to) + '?' + (cc ? 'cc=' + addr(cc) + '&' : '') + 'subject=' + enc(subject) + '&body=' + enc(body);
  }
  // v47: help pop-up on the E-post page (Outlook classic tested 21 Dec).
  function outlookTips() {
    openDrawer('<h2>Tips for Outlook</h2><p><b>Etter at du har åpnet e-posten i Outlook</b></p><ul>' +
      '<li>Trykk <b>Ctrl+A</b> og så <b>Ctrl+Shift+N</b>. Da får teksten vanlig format, og Enter fungerer som ellers.</li>' +
      '<li><b>Shift+Enter</b> gir ny linje uten ekstra mellomrom.</li>' +
      '<li>Mellomrommet på slutten av hver linje legger Outlook inn selv. Mottakeren ser det ikke.</li></ul>' +
      '<div class="addrow"><button type="button" class="btn" data-close>Lukk</button></div>', function () { closeDrawer(); });
  }
  function copyText(text, msg) {   // v42: msg = the toast instead of "Kopiert"
    var done = function () { toast(msg || 'Kopiert'); };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { copyFallback(text, msg); }); return; }
    copyFallback(text, msg);
  }
  function copyFallback(text, msg) {
    var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(msg || 'Kopiert'); } catch (e) { toast('Klarte ikke å kopiere'); }
    ta.remove();
  }
  function fillTpl(text, v) { return String(text || '').replace(/\{([\wæøåÆØÅ]+)\}/g, function (m, k) { return v[k] != null && v[k] !== '' ? v[k] : m; }); }
  function longDate(d, lang) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';   // v30: also while a date is half typed
    var p = d.split('-').map(Number), wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    if (lang === 'en') return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wd] + ' ' + p[2] + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][p[1] - 1] + ' ' + p[0];
    return ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'][wd] + ' ' + p[2] + '. ' + ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'][p[1] - 1] + ' ' + p[0];
  }

  // v14: Mer → E-post. Two tabs: Maler (every template, with search and a filter) and Mottakere
  // (a recipient list to copy into Outlook's To / Kopi field).
  function pageTemplates() {
    // v30: one page: the templates, then "Lag mottakerliste" (was the Mottakere tab); the button jumps down to it.
    return head('E-post', '', '<button type="button" class="btn primary" data-scrollto="rcpH">Lag mottakerliste ↓</button>') + templatesView() +
      '<h2 class="sec-h" id="rcpH">Lag mottakerliste</h2>' + recipientsView();
  }
  function templatesView() {
    var f = state.filters, lang = f.tLang || '', q = (f.tq || '').toLowerCase(), where = f.twhere || '';
    var all = state.d.Maler.slice().sort(function (a, b) { return Number(a.rekkefolge || 0) - Number(b.rekkefolge || 0); });
    // v28: grouped by the "Vises på" ticks (tplAll / tplRoots); the type groups only exist before setup has run.
    var oldType = function (m) { return m.serier === undefined && m.serie_type ? m.serie_type : ''; };
    var isGen = function (m) { return tplAll(m) || (m.type === 'generell' && !tplRoots(m).length && !oldType(m)); };
    var isInv = function (m) { return m.type !== 'generell' && !tplAll(m) && !tplRoots(m).length && !oldType(m); };
    var list = all.filter(function (m) {
      if (lang && m.spraak !== lang) return false;
      if (q && [m.navn, m.emne, m.tekst].join(' ').toLowerCase().indexOf(q) < 0) return false;
      if (where === 'gen') return isGen(m);
      if (where === 'inv') return isInv(m);
      if (where.indexOf('t:') === 0) return oldType(m) === where.slice(2);
      if (where.indexOf('s:') === 0) return tplRoots(m).indexOf(seriesRootId(where.slice(2))) >= 0;
      return true;
    });
    var card = function (m) {
      var general = m.type === 'generell', pv = tplPick(m), names = tplRoots(m).map(actName);
      // v30: "Ligger på" links to where the template is used (or says Generell)
      var where = isGen(m) ? 'Generell' : tplRoots(m).map(function (rt) { return '<a class="plink" href="#serie/' + esc(rt) + '">' + esc(actName(rt)) + '</a>'; }).join(', ') || (oldType(m) ? esc(typeAll(oldType(m))) : isInv(m) ? 'Invitasjoner' : '');
      return '<div class="tcard"><div class="h"><b>' + esc(m.navn) + '</b><span class="ph">' + esc(LANGS[m.spraak] || m.spraak) + '</span></div><div class="who">' + esc(pv.emne) +
          (pv.of > 1 ? ' · variant ' + pv.n + ' av ' + pv.of + (pv.kommentar ? ' (' + esc(pv.kommentar) + ')' : '') : '') + '</div>' +
        (where ? '<div class="who">Ligger på: ' + where + '</div>' : '') +
        '<div class="row">' + tplArrows(m) + (general ? '<a class="btn small primary" href="' + esc(mailto('', pv.emne, pv.tekst)) + '">Åpne i e-post</a><button class="btn small" data-tcopy="' + esc(m.id) + '">Kopier</button>' :
          '<button class="btn small primary" data-tuse="' + esc(m.id) + '">Fyll ut</button>') +
        '<button class="btn small ghost" data-tedit="' + esc(m.id) + '">Rediger</button></div></div>';
    };
    var group = function (title, l) { return l.length ? '<section class="panel"><h2>' + esc(title) + '</h2><div class="cards">' + l.map(card).join('') + '</div></section>' : ''; };
    // The filter: general, invitations, each type with templates, each activity with templates.
    var types = [], acts = [];
    all.forEach(function (m) {
      if (oldType(m) && types.indexOf(oldType(m)) < 0) types.push(oldType(m));
      tplRoots(m).forEach(function (r) { if (r && acts.indexOf(r) < 0) acts.push(r); });
    });
    function actName(root) { var cur = state.d.Serier.filter(function (x) { return seriesRoot(x) === root; }).sort(function (a, b) { return Number(b.versjon || 1) - Number(a.versjon || 1); })[0]; return cur ? cur.navn : 'Aktivitet'; }
    var whereSel = '<select id="fTwhere" aria-label="Vis maler for">' + option('', where, 'Alle maler') + option('gen', where, 'Generelle') + option('inv', where, 'Invitasjoner') +
      (types.length ? '<optgroup label="Felles for en type">' + types.map(function (t) { return option('t:' + t, where, typeAll(t)); }).join('') + '</optgroup>' : '') +
      (acts.length ? '<optgroup label="Aktivitet">' + acts.map(function (r) { return option('s:' + r, where, actName(r)); }).join('') + '</optgroup>' : '') + '</select>';
    var bar = '<div class="panel filters"><input type="search" id="fTq" placeholder="Søk i malene" value="' + esc(f.tq || '') + '" aria-label="Søk i malene">' + whereSel +
      segBtns([['', 'Alle'], ['no', 'Norsk'], ['en', 'English']], lang, 'data-tlang') + '<button class="btn primary" data-tedit="">+ Ny mal</button></div>';
    var body = group('Generelle', list.filter(isGen)) + group('Invitasjoner', list.filter(isInv)) +
      types.map(function (t) { return group(typeAll(t), list.filter(function (m) { return oldType(m) === t; })); }).join('') +
      acts.map(function (r) { return group(actName(r), list.filter(function (m) { return tplRoots(m).indexOf(r) >= 0; })); }).join('');
    return bar + (body || '<div class="panel empty">Ingen maler' + (q || where || lang ? ' som passer.' : ' ennå.') + '</div>') +
      '<p class="empty">«Åpne i e-post» lager et utkast i e-postprogrammet ditt, «Kopier» legger teksten på utklippstavlen. Felt i {krøllparenteser} fylles ut: {navn}, {organisasjon}, {arrangement}, {dato}, {tid}, {sted}, {prosjekt}, {beskrivelse}, og for pitch {pitchtid} og {tidsplan}. <button type="button" class="btn small ghost" data-act="outlooktips">Tips for Outlook</button></p>';   // v47: + Tips for Outlook
  }

  // Mottakere: pick groups, get "Navn <epost>; …" to paste into Outlook. Duplicates are removed.
  function rcp() { return state.filters.rcp || (state.filters.rcp = {}); }
  function fmtAddr(x) { var n = String(x.navn || '').trim(); if (!n) return x.epost; if (/[,;"<>]/.test(n)) n = '"' + n.replace(/"/g, '') + '"'; return n + ' <' + x.epost + '>'; }
  function recipientsView() {
    var d = state.d, o = rcp(), y = today().slice(0, 4);
    var tick = function (key, label) { return '<label class="check"><input type="checkbox" data-rcp="' + key + '"' + (o[key] ? ' checked' : '') + '> ' + esc(label) + '</label>'; };
    var tickList = function (key, value, label) { return '<label class="check"><input type="checkbox" data-rcplist="' + key + '" value="' + esc(value) + '"' + (splitList(o[key]).indexOf(value) >= 0 ? ' checked' : '') + '> ' + esc(label) + '</label>'; };
    var sel = function (key, label, opts) { return '<label class="f">' + esc(label) + '<select data-rcp="' + key + '">' + opts + '</select></label>'; };
    // 1. The projects (their leaders), filtered by kull and faculty, plus those on an activity year.
    var projects = d.Prosjekter.filter(function (p) {
      return (o.all && ACTIVE.indexOf(p.fase) >= 0) || (o.p1 && p.fase === '1. år') || (o.p2 && p.fase === '2. år') || (o.pa && p.fase === 'Avslutning');
    }).filter(function (p) { return (!o.kull || String(p.kull) === o.kull) && (!o.fak || p.fakultet === o.fak); });
    if (o.run) {
      d.Deltakelse.filter(function (x) { return x.runde_id === o.run && (o.runst ? x.status === o.runst : (x.status === 'Påmeldt' || x.status === 'Deltatt')); })
        .forEach(function (x) { var p = byId('Prosjekter', x.prosjekt_id); if (p && projects.indexOf(p) < 0) projects.push(p); });
    }
    var to = [], cc = [], missing = [];
    var add = function (list, navn, epost, hvem) { if (!epost || !String(epost).trim()) { missing.push((navn || '?') + ' (' + hvem + ')'); return; } list.push({ navn: navn, epost: String(epost).trim(), hvem: hvem }); };
    projects.forEach(function (p) { add(to, p.leder, p.epost, p.kortnavn); });
    // 2. Applicants: this year's active ones, or a chosen round and status.
    var apps = o.sok ? d.Søkere.filter(function (a) { return a.soknadsaar === y && (a.status === 'Aktiv' || !a.status); }) : [];
    if (o.sy) d.Søkere.filter(function (a) { return a.soknadsaar === o.sy && (!o.sst || (a.status || 'Aktiv') === o.sst); }).forEach(function (a) { if (apps.indexOf(a) < 0) apps.push(a); });
    apps.forEach(function (a) { add(to, a.leder, a.epost, 'søker: ' + a.kortnavn); });
    // 3. People on the chosen projects with a chosen role.
    var roles = splitList(o.roles);
    if (roles.length) projects.forEach(function (p) { projActive(p).forEach(function (c) { if (roles.indexOf(c.rolle) >= 0) add(to, c.navn, c.epost, p.kortnavn + ', ' + c.rolle); }); });
    // 4. Anyone with a chosen tag: contacts, and people on any project that isn't archived.
    var tags = splitList(o.tags), hasTag = function (x) { return tagsOf(x).some(function (t) { return tags.indexOf(t) >= 0; }); };
    if (tags.length) {
      d.Kontakter.forEach(function (c) { if (hasTag(c)) add(to, c.navn, c.epost, 'kontakt'); });
      d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert'; }).forEach(function (p) { projActive(p).forEach(function (c) { if (hasTag(c)) add(to, c.navn, c.epost, p.kortnavn); }); });
    }
    // 5. The chosen projects' contact persons: asked once per selection (add, add as copy, or ignore).
    var kp = [], kpProjects = [];
    projects.forEach(function (p) { projActive(p).forEach(function (c) { if (isKp(c) && c.epost) { kp.push({ navn: c.navn, epost: c.epost, hvem: p.kortnavn + ', kontaktperson' }); if (kpProjects.indexOf(p) < 0) kpProjects.push(p); } }); });
    var key = projects.map(function (p) { return p.id; }).sort().join(',');
    if (o.kpKey !== key) { o.kpKey = key; o.kp = ''; }
    if (o.kp === 'til') to = to.concat(kp); else if (o.kp === 'kopi') cc = cc.concat(kp);
    // No duplicates; nobody both in To and Kopi.
    var seen = {}, uniq = function (l) { return l.filter(function (x) { var k = x.epost.toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; }); };
    to = uniq(to); cc = uniq(cc);
    var kpBox = !kp.length ? '' : !o.kp ?
      '<div class="banner"><div><b>' + kpProjects.length + ' av prosjektene har registrerte kontaktpersoner:</b> ' + esc(kp.map(function (x) { return (x.navn || x.epost) + ' (' + x.hvem.split(',')[0] + ')'; }).join(', ')) + '. Vil du ta dem med?</div>' +
        '<div class="row wrap"><button class="btn small primary" data-rcpkp="til">Legg til</button><button class="btn small" data-rcpkp="kopi">Legg til som kopi</button><button class="btn small ghost" data-rcpkp="nei">Ignorer</button></div></div>' :
      '<p class="empty">Kontaktpersonene (' + kp.length + ') er ' + (o.kp === 'til' ? 'lagt til' : o.kp === 'kopi' ? 'lagt til som kopi' : 'ikke tatt med') + '. <button type="button" class="plink" data-rcpkp="">Endre</button></p>';
    var kulls = [], faks = [], years = [], stats = [];
    d.Prosjekter.forEach(function (p) { if (p.kull && kulls.indexOf(String(p.kull)) < 0) kulls.push(String(p.kull)); if (p.fakultet && faks.indexOf(p.fakultet) < 0) faks.push(p.fakultet); });
    d.Søkere.forEach(function (a) { if (a.soknadsaar && years.indexOf(a.soknadsaar) < 0) years.push(a.soknadsaar); var st = a.status || 'Aktiv'; if (stats.indexOf(st) < 0) stats.push(st); });
    kulls.sort(); faks.sort(); years.sort().reverse();
    var runs = d.Runder.slice().sort(function (a, b) { return (a.aar + (a.dato || '')) < (b.aar + (b.dato || '')) ? 1 : -1; });
    var more = o.more || o.kull || o.fak || o.sy || o.run || o.roles || o.tags;
    var out = function (id, label, l) {
      return '<label class="f">' + esc(label) + ' (' + l.length + ')<textarea id="' + id + '" readonly class="rcp-out">' + esc(l.map(fmtAddr).join('; ')) + '</textarea></label>' +
        (l.length ? '<div class="row wrap"><button class="btn small primary" data-rcpcopy="' + id + '">Kopier</button></div>' : '');
    };
    return '<section class="panel"><h2>Hvem skal ha e-posten?</h2><div class="row wrap">' +
        tick('all', 'Alle aktive prosjekter') + tick('p1', '1. år') + tick('p2', '2. år') + tick('pa', 'Avslutning') + tick('sok', 'Søkere ' + y) + '</div>' +
        '<details class="rcp-more"' + (more ? ' open' : '') + '><summary data-rcpmore="1">Flere valg</summary><div class="grid2">' +
          sel('kull', 'Bare prosjekter fra kull', option('', o.kull || '', 'Alle kull') + kulls.map(function (k) { return option(k, o.kull || '', k); }).join('')) +
          sel('fak', 'Bare prosjekter fra fakultet', option('', o.fak || '', 'Alle fakulteter') + faks.map(function (k) { return option(k, o.fak || '', k); }).join('')) +
          sel('sy', 'Søkere i søknadsrunde', option('', o.sy || '', '–') + years.map(function (k) { return option(k, o.sy || '', k); }).join('')) +
          sel('sst', 'Søkere med status', option('', o.sst || '', 'Alle') + stats.map(function (k) { return option(k, o.sst || '', k); }).join('')) +
          sel('run', 'Prosjekter på en aktivitet', option('', o.run || '', '–') + runs.map(function (r) { return option(r.id, o.run || '', runLabel(r.id)); }).join('')) +
          sel('runst', 'som er', option('', o.runst || '', 'Påmeldt eller deltatt') + option('Påmeldt', o.runst || '', 'Påmeldt') + option('Deltatt', o.runst || '', 'Deltatt')) + '</div>' +
          '<span class="group-h">Personer i de valgte prosjektene med rollen</span><div class="row wrap">' + PERSON_ROLES.map(function (r) { return tickList('roles', r, r); }).join('') + '</div>' +
          '<span class="group-h">Alle med taggen (kontakter og personer i prosjektene)</span><div class="row wrap">' + tagList().map(function (t) { return tickList('tags', t, t); }).join('') + '</div>' +
        '</details>' +
        '<div class="row wrap"><button class="btn small ghost" data-rcpreset="1">Nullstill</button></div></section>' +
      kpBox +
      '<section class="panel"><h2>Mottakere</h2>' + out('rcpTo', 'Til', to) + (cc.length ? out('rcpCc', 'Kopi', cc) : '') +
        (missing.length ? '<p class="empty">Uten e-post (ikke med): ' + esc(missing.join(', ')) + '.</p>' : '') +
        (to.length + cc.length ? '<details><summary class="group-h">Vis hvem</summary><div class="hist">' + to.concat(cc).map(function (x) { return '<div>' + esc(x.navn || x.epost) + ' · ' + esc(x.epost) + ' · <span class="empty">' + esc(x.hvem) + '</span></div>'; }).join('') + '</div></details>' : '<div class="empty">Kryss av for hvem som skal ha e-posten.</div>') +
        '<p class="empty">Lim inn i Til- eller Kopi-feltet i Outlook. Til mange mottakere som ikke skal se hverandre: lim inn i Blindkopi (Bcc).</p></section>';
  }
  // v28: the general activities (one per first version, newest name), for the tick boxes.
  function actRoots(keep) {
    var out = [];
    state.d.Serier.slice().sort(function (a, b) { return Number(b.versjon || 1) - Number(a.versjon || 1); }).forEach(function (x) {
      var root = seriesRoot(x); if (out.some(function (o) { return o.root === root; })) return;
      out.push({ root: root, navn: x.navn, type: x.type, gone: x.status === 'arkivert' });
    });
    return out.filter(function (o) { return !o.gone || (keep || []).indexOf(o.root) >= 0; }).sort(function (a, b) { return a.navn < b.navn ? -1 : 1; });
  }
  // v28: the template form. "Vises på" = tick boxes (Generell + each activity) instead of the two link fields.
  // Variants: the main text is number 1; ← → step through them, "+ Ny variant" copies the one shown.
  function editTemplate(id, serieId) {
    var m = id ? byId('Maler', id) : { type: 'generell', spraak: 'no', serier: serieId ? seriesRootId(serieId) : '' };
    var on = m.serier !== undefined ? tplActs(m) : tplAll(m) ? ['alle'] : tplRoots(m).concat(m.serie_type ? state.d.Serier.filter(function (x) { return x.type === m.serie_type; }).map(seriesRoot) : []);
    var vs = tplVariants(m).map(function (x) { return Object.assign({}, x); }), at = 0;
    var tick = function (val, label) { return '<label class="check"><input type="checkbox" name="vis" value="' + esc(val) + '"' + (on.indexOf(val) >= 0 ? ' checked' : '') + '> ' + esc(label) + '</label>'; };
    openDrawer('<h2>' + (id ? 'Rediger mal' : 'Ny mal') + '</h2>' + field('Navn', 'navn', m.navn) +
      '<div class="grid2">' + field('Type', 'type', '', 'select', Object.keys(TPL_TYPES).map(function (k) { return option(k, m.type, TPL_TYPES[k]); }).join('')) +
        field('Språk', 'spraak', '', 'select', Object.keys(LANGS).map(function (k) { return option(k, m.spraak, LANGS[k]); }).join('')) + '</div>' +
      '<div class="f"><span class="group-h">Vises på</span><div class="tick-grid">' + tick('alle', 'Generell (alle aktiviteter)') +
        actRoots(on).map(function (o) { return tick(o.root, o.navn); }).join('') + '</div></div>' +
      '<div class="tv-box"><div class="tv-head"><b id="tvTitle"></b><span class="row wrap"><button type="button" class="btn small ghost" id="tvAdd">+ Ny variant</button><button type="button" class="btn small ghost" id="tvDel">Slett varianten</button></span></div>' +
        '<div id="tvKom">' + field('Kommentar (for eksempel hvilket år den ble brukt)', 'kommentar', '') + '</div>' +
        field('Emne', 'emne', '') + '<label class="f">Tekst<textarea name="tekst" class="tall"></textarea></label>' +
        '<div class="tv-foot"><button type="button" class="btn small ghost" id="tvPrev" aria-label="Forrige variant">←</button><span id="tvList" class="tv-list"></span><button type="button" class="btn small ghost" id="tvNext" aria-label="Neste variant">→</button></div></div>' +
      '<p class="empty">Felt som fylles ut: {navn} {organisasjon} {arrangement} {dato} {tid} {sted} {prosjekt} {beskrivelse}, og for pitch {pitchtid} (prosjektets tid i agendaen) og {tidsplan} (hele listen)</p>' +
      actions(id ? '<button type="button" class="btn danger" data-deltpl="' + esc(id) + '">Slett</button>' : ''),
      function (form) {
        keep();
        var vis = Array.prototype.filter.call(form.querySelectorAll('[name="vis"]'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        var row = { navn: val(form, 'navn'), type: val(form, 'type'), spraak: val(form, 'spraak'), emne: vs[0].emne, tekst: vs[0].tekst,
          serier: vis.join(','), varianter: vs.length > 1 ? JSON.stringify(vs.slice(1).map(function (x) { return { id: x.id || newKey(), emne: x.emne, tekst: x.tekst, kommentar: x.kommentar || '' }; })) : '' };
        if (!row.navn) { toast('Skriv et navn'); return; }
        if (id) row.id = id; else row.rekkefolge = String(Math.max.apply(null, [0].concat(state.d.Maler.map(function (x) { return Number(x.rekkefolge) || 0; }))) + 10);
        save('Maler', [row]).then(function () { closeDrawer(); toast('Lagret'); render(); });
      });
    var form = $('drawerForm'), F = function (n) { return form.querySelector('[name="' + n + '"]'); };
    var keep = function () { vs[at].emne = F('emne').value; vs[at].tekst = F('tekst').value; if (at > 0) vs[at].kommentar = F('kommentar').value.trim(); };
    var show = function () {
      var x = vs[at];
      F('emne').value = x.emne || ''; F('tekst').value = x.tekst || ''; F('kommentar').value = x.kommentar || '';
      $('tvKom').hidden = at === 0; $('tvDel').hidden = at === 0;
      $('tvTitle').textContent = at === 0 ? 'Hovedmal' + (vs.length > 1 ? ' (1 av ' + vs.length + ')' : '') : 'Variant ' + (at + 1) + ' av ' + vs.length;
      $('tvList').innerHTML = vs.length > 1 ? vs.map(function (v, i) { return '<button type="button" class="tv-num" data-tvi="' + i + '" aria-pressed="' + (i === at) + '"' + (v.kommentar ? ' title="' + esc(v.kommentar) + '"' : '') + '>' + (i + 1) + '</button>'; }).join('') : '<span class="empty">Ingen varianter</span>';
      $('tvPrev').disabled = at === 0; $('tvNext').disabled = at === vs.length - 1;
    };
    var go = function (i) { keep(); at = Math.max(0, Math.min(vs.length - 1, i)); show(); };
    $('tvPrev').addEventListener('click', function () { go(at - 1); });
    $('tvNext').addEventListener('click', function () { go(at + 1); });
    $('tvList').addEventListener('click', function (e) { var b = e.target.closest('[data-tvi]'); if (b) go(Number(b.dataset.tvi)); });
    $('tvAdd').addEventListener('click', function () { keep(); vs.push({ id: newKey(), emne: vs[at].emne, tekst: vs[at].tekst, kommentar: '' }); at = vs.length - 1; show(); F('kommentar').focus(); });
    $('tvDel').addEventListener('click', function () { if (at === 0) return; vs.splice(at, 1); at = Math.min(at, vs.length - 1); show(); });
    show();
  }

  // "Inviter foredragsholder" (on a workshop year) and "Inviter mentor" (on a project page).
  //   kind = foredragsholder | mentor, ctxId = the run ID or project ID (or '' from the template list).
  function invite(kind, ctxId, tplId) {
    var d = state.d, v = { navn: '', organisasjon: '', arrangement: '', dato: '', tid: '', sted: '', prosjekt: '', beskrivelse: '' }, date = '';
    var first = tplId ? byId('Maler', tplId) : null, lang = first ? first.spraak : 'no';
    if (kind === 'foredragsholder') {
      var r = byId('Runder', ctxId);
      if (r) { v.arrangement = seriesName(r.serie_id); date = r.dato; v.tid = r.tid || ''; v.sted = r.sted || ''; }
    } else {
      var p = byId('Prosjekter', ctxId);
      if (p) { v.prosjekt = p.tittel || p.kortnavn; v.beskrivelse = p.maal || ''; }
      var next = d.Runder.filter(function (x) { var s = byId('Serier', x.serie_id); return s && s.type === 'mentormote' && !runHeld(x) && x.status !== 'avlyst' && x.dato && x.dato >= today(); })
        .sort(function (a, b) { return a.dato < b.dato ? -1 : 1; })[0];
      if (next) { v.arrangement = seriesName(next.serie_id); date = next.dato; v.tid = next.tid || ''; v.sted = next.sted || ''; }
      var pm = p && projMentors(p)[0], mentor = pm && (contactOf(pm.navn) || {});   // v26: from the people list
      if (pm) { v.navn = pm.navn; v.epost = pm.epost || mentor.epost || ''; v.kontakt = mentor.id || ''; }
    }
    var tpls = function (l) { return d.Maler.filter(function (m) { return m.type === kind && m.spraak === l; }); };
    openDrawer('<h2>' + esc(TPL_TYPES[kind]) + '</h2>' +
      '<div class="grid2">' + field('Språk', 'spraak', '', 'select', Object.keys(LANGS).map(function (k) { return option(k, lang, LANGS[k]); }).join('')) +
        field('Mal', 'mal', '', 'select', '') +
        field('Kontakt', 'kontakt', '', 'select', option('', v.kontakt || '', '– Skriv navnet selv') + d.Kontakter.slice().sort(function (a, b) { return a.navn < b.navn ? -1 : 1; }).map(function (c) { return option(c.id, v.kontakt || '', c.navn); }).join('')) +
        field('Navn', 'navn', v.navn) + field('E-post', 'epost', v.epost || '', 'text') + field('Organisasjon', 'organisasjon', v.organisasjon || orgOf(v.navn)) + field('Arrangement', 'arrangement', v.arrangement) +
        field('Dato', 'dato', date, 'date') + field('Klokkeslett', 'tid', v.tid, 'time') + field('Sted', 'sted', v.sted) +
        (kind === 'mentor' ? field('Prosjekt', 'prosjekt', v.prosjekt) : '') + '</div>' +
      (kind === 'mentor' ? field('Kort om prosjektet', 'beskrivelse', v.beskrivelse, 'textarea') : '') +
      '<span class="group-h">Utkast <span class="hint">endre feltene over først, så kan du rette i teksten</span></span>' +
      field('Emne', 'emne_ut', '') + '<label class="f">Tekst<textarea name="tekst_ut" class="tall"></textarea></label>' +
      '<div class="actions"><span><a class="btn primary" id="mailOpen" href="#">Åpne i e-post</a> <button type="button" class="btn" id="mailCopy">Kopier tekst</button> <button type="button" class="btn ghost" id="mailCopySubj">Kopier emne</button></span><span><button type="button" class="btn ghost" data-close>Lukk</button></span></div>',
      function () { /* nothing to save */ });
    var form = $('drawerForm');
    var fillTplList = function () {
      var l = val(form, 'spraak'), list = tpls(l), sel = form.querySelector('[name="mal"]');
      // v28: each variant is its own choice ("Navn – variant 2 (2025)"); value = id|number
      var cur = first && first.spraak === l ? first.id + '|' + (tplPick(first).n - 1) : list.length ? list[0].id + '|0' : '';
      sel.innerHTML = list.length ? list.map(function (m) { return tplVariants(m).map(function (x, i) { return option(m.id + '|' + i, cur, m.navn + (i ? ' – variant ' + (i + 1) + (x.kommentar ? ' (' + x.kommentar + ')' : '') : '')); }).join(''); }).join('') : option('', '', 'Ingen maler på dette språket');
    };
    var build = function () {
      var mv = String(val(form, 'mal') || '').split('|'), m0 = byId('Maler', mv[0]), m = m0 ? tplVariants(m0)[Number(mv[1]) || 0] : null, l = val(form, 'spraak');
      var vals = { navn: val(form, 'navn'), organisasjon: val(form, 'organisasjon'), arrangement: val(form, 'arrangement'), dato: longDate(val(form, 'dato'), l), tid: val(form, 'tid'), sted: val(form, 'sted'), prosjekt: val(form, 'prosjekt'), beskrivelse: val(form, 'beskrivelse') };
      form.querySelector('[name="emne_ut"]').value = m ? fillTpl(m.emne, vals) : '';
      form.querySelector('[name="tekst_ut"]').value = m ? fillTpl(m.tekst, vals) : '';
      link();
    };
    var link = function () { $('mailOpen').href = mailto(val(form, 'epost'), val(form, 'emne_ut'), form.querySelector('[name="tekst_ut"]').value); };
    form.addEventListener('input', function (e) { if (e.target.name === 'emne_ut' || e.target.name === 'tekst_ut') link(); else build(); });
    form.addEventListener('change', function (e) {
      if (e.target.name === 'spraak') fillTplList();
      if (e.target.name === 'kontakt') { var c = byId('Kontakter', e.target.value); if (c) { form.querySelector('[name="navn"]').value = c.navn; form.querySelector('[name="epost"]').value = c.epost || ''; form.querySelector('[name="organisasjon"]').value = c.enhet || ''; } }
      if (e.target.name !== 'emne_ut' && e.target.name !== 'tekst_ut') build();
    });
    $('mailCopy').addEventListener('click', function () { copyText(form.querySelector('[name="tekst_ut"]').value); });
    $('mailCopySubj').addEventListener('click', function () { copyText(val(form, 'emne_ut')); });
    fillTplList(); build();
  }


  // ---- v19: avklaringer (questions to settle for an activity year) -------------------------------
  // An avklaring is a task with type 'avklaring'. It is ticked by giving the answer (Oppgaver.svar).
  // spoer = who to ask ('' = Linn herself), felt = its field name in e-mail templates ({honorar}),
  // auto_svar = 'dato' / 'sted' = answered by the year's own fields (set by the back end).
  // Tasks that need an answer have the avklaring in "laases_opp_av", like any other task they wait for;
  // the page shows those links as "trenger: …" and the others as "etter: …".
  function isAvk(t) { return !!t && t.type === 'avklaring'; }
  function avkWho(t) { return isAvk(t) && !t.auto_svar ? String(t.spoer || '').trim() : ''; }
  // An open avklaring that someone else has to answer (shown under "Venter på noen" / "Snakk med").
  function avkAsks(t) { return isAvk(t) && openTask(t) && !!avkWho(t); }
  function runOf(t) { return t && t.runde_id ? byId('Runder', t.runde_id) : null; }
  function runName(r) { var s = r && byId('Serier', r.serie_id); return r ? (s ? s.navn : 'Aktivitet') + ' ' + r.aar : ''; }
  // Earlier answers to the same question (same activity, same question or field), last year first.
  function avkEarlier(t) {
    var r = runOf(t), s = r && byId('Serier', r.serie_id);
    if (!s) return [];
    var root = seriesRoot(s), q = String(t.tittel || '').trim().toLowerCase();
    return state.d.Oppgaver.filter(function (x) {
      if (!isAvk(x) || !x.svar || x.id === t.id || x.runde_id === t.runde_id) return false;
      var xr = runOf(x); if (!xr || seriesRootId(xr.serie_id) !== root) return false;
      return String(x.tittel || '').trim().toLowerCase() === q || (t.felt && x.felt === t.felt);
    }).map(function (x) { return { aar: runOf(x).aar, svar: x.svar }; })
      .sort(function (a, b) { return a.aar < b.aar ? 1 : a.aar > b.aar ? -1 : 0; });
  }
  // {field: answer} for one activity year, for e-mail templates.
  function avkVars(r) {
    var v = {};
    if (!r) return v;
    state.d.Oppgaver.forEach(function (t) { if (t.runde_id === r.id && isAvk(t) && t.felt && t.svar) v[t.felt] = t.svar; });
    return v;
  }
  // Template fields with no value yet ({honorar} with no answer): shown as "mangler …".
  function missingFields(text, v) {
    var out = [];
    String(text || '').replace(/\{([\wæøåÆØÅ]+)\}/g, function (m, k) { if ((v[k] == null || v[k] === '') && out.indexOf(k) < 0) out.push(k); return m; });
    return out;
  }

  // ---- v19: provisional date: a year with no date yet uses last year's date + 1 year ----
  function prevRun(r) {
    var s = byId('Serier', r.serie_id); if (!s) return null;
    var root = seriesRoot(s);
    return state.d.Runder.filter(function (x) { return x.id !== r.id && x.dato && Number(x.aar) < Number(r.aar) && seriesRootId(x.serie_id) === root; })
      .sort(function (a, b) { return a.aar < b.aar ? 1 : -1; })[0] || null;
  }
  function provDate(r) {
    if (!r || r.dato) return '';
    var p = prevRun(r); if (!p) return '';
    return addMonthsC(p.dato, 12 * (Number(r.aar) - Number(p.aar)));
  }
  // A task deadline counted from the provisional date (shown with ~, never saved).
  function provDue(t) {
    if (t.frist || String(t.mal_dager || '') === '' || t.mal_fra) return '';
    var pd = provDate(runOf(t));
    return pd ? addDays(pd, Number(t.mal_dager) || 0) : '';
  }

  // ---- v19: delmål that wait for other delmål ("# Panelister klare | -42 | etter: Dato, tid og sted klart") ----
  // A task in a delmål that waits is locked until those delmål are reached. Avklaringer are never
  // locked this way: they can be answered any time.
  function dmCache() { return state.dmc || (state.dmc = {}); }
  function runGroupsC(r) {
    var c = dmCache();
    if (!c[r.id]) { var s = byId('Serier', r.serie_id); c[r.id] = s ? runGroups(r, s) : []; }
    return c[r.id];
  }
  function dmWaits(t) {
    if (!t.runde_id || !t.delmaal || isAvk(t)) return [];
    var r = runOf(t); if (!r) return [];
    var gs = runGroupsC(r), g = gs.find(function (x) { return x.name === t.delmaal; });
    if (!g || !g.after.length) return [];
    return g.after.filter(function (n) { var a = gs.find(function (x) { return x.name === n; }); return a && !a.reached; });
  }
  // The words for what a task waits for: "etter: A, B" / "trenger: svar på C" / "etter delmål: D".
  function waitWords(t) {
    var bl = blockers(t), tasks = bl.filter(function (b) { return !isAvk(b); }), qs = bl.filter(isAvk), dm = dmWaits(t), out = [];
    if (tasks.length) out.push('etter: ' + tasks.map(function (b) { return b.tittel; }).join(', '));
    if (qs.length) out.push('trenger: ' + qs.map(function (b) { return b.felt || b.tittel; }).join(', '));
    if (dm.length) out.push('etter delmålet ' + dm.join(', '));
    return out.join(' · ');
  }

  // ---- v19: people to ask (the person popup and "Snakk med …") ----
  // ---- v21: people. Kontakter is the person database; project leaders and the people on projects count too ----
  // v29: {organisasjon} in e-mails = the organisation of the person the e-mail goes to (Personer).
  function orgOf(name) { var c = name ? contactOf(name) : null; return (c && c.enhet) || ''; }
  function sameName(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
  // "Venter på" and "Spør" hold names as text; several names are separated by commas.
  function whoList(v) { return splitList(v); }
  // v22: Kontakter is the person register. A row: navn (full name, kept as fornavn + etternavn), fornavn, etternavn,
  // bare_fornavn ('ja' / 'nei' / '' = default), meg ('ja' = Linn herself), enhet (organisasjon / enhet), rolle,
  // epost, telefon, allergier, emner, kjenner_via, notater, tagger, prosjekter, sist_kontakt.
  // Other places keep the person's name; the register is matched by name, and a change of name, e-mail or
  // allergies in the register is copied to every place the name is used (propagatePerson).
  function me() { return state.d.Kontakter.find(function (c) { return c.meg === 'ja'; }) || null; }
  function personName(c) { return c ? ([c.fornavn, c.etternavn].filter(Boolean).join(' ').trim() || String(c.navn || '').trim()) : ''; }
  function contactOf(name) {
    if (sameName(name, 'Meg')) return me();
    return state.d.Kontakter.find(function (c) { return sameName(c.navn, name) || sameName(personName(c), name); }) || null;
  }
  // "Kari Anne Nordmann" → fornavn "Kari Anne", etternavn "Nordmann" (a guess; can be changed in the form).
  function splitName(n) { var p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length < 2 ? { fornavn: p[0] || '', etternavn: '' } : { fornavn: p.slice(0, -1).join(' '), etternavn: p[p.length - 1] }; }
  function leaderOf(name) { return state.d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert' && sameName(p.leder, name); }); }
  function emailOf(name) {
    var c = contactOf(name); if (c && c.epost) return c.epost;
    var l = leaderOf(name)[0]; if (l && l.epost) return l.epost;
    var e = '';
    state.d.Prosjekter.forEach(function (p) { projContacts(p).forEach(function (x) { if (!e && x.epost && sameName(x.navn, name)) e = x.epost; }); });
    state.d.Runder.forEach(function (r) { panelOf(r).forEach(function (x) { if (!e && x.epost && sameName(x.navn, name)) e = x.epost; }); });
    return e;
  }
  // "Bruk bare fornavn": the register's bare_fornavn; else the v21 setting 'fornavn'; else ja for project leaders.
  function firstMap() { var m = jsonOf(state.d.Innstillinger.fornavn, {}); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
  function firstOnly(name) {
    var c = contactOf(name); if (c && c.bare_fornavn) return c.bare_fornavn === 'ja';
    var v = firstMap()[String(name || '').trim().toLowerCase()]; return v ? v === 'ja' : leaderOf(name).length > 0;
  }
  function shortPerson(name) {
    name = String(name || '').trim();
    var c = contactOf(name), full = c ? personName(c) : name;
    if (!firstOnly(name)) return full;
    return c && c.fornavn ? c.fornavn : full.split(/\s+/)[0];
  }
  // A name that opens the person popup (tab: 'gen', 'spor' or 'venter').
  function personLink(n, tab) { return '<button type="button" class="plink person" data-person="' + esc(n) + '"' + (tab ? ' data-pptab="' + tab + '"' : '') + '>' + esc(shortPerson(n)) + '</button>'; }
  function peopleLinks(v, tab) { return whoList(v).map(function (n) { return personLink(n, tab); }).join(', '); }
  function isKnown(n) { return peopleNames().some(function (x) { return sameName(x, n); }); }

  // v21: a field where you pick people (from Kontakter, project leaders and project people) as tags.
  // A name that isn't there yet is kept as you wrote it (dashed tag); the person popup can add it to Kontakter.
  // one = only one name (Spør). The names are saved comma separated, as before.
  function peopleField(label, name, value, one) {
    return '<div class="f pk"' + (one ? ' data-pkone="1"' : '') + '><span>' + esc(label) + '</span><input type="hidden" name="' + esc(name) + '" value="' + esc(whoList(value).join(', ')) + '">' +
      '<div class="pk-box"><span class="pk-chips"></span><input type="text" class="pk-in" list="pkList" placeholder="Skriv eller velg" autocomplete="off" aria-label="' + esc(label) + '"></div></div>';
  }
  function pkChip(n) { return '<span class="pk-chip' + (isKnown(n) ? '' : ' new') + '"' + (isKnown(n) ? '' : ' title="Ikke i Kontakter ennå"') + '>' + esc(n) + '<button type="button" data-pkx="' + esc(n) + '" aria-label="Fjern ' + esc(n) + '">✕</button></span>'; }
  function initPeopleFields() {
    var dr = $('drawer'); if (!dr || !dr.querySelector('.pk')) return;
    if (!$('pkList')) dr.insertAdjacentHTML('beforeend', peopleDatalist());
    dr.querySelectorAll('.pk').forEach(function (box) {
      if (box.dataset.pkok) return; box.dataset.pkok = '1';
      var hid = box.querySelector('input[type=hidden]'), inp = box.querySelector('.pk-in'), chips = box.querySelector('.pk-chips');
      var draw = function (list) { hid.value = list.join(', '); chips.innerHTML = list.map(pkChip).join(''); inp.hidden = !!box.dataset.pkone && list.length > 0; };
      var add = function () {
        var n = inp.value.replace(/,/g, ' ').replace(/\s+/g, ' ').trim(); if (!n) return;
        var known = peopleNames().find(function (x) { return sameName(x, n); }); if (known) n = known;
        var list = whoList(hid.value); if (!list.some(function (x) { return sameName(x, n); })) list.push(n);
        inp.value = ''; draw(box.dataset.pkone ? [n] : list);
      };
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } if (e.key === 'Backspace' && !inp.value) { var l = whoList(hid.value); l.pop(); draw(l); } });
      inp.addEventListener('change', add);
      chips.addEventListener('click', function (e) { var b = e.target.closest('[data-pkx]'); if (!b) return; e.preventDefault(); e.stopPropagation(); draw(whoList(hid.value).filter(function (x) { return !sameName(x, b.dataset.pkx); })); if (!inp.hidden) inp.focus(); });
      draw(whoList(hid.value));
    });
  }

  // Everyone with open avklaringer: [{name, list}] (optionally only for one activity year).
  function talkList(rid) {
    var by = {}, order = [];
    state.d.Oppgaver.forEach(function (t) {
      if (!avkAsks(t) || (rid && t.runde_id !== rid)) return;
      var k = avkWho(t).toLowerCase();
      if (!by[k]) { by[k] = { name: avkWho(t), list: [] }; order.push(k); }
      by[k].list.push(t);
    });
    return order.map(function (k) { return by[k]; });
  }
  function talkRow(p, where) {
    return '<div class="task talk"><span class="box"></span><div class="t" data-person="' + esc(p.name) + '" data-pptab="spor"><div class="tt">Snakk med ' + esc(shortPerson(p.name)) + ' (' + p.list.length + (p.list.length === 1 ? ' ting' : ' ting') + ')</div>' +
      '<div class="meta"><span>' + esc(where || uniq(p.list.map(function (t) { return runName(runOf(t)) || 'Generelt'; })).join(' og ')) + '</span></div></div><span></span></div>';
  }
  function uniq(list) { return list.filter(function (x, i) { return x && list.indexOf(x) === i; }); }
  // ---- v28: SPARK's own drop-down for fields with a suggestion list (replaces the browser's datalist bubbles) ----
  // Any <input list="…"> gets it the first time it is focused: the list attribute is taken off (so the browser shows
  // nothing) and the <datalist> options are shown in a box right under the field, filtered as you type.
  // ↑ ↓ and Enter pick, Esc closes. In the people lists (pkList, agPeople) a name already in Personer says
  // "✓ I Personer", and a name that isn't says "Ny person".
  var COMBO = { inp: null, items: [], at: -1 };
  function comboBox() {
    var b = $('combo');
    if (!b) { b = document.createElement('div'); b.id = 'combo'; b.className = 'combo'; b.hidden = true; b.setAttribute('role', 'listbox'); document.body.appendChild(b); }
    return b;
  }
  function comboOpts(inp) { var dl = document.getElementById(inp.dataset.combo); return dl ? Array.prototype.map.call(dl.options, function (o) { return o.value; }).filter(Boolean) : []; }
  function comboHide() { var b = $('combo'); if (b) b.hidden = true; COMBO.inp = null; }
  function comboShow(inp) {
    var box = comboBox(), typed = inp.value.trim(), q = typed.toLowerCase(), people = /^(pkList|agPeople)$/.test(inp.dataset.combo);
    var all = comboOpts(inp), list = all.filter(function (v) { return !q || v.toLowerCase().indexOf(q) >= 0; });
    list.sort(function (a, b) { return (a.toLowerCase().indexOf(q) !== 0) - (b.toLowerCase().indexOf(q) !== 0); });   // starts with the text first
    list = list.slice(0, 8);
    COMBO.inp = inp; COMBO.items = list; COMBO.at = -1;
    var exact = all.some(function (v) { return v.toLowerCase() === q; });
    var html = list.map(function (v, i) { return '<div class="combo-i" role="option" data-ci="' + i + '"><span>' + esc(v) + '</span>' + (people && contactOf(v) ? '<span class="combo-k">✓ I Personer</span>' : '') + '</div>'; }).join('');
    if (people && q && !exact && !contactOf(typed)) html += '<div class="combo-new">Ny person: «' + esc(typed) + '» legges i Personer når du lagrer</div>';
    if (!html || (list.length === 1 && list[0].toLowerCase() === q && !people)) { box.hidden = true; return; }
    box.innerHTML = html;
    var r = inp.getBoundingClientRect();
    box.style.left = Math.max(8, r.left) + 'px'; box.style.top = (r.bottom + 2) + 'px'; box.style.width = Math.max(r.width, 200) + 'px';
    box.hidden = false;
  }
  function comboPick(i) {
    var inp = COMBO.inp, v = COMBO.items[i]; if (!inp || v == null) return;
    inp.value = v; comboHide();
    inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  document.addEventListener('focusin', function (e) {
    var inp = e.target;
    if (!inp || inp.tagName !== 'INPUT') return;
    if (inp.getAttribute('list')) { inp.dataset.combo = inp.getAttribute('list'); inp.removeAttribute('list'); inp.setAttribute('autocomplete', 'off'); }
    if (inp.dataset.combo) comboShow(inp);
  });
  document.addEventListener('input', function (e) { if (e.target && e.target.dataset && e.target.dataset.combo && e.isTrusted) comboShow(e.target); });
  document.addEventListener('focusout', function (e) { if (e.target === COMBO.inp) setTimeout(function () { if (document.activeElement !== COMBO.inp) comboHide(); }, 150); });
  document.addEventListener('keydown', function (e) {
    if (!COMBO.inp || e.target !== COMBO.inp || $('combo').hidden) return;
    var n = COMBO.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); COMBO.at = n ? (COMBO.at + (e.key === 'ArrowDown' ? 1 : -1) + n) % n : -1; }
    else if (e.key === 'Enter' && COMBO.at >= 0) { e.preventDefault(); e.stopPropagation(); comboPick(COMBO.at); return; }
    else if (e.key === 'Escape') { e.stopPropagation(); comboHide(); return; }
    else return;
    $('combo').querySelectorAll('.combo-i').forEach(function (el, i) { el.classList.toggle('on', i === COMBO.at); });
  }, true);
  document.addEventListener('mousedown', function (e) { var it = e.target.closest && e.target.closest('.combo-i'); if (it) { e.preventDefault(); comboPick(Number(it.dataset.ci)); } });
  window.addEventListener('scroll', function () { if (COMBO.inp) comboShow(COMBO.inp); }, true);
  window.addEventListener('resize', comboHide);

  function peopleDatalist() { return '<datalist id="pkList">' + peopleNames().filter(function (n) { return n !== 'Meg'; }).map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>'; }

  // v22: where a person appears, each with a kind and a year: these show as automatic tags ("Panel 2026",
  // "Prosjektleder 2025"), so the register needs no tag per year. {k: kind, y: year, n: where, go: link}
  var PERSON_KINDS = ['Prosjektleder', 'Prosjektmedarbeider', 'Mentor', 'Tidligere mentor', 'Søker', 'Panel', 'Foredragsholder', 'Gjest', 'Agenda'];
  function personWhere(name) {
    var d = state.d, out = [], c = contactOf(name);
    var is = function (n) { return sameName(n, name) || (c && (sameName(n, c.navn) || sameName(n, personName(c)) || (c.meg === 'ja' && sameName(n, 'Meg')))); };
    d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert'; }).forEach(function (p) {
      if (is(p.leder)) out.push({ k: 'Prosjektleder', y: p.kull || '', n: p.kortnavn, go: 'prosjekt/' + p.id });
      projContacts(p).forEach(function (x) {   // v26: Mentor is a role in the people list
        if (!is(x.navn)) return;
        var k = x.rolle === 'Mentor' ? (pcActive(x) ? 'Mentor' : 'Tidligere mentor') : 'Prosjektmedarbeider';
        out.push({ k: k, r: (k === 'Prosjektmedarbeider' ? x.rolle || '' : '') + (k === 'Prosjektmedarbeider' && !pcActive(x) ? ' (tidligere)' : ''), y: p.kull || '', n: p.kortnavn, go: 'prosjekt/' + p.id });
      });
    });
    d.Søkere.forEach(function (a) { if (is(a.leder)) out.push({ k: 'Søker', y: a.soknadsaar || '', n: a.kortnavn, go: 'sokere' }); });
    d.Runder.filter(function (r) { return r.arkivert !== 'ja'; }).forEach(function (r) {
      var pl = panelOf(r);
      pl.forEach(function (x) { if (is(x.navn)) out.push({ k: x.rolle === 'taler' ? 'Foredragsholder' : 'Panel', r: [x.svar || '', panelResText(pl, x)].filter(Boolean).join(' · '), y: r.aar || '', n: runName(r), go: 'runde/' + r.id }); });   // v30: reserve link
      guestsOf(r).forEach(function (g) { if (is(g.navn)) out.push({ k: 'Gjest', y: r.aar || '', n: runName(r), go: 'runde/' + r.id }); });
    });
    (d.Agendaer || []).forEach(function (ag) {
      if (!agRows(ag).some(function (x) { return is(x.ansvarlig); })) return;
      var s = byId('Serier', ag.serie_id); out.push({ k: 'Agenda', y: '', n: (s ? s.navn + ': ' : '') + (ag.navn || 'Agenda'), go: s ? 'serie/' + s.id : 'hendelser' });
    });
    return out;
  }
  function whereTags(where) { return uniq(where.map(function (w) { return w.k + (w.y ? ' ' + w.y : ''); })); }
  function autoChips(where, max) {
    var t = whereTags(where), more = max && t.length > max ? t.length - max : 0;
    return (max ? t.slice(0, max) : t).map(function (x) { return '<span class="chip c-info">' + esc(x) + '</span>'; }).join(' ') + (more ? ' <span class="dm-m">+' + more + '</span>' : '');
  }
  // Open things for a person: asks (Spør) and waits (Venter på).
  function personItems(name) {
    var d = state.d, c = contactOf(name), names = uniq([name, c && c.navn, c && personName(c), c && c.meg === 'ja' ? 'Meg' : '']);
    var is = function (n) { return names.some(function (x) { return sameName(x, n); }); };
    var word = new RegExp('(^|[^\\wæøåÆØÅ])(' + names.filter(function (x) { return x !== 'Meg'; }).map(function (x) { return String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')($|[^\\wæøåÆØÅ])', 'i');
    var asks = [], waits = [];
    d.Oppgaver.forEach(function (t) {
      if (!openTask(t)) return;
      if (whoList(t.venter_paa).some(is)) waits.push({ t: t, kind: 'w' });
      else if (avkAsks(t) && is(avkWho(t))) asks.push({ t: t, kind: 'q' });
      else if (!isAvk(t) && word.test(t.tittel || '')) asks.push({ t: t, kind: 't' });
    });
    d.Runder.filter(function (r) { return r.arkivert !== 'ja'; }).forEach(function (r) {
      panelOf(r).forEach(function (x) { if (is(x.navn) && x.svar === 'Venter') waits.push({ r: r, x: x, kind: 'p' }); });
    });
    return { asks: asks, waits: waits };
  }
  // The three parts of a person (popup and person page): Generelt, Spør, Venter på.
  function personParts(name, page) {
    var c = contactOf(name), where = personWhere(name), mail = emailOf(name), it = personItems(name), texts = {};
    var shown = c ? personName(c) : name;
    var list = function (items, key) {
      var groups = {}, order = [], lines = [];
      items.forEach(function (x) { var g = x.r ? runName(x.r) : runName(runOf(x.t)) || (x.t.prosjekt_id ? shortName(x.t.prosjekt_id) : 'Generelt'); if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(x); });
      var html = order.map(function (g) {
        lines.push(g + ':');
        return '<div class="pp-g"><span class="group-h">' + esc(g) + '</span>' + groups[g].map(function (x) {
          if (x.kind === 'p') {
            var what = x.x.rolle === 'taler' ? 'å holde innlegg' : 'panelet';
            lines.push('- Svar om ' + what);
            return '<button type="button" class="pp-item" data-ppgo="runde/' + esc(x.r.id) + '"><span class="box"></span><span><b>Svar om ' + what + '</b><small class="was">E-post sendt ' + esc(fmtDate(x.x.sendt)) + (x.x.purres ? ' · purres ' + esc(fmtDateW(x.x.purres)) : '') + '</small></span></button>';
          }
          var t = x.t, ear = x.kind === 'q' ? avkEarlier(t)[0] : null;
          lines.push('- ' + t.tittel);
          return '<button type="button" class="pp-item" data-ppopen="' + esc(t.id) + '"><span class="box' + (x.kind === 'q' ? ' q">?' : '">') + '</span><span><b>' + esc(t.tittel) + '</b>' +
            (ear ? '<small class="was">I fjor: ' + esc(ear.svar) + '</small>' : x.kind === 'w' ? '<small class="was">' + (t.status === 'Venter på' ? 'Venter på svar' : esc(statusLabel(t.status))) + (t.oppfolging ? ' · minnes på ' + esc(fmtDateW(t.oppfolging)) : '') + '</small>' : '') + '</span></button>';
        }).join('') + '</div>';
      }).join('');
      texts[key] = 'Til ' + shortPerson(name) + ':\n' + lines.join('\n');
      return html;
    };
    var info = function (l, v) { return v ? '<div><span class="dm-m">' + l + '</span><span>' + v + '</span></div>' : ''; };
    var first = c ? (c.fornavn || splitName(shown).fornavn) : splitName(shown).fornavn;
    var gen = vurdPerson(name) + '<div class="pp-info">' +
      info('E-post', mail ? '<a href="' + esc(mailto(mail, '', '', '')) + '">' + esc(mail) + '</a>' : '') +
      info('Telefon', c && c.telefon ? '<a href="tel:' + esc(String(c.telefon).replace(/\s/g, '')) + '">' + esc(c.telefon) + '</a>' : '') +
      info('Organisasjon', c && c.enhet ? esc(c.enhet) : '') + info('Rolle', c && c.rolle ? esc(c.rolle) : '') +
      info('Er med som', where.length ? autoChips(where) : '') +
      info('Tagger', c && tagsOf(c).length ? tagChips(c) : '') +
      info('Allergier', c && c.allergier ? esc(c.allergier) : '') + info('Temaer', c && c.emner ? esc(c.emner) : '') + info('Kompetanse', c && c.kompetanse ? esc(c.kompetanse) : '') +
      info('Kjenner via', c && c.kjenner_via ? esc(c.kjenner_via) : '') + info('Sist kontakt', c && c.sist_kontakt ? esc(fmtDate(c.sist_kontakt)) : '') +
      (page && c && c.notater ? info('Notater', esc(c.notater)) : '') + '</div>' +
      (where.length ? '<div class="pp-g"><span class="group-h">Er med i</span>' + where.map(function (w) { return '<button type="button" class="pp-item" data-ppgo="' + esc(w.go) + '"><span></span><span><b>' + esc(w.n) + '</b><small class="was">' + esc(w.k + (w.r && w.r !== w.k ? ' · ' + w.r : '') + (w.y ? ' · ' + w.y : '')) + '</small></span></button>'; }).join('') + '</div>' : '') +
      (first && first !== shown ? '<label class="check"><input type="checkbox" data-ppfirst="' + esc(name) + '"' + (firstOnly(name) ? ' checked' : '') + '> Bruk bare fornavn (' + esc(first) + ')</label>' : '') +
      (!c ? '<p class="empty">' + esc(name) + ' er ikke i registeret ennå.</p>' : '') +
      (page && c ? '' : '<div class="row wrap">') + (page && c ? '' : c ? '<button type="button" class="btn small" data-ppedit="' + esc(c.id) + '">Rediger</button>' + (page ? '' : '<button type="button" class="btn small ghost" data-ppgo="person/' + esc(c.id) + '">Åpne personsiden</button>') : '<button type="button" class="btn small" data-ppadd="' + esc(name) + '">Legg til i registeret</button>') + (page && c ? '' : '</div>');
    var parts = [['gen', 'Generelt', gen],
      ['spor', 'Spør' + (it.asks.length ? ' (' + it.asks.length + ')' : ''), it.asks.length ? list(it.asks, 'spor') + '<div class="row wrap"><button type="button" class="btn small" data-ppcopy="spor">Kopier listen</button></div>' : '<div class="empty">Ingenting å spørre ' + esc(shortPerson(name)) + ' om nå.</div>'],
      ['venter', 'Venter på' + (it.waits.length ? ' (' + it.waits.length + ')' : ''), it.waits.length ? list(it.waits, 'venter') + '<div class="row wrap"><button type="button" class="btn small" data-ppcopy="venter">Kopier listen</button></div>' : '<div class="empty">Du venter ikke på noe fra ' + esc(shortPerson(name)) + ' nå.</div>']];
    return { name: shown, c: c, parts: parts, texts: texts };
  }
  // v21: the person popup (tabs Generelt, Spør, Venter på). v22: the same parts as the person page.
  function personPop(name, tab) {
    var x = personParts(name, false);
    tab = tab || 'gen';
    popClose();
    var wrap = document.createElement('div');
    wrap.id = 'pp';
    wrap.innerHTML = '<div class="pp-scrim" data-ppclose="1"></div><div class="pp" role="dialog" aria-label="' + esc(x.name) + '"><div class="pp-h"><h2>' + esc(x.name) + '</h2><button type="button" class="lk-x" data-ppclose="1" aria-label="Lukk">✕</button></div>' +
      '<span class="seg pp-tabs">' + x.parts.map(function (p) { return '<button type="button" data-pptabbtn="' + p[0] + '" aria-pressed="' + (p[0] === tab) + '">' + esc(p[1]) + '</button>'; }).join('') + '</span>' +
      x.parts.map(function (p) { return '<div class="pp-pane" data-pppane="' + p[0] + '"' + (p[0] === tab ? '' : ' hidden') + '>' + p[2] + '</div>'; }).join('') + '</div>';
    document.body.appendChild(wrap);
    state.ppTexts = x.texts;
  }
  // "Bruk bare fornavn" (popup and person page): saved on the person in the register (else in the setting 'fornavn').
  document.addEventListener('change', function (e) {
    var cb = e.target.closest && e.target.closest('[data-ppfirst]'); if (!cb) return;
    var name = cb.dataset.ppfirst, c = contactOf(name), v = cb.checked ? 'ja' : 'nei';
    var done = function () { toast(cb.checked ? 'Bruker bare fornavnet' : 'Bruker hele navnet'); };
    state.keepScroll = true;
    if (c) { c.bare_fornavn = v; render(); save('Kontakter', [{ id: c.id, bare_fornavn: v }]).then(done); return; }
    var m = firstMap(); m[String(name).trim().toLowerCase()] = v;
    state.d.Innstillinger.fornavn = JSON.stringify(m); render();
    api('api_saveSettings', { fornavn: JSON.stringify(m) }).then(function (st) { if (st) state.d.Innstillinger = st; done(); }).catch(fail);
  });

  // ---- v22: the register keeps everything in step ----
  // Adds people who aren't in the register yet (and fills in an empty e-mail / allergy on those who are).
  // list = [{navn, epost, allergier, enhet}]. Never changes a name or overwrites something already written.
  function ensurePeople(list) {
    var rows = [];
    (list || []).forEach(function (x) {
      var n = String(x && x.navn || '').trim(); if (!n || sameName(n, 'Meg')) return;
      var c = contactOf(n);
      if (!c) {
        if (rows.some(function (y) { return !y.id && sameName(y.navn, n); })) return;
        var nm = splitName(n), fm = firstMap()[n.toLowerCase()];
        rows.push({ navn: n, fornavn: nm.fornavn, etternavn: nm.etternavn, epost: x.epost || '', allergier: x.allergier || '', enhet: x.enhet || '', bare_fornavn: fm || '' });
        return;
      }
      var r = { id: c.id }, ch = false;
      ['epost', 'allergier', 'enhet'].forEach(function (k) { if (!c[k] && x[k]) { r[k] = x[k]; ch = true; } });
      if (ch && !rows.some(function (y) { return y.id === c.id; })) rows.push(r);
    });
    return rows.length ? save('Kontakter', rows) : Promise.resolve();
  }
  function namesOf() { var out = []; [].forEach.call(arguments, function (v) { whoList(v).forEach(function (n) { out.push({ navn: n }); }); }); return out; }
  // After a person is changed in the register: the new name, e-mail and allergies are copied to every place
  // that uses the old name (project leader, project people, applicants, panel, speakers, guests, tasks, agendas).
  // before = the person as it was ({navn, epost, allergier}); c = the person now.
  function propagatePerson(before, c) {
    var d = state.d, old = String(before && before.navn || '').trim(), nn = personName(c) || c.navn;
    if (!old) return Promise.resolve();
    var ren = !sameName(old, nn), mE = c.epost !== undefined && (before.epost || '') !== (c.epost || '') && !!c.epost, mA = c.allergier !== undefined && (before.allergier || '') !== (c.allergier || '');
    if (!ren && !mE && !mA) return Promise.resolve();
    var hit = function (n) { return sameName(n, old); };
    var swap = function (v) { var l = whoList(v), ch = false; l = l.map(function (n) { if (hit(n)) { ch = true; return nn; } return n; }); return ch ? l.join(', ') : null; };
    var rows = { Prosjekter: [], 'Søkere': [], Runder: [], Oppgaver: [], Agendaer: [] };
    d.Prosjekter.forEach(function (p) {
      var r = { id: p.id }, ch = false;
      if (hit(p.leder)) {
        if (ren) { r.leder = nn; ch = true; }
        if (mE && (!p.epost || p.epost === before.epost)) { r.epost = c.epost; ch = true; }
        if (mA) { r.leder_allergier = c.allergier || ''; ch = true; }
      }
      var l = projContacts(p), lc = false;
      l.forEach(function (x) { if (hit(x.navn)) { if (ren) x.navn = nn; if (mE) x.epost = c.epost; if (mA) x.allergier = c.allergier || ''; lc = true; } });
      if (lc) { r.kontakter = JSON.stringify(l); ch = true; }
      if (ch) rows.Prosjekter.push(r);
    });
    d.Søkere.forEach(function (a) {
      if (!hit(a.leder)) return;
      var r = { id: a.id }, ch = false;
      if (ren) { r.leder = nn; ch = true; }
      if (mE && (!a.epost || a.epost === before.epost)) { r.epost = c.epost; ch = true; }
      if (ch) rows['Søkere'].push(r);
    });
    d.Runder.forEach(function (rr) {
      var r = { id: rr.id }, ch = false, pl = panelOf(rr), gl = guestsOf(rr), pc = false, gc = false;
      pl.forEach(function (x) { if (hit(x.navn)) { if (ren) x.navn = nn; if (mE) x.epost = c.epost; pc = true; } });
      gl.forEach(function (x) { if (hit(x.navn)) { if (ren) x.navn = nn; if (mA) x.allergier = c.allergier || ''; gc = true; } });
      if (pc && ren) pl = dupPanel(pl).list;   // v33: no doubles after a rename / merge
      if (gc && ren) gl = dupGuests(gl).list;
      if (pc) { r.panel = JSON.stringify(pl); ch = true; }
      if (gc) { r.gjester = JSON.stringify(gl); ch = true; }
      if (ch) rows.Runder.push(r);
    });
    if (ren) {
      d.Oppgaver.forEach(function (t) {
        var r = { id: t.id }, ch = false;
        ['venter_paa', 'spoer', 'personer'].forEach(function (k) { var v = swap(t[k]); if (v !== null) { r[k] = v; ch = true; } });
        if (t.gruppe === 'personer') { var tk = taskTicks(t); Object.keys(tk).forEach(function (k) { if (hit(k)) { tk[nn] = tk[k]; delete tk[k]; r.avkrysset = JSON.stringify(tk); ch = true; } }); }
        if (ch) rows.Oppgaver.push(r);
      });
      (d.Agendaer || []).forEach(function (ag) {
        var l = agRows(ag), ch = false;
        l.forEach(function (x) { if (hit(x.ansvarlig)) { x.ansvarlig = nn; ch = true; } });
        if (ch) rows.Agendaer.push({ id: ag.id, rader: JSON.stringify(l) });
      });
      var m = firstMap(); if (m[old.toLowerCase()]) { m[nn.toLowerCase()] = m[old.toLowerCase()]; delete m[old.toLowerCase()]; api('api_saveSettings', { fornavn: JSON.stringify(m) }).then(function (st) { if (st) state.d.Innstillinger = st; }).catch(fail); }
    }
    var n = 0;
    return Object.keys(rows).reduce(function (pr, tab) {
      if (!rows[tab].length) return pr;
      n += rows[tab].length;
      return pr.then(function () { return save(tab, rows[tab]); });
    }, Promise.resolve()).then(function () { return n; });
  }

  function popClose() { var p = $('pp'); if (p) p.remove(); }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-ppclose], [data-ppopen], [data-ppcopy], [data-person], [data-pptabbtn], [data-ppgo], [data-ppedit], [data-ppadd]');
    if (!el) return;
    e.stopPropagation(); e.preventDefault();
    if (el.dataset.person) { personPop(el.dataset.person, el.dataset.pptab); return; }
    if (el.dataset.ppcopy) { copyText((state.ppTexts || {})[el.dataset.ppcopy] || ''); return; }
    if (el.dataset.pptabbtn) {
      var pp = el.closest('.pp');
      pp.querySelectorAll('[data-pptabbtn]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === el)); });
      pp.querySelectorAll('[data-pppane]').forEach(function (x) { x.hidden = x.dataset.pppane !== el.dataset.pptabbtn; });
      return;
    }
    popClose();
    if (el.dataset.ppopen) editTask(el.dataset.ppopen);
    if (el.dataset.ppgo) location.hash = '#' + el.dataset.ppgo;
    if (el.dataset.ppedit) editContact(el.dataset.ppedit);
    if (el.dataset.ppadd) editContact(null, { navn: el.dataset.ppadd, epost: emailOf(el.dataset.ppadd) });
  }, true);


  // ---- v19: Oversikt ("Oversikt 1": this week, who you wait for, what's coming) ----------------
  function weekEnd(d) { return addDays(d, 7 - weekday(d)); }
  function todoTasks() {
    return state.d.Oppgaver.filter(function (x) { return openTask(x) && !isLocked(x) && x.status !== 'Venter på' && x.type !== 'notater' && !avkAsks(x); });
  }
  function waitingTasks() { return state.d.Oppgaver.filter(function (x) { return openTask(x) && x.status === 'Venter på'; }); }
  function pageOverview() {
    var d = state.d, t = today(), sun = weekEnd(t), nextSun = addDays(sun, 7);
    var todo = todoTasks();
    var before = sortTasks(todo.filter(function (x) { return x.frist && x.frist < t; }));
    var rest = sortTasks(todo.filter(function (x) { return x.frist && x.frist >= t && x.frist <= sun; }));
    var next = sortTasks(todo.filter(function (x) { return x.frist && x.frist > sun && x.frist <= nextSun; }));
    var talks = talkList(), waits = waitingTasks();
    var review = d.Innstillinger.gjennomgang_aapen === 'ja';
    var n = before.length + rest.length + talks.length;
    var row = function (x) { return taskRow(x, { soft: true, src: true }); };
    return head('Oversikt', fmtLong(t), '<a class="btn primary" href="#uke">Ukentlig gjennomgang</a>') +
      (review ? '<div class="banner"><div><b>Gjennomgang ved årsskiftet</b> · tid for å flytte prosjektene til neste fase.</div><a class="btn primary" href="#gjennomgang">Start gjennomgangen</a></div>' : '') +
      soonCards() +
      '<div class="greet">Denne uka: ' + n + (n === 1 ? ' ting' : ' ting') + ' å gjøre og ' + waits.length + ' som venter på svar.</div>' +
      '<div class="now2">' +
        '<section class="panel"><h2>Denne uka</h2>' +
          (before.length ? '<div class="sub2">Fra før</div><div class="tasklist">' + before.map(row).join('') + '</div>' : '') +
          '<div class="sub2">Resten av uka</div>' + (rest.length || talks.length ? '<div class="tasklist">' + rest.map(row).join('') + talks.map(function (p) { return talkRow(p); }).join('') + '</div>' : '<div class="empty">Ingen flere frister denne uka.</div>') +
          (next.length ? '<details class="dm"><summary><span>Neste uke (' + next.length + ')</span><span></span><span></span><span class="car" aria-hidden="true">▸</span></summary><div class="inner tasklist">' + next.map(row).join('') + '</div></details>' : '') +
        '</section>' +
        '<section class="panel"><h2>Venter på</h2>' + waitingPeople() + '</section>' +
      '</div>' + comingPanel();
  }
  // Shortcut cards: activities happening (or running) in the next two months.
  function soonRuns() {
    var t = today(), end = addDays(t, 61);
    return state.d.Runder.filter(function (r) { return r.arkivert !== 'ja' && r.status !== 'avlyst' && r.dato && !(runDone(r) && !runOpenTasks(r).length); }).map(function (r) {   // v44
      var s = byId('Serier', r.serie_id); if (!s) return null;
      var proc = artOf(s) === 'prosess', stop = proc ? r.sluttdato || r.dato : r.dato;
      if (r.dato > end) return null;   // v44: a past year stays until it is marked as gjennomført
      return { r: r, s: s, proc: proc, past: stop < t };
    }).filter(Boolean).sort(function (a, b) { return a.r.dato < b.r.dato ? -1 : 1; });
  }
  function soonCards() {
    var list = soonRuns();
    if (!list.length) return '';
    return '<div class="soon">' + list.map(function (x) {
      var r = x.r, tasks = state.d.Oppgaver.filter(function (o) { return o.runde_id === r.id; }), done = tasks.filter(function (o) { return !openTask(o); }).length;
      var pctN = tasks.length ? Math.round(done / tasks.length * 100) : 0;
      var when = x.proc ? (r.dato <= today() ? (r.sluttdato ? 'til ' + fmtDateW(r.sluttdato) : 'pågår') : 'fra ' + fmtDateW(r.dato)) : fmtDateW(r.dato) + (r.tid ? ' kl. ' + r.tid : '');
      if (x.past) return '<button type="button" class="sc sc-past ' + (x.proc ? 'k-pro' : 'k-arr') + '" data-go="etterarbeid/' + esc(r.id) + '"><span class="sk">Etterarbeid</span><span class="sn">' + esc(runName(r)) + '</span><span class="sd">var ' + esc(fmtDateW(x.proc ? r.sluttdato || r.dato : r.dato)) + '</span>' +
        '<span class="sm">' + (function () { var n = eaLeft(r, x.s); return n ? n + ' steg igjen' + (tasks.length > done ? ' · ' + (tasks.length - done) + ' oppgave' + (tasks.length - done === 1 ? '' : 'r') + ' ikke ferdig' : '') : 'Alt er grønt'; })() + '</span></button>';   // v44
      var left = x.proc && r.dato <= today() ? (r.sluttdato ? 'dag ' + (1 - daysLeft(r.dato)) + ' av ' + (daysBetween(r.dato, r.sluttdato) + 1) : '') : daysLeft(r.dato) === 0 ? 'i dag' : 'om ' + daysLeft(r.dato) + ' dager';
      return '<button type="button" class="sc ' + (x.proc ? 'k-pro' : 'k-arr') + '" data-go="runde/' + esc(r.id) + '"><span class="sk">' + (x.proc ? 'Prosess' : 'Arrangement') + '</span><span class="sn">' + esc(runName(r)) + '</span><span class="sd">' + esc(when) + '</span>' +
        '<span class="pbar"><i data-w="' + pctN + '"></i></span><span class="sm">' + done + ' av ' + tasks.length + ' oppgaver' + (left ? ' · ' + esc(left) : '') + '</span></button>';
    }).join('') + '</div>';
  }
  // "Venter på": one block per person: what you wait for and what to ask them.
  function waitingPeople() {
    var by = {}, order = [];
    var get = function (n) { var k = String(n || 'Ukjent').trim().toLowerCase(); if (!by[k]) { by[k] = { name: String(n || 'Ukjent').trim(), asks: [], waits: [] }; order.push(k); } return by[k]; };
    talkList().forEach(function (p) { get(p.name).asks = p.list; });
    waitingTasks().sort(function (a, b) { return (a.oppfolging || '9') < (b.oppfolging || '9') ? -1 : 1; }).forEach(function (t) { var w = whoList(t.venter_paa); (w.length ? w : ['']).forEach(function (n) { get(n).waits.push(t); }); });
    if (!order.length) return '<div class="empty">Du venter ikke på noen nå.</div>';
    return order.map(function (k) {
      var p = by[k];
      return '<div class="person"><b>' + personLink(p.name, p.asks.length ? 'spor' : 'venter') + '</b>' +
        p.asks.map(function (t) { return '<span class="meta t" data-task="' + esc(t.id) + '">' + esc((runName(runOf(t)) ? runName(runOf(t)) + ': ' : '') + t.tittel) + '</span>'; }).join('') +
        p.waits.map(function (t) { return '<span class="meta t" data-task="' + esc(t.id) + '">' + esc(t.tittel) + (t.oppfolging ? ' <span class="why' + (t.oppfolging <= today() ? ' due' : '') + '">· minnes på ' + esc(fmtDateW(t.oppfolging)) + '</span>' : '') + '</span>'; }).join('') +
        (p.asks.length ? '<div><button type="button" class="btn small" data-person="' + esc(p.name) + '" data-pptab="spor">Se alt til ' + esc(shortPerson(p.name)) + '</button></div>' : '') + '</div>';
    }).join('');
  }
  // "Kommende to måneder": activities, deadlines, delmål and milestones as a plain list per month.
  function comingPanel() {
    var t = today(), end = addDays(t, 61), items = [];
    var addI = function (dt, kind, name, sub, go) { if (dt && dt >= t && dt <= end) items.push({ dt: dt, kind: kind, name: name, sub: sub || '', go: go || '' }); };
    state.d.Runder.filter(function (r) { return r.arkivert !== 'ja' && r.status !== 'avlyst'; }).forEach(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return;
      var proc = artOf(s) === 'prosess', signed = state.d.Deltakelse.filter(function (a) { return a.runde_id === r.id && (a.status === 'Påmeldt' || a.status === 'Deltatt'); }).length;
      if (!runHeld(r)) {
        if (proc) { addI(r.dato, 'Start', runName(r), '', 'runde/' + r.id); addI(r.sluttdato, 'Slutt', runName(r), '', 'runde/' + r.id); }
        else addI(r.dato, 'Arrangement', runName(r), [r.tid ? 'kl. ' + r.tid : '', signed ? signed + ' påmeldt' : ''].filter(Boolean).join(' · '), 'runde/' + r.id);
      }
      var dates = runDeadlineDates(r, s);
      deadlineList(s).forEach(function (f) {
        var mem = dlMembers(f, r), lev = (dlState(r)[f.id] || {}).levert || {};
        addI(dates[f.id], 'Frist', f.navn + ' (' + runName(r) + ')', mem.length ? mem.filter(function (m) { return lev[m.id]; }).length + ' av ' + mem.length + ' levert' : '', 'runde/' + r.id);
      });
      runGroupsC(r).forEach(function (g) { if (!g.reached) addI(g.due, 'Delmål', runName(r) + ': ' + g.name, g.done + ' av ' + g.tasks.length + ' gjort', 'runde/' + r.id); });
    });
    var Y = Number(t.slice(0, 4));
    [Y, Y + 1].forEach(function (y) {
      msAll().forEach(function (m) {
        var due = monthEnd(y, m.maaned);
        if (m.nivaa === 'program') { var st = msProgram(m, y); if (!st.reached) addI(due, 'Milepæl', m.navn, 'Programmet', ''); return; }
        var who = msProjects(m, y).filter(function (p) { return p.fase !== 'Arkivert'; });
        if (!who.length) return;
        var ok = who.filter(function (p) { return msProject(m, p).reached; }), miss = who.filter(function (p) { return !msProject(m, p).reached; });
        addI(due, 'Milepæl', m.navn, [ok.map(function (p) { return p.kortnavn; }).join(', '), miss.length ? miss.map(function (p) { return p.kortnavn; }).join(', ') + ' mangler' : ''].filter(Boolean).join(' · '), '');
      });
    });
    items.sort(function (a, b) { return a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0; });
    var months = [];
    items.forEach(function (x) { var k = x.dt.slice(0, 7); if (!months.length || months[months.length - 1].k !== k) months.push({ k: k, list: [] }); months[months.length - 1].list.push(x); });
    var day = function (dt) { return DL_DAYS[weekday(dt) - 1].slice(0, 3) + '. ' + Number(dt.slice(8, 10)) + '.'; };
    return '<section class="panel"><h2>Kommende to måneder</h2>' + (months.length ? months.map(function (m) {
      var mn = monthName(Number(m.k.slice(5, 7)));
      return '<div class="sub2">' + esc(mn.charAt(0).toUpperCase() + mn.slice(1)) + (m.k.slice(0, 4) !== t.slice(0, 4) ? ' ' + m.k.slice(0, 4) : '') + '</div><div class="dl">' + m.list.map(function (x) {
        return '<div class="d">' + esc(day(x.dt)) + '</div><div class="e' + (x.go ? ' click" data-go="' + esc(x.go) : '') + '"><span class="kind">' + esc(x.kind) + '</span>' + esc(x.name) + (x.sub ? '<small>' + esc(x.sub) + '</small>' : '') + '</div>';
      }).join('') + '</div>';
    }).join('') : '<div class="empty">Ingenting de neste to månedene.</div>') +
      '<div class="row wrap"><a class="btn small" href="#kalender/frister">Alle frister</a></div></section>';
  }


  // ---- v19: Oppgaver ("Oppgaver 2": grouped by where the tasks belong) ----------------------------
  var KINDS = [['', 'Alle'], ['akt', 'Aktiviteter'], ['proj', 'Prosjekter'], ['gen', 'Generelt'], ['ide', 'Idéer']];
  function taskKind(x) {
    if (x.liste === 'Backlog' || (x.type === 'notater' && !x.frist && !x.liste)) return { k: 'ide', key: 'ide', name: 'Idéer' };
    if (x.runde_id) { var r = runOf(x); return { k: 'akt', key: 'r' + x.runde_id, name: r ? runName(r) : 'Aktivitet', r: r }; }
    if (x.prosjekt_id) return { k: 'proj', key: 'p' + x.prosjekt_id, name: shortName(x.prosjekt_id) || 'Prosjekt' };
    if (x.gruppe) return { k: 'proj', key: 'g' + x.gruppe, name: TASK_GROUPS[x.gruppe] || x.gruppe };
    return { k: 'gen', key: 'y' + (x.aar || ''), name: 'Generelt ' + (x.aar || '') };
  }
  function pageTasks() {
    var d = state.d, f = state.filters, t = today(), soon = addDays(t, 61);
    var q = (f.q || '').toLowerCase();
    var groups = {}, order = [];
    d.Oppgaver.forEach(function (x) {
      if (q && (x.tittel + ' ' + (x.notat || '') + ' ' + (x.svar || '')).toLowerCase().indexOf(q) < 0) return;
      var k = taskKind(x);
      if (f.kind && f.kind !== k.k) return;
      if (!groups[k.key]) { groups[k.key] = { k: k.k, key: k.key, name: k.name, r: k.r, open: [], waits: [], locked: [], done: [], talk: [] }; order.push(k.key); }
      var g = groups[k.key];
      if (!openTask(x)) g.done.push(x);
      else if (isLocked(x)) g.locked.push(x);
      else if (x.status === 'Venter på') g.waits.push(x);
      else g.open.push(x);
    });
    var talks = talkList();
    if (talks.length && (!f.kind || f.kind === 'gen') && !q) { groups.talk = { k: 'gen', key: 'talk', name: 'Samtaler', open: [], waits: [], locked: [], done: [], talk: talks }; order.unshift('talk'); }
    var runDate = function (g) { return g.r ? g.r.dato || provDate(g.r) || '9999' : '9999'; };
    var nWait = waitingTasks().length;
    var html = KINDS.slice(1).map(function (kk) {
      var gs = order.map(function (k) { return groups[k]; }).filter(function (g) { return g.k === kk[0] && (g.open.length || g.waits.length || g.locked.length || g.talk.length || (f.showDone && g.done.length)); });
      if (kk[0] === 'akt') gs.sort(function (a, b) { return runDate(a) < runDate(b) ? -1 : runDate(a) > runDate(b) ? 1 : 0; });
      if (kk[0] === 'proj') gs.sort(function (a, b) { return a.name.localeCompare(b.name, 'no'); });
      if (kk[0] === 'gen') gs.sort(function (a, b) { return a.key === 'talk' ? -1 : b.key === 'talk' ? 1 : a.key < b.key ? 1 : -1; });
      if (!gs.length) return '';
      return '<section class="panel"><h2>' + kk[1] + '</h2>' + gs.map(function (g) {
        var late = g.open.some(isLate), rd = g.r && (g.r.dato || provDate(g.r));
        var auto = late || (g.k === 'akt' && g.open.length > 0 && !!rd && rd <= soon && (g.r.sluttdato || rd) >= t);
        var isOpen = (f.grpOpen || {})[g.key] != null ? f.grpOpen[g.key] : auto;
        var shown = g.open.length + g.waits.length + g.talk.length;
        var lockedHtml = !g.locked.length ? '' : f.showLocked ? sortTasks(g.locked).map(function (x) { return taskRow(x, { soft: true, noProject: true }); }).join('') :
          '<details class="dm"><summary><span class="why">+ ' + g.locked.length + ' som venter på noe annet</span><span></span><span></span><span class="car" aria-hidden="true">▸</span></summary><div class="inner tasklist">' + sortTasks(g.locked).map(function (x) { return taskRow(x, { soft: true, noProject: true }); }).join('') + '</div></details>';
        return '<details class="dm ogrp" data-ogrp="' + esc(g.key) + '"' + (isOpen ? ' open' : '') + '><summary><span><b>' + esc(g.name) + '</b></span><span></span><span class="dm-m">' + shown + '</span><span class="vb-btn" aria-hidden="true"></span></summary><div class="inner tasklist">' +
          g.talk.map(function (p) { return talkRow(p); }).join('') +
          sortTasks(g.open).map(function (x) { return taskRow(x, { soft: true, noProject: true }); }).join('') +
          sortTasks(g.waits).map(function (x) { return taskRow(x, { soft: true, noProject: true }); }).join('') +
          (f.showDone ? g.done.map(function (x) { return taskRow(x, { noProject: true }); }).join('') : '') + lockedHtml + '</div></details>';
      }).join('') + '</section>';
    }).join('');
    var tools = '<input type="search" class="search srch" id="fQ" placeholder="Søk i oppgaver" aria-label="Søk i oppgaver" value="' + esc(f.q || '') + '"><button class="btn" data-act="newtask">+ Ny oppgave</button>';
    return head('Oppgaver', '', tools) +
      '<div class="chips">' + KINDS.map(function (k) { return '<button type="button" class="fchip" data-kind="' + k[0] + '" aria-pressed="' + ((f.kind || '') === k[0]) + '">' + k[1] + '</button>'; }).join('') +
        (nWait ? '<a class="fchip" href="#oversikt">' + nWait + ' venter på svar →</a>' : '') +
        '<span class="ticks"><label class="check"><input type="checkbox" id="fDone"' + (f.showDone ? ' checked' : '') + '> Vis ferdige</label>' + lockedToggle() + '</span></div>' +
      (html || '<section class="panel"><div class="empty">' + (q ? 'Ingen oppgaver passer til søket.' : 'Ingen åpne oppgaver.') + '</div></section>');
  }
  // Remember which groups are open or closed (until the page is reloaded).
  document.addEventListener('toggle', function (e) {
    var el = e.target;
    if (!el.dataset || !el.dataset.ogrp) return;
    state.filters.grpOpen = state.filters.grpOpen || {};
    state.filters.grpOpen[el.dataset.ogrp] = el.open;
  }, true);


  // ---- v19: one activity year ---------------------------------------------------------------------
  function pageRun() {
    var d = state.d, r = byId('Runder', state.param);
    if (!r) return head('Fant ikke året') + '<a href="#hendelser">Tilbake</a>';
    var s = byId('Serier', r.serie_id);
    var att = d.Deltakelse.filter(function (x) { return x.runde_id === r.id; });
    var candidates = d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0 || att.some(function (x) { return x.prosjekt_id === p.id; }); });
    var tasks = d.Oppgaver.filter(function (t) { return t.runde_id === r.id; });
    var hasList = !!(s && (s.oppgavemal || typeListText(s.type)));
    var pd = provDate(r);
    var now = sortTasks(tasks.filter(function (t) { return openTask(t) && !isLocked(t) && t.status !== 'Venter på' && !avkAsks(t); }));
    var talks = talkList(r.id);
    var waits = sortTasks(tasks.filter(function (t) { return openTask(t) && (t.status === 'Venter på' || (avkAsks(t) && !isLocked(t))); }));
    var tools = (s ? '<button class="btn" data-expnew="' + esc(s.id + '|' + r.id) + '">Skriv erfaring</button>' : '') + (!r.dato ? '<button class="btn" data-act="editrun" data-id="' + esc(r.id) + '">Sett dato</button>' : '') + '<button class="btn" data-act="editrun" data-id="' + esc(r.id) + '">Rediger</button>' +
      '<button class="btn" data-act="newtask" data-run="' + esc(r.id) + '">+ Ny oppgave</button>' +
      (s ? '<button class="btn" data-tledit="' + esc(s.id) + '">Rediger oppgaver og delmål</button>' : '') +   // v28: moved from "Til denne aktiviteten"
      (runHeld(r) && panelOf(r).length ? '<button class="btn" data-act="reviewpanel" data-id="' + esc(r.id) + '">Vurder panelet</button>' : '') +   // v31
      (runHappened(r, s) ? '<button class="btn' + (r.status === 'ferdig' ? '' : ' primary') + '" data-go="etterarbeid/' + esc(r.id) + '">Etterarbeid</button>' : '');   // v44: replaces "Merk som gjennomført"
    var when = [r.dato ? fmtDateW(r.dato) + (r.sluttdato ? ' – ' + fmtDateW(r.sluttdato) : '') : '', r.tid ? 'kl. ' + r.tid : '', r.sted].filter(Boolean).join(' · ');
    var row = function (t) { return taskRow(t, { soft: true, noProject: true, dm: true }); };
    return '<div class="top"><div class="ptitle"><div class="short"><a href="#hendelser">Aktiviteter</a> / <button class="plink" data-go="serie/' + esc(s ? s.id : '') + '">' + esc(s ? s.navn : '') + '</button></div><h1>' + esc(runName(r) || 'Hendelse') + '</h1>' +
        '<div class="sub">' + (when ? esc(when) : pd ? '<span class="prov">Foreløpig dato: ' + esc(fmtDateW(pd)) + ' ' + esc(pd.slice(0, 4)) + '</span> (fjorårets + 1 år) · ingen tid eller sted ennå' : 'Ingen dato ennå') +
        ' · <span class="chip ' + (r.status === 'gjennomført' || r.status === 'ferdig' ? 'c-done' : 'c-info') + '">' + esc(r.status || 'planlagt') + '</span>' + (r.arkivert === 'ja' ? ' <span class="chip c-na">arkivert</span>' : '') + '</div></div>' +
        '<div class="tools">' + tools + '</div></div>' +
      '<div class="now2">' +
        '<section class="panel"><h2><span>Kan gjøres nå</span><span class="dm-m">' + (now.length + talks.length) + '</span></h2>' +
          (now.length || talks.length ? '<div class="tasklist">' + now.map(row).join('') + talks.map(function (p) { return talkRow(p, 'lages av seg selv · trykk for å se alt'); }).join('') + '</div>' :
            '<div class="empty">' + (tasks.length ? 'Ingenting å gjøre akkurat nå.' : hasList ? 'Ingen oppgaver ennå.' : 'Ingen oppgaver. Legg inn oppgaver og delmål på aktiviteten.') + '</div>' + (!tasks.length && hasList ? '<div class="row wrap"><button class="btn small" data-act="runtasks" data-id="' + esc(r.id) + '">Lag oppgaver fra listen</button></div>' : '')) + '</section>' +
        '<section class="panel"><h2><span>Venter på noen</span><span class="dm-m">' + waits.length + '</span></h2>' + (waits.length ? '<div class="tasklist">' + waits.map(row).join('') + '</div>' : '<div class="empty">Ingen venter på svar nå.</div>') + '</section>' +
      '</div>' +
      dmFlowPanel(r, s, tasks, hasList) +
      runPanelsHtml(r, s, tasks, att, candidates);
  }
  // ---- v20: which panels an activity year shows, in which order and on which side ----
  // Each entry: k = key, on = shown, w = 'hel' (full width), 'v' (left column) or 'h' (right column).
  // The top of the page (Kan gjøres nå, Venter på noen, the delmål flow) is always shown.
  var RUN_PANELS = [
    { k: 'avk', n: 'Avklaringer', on: 1, w: 'hel' },
    { k: 'sjekk', n: 'Sjekklister', on: 1, w: 'v' },   // v41
    { k: 'panel', n: 'Panelet', on: 0, w: 'v' },   // v28: was "Panel (kandidatliste)"
    { k: 'talere', n: 'Foredragsholdere', on: 0, w: 'v' },   // v21
    { k: 'frister', n: 'Frister', on: 0, w: 'h' },
    { k: 'agenda', n: 'Agenda', on: 0, w: 'h' },
    // v28: 'tider' (Tidspunkter) is now part of the agenda, and 'verktoy' (Til denne aktiviteten) is gone:
    // its buttons are in E-postmaler, Utgifter, Foredragsholdere, Prosjekter, Dokumenter and at the top of the page.
    { k: 'docs', n: 'Dokumenter', on: 0, w: 'v' },
    { k: 'maler', n: 'E-postmaler', on: 1, w: 'h' },   // v28: own panel (was part of Dokumenter)
    { k: 'gjester', n: 'Deltakere', on: 0, w: 'v' },   // v28: was Gjesteliste
    { k: 'mat', n: 'Mat og servering', on: 0, w: 'h' },
    { k: 'hvem', n: 'Prosjekter', on: 0, w: 'v' },     // v28: was "Hvem var med?"; ticked by default on Pitch
    { k: 'notater', n: 'Notater for dette året', on: 1, w: 'h' },
    { k: 'utgifter', n: 'Utgifter', on: 1, w: 'h' },
    { k: 'info', n: 'Generell info', on: 1, w: 'h' }
  ];
  var PANEL_SIDES = { hel: 'Hel bredde', v: 'Venstre', h: 'Høyre' };
  // Reads a saved list; panels it doesn't mention (added in a later version) get their default place.
  function panelList(json) {
    var saved = jsonOf(json, []), out = [];
    if (!Array.isArray(saved)) saved = [];
    saved.forEach(function (x) {
      var d = RUN_PANELS.find(function (p) { return p.k === (x && x.k); });
      if (d && !out.some(function (o) { return o.k === d.k; })) out.push({ k: d.k, n: d.n, on: x.on ? 1 : 0, w: PANEL_SIDES[x.w] ? x.w : d.w });
    });
    // v28: a list saved before E-postmaler had its own panel: E-postmaler goes right after Dokumenter, shown if Dokumenter is,
    // and a full-width Dokumenter becomes Venstre with E-postmaler on Høyre.
    var dk = out.find(function (o) { return o.k === 'docs'; });
    if (dk && saved.length && !out.some(function (o) { return o.k === 'maler'; })) {
      if (dk.w === 'hel') dk.w = 'v';
      out.splice(out.indexOf(dk) + 1, 0, { k: 'maler', n: 'E-postmaler', on: dk.on, w: 'h' });
    }
    RUN_PANELS.forEach(function (d, i) { if (!out.some(function (o) { return o.k === d.k; })) out.splice(Math.min(i, out.length), 0, { k: d.k, n: d.n, on: d.on, w: d.w }); });
    return out;
  }
  function panelJson(list) { return JSON.stringify(list.map(function (p) { return { k: p.k, on: p.on ? 1 : 0, w: p.w }; })); }
  function typePanels(type) { var m = typeListRow(type); return panelList(m ? m.paneler : ''); }
  // The activity's own choice, else its type's standard, else RUN_PANELS. The v19 "Har panel" tick counts as ticked.
  function seriesPanels(s) {
    var list = s && s.paneler ? panelList(s.paneler) : typePanels(s ? s.type : '');
    if (s && !s.paneler && s.panel === 'ja') list.forEach(function (p) { if (p.k === 'panel') p.on = 1; });
    // v28: Prosjekter is ticked by default on Pitch (when neither the activity nor the type has its own choice)
    if (isPitch(s) && !s.paneler && !(typeListRow(s.type) || {}).paneler) list.forEach(function (p) { if (p.k === 'hvem') p.on = 1; });
    return list;
  }
  // Does this year already hold something for the panel? Then it is shown even when not ticked.
  function panelHasData(k, r, s, att) {
    switch (k) {
      case 'avk': return state.d.Oppgaver.some(function (t) { return t.runde_id === r.id && isAvk(t); });
      case 'sjekk': return slTasks(r).length > 0 || slTemplates(s).length > 0;   // v41
      case 'panel': return panelOf(r).some(function (p) { return p.rolle !== 'taler'; });
      case 'talere': return panelOf(r).some(function (p) { return p.rolle === 'taler'; });
      case 'frister': return !!s && (deadlineList(s).length > 0 || Object.keys(ownDeadlines(r)).length > 0);
      case 'agenda': return !!s && agendasOf(s).length > 0;
      case 'docs': return !!s && (docsOf(s, r).length > 0 || !!s.guide);
      case 'maler': return !!s && templatesOf(s).length > 0;
      case 'gjester': return guestsOf(r).length > 0;
      case 'mat': return !!matOf(r).pa;
      case 'hvem': return att.length > 0;
      case 'notater': return !!r.notater;
      case 'utgifter': return state.d.Utgifter.some(function (u) { return u.runde_id === r.id; });
      case 'info': return !!s && (!!s.beskrivelse || expsFor(s, '').length > 0);
    }
    return false;
  }
  function runPanelHtml(k, r, s, tasks, att, candidates) {
    switch (k) {
      case 'avk': return avkPanel(r, tasks);
      case 'sjekk': return slPanel(r, s);   // v41
      case 'panel': return panelPanel(r);
      case 'talere': return panelPanel(r, 'taler');
      case 'frister': return s ? runDeadlinesPanel(r, s) : '';
      case 'agenda': return s ? agendaPanel(s, r) : '';
      case 'docs': return s ? docsPanel(s, r) : '';
      case 'maler': return s ? malerPanel(s, r) : '';
      case 'gjester': return guestPanel(r);
      case 'mat': return s ? matPanel(r, s) : '';
      case 'hvem': return s && isPitch(s) ? pitchAppsPanel(r) : attendPanel(r, att, candidates);   // v36
      case 'notater': return '<section class="panel"><h2>Notater for dette året</h2>' + (r.notater ? '<p class="pre">' + esc(r.notater) + '</p>' : '<div class="empty">Ingen notater. Klikk Rediger.</div>') + '</section>';
      case 'utgifter': return expensePanel(r);
      case 'info': return s ? '<section class="panel"><h2>Generell info</h2>' + (s.beskrivelse ? '<p class="pre">' + esc(s.beskrivelse) + '</p>' : '<div class="empty">Ingen generell info ennå.</div>') + expHtml(s, '') +
        '<div class="row wrap"><button type="button" class="btn small" data-expnew="' + esc(s.id + '|' + r.id) + '">+ Erfaring</button></div></section>' : '';   // v37
    }
    return '';
  }
  // Lays the panels out in order. Hel bredde takes a whole row. Panels marked Venstre / Høyre that come one
  // after another form a two-column block: the Venstre ones stack on the left, the Høyre ones on the right.
  // If a block only has one side, its panels are shared out over both columns.
  // The note on an unticked panel only shows once you have made a choice (for the activity or its type).
  function runPanelsHtml(r, s, tasks, att, candidates) {
    var tm = s ? typeListRow(s.type) : null, chosen = !!(s && (s.paneler || (tm && tm.paneler)));
    var shown = seriesPanels(s).map(function (p) {
      var data = !p.on && panelHasData(p.k, r, s, att);
      if (!p.on && !data) return null;
      var html = runPanelHtml(p.k, r, s, tasks, att, candidates);
      if (!html) return null;
      if (s && expsFor(s, 'panel:' + p.k).length) html = html.replace('</h2>', '</h2>' + expHtml(s, 'panel:' + p.k));   // v44: notes from Etterarbeid
      if (!p.on && chosen) html = html.replace('</h2>', '</h2><p class="empty pn-off">Ikke valgt for denne aktiviteten. Vises fordi det står noe her.</p>');
      return { w: p.w, html: html };
    }).filter(Boolean);
    // v28: inside a two-column block the panels are laid out like bricks after the page is drawn (masonry):
    // in list order, each panel goes into the column that is shortest at that moment (Venstre/Høyre decides
    // when they are equal). Before that (and on a phone, one column) they are in list order.
    var out = '', block = null;
    var flush = function () {
      if (!block) return;
      if (block.length === 1) { out += block[0].html; block = null; return; }
      var L = block.filter(function (x) { return x.w === 'v'; }), R = block.filter(function (x) { return x.w === 'h'; });
      if (!L.length || !R.length) { L = block.filter(function (x, i) { return i % 2 === 0; }); R = block.filter(function (x, i) { return i % 2 === 1; }); }
      var wrap = function (x) { return '<div class="mas-i" data-o="' + x.o + '" data-w="' + x.w + '">' + x.html + '</div>'; };
      out += '<div class="cols mas"><div class="cols1">' + L.map(wrap).join('') + '</div><div class="cols1">' + R.map(wrap).join('') + '</div></div>';
      block = null;
    };
    shown.forEach(function (p, i) {
      if (p.w === 'hel') { flush(); out += p.html; return; }
      block = block || [];
      block.push({ w: p.w, html: p.html, o: i });
    });
    flush();
    return out;
  }
  // v28: the masonry layout (see runPanelsHtml). Runs after each render and when the window changes size.
  function masonry() {
    var one = window.matchMedia('(max-width: 820px)').matches;   // the same width where .cols becomes one column
    document.querySelectorAll('.mas').forEach(function (box) {
      var cols = box.querySelectorAll(':scope > .cols1'); if (cols.length !== 2) return;
      var items = Array.prototype.slice.call(box.querySelectorAll('.mas-i')).sort(function (a, b) { return Number(a.dataset.o) - Number(b.dataset.o); });
      items.forEach(function (it) { it.remove(); });
      items.forEach(function (it) {
        if (one) { cols[0].appendChild(it); return; }
        var a = cols[0].offsetHeight, b = cols[1].offsetHeight;
        var pick = Math.abs(a - b) < 8 ? (it.dataset.w === 'h' ? 1 : 0) : a <= b ? 0 : 1;
        cols[pick].appendChild(it);
      });
    });
  }
  var masTimer = null;
  window.addEventListener('resize', function () { clearTimeout(masTimer); masTimer = setTimeout(function () { if (document.querySelector('.mas')) masonry(); }, 150); });
  // "Prosjekter" (v28, was "Hvem var med?"; moved out of pageRun in v20 so it can be ticked on and off).
  // v28: on a Mentormøte each project has "Inviter mentor" (moved from "Til denne aktiviteten").
  function attendPanel(r, att, candidates) {
    var as = byId('Serier', r.serie_id), mentor = !!as && as.type === 'mentormote';
    return '<section class="panel"><h2>Prosjekter</h2>' + (as ? linksToAttendance(as) : '') + (candidates.length ? candidates.map(function (p) {
      var a = att.find(function (x) { return x.prosjekt_id === p.id; });
      var isAlt = a && a.status === 'Alternativ';
      return '<div class="task"><span></span><div><div class="tt">' + esc(p.kortnavn) + '</div><div class="meta"><span class="ph">' + esc(p.fase) + '</span>' +
        (isAlt ? ' <span class="chip c-alt">◆ ' + esc(altText(a) || 'alternativ') + '</span> <button type="button" class="plink" data-altedit="' + esc(p.id) + '|' + esc(r.id) + '">endre</button>' : '') + '</div></div>' +
        (mentor ? '<div class="right att-r">' : '') + '<span class="seg att-seg" role="group" aria-label="Deltakelse ' + esc(p.kortnavn) + '">' + ['Påmeldt', 'Deltatt', 'Ikke møtt', 'Alternativ'].map(function (v) {   // v21: buttons, one click
          var on = !!a && a.status === v;
          return '<button type="button" data-attbtn="' + esc(p.id) + '" data-run="' + esc(r.id) + '" data-val="' + esc(on ? '' : v) + '" aria-pressed="' + on + '">' + esc(v) + '</button>';
        }).join('') + '</span>' + (mentor ? '<button class="btn small ghost" data-invite="mentor" data-id="' + esc(p.id) + '">Inviter mentor</button></div>' : '') + '</div>';
    }).join('') : '<div class="empty">Ingen aktive prosjekter.</div>') + '</section>';
  }
  // v36: on a pitch day the Prosjekter box lists this year's applicants on the Pitch step, without attendance buttons.
  function pitchApps(r) {
    return state.d.Søkere.filter(function (a) { return (!r.aar || a.soknadsaar === r.aar) && (a.status === 'Aktiv' || !a.status) && stepOf(a) === pitchStep(); })
      .sort(function (a, b) { return String(a.kortnavn || '').localeCompare(String(b.kortnavn || ''), 'nb', { numeric: true }); });
  }
  function pitchAppsPanel(r) {
    var l = pitchApps(r);
    return '<section class="panel"><h2>Prosjekter</h2>' + (l.length ? l.map(function (a) {
      var sl = slotOf(r, a.id), meta = [a.fakultet || '', sl ? 'pitch ' + slotText(sl) : ''].filter(Boolean).join(' · ');
      return '<div class="task"><span></span><div><div class="tt"><button type="button" class="plink" data-edit-applicant="' + esc(a.id) + '">' + esc(a.kortnavn) + '</button></div>' + (meta ? '<div class="meta">' + esc(meta) + '</div>' : '') + '</div></div>';
    }).join('') : '<div class="empty">Prosjektene vises her når de er satt til Pitch på Søkere.</div>') + '</section>';
  }
  // The panel picker in the activity form: tick, side and ↑ ↓, plus the type's standard.
  function panelPicker(s) {
    return '<div class="f"><span class="group-h">Paneler på årssiden</span>' +
      '<p class="empty">Kryss av det du vil ha på hvert år. «Kan gjøres nå», «Venter på noen» og delmålene er alltid øverst. Hel bredde går over hele siden. Venstre og Høyre: paneler som står etter hverandre i listen, legges i to kolonner. Et panel som ikke er valgt, vises likevel hvis det står noe i det.</p>' +
      '<p class="empty" id="pnSrc">' + (s.paneler ? 'Egne valg for denne aktiviteten.' : 'Følger standarden for typen.') + '</p>' +
      '<div class="pn-list" id="pnList">' + seriesPanels(s).map(pnRow).join('') + '</div>' +
      '<div class="row wrap"><button type="button" class="btn small ghost" id="pnType">Lagre som standard for typen</button><button type="button" class="btn small ghost" id="pnReset">Bruk standarden for typen</button></div></div>';
  }
  function pnRow(p) {
    return '<div class="pn-row" data-pn="' + esc(p.k) + '"><label class="check"><input type="checkbox"' + (p.on ? ' checked' : '') + '> ' + esc(p.n) + '</label>' +
      '<select aria-label="Plassering for ' + esc(p.n) + '">' + Object.keys(PANEL_SIDES).map(function (w) { return option(w, p.w, PANEL_SIDES[w]); }).join('') + '</select>' +
      '<span class="pn-mv"><button type="button" class="btn small ghost" data-pnmv="-1" aria-label="Flytt ' + esc(p.n) + ' opp">↑</button><button type="button" class="btn small ghost" data-pnmv="1" aria-label="Flytt ' + esc(p.n) + ' ned">↓</button></span></div>';
  }
  function pnRead() {
    return Array.prototype.map.call(document.querySelectorAll('#pnList .pn-row'), function (row) {
      var d = RUN_PANELS.find(function (p) { return p.k === row.dataset.pn; });
      return { k: d.k, n: d.n, on: row.querySelector('input').checked ? 1 : 0, w: row.querySelector('select').value };
    });
  }
  function initPanelPicker() {
    var list = document.getElementById('pnList'), form = document.getElementById('drawerForm');
    if (!list || !form) return;
    var typeOf = function () { var t = form.querySelector('[name="type"]'); return t ? t.value : ''; };
    list.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pnmv]'); if (!b) return;
      var row = b.closest('.pn-row'), up = b.dataset.pnmv === '-1';
      var other = up ? row.previousElementSibling : row.nextElementSibling;
      if (!other) return;
      if (up) list.insertBefore(row, other); else list.insertBefore(other, row);
      b.focus();
    });
    document.getElementById('pnType').addEventListener('click', function () {
      var type = typeOf(), m = typeListRow(type), row = { type: type, paneler: panelJson(pnRead()) };
      if (m) row.id = m.id;
      save('Typemaler', [row]).then(function () { toast('Lagret som standard for ' + (TYPE_NAMES[type] || type) + '. Gjelder aktiviteter av typen som ikke har egne valg.'); });
    });
    document.getElementById('pnReset').addEventListener('click', function () {
      list.innerHTML = typePanels(typeOf()).map(pnRow).join('');
      document.getElementById('pnSrc').textContent = 'Følger standarden for typen (lagres når du trykker Lagre).';
    });
  }
  // "Arbeidsflyt: delmål": one box per delmål, arrows for "etter", columns by order. Not scrollable: it grows.
  function dmFlowPanel(r, s, tasks, hasList) {
    var gs = runGroupsC(r);
    var btns = '<span class="row wrap"><button class="btn small" data-go="rundeoppg/' + esc(r.id) + '">Se oppgavene →</button>' + (hasList ? '<button class="btn small ghost" data-act="runupdate" data-id="' + esc(r.id) + '">Oppdater fra listen</button>' : '') + '</span>';
    if (!gs.length) return tasks.length ? '<section class="panel"><h2><span>Oppgaver</span>' + btns + '</h2><div class="empty">Ingen delmål. Alle ' + tasks.length + ' oppgaver ligger på oppgavesiden.</div></section>' : '';
    var lv = {};
    var level = function (g, depth) {
      if (lv[g.name] != null) return lv[g.name];
      if (depth > 20) return 0;
      var pre = g.after.map(function (n) { return gs.find(function (x) { return x.name === n; }); }).filter(Boolean);
      lv[g.name] = pre.length ? 1 + Math.max.apply(null, pre.map(function (x) { return level(x, depth + 1); })) : 0;
      return lv[g.name];
    };
    gs.forEach(function (g) { level(g, 0); });
    var cols = []; gs.forEach(function (g) { (cols[lv[g.name]] = cols[lv[g.name]] || []).push(g); });
    var card = function (g) {
      var waits = g.after.some(function (n) { var a = gs.find(function (x) { return x.name === n; }); return a && !a.reached; });
      var st = g.reached ? 'done' : waits ? 'locked' : 'open';
      var chipHtml = g.reached ? '<span class="chip c-done">Nådd</span>' : waits ? '<span class="chip c-na">Venter</span>' : g.late ? '<span class="chip c-late">Ikke nådd</span>' : '<span class="chip c-prog">Pågår</span>';
      var due = g.due || (g.days !== '' && !g.from && provDate(r) ? addDays(provDate(r), Number(g.days) || 0) : '');
      return '<div class="dmf flc ' + st + '" data-dmf="' + esc(g.name) + '" data-go="rundeoppg/' + esc(r.id) + '/' + esc(encodeURIComponent(g.name)) + '"><span></span><div class="flt"><b>' + esc(g.name) + '</b><small class="dmf-m">' + chipHtml + ' ' + g.done + '/' + g.tasks.length +
        (due ? ' · <span class="' + (g.due ? '' : 'prov') + '">' + (g.due ? '' : '~ ') + esc(fmtDateW(due)) + '</span>' : '') + '</small></div></div>';
    };
    return '<section class="panel lk-dmflow"><h2><span>Arbeidsflyt: delmål</span>' + btns + '</h2><div class="flwrap"><div class="flcv" id="dmCv" data-run="' + esc(r.id) + '"><div class="flrow">' +
      cols.filter(Boolean).map(function (c) { return '<div class="flcol">' + c.map(card).join('') + '</div>'; }).join('') +
      '</div><svg class="flsvg" id="dmSvg" aria-hidden="true"></svg></div></div></section>';
  }
  function dmFlowDraw() {
    var cv = $('dmCv'), svg = $('dmSvg'); if (!cv || !svg) return;
    var r = byId('Runder', cv.dataset.run); if (!r) return;
    var box = cv.getBoundingClientRect(), out = '';
    svg.setAttribute('width', cv.scrollWidth); svg.setAttribute('height', cv.scrollHeight);
    var find = function (n) { return [].find.call(cv.querySelectorAll('[data-dmf]'), function (x) { return x.dataset.dmf === n; }); };
    runGroupsC(r).forEach(function (g) {
      g.after.forEach(function (a) {
        var A = find(a), B = find(g.name); if (!A || !B) return;
        out += arrowPath(A.getBoundingClientRect(), B.getBoundingClientRect(), box, '');
      });
    });
    svg.innerHTML = out;
  }
  function arrowPath(A, B, box, cls, attrs) {
    var x1 = A.right - box.left, y1 = A.top + A.height / 2 - box.top, x2 = B.left - box.left - 3, y2 = B.top + B.height / 2 - box.top, mx = (x1 + x2) / 2;
    var d = 'M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2;
    return (attrs ? '<path class="hit" d="' + d + '" ' + attrs + '/>' : '') + '<path class="' + cls + '" d="' + d + '"/><path class="' + cls + '" d="M' + (x2 - 7) + ' ' + (y2 - 5) + ' L' + x2 + ' ' + y2 + ' L' + (x2 - 7) + ' ' + (y2 + 5) + '"/>';
  }
  // The avklaringer of the year as a table: question, who to ask, this year's answer, last year's.
  function avkPanel(r, tasks) {
    var list = tasks.filter(isAvk);
    // v21: answered ones are folded away until you open them ("Vis N som er avklart").
    var answered = list.filter(function (t) { return !!t.svar; }), open = list.length > answered.length;
    var showAll = !open || !!(state.filters.avkOpen || {})[r.id];
    var shown = showAll ? list : list.filter(function (t) { return !t.svar; });
    var fold = answered.length && open ? '<tr class="avk-fold"><td colspan="4"><button type="button" class="plink quiet" data-avkfold="' + esc(r.id) + '">' + (showAll ? 'Skjul de som er avklart ▴' : 'Vis ' + answered.length + ' som er avklart ▸') + '</button></td></tr>' : '';
    return '<section class="panel"><h2><span>Avklaringer</span><button class="btn small" data-avknew="' + esc(r.id) + '">+ Avklaring</button></h2>' +
      (list.length ? '<div class="tablewrap"><table class="t avk"><tr><th>Spørsmål</th><th>Spør</th><th>Svar i år</th><th>I fjor</th></tr>' + shown.map(function (t) {
        var ear = avkEarlier(t)[0];
        return '<tr class="click" data-task="' + esc(t.id) + '"><td>' + esc(t.tittel) + (t.felt ? ' <span class="dm-m">{' + esc(t.felt) + '}</span>' : '') + '</td><td>' + (t.auto_svar ? '<span class="why">fylles fra året</span>' : avkWho(t) ? personLink(avkWho(t), 'spor') : '') + '</td>' +
          '<td>' + (t.svar ? esc(t.svar) : '<span class="chip c-q">Ikke avklart</span>') + '</td><td class="was">' + esc(ear ? ear.svar : '') + '</td></tr>';
      }).join('') + fold + '</table></div>' : '<div class="empty">Ingen avklaringer ennå. En avklaring er noe som må bestemmes før andre oppgaver kan gjøres, for eksempel honorar eller sted.</div>') + '</section>';
  }

  // ---- v19: the panel list (Runder.panel), for activities with "Har panel" ----
  var PANEL_SVAR = { Ja: 'c-done', Nei: 'c-miss', Venter: 'c-prog' };
  // v29: each entry remembers which entry it was when read (_k, not saved), so a save can send only what changed.
  function panelKey(e) { return e && e.id ? 'id:' + e.id : 'n:' + ((e && e.rolle) || '') + '|' + String((e && e.navn) || '').trim().toLowerCase(); }
  function keepKey(e, from) { if (from && from._k) Object.defineProperty(e, '_k', { value: from._k, writable: true, enumerable: false }); return e; }
  // ---- v31: Vurdering. Per person and role (panel, taler, mentor), stored on the person (Kontakter.vurdering, JSON
  // [{rolle, runde_id | prosjekt_id, gjelder, ki: Ja|Kanskje|Nei, notat, dato}]). How each year went is read from that
  // year's panel list, so it is always up to date.
  var VROLES = [['panel', 'Panelmedlem'], ['taler', 'Foredragsholder'], ['mentor', 'Mentor']];
  var VKI = { Ja: '✓', Kanskje: '?', Nei: '✗' };
  function vurdOf(c) { var l = jsonOf(c && c.vurdering, []); return Array.isArray(l) ? l : []; }
  function vurdKey(v) { return v.runde_id || v.prosjekt_id || ''; }
  function vurdFor(c, rolle, key) { return vurdOf(c).find(function (v) { return v.rolle === rolle && vurdKey(v) === key; }) || null; }
  // The new JSON for the person after one change, or null when nothing changed.
  function vurdNext(c, rolle, keyObj, ki, notat, gjelder) {
    var l = vurdOf(c), key = keyObj.runde_id || keyObj.prosjekt_id, i = l.findIndex(function (v) { return v.rolle === rolle && vurdKey(v) === key; });
    var cur = i >= 0 ? l[i] : null;
    if (!ki && !notat) { if (!cur) return null; l.splice(i, 1); return JSON.stringify(l); }
    if (cur && cur.ki === ki && (cur.notat || '') === notat) return null;
    var v = Object.assign({ rolle: rolle }, keyObj, { gjelder: gjelder, ki: ki, notat: notat, dato: today() });
    if (cur) l[i] = v; else l.push(v);
    return JSON.stringify(l);
  }
  function runOver(r) { return runHeld(r) || (!!r.dato && r.dato < today()); }
  function panelStatus(x, r) {
    var sv = panelSvar(x), over = runOver(r), tal = x.rolle === 'taler';
    if (sv === 'Ja') return over ? (tal ? 'Holdt innlegg' : 'På panelet') : 'Har sagt ja';
    if (sv === 'Nei') return 'Kontaktet, sa nei';
    if (sv === 'Venter') return over ? 'Kontaktet, svarte ikke' : 'Venter på svar';
    return 'Ikke kontaktet';
  }
  function isPerson(c, name) { return function (n) { return sameName(n, name) || (c && (sameName(n, c.navn) || sameName(n, personName(c)))); }; }
  // Every year (or project, for mentors) the person had the role, with the note if there is one. Newest first.
  function vurdHist(name, rolle, skipKey) {
    var c = contactOf(name), is = isPerson(c, name), out = [];
    if (rolle === 'mentor') {
      state.d.Prosjekter.forEach(function (p) {
        projContacts(p).forEach(function (x) {
          if (x.rolle !== 'Mentor' || !is(x.navn) || p.id === skipKey || out.some(function (o) { return o.key === p.id; })) return;
          out.push({ key: p.id, akt: p.kortnavn + (p.kull ? ' (' + p.kull + ')' : ''), sort: p.kull || '', st: pcActive(x) && p.fase !== 'Arkivert' ? 'Mentor nå' : 'Tidligere mentor', v: vurdFor(c, 'mentor', p.id) });
        });
      });
    } else {
      state.d.Runder.forEach(function (r) {
        if (r.id === skipKey) return;
        panelOf(r).forEach(function (x) {
          if (!is(x.navn) || (x.rolle === 'taler') !== (rolle === 'taler') || out.some(function (o) { return o.key === r.id; })) return;
          out.push({ key: r.id, akt: runName(r), sort: r.dato || r.aar || '', st: panelStatus(x, r), v: vurdFor(c, rolle, r.id) });
        });
      });
    }
    vurdOf(c).forEach(function (v) {   // a note whose year or project no longer lists the person
      if (v.rolle !== rolle || vurdKey(v) === skipKey || out.some(function (o) { return o.key === vurdKey(v); })) return;
      out.push({ key: vurdKey(v), akt: v.gjelder || '?', sort: v.dato || '', st: '', v: v });
    });
    return out.sort(function (a, b) { return String(b.sort).localeCompare(String(a.sort)); });
  }
  function vurdLine(h) {
    var v = h.v || {};
    return '<li><b>' + esc(h.akt) + '</b>' + (h.st ? ': ' + esc(h.st) : '') +
      (v.ki ? ' <span class="vk vk-' + esc(v.ki) + '">' + (VKI[v.ki] || '') + ' ' + esc(v.ki) + '</span>' : '') +
      (v.notat ? '<small class="was">' + esc(v.notat) + '</small>' : '') + '</li>';
  }
  function vurdSelect(name, ki) { return '<select name="' + name + '">' + options(['Ja', 'Kanskje', 'Nei'], ki || '', '–') + '</select>'; }
  // The section in a form: this year's choice and note, then the earlier years.
  function vurdBox(name, rolle, key, gjelder) {
    var c = name ? contactOf(name) : null, v = (c && vurdFor(c, rolle, key)) || {}, hist = name ? vurdHist(name, rolle, key) : [];
    var label = VROLES.find(function (x) { return x[0] === rolle; })[1].toLowerCase();
    return '<section class="vurd"><h3>Vurdering som ' + label + '</h3>' +
      '<div class="grid2"><label class="f">Kontakt igjen?' + vurdSelect('v_ki', v.ki) + '</label>' +
      '<label class="f">Gjelder<input type="text" value="' + esc(gjelder) + '" disabled></label></div>' +
      field('Notat', 'v_notat', v.notat || '', 'textarea') +
      (hist.length ? '<div class="f"><span>Tidligere</span><ul class="vlist">' + hist.map(vurdLine).join('') + '</ul></div>' : '') + '</section>';
  }
  // The section in the person pop-up and on the person page: each role the person has had, kept apart.
  function vurdPerson(name) {
    var groups = VROLES.map(function (ro) { var h = vurdHist(name, ro[0], null); return h.length ? '<div class="vrole"><b>' + ro[1] + '</b><ul class="vlist">' + h.map(vurdLine).join('') + '</ul></div>' : ''; }).join('');
    return groups ? '<section class="vurd"><h3>Vurdering</h3>' + groups + '</section>' : '';
  }
  // After "Merk som gjennomført" (and from a button on the year page): everyone on the panel and speaker list at once.
  function reviewPanel(rid) {
    var r = byId('Runder', rid), list = panelOf(r); if (!r || !list.length) return;
    var rows = list.map(function (x, i) { return { p: x, i: i }; }).sort(panelSort);
    var part = function (tal) {
      var l = rows.filter(function (x) { return (x.p.rolle === 'taler') === tal && x.p.navn; }); if (!l.length) return '';
      return '<h3>' + (tal ? 'Foredragsholdere' : 'Panelet') + '</h3>' + l.map(function (x) {
        var c = contactOf(x.p.navn), v = (c && vurdFor(c, tal ? 'taler' : 'panel', r.id)) || {};
        return '<div class="vrev"><div><b>' + esc(x.p.navn) + '</b><small class="was">' + esc(panelStatus(x.p, r)) + '</small></div>' +
          '<label class="f">Kontakt igjen?' + vurdSelect('v_ki_' + x.i, v.ki) + '</label>' +
          '<label class="f">Notat<input type="text" name="v_no_' + x.i + '" value="' + esc(v.notat || '') + '"></label></div>';
      }).join('');
    };
    openDrawer('<h2>Vurdering: ' + esc(runName(r)) + '</h2><p class="empty">Skal de spørres igjen neste gang? Det lagres på personen, og vises neste år når du åpner dem i panellisten. Du kan hoppe over noen.</p>' +
      part(false) + part(true) + actions(''),
      function (form) {
        var byPerson = {}, adds = [];
        rows.forEach(function (x) {
          if (!x.p.navn) return;
          var rolle = x.p.rolle === 'taler' ? 'taler' : 'panel', c = contactOf(x.p.navn), k = c ? c.id : 'new:' + x.p.navn.toLowerCase();
          var cur = byPerson[k] || { c: c, navn: x.p.navn, epost: x.p.epost, json: c ? c.vurdering : '' };
          var nj = vurdNext({ vurdering: cur.json }, rolle, { runde_id: r.id }, val(form, 'v_ki_' + x.i), val(form, 'v_no_' + x.i), runName(r));
          if (nj !== null) { cur.json = nj; cur.changed = true; }
          byPerson[k] = cur;
        });
        var out = Object.keys(byPerson).map(function (k) { return byPerson[k]; }).filter(function (x) { return x.changed; }).map(function (x) {
          if (x.c) return { id: x.c.id, vurdering: x.json };
          var snm = splitName(x.navn); adds.push(x.navn); return { navn: x.navn, fornavn: snm.fornavn, etternavn: snm.etternavn, epost: x.epost || '', vurdering: x.json };
        });
        if (!out.length) { closeDrawer(); return; }
        save('Kontakter', out).then(function () { closeDrawer(); toast('Vurderingen er lagret' + (adds.length ? ', og ' + adds.join(', ') + ' er lagt i Personer' : '')); state.keepScroll = true; render(); }).catch(fail);
      });
  }
  function panelOf(r) {
    var l = jsonOf(r && r.panel, []); if (!Array.isArray(l)) return [];
    l.forEach(function (e) { if (e && typeof e === 'object') Object.defineProperty(e, '_k', { value: panelKey(e), writable: true, enumerable: false }); });
    return l;
  }
  // v21: one list holds both the panel and the speakers (rolle 'taler'). Saving it also
  // - puts everyone who has said Ja on the year's guest list (never takes anyone off it),
  // - marks panel / speaker group tasks on the year as done when enough are ticked.
  function savePanel(r, list, msg) {
    closeDrawer();
    // v29 (safety): only the changed, new and deleted entries are sent. The back end puts them into the list
    // that is in the sheet now, so a save can never drop entries it didn't touch. It also adds the Ja people
    // to the guest list. v31: when someone loses their Ja, the page asks before taking them off it.
    var base = panelOf(r), was = {}, seen = {}, put = [], add = [], del = [];
    base.forEach(function (e) { was[e._k] = JSON.stringify(e); });
    list.forEach(function (e) {
      if (e._k && was[e._k] !== undefined && !seen[e._k]) { seen[e._k] = 1; if (JSON.stringify(e) !== was[e._k]) put.push({ key: e._k, entry: e }); }
      else add.push(e);
    });
    base.forEach(function (e) { if (!seen[e._k]) del.push(e._k); });
    // v31: people who had Ja before this save and don't now (changed or deleted): offer to take them off the guest list.
    var nowJa = {}; list.forEach(function (e) { if (e._k && e.svar === 'Ja') nowJa[e._k] = 1; });
    var lost = base.filter(function (e) { return e.svar === 'Ja' && e.navn && !nowJa[e._k]; }).map(function (e) { return e.navn; });
    r.panel = JSON.stringify(list);   // shown at once; the sheet follows
    var go = put.length || add.length || del.length ? api('api_panelSave', { runde_id: r.id, put: put, add: add, del: del }).then(function (res) { applySave('Runder', res); return (res && res.added) || []; }) : Promise.resolve([]);
    return go.then(function (added) {
      var fin = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id && PANEL_GROUPS[t.gruppe] && openTask(t) && groupReached(t); });
      var hmsg = '';
      return Promise.all(fin.map(function (t) { return celebrate(t.id); })).then(function () {
        return fin.length ? save('Oppgaver', fin.map(function (t) { return { id: t.id, status: 'Ferdig' }; })) : null;
      }).then(function () { return honorarSettle(byId('Runder', r.id) || r).then(function (m) { hmsg = m; }); }).then(function () {   // v45
        var words = [msg || 'Lagret'];
        if (hmsg) words.push(hmsg);
        if (added.length) words.push(added.map(function (n) { return shortPerson(n); }).join(', ') + ' er lagt på deltakerlisten');
        if (fin.length) words.push('«' + fin.map(function (t) { return t.tittel; }).join('», «') + '» er ferdig');
        toast(words.join('. ')); state.keepScroll = true;
        render();
        var r2 = byId('Runder', r.id) || r, gl = guestsOf(r2), off = lost.filter(function (n) { return gl.some(function (g) { return sameName(g.navn, n); }); });
        if (off.length && window.confirm(off.map(shortPerson).join(' og ') + ' har' + ' ikke lenger svart ja. Ta ' + (off.length > 1 ? 'dem' : off.map(shortPerson)[0]) + ' av deltakerlisten også?'))   // v31
          saveGuests(r2, gl.filter(function (g) { return !off.some(function (n) { return sameName(g.navn, n); }); }), 'Tatt av deltakerlisten');
      });
    }).catch(function (e) { state.keepScroll = true; return load(true).then(function () { fail(e); }); });
  }
  // ---- v28 (points 12–23): the panel list ("Panelet") and the speakers (Foredragsholdere) ----
  // Valg options and the Kompetanse list are kept in Innstillinger (panel_valg, kompetanse). Kompetanse and
  // organisation are saved on the person in Personer (Kontakter.kompetanse / enhet); an entry also keeps a copy.
  function panelValg() { return splitList(state.d.Innstillinger.panel_valg || 'Førstevalg, Reserve'); }
  function kompList() { return splitList(state.d.Innstillinger.kompetanse || ''); }
  function panelDays() { return Number(state.d.Innstillinger.panel_dager) || 7; }
  function panelLast(p) { return p.sist || p.sendt || ''; }                                  // (14) Sist kontakt = the e-mail date when empty
  function panelSvar(p) { return p.svar || (p.sendt || p.sist ? 'Venter' : ''); }           // (21) e-mailed but no answer = Venter
  function panelKomp(p) { var c = contactOf(p.navn), l = c ? splitList(c.kompetanse) : []; return l.length ? l : splitList(p.kompetanse); }
  function panelOrg(p) { var c = contactOf(p.navn); return (c && c.enhet) || p.enhet || ''; }
  // (20) Ja, then Venter, then not e-mailed yet (Førstevalg first, then the other Valg options in list order), then Nei. A–Å within each.
  function panelRank(p) { var sv = panelSvar(p); return sv === 'Ja' ? 0 : sv === 'Venter' ? 1 : sv === 'Nei' ? 3 : 2; }
  function panelSort(a, b) {
    var ra = panelRank(a.p), rb = panelRank(b.p); if (ra !== rb) return ra - rb;
    if (ra === 2) {
      var vl = panelValg(), ix = function (v) { return /^førstevalg$/i.test(v || '') ? -1 : vl.indexOf(v) < 0 ? 99 : vl.indexOf(v); };
      if (ix(a.p.valg) !== ix(b.p.valg)) return ix(a.p.valg) - ix(b.p.valg);
    }
    if (ra === 1) { var la = panelLast(a.p) || '9999', lb = panelLast(b.p) || '9999'; if (la !== lb) return la < lb ? -1 : 1; }   // v31: Venter = most days since last contact first
    var sa = a.p.sendt || '9999', sb = b.p.sendt || '9999'; if (sa !== sb) return sa < sb ? -1 : 1;   // v30: oldest e-mail first
    return String(a.p.navn || '').localeCompare(String(b.p.navn || ''), 'nb');
  }
  // ---- v30: reserves, per person. A reserve entry has reserve: [{for: <entry id>, nr}] (only in this year's list).
  // When someone says Nei, "Send til de neste" takes their next reserve (lowest nr who hasn't said Nei).
  function panelResOf(p) { return Array.isArray(p.reserve) ? p.reserve.filter(function (x) { return x && x.for; }) : []; }
  function panelIsRes(p) { return /reserve/i.test(p.valg || '') || panelResOf(p).length > 0; }
  function panelResFor(list, main) {   // the reserves of one person, in their order
    return list.map(function (p) { var o = panelResOf(p).find(function (x) { return x.for === main.id; }); return o ? { p: p, nr: Number(o.nr) || 99 } : null; })
      .filter(Boolean).sort(function (a, b) { return a.nr - b.nr || String(a.p.navn || '').localeCompare(String(b.p.navn || ''), 'nb'); });
  }
  function panelResText(list, p) {
    return panelResOf(p).map(function (o) { var m = list.find(function (x) { return x.id === o.for; }); return m ? 'Reserve ' + (Number(o.nr) || '') + ' for ' + shortPerson(m.navn) : ''; }).filter(Boolean).join(', ');
  }
  function panelNext(list, tal) {
    var mine = list.filter(function (p) { return (p.rolle === 'taler') === tal; });
    var out = mine.filter(function (p) { return !p.sendt && p.svar !== 'Nei' && !panelIsRes(p); });
    mine.forEach(function (m) {
      if (!m.id || panelSvar(m) !== 'Nei') return;
      var nx = panelResFor(mine, m).find(function (x) { return panelSvar(x.p) !== 'Nei'; });
      if (nx && !nx.p.sendt && out.indexOf(nx.p) < 0) out.push(nx.p);
    });
    return out;
  }
  function panelPanel(r, kind) {
    var tal = kind === 'taler', all = panelOf(r).map(function (p, i) { return { p: p, i: i }; }).filter(function (x) { return (x.p.rolle === 'taler') === tal; }).sort(panelSort);
    var list = all.map(function (x) { return x.p; }), yes = list.filter(function (p) { return p.svar === 'Ja'; }).length, key = esc(r.id) + (tal ? '|taler' : '');
    var next = panelNext(list, tal), wait = list.filter(function (p) { return panelSvar(p) === 'Venter'; });
    // v36: "Panelet er klart" (the linked task is done): only Ja and Venter are shown; the rest under "Vis alle".
    var klar = !tal && panelDone(r), showAll = !!(state.panAll && state.panAll[r.id]);
    // v45: from the day after the event only Ja is shown (people who never answered go under "Vis alle" too),
    // and the panel gets a Honorar column for the Ja people.
    var over = !tal && runOver(r), hon = over, hs = hon ? honorarState(r) : null, noDays = over && !showAll;   // the days column is only for Venter
    var keepV = function (v) { return v === 'Ja' || !over && v === 'Venter'; };
    var hid = (klar || over) && !showAll ? all.filter(function (x) { return !keepV(panelSvar(x.p)); }).length : 0;
    if (hid) all = all.filter(function (x) { return keepV(panelSvar(x.p)); });
    var cell = function (x, k, html, label) { return '<td data-l="' + label + '" data-pcell="' + esc(r.id + '|' + x.i + '|' + k) + '" title="Klikk for å endre">' + html + '</td>'; };
    return '<section class="panel"><h2><span>' + (tal ? 'Foredragsholdere' : 'Panelet') + '</span><button class="btn small" data-panedit="' + esc(r.id) + '||' + (tal ? 'taler' : '') + '">' + (tal ? '+ Foredragsholder' : '+ Panelmedlem') + '</button></h2>' + (tal ? '' : dupNote(r, 'p')) +   // v33
      (list.length ? '<div class="meta">' + (klar ? '<span class="chip c-done">✓ Panelet er klart</span> ' : '') + yes + ' har sagt ja' + (over ? '' : ' · ' + wait.length + ' venter på svar') + (hs && hs.ja.length ? ' · honorar: ' + (hs.left.length ? hs.left.length + ' har ikke svart' : 'alle har svart') : '') + '</div><div class="tablewrap"><table class="t ptab"><thead><tr><th>Navn</th><th>' + (tal ? 'Tema' : 'Kompetanse') + '</th><th>Valg</th><th>E-post sendt</th><th>Svar</th>' + (noDays ? '' : '<th>Dager siden kontakt</th>') + (hon ? '<th>Honorar</th>' : '') + '</tr></thead><tbody>' + all.map(function (x) {
        var p = x.p, sv = panelSvar(p), last = panelLast(p), days = last ? daysBetween(last, today()) : null, org = panelOrg(p);
        var late = days != null && days > panelDays() && sv !== 'Ja' && sv !== 'Nei';
        var komp = tal ? esc(p.kompetanse || '') : panelKomp(p).map(function (k) { return '<span class="chip c-na">' + esc(k) + '</span>'; }).join(' ');
        return '<tr class="click" data-panedit="' + esc(r.id) + '|' + x.i + '" data-pname="' + esc(p.navn || '') + '">' +
          '<td class="pn-name" data-l="Navn"><b>' + esc(p.navn || '') + '</b>' + (org ? '<small>' + esc(org) + '</small>' : '') + (panelResText(list, p) ? '<small class="pn-res">' + esc(panelResText(list, p)) + '</small>' : '') + '</td>' +
          '<td data-l="' + (tal ? 'Tema' : 'Kompetanse') + '"><span>' + komp + '</span></td>' +
          cell(x, 'valg', esc(p.valg || ''), 'Valg') +
          cell(x, 'sendt', p.sendt ? esc(fmtDate(p.sendt)) : '<span class="why">ikke sendt</span>', 'E-post sendt') +
          cell(x, 'svar', (sv ? '<span class="chip ' + (PANEL_SVAR[sv] || 'c-na') + '">' + esc(sv) + '</span>' : '') + (sv === 'Venter' && p.purres ? '<small class="why">purres ' + esc(fmtDate(p.purres)) + '</small>' : ''), 'Svar') +
          (noDays ? '' : '<td data-l="Dager siden kontakt" data-pcell="' + esc(r.id + '|' + x.i + '|sist') + '"' + (last ? ' title="Sist kontakt ' + esc(fmtDate(last)) + '"' : '') + '>' + (days != null && sv === 'Venter' ? '<span class="' + (late ? 'chip c-q' : '') + '">' + days + ' d</span>' : '') + '</td>') +   // v29: only for Venter; v45: not after the event
          (hon ? (sv === 'Ja' ? cell(x, 'honorar', p.honorar === 'ja' ? '<span class="chip c-info">Vil ha</span>' : p.honorar === 'nei' ? '<span class="chip c-na">Vil ikke</span>' : '<span class="why">ikke svart</span>', 'Honorar') : '<td data-l="Honorar"></td>') : '') + '</tr>';   // v45
      }).join('') + '</tbody></table></div>' + ((klar || over) && list.length > all.length || showAll && (klar || over) ? '<div class="row"><button type="button" class="plink" data-panall="' + esc(r.id) + '">' + (showAll ? (over ? 'Vis bare Ja' : 'Vis bare Ja og Venter') : 'Vis alle (' + list.length + ')') + '</button></div>' : '') : '<div class="empty">' + (tal ? 'Ingen foredragsholdere ennå. Legg dem inn her, så holder listen styr på hvem som har fått e-post, hvem som har svart og når de skal purres.' : 'Ingen i panelet ennå. Legg inn kandidatene her, så holder listen styr på hvem som har fått e-post, hvem som har svart og når de skal purres.') + '</div>') +
      '<div class="row wrap">' + (!tal && list.length ? (klar ? '<button class="btn small ghost" data-panklar="' + esc(r.id) + '|0">Åpne panelet igjen</button>' : '<button class="btn small" data-panklar="' + esc(r.id) + '|1">Panelet er klart</button>') : '') +
        (next.length && !klar ? '<button class="btn small" data-pansend="' + key + '">Send til de neste (' + next.length + ')</button>' : '') + (wait.length ? '<button class="btn small" data-panpurr="' + key + '">Purr dem som venter (' + wait.length + ')</button>' : '') +
        (tal ? '<button class="btn small ghost" data-invite="foredragsholder" data-id="' + esc(r.id) + '">Inviter foredragsholder</button>' : '') + '</div></section>';   // v28: moved from "Til denne aktiviteten"
  }
  // v36: the task that says the panel is done carries kobling "<runId>|panel". Done task = the list folds.
  // ---- v45: honorar. Panel members who said Ja get Honorar (Vil ha / Vil ikke) from the event date. The task
  // "Send honorar til administrasjonen" (kobling '<rid>|honorar', from the event's task list) shows who hasn't
  // answered and closes itself when everyone has answered and nobody wants it. ----
  function honorarState(r) {
    var ja = panelOf(r).filter(function (e) { return e && e.navn && e.rolle !== 'taler' && panelSvar(e) === 'Ja'; });
    return { ja: ja, left: ja.filter(function (e) { return e.honorar !== 'ja' && e.honorar !== 'nei'; }), want: ja.filter(function (e) { return e.honorar === 'ja'; }) };
  }
  function honorarTask(r) { return state.d.Oppgaver.find(function (t) { return t.runde_id === r.id && t.kobling === r.id + '|honorar'; }) || null; }
  function honorarOk(r) { var h = honorarState(r), t = honorarTask(r); return !h.left.length && (!h.want.length || !t || !openTask(t)); }
  function honorarSettle(r) {
    var t = honorarTask(r), h = honorarState(r);
    if (!t || !openTask(t) || !runOver(r) || h.left.length || h.want.length) return Promise.resolve('');
    return save('Oppgaver', [{ id: t.id, status: 'Ikke aktuelt', notat: 'Ingen i panelet ville ha honorar.' }]).then(function () { return '«' + t.tittel + '» er lukket: ingen ville ha honorar'; });
  }
  function honorarNote(t) {
    var r = byId('Runder', t.runde_id); if (!r) return '';
    var h = honorarState(r);
    if (h.left.length) return '<span class="chip c-q" title="' + esc(h.left.map(function (e) { return shortPerson(e.navn); }).join(', ')) + '">Venter på svar fra ' + h.left.length + '</span>';
    return '<span class="chip c-done">Klar' + (h.want.length ? ': ' + h.want.length + ' vil ha honorar' : '') + '</span>';
  }
  // A tick on a deadline linked to honorar: pick the answer.
  function honorarPick(rid, key) {
    var r = byId('Runder', rid), e = r && panelOf(r).find(function (x) { return panelKey(x) === key; }); if (!e) return;
    var b = function (v, label) { return '<button type="button" class="btn' + ((e.honorar || '') === v ? ' primary' : '') + '" data-honset="' + esc(rid + '|' + v + '|' + key) + '">' + label + '</button>'; };
    openDrawer('<h2>Honorar: ' + esc(e.navn) + '</h2><p class="empty">Vil ' + esc(shortPerson(e.navn)) + ' ha honorar? Svaret vises også i Honorar-kolonnen i Panelet.</p><div class="row wrap">' + b('ja', 'Vil ha') + b('nei', 'Vil ikke') + b('', 'Ikke svart') + '</div>', null);
  }
  function honorarSet(arg) {
    var a = arg.split('|'), r = byId('Runder', a[0]), key = a.slice(2).join('|'), list = r ? panelOf(r) : [], e = list.find(function (x) { return panelKey(x) === key; }); if (!e) return;
    e.honorar = a[1]; e.honorar_dato = a[1] ? today() : '';
    state.keepScroll = true; savePanel(r, list, a[1] ? shortPerson(e.navn) + (a[1] === 'ja' ? ' vil ha honorar' : ' vil ikke ha honorar') : 'Honorar: ikke svart');
  }
  function panelTask(r) { return state.d.Oppgaver.find(function (t) { return t.runde_id === r.id && t.kobling === r.id + '|panel'; }) || null; }
  function panelDone(r) { var t = panelTask(r); return !!t && t.status === 'Ferdig'; }
  function panelKlar(arg) {
    var a = arg.split('|'), r = byId('Runder', a[0]), on = a[1] === '1', t = r && panelTask(r); if (!r) return;
    var done = function (msg) { state.keepScroll = true; if (state.panAll) delete state.panAll[r.id]; render(); toast(msg); };
    if (t) { save('Oppgaver', [{ id: t.id, status: on ? 'Ferdig' : 'Ikke startet' }]).then(function () { done(on ? 'Panelet er klart. «' + t.tittel + '» er krysset av.' : 'Panelet er åpent igjen. «' + t.tittel + '» er ikke ferdig lenger.'); }); return; }
    if (!on) return;
    // First time: choose which of the year's tasks this ticks (a task with "panel" in the name is picked to start with).
    var cands = state.d.Oppgaver.filter(function (x) { return x.runde_id === r.id && !x.gruppe && !x.kobling && x.type !== 'avklaring'; })
      .sort(function (x, y) { return String(x.tittel).localeCompare(String(y.tittel), 'nb'); });
    var guess = cands.find(function (x) { return /panel/i.test(x.tittel) && openTask(x); }) || cands.find(function (x) { return /panel/i.test(x.tittel); });
    openDrawer('<h2>Panelet er klart</h2><p class="empty">Velg oppgaven som er ferdig når panelet er klart. Den krysses av nå, og senere legger panellisten seg sammen når oppgaven er ferdig.</p>' +
      field('Oppgave', 'oppg', '', 'select', option('', guess ? guess.id : '', 'Ingen: lag oppgaven «Panelet er klart»') + cands.map(function (x) { return option(x.id, guess ? guess.id : '', x.tittel + (openTask(x) ? '' : ' (ferdig)')); }).join('')) + actions(),
      function (form) {
        var id = val(form, 'oppg'), row = id ? { id: id, kobling: r.id + '|panel', status: 'Ferdig' } : { tittel: 'Panelet er klart', runde_id: r.id, aar: r.aar, fase: 'Felles', liste: '', status: 'Ferdig', kobling: r.id + '|panel' };
        closeDrawer();
        save('Oppgaver', [row]).then(function () { done('Panelet er klart. «' + (id ? byId('Oppgaver', id).tittel : 'Panelet er klart') + '» er krysset av.'); });
      });
  }
  // (22) Click a cell (Valg, E-post sendt, Svar, Dager siden kontakt) to change just that value.
  function panelCellEdit(td) {
    if (td.querySelector('select, input')) return;
    var a = td.dataset.pcell.split('|'), r = byId('Runder', a[0]), list = panelOf(r), i = Number(a[1]), k = a[2], p = list[i]; if (!p) return;
    var ctl;
    if (k === 'svar') ctl = '<select aria-label="Svar">' + options(['Venter', 'Ja', 'Nei'], p.svar || '', '–') + '</select>';
    else if (k === 'honorar') ctl = '<select aria-label="Honorar">' + option('', p.honorar || '', 'Ikke svart') + option('ja', p.honorar || '', 'Vil ha') + option('nei', p.honorar || '', 'Vil ikke') + '</select>';   // v45
    else if (k === 'valg') { var vl = panelValg(); if (p.valg && vl.indexOf(p.valg) < 0) vl = vl.concat([p.valg]); ctl = '<select aria-label="Valg">' + options(vl, p.valg || '', '–') + '</select>'; }
    else ctl = dateInput('', p[k] || (k === 'sist' ? panelLast(p) : ''), ' aria-label="' + (k === 'sist' ? 'Sist kontakt' : 'E-post sendt') + '"');   // v29: dd.mm.åååå
    td.innerHTML = ctl;
    var el = td.firstChild, done = false;
    if (el.classList.contains('dt')) el._dtPrefill = true;   // v30: an empty date cell gets today's date, selected
    el.focus();
    el.addEventListener('keydown', function (e) { if (e.key === 'Enter' && el.classList.contains('dt')) { e.preventDefault(); el.dispatchEvent(new Event('change', { bubbles: true })); } });
    el.addEventListener('click', function (e) { e.stopPropagation(); });
    el.addEventListener('change', function () {
      if (done) return;
      var nv = el.classList.contains('dt') ? normDate(el.value) : el.value;
      if (!okDate(nv) && el.classList.contains('dt')) return;   // v29: the box is marked and the toast says how to write it
      done = true;
      if (k === 'svar' && !p.svar && nv === 'Venter' && !p.sendt) p.sendt = today();   // v30
      if (k === 'honorar') p.honorar_dato = nv ? today() : '';   // v45
      p[k] = nv;
      if ((k === 'sendt' || k === 'sist') && p[k] && !p.svar) p.svar = 'Venter';   // (21)
      state.keepScroll = true; savePanel(r, list, 'Lagret');
    });
    el.addEventListener('blur', function () { setTimeout(function () { if (!done) { state.keepScroll = true; render(); } }, 200); });
    el.addEventListener('keydown', function (e) { if (e.key === 'Escape') { done = true; state.keepScroll = true; render(); } });
  }
  // (23) Right-click (PC) or a long press (phone) on a row opens the person page.
  document.addEventListener('contextmenu', function (e) {
    var tr = e.target.closest && e.target.closest('tr[data-pname]'); if (!tr || !tr.dataset.pname) return;
    e.preventDefault(); personPop(tr.dataset.pname);
  });
  var pressT = null, pressed = false;
  document.addEventListener('touchstart', function (e) {
    var tr = e.target.closest && e.target.closest('tr[data-pname]'); if (!tr || !tr.dataset.pname) return;
    pressed = false; clearTimeout(pressT);
    pressT = setTimeout(function () { pressed = true; personPop(tr.dataset.pname); }, 550);
  }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) { document.addEventListener(ev, function () { clearTimeout(pressT); }, { passive: true }); });
  document.addEventListener('click', function (e) { if (pressed && e.target.closest && e.target.closest('tr[data-pname]')) { pressed = false; e.stopPropagation(); e.preventDefault(); } }, true);
  // The form for one panel member / speaker. (23) "Se personsiden" opens the person; (15/16) grey links to the lists.
  function editPanelist(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), list = panelOf(r), i = p[1] === '' ? -1 : Number(p[1]);
    var x = i >= 0 ? list[i] : { valg: panelValg()[0] || 'Førstevalg', rolle: p[2] === 'taler' ? 'taler' : '' }, tal = x.rolle === 'taler';
    var c0 = contactOf(x.navn), komp = tal ? [] : panelKomp(x), vl = panelValg();
    if (x.valg && vl.indexOf(x.valg) < 0) vl = vl.concat([x.valg]);
    var kTick = function (k) { return '<label class="check"><input type="checkbox" name="komp" value="' + esc(k) + '"' + (komp.indexOf(k) >= 0 ? ' checked' : '') + '> ' + esc(k) + '</label>'; };
    var kAll = uniq(kompList().concat(komp));
    // v30: "Reserve for": each other panel member with an order number (1 = asked first when they say Nei).
    var mains = tal ? [] : list.filter(function (m) { return m !== x && m.rolle !== 'taler'; });
    mains.forEach(function (m) { if (!m.id) m.id = newKey(); });   // older entries get an id so a reserve can point to them
    var resNow = panelResOf(x), resN = Math.max(3, mains.length);
    var resBox = function () {
      if (!mains.length) return '';
      var open = resNow.length || /reserve/i.test(x.valg || '');
      return '<details class="f res-box"' + (open ? ' open' : '') + '><summary>Reserve for' + (resNow.length ? ' (' + resNow.length + ')' : '') + '</summary>' +
        '<p class="empty">Velg hvem personen er reserve for, og som nummer hvor mange i køen. Sier den personen nei, kommer reserven med i «Send til de neste».</p>' +
        '<div class="res-grid">' + mains.map(function (m) {
          var cur = resNow.find(function (o) { return o.for === m.id; }), v = cur ? String(Number(cur.nr) || 1) : '';
          var opts = option('', v, '–'); for (var n = 1; n <= resN; n++) opts += option(String(n), v, 'Reserve ' + n);
          return '<label class="f">' + esc(m.navn || '?') + '<select name="res_' + esc(m.id) + '">' + opts + '</select></label>';
        }).join('') + '</div></details>';
    };
    openDrawer('<h2>' + (i >= 0 ? esc(x.navn) : tal ? 'Ny foredragsholder' : 'Nytt panelmedlem') + '</h2>' +
      (i >= 0 && x.navn ? '<p><button type="button" class="plink" data-person="' + esc(x.navn) + '">Se personsiden</button></p>' : '') +
      '<div class="grid2"><label class="f">Navn<input type="text" name="navn" list="pkList" autocomplete="off" value="' + esc(x.navn || '') + '"></label>' + field('E-post', 'epost', x.epost || (c0 && c0.epost) || '', 'email') +
        field('Organisasjon', 'enhet', panelOrg(x)) +
        '<label class="f">Valg<select name="valg">' + options(vl, x.valg || '', '–') + '</select><a href="#innstillinger" class="muted-link">Rediger valgene</a></label>' +
        field('Svar', 'svar', '', 'select', options(['Venter', 'Ja', 'Nei'], x.svar || '', '–')) + field('E-post sendt', 'sendt', x.sendt, 'ddate') +
        field('Sist kontakt', 'sist', x.sist, 'ddate') + field('Purres', 'purres', x.purres, 'ddate') + '</div>' +
      (tal ? field('Tema', 'kompetanse', x.kompetanse) :
        '<div class="f"><span>Kompetanse</span><div class="tick-grid" id="kompTicks">' + kAll.map(kTick).join('') + '</div>' +
          '<input type="text" name="komp_ny" placeholder="Ny kompetanse (skill med komma)" aria-label="Ny kompetanse"><a href="#innstillinger" class="muted-link">Rediger kompetanselisten</a></div>') +
      (tal ? '' : resBox()) +
      field('Notat', 'notat', x.notat, 'textarea') +
      vurdBox(x.navn, tal ? 'taler' : 'panel', r.id, runName(r)) +   // v31
      peopleDatalist() +
      actions(i >= 0 ? '<button type="button" class="btn danger" data-pandel="' + esc(r.id) + '|' + i + '">Slett</button>' : ''),
      function (form) {
        var row = { id: x.id || newKey(), rolle: x.rolle || '' };
        ['navn', 'epost', 'enhet', 'valg', 'svar', 'sendt', 'sist', 'purres', 'notat'].forEach(function (k) { row[k] = val(form, k); });
        var picked = tal ? [] : Array.prototype.filter.call(form.querySelectorAll('[name="komp"]'), function (el) { return el.checked; }).map(function (el) { return el.value; });
        var fresh = tal ? [] : splitList(val(form, 'komp_ny')).filter(function (k) { return picked.indexOf(k) < 0; });
        row.kompetanse = tal ? val(form, 'kompetanse') : picked.concat(fresh).join(', ');
        if (!row.navn) { toast('Skriv et navn'); return; }
        if (!['sendt', 'sist', 'purres'].every(function (k) { return okDate(row[k]); })) { toast('Skriv datoene som dd.mm.åååå, for eksempel 18.11.2026'); return; }   // v29
        if (!x.svar && row.svar === 'Venter' && !row.sendt) row.sendt = today();   // v30: blank → Venter = e-mailed today
        if ((row.sendt || row.sist) && !row.svar) row.svar = 'Venter';   // (21)
        if (!tal) row.reserve = mains.map(function (m) { var v = val(form, 'res_' + m.id); return v ? { for: m.id, nr: Number(v) } : null; }).filter(Boolean);   // v30
        if (i >= 0) list[i] = keepKey(Object.assign({}, x, row), x); else list.push(row);
        // The person in Personer: added if new; e-mail, organisation and kompetanse saved there; tagged panel / foredragsholder.
        var tag = tal ? 'foredragsholder' : 'panel', c = contactOf(row.navn), crow = null;
        if (!c) { var snm = splitName(row.navn); crow = { navn: row.navn, fornavn: snm.fornavn, etternavn: snm.etternavn, epost: row.epost, enhet: row.enhet, tagger: tag }; if (!tal) crow.kompetanse = row.kompetanse; }
        else {
          crow = { id: c.id }; var ch = false;
          if (tagsOf(c).indexOf(tag) < 0) { crow.tagger = tagsOf(c).concat([tag]).join(', '); ch = true; }
          if (row.epost && row.epost !== c.epost) { crow.epost = row.epost; ch = true; }
          if (row.enhet && row.enhet !== c.enhet) { crow.enhet = row.enhet; ch = true; }
          if (!tal && row.kompetanse !== splitList(c.kompetanse).join(', ')) { crow.kompetanse = row.kompetanse; ch = true; }
          if (!ch) crow = null;
        }
        var vj = vurdNext(c, tal ? 'taler' : 'panel', { runde_id: r.id }, val(form, 'v_ki'), val(form, 'v_notat'), runName(r));   // v31: Vurdering on the person
        if (vj !== null) { if (!crow) crow = { id: c.id }; crow.vurdering = vj; }
        var saves = [];
        if (crow && crow.tagger && tagList().indexOf(tag) < 0) saves.push(api('api_saveSettings', { tagger: tagList().concat([tag]).join(', ') }));
        if (fresh.length) saves.push(api('api_saveSettings', { kompetanse: uniq(kompList().concat(fresh)).join(', ') }));
        Promise.all(saves).then(function (st) { st.forEach(function (x2) { if (x2) state.d.Innstillinger = x2; }); })
          .then(function () { return crow ? save('Kontakter', [crow]) : null; })
          .then(function () { return savePanel(r, list, crow && !c ? 'Lagret, og ' + row.navn + ' er lagt i Personer' : 'Lagret'); }).catch(fail);
      });
    var form = $('drawerForm'), nm = form.querySelector('[name="navn"]');
    // A name from Personer fills in e-mail, organisation and kompetanse.
    nm.addEventListener('change', function () {
      var c = contactOf(nm.value); if (!c) return;
      var em = form.querySelector('[name="epost"]'), en = form.querySelector('[name="enhet"]');
      if (!em.value) em.value = c.epost || ''; if (!en.value) en.value = c.enhet || '';
      splitList(c.kompetanse).forEach(function (k) {
        var box = form.querySelector('[name="komp"][value="' + k.replace(/"/g, '') + '"]');
        if (!box && $('kompTicks')) { $('kompTicks').insertAdjacentHTML('beforeend', kTick(k)); box = form.querySelector('[name="komp"][value="' + k.replace(/"/g, '') + '"]'); }
        if (box) box.checked = true;
      });
    });
  }
  // "Send til de neste" / "Purr dem som venter": opens one e-mail (addresses as Bcc) and notes the date.
  function panelMail(arg, purr) {
    var rid = String(arg).split('|')[0], tal = String(arg).split('|')[1] === 'taler';   // v21: '|taler' = the speakers
    var r = byId('Runder', rid), s = byId('Serier', r.serie_id), list = panelOf(r);
    var who = purr ? list.filter(function (p) { return (p.rolle === 'taler') === tal && p.svar === 'Venter'; }) : panelNext(list, tal);   // v30: next reserves included
    var tpls = s ? templatesOf(s) : [], v = Object.assign({ arrangement: s ? s.navn : '', tid: r.tid || '', sted: r.sted || '' }, avkVars(r));
    if (who.length === 1) v.organisasjon = panelOrg(who[0]);   // v29: only when the e-mail goes to one person
    var mails = who.map(function (p) { return p.epost; }).filter(Boolean);
    openDrawer('<h2>' + (purr ? 'Purr dem som venter' : 'Send til de neste') + '</h2><p class="empty">' + esc(who.map(function (p) { return p.navn; }).join(', ')) + '</p>' +
      (mails.length < who.length ? '<p class="empty">⚠ ' + (who.length - mails.length) + ' mangler e-postadresse.</p>' : '') +
      (tpls.length ? field('E-postmal', 'mal', '', 'select', option('', '', 'Ingen (tom e-post)') + tpls.map(function (m) { return tplVariants(m).map(function (x, i) { return option(m.id + '|' + i, '', m.navn + ' (' + (m.spraak || 'no').toUpperCase() + ')' + (i ? ' – variant ' + (i + 1) + (x.kommentar ? ' (' + x.kommentar + ')' : '') : '')); }).join(''); }).join('')) : '') +
      '<p class="empty">Adressene legges i Bcc. Når du trykker, får de dagens dato som ' + (purr ? '«sist kontakt»' : '«e-post sendt»') + '.</p>' +
      '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Åpne e-post</button></span></div>',
      function (form) {
        var mv = String(val(form, 'mal') || '').split('|'), m0 = byId('Maler', mv[0]), m = m0 ? Object.assign({ spraak: m0.spraak }, tplVariants(m0)[Number(mv[1]) || 0]) : null, vv = Object.assign({}, v, { dato: m ? longDate(r.dato, m.spraak) : '' });
        var href = mailto('', m ? fillTpl(m.emne, vv) : (purr ? 'Påminnelse: ' : '') + runName(r), m ? fillTpl(m.tekst, vv) : '', '');
        href = href.replace(/^mailto:\?/, 'mailto:?bcc=' + encodeURIComponent(mails.join(',')).replace(/%40/g, '@').replace(/%2C/g, ',') + '&');
        window.location.href = href;
        who.forEach(function (p) { p.sist = today(); if (!purr) { p.sendt = today(); p.svar = p.svar || 'Venter'; } });   // v29: Purres is not filled in
        savePanel(r, list, purr ? 'Purring notert' : 'Merket som sendt');
      });
  }


  // ---- v19: the year's tasks: Liste / Flytskjema (#rundeoppg/<year id>[/<delmål>]) -------------------
  function pageRunTasks() {
    var r = byId('Runder', state.param);
    if (!r) return head('Fant ikke året') + '<a href="#hendelser">Tilbake</a>';
    var s = byId('Serier', r.serie_id), tasks = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; });
    var view = state.filters.rtView || 'liste', gs = runGroupsC(r), names = gs.map(function (g) { return g.name; });
    var hasList = !!(s && (s.oppgavemal || typeListText(s.type)));
    var focus = state.focusTask && byId('Oppgaver', state.focusTask), rel = {};
    if (focus) { ids(focus.laases_opp_av).forEach(function (id) { rel[id] = 'b'; }); dependents(focus.id).forEach(function (y) { rel[y.id] = 'u'; }); rel[focus.id] = 'f'; }
    var sections = gs.map(function (g) { return { name: g.name, g: g, tasks: tasks.filter(function (t) { return t.delmaal === g.name; }) }; });
    var loose = tasks.filter(function (t) { return names.indexOf(t.delmaal) < 0; });
    if (loose.length || !sections.length) sections.push({ name: '', g: null, tasks: loose });
    var head2 = function (x) {
      var g = x.g, waitsOn = g ? g.after.filter(function (n) { var a = gs.find(function (y) { return y.name === n; }); return a && !a.reached; }) : [];
      var chipHtml = !g ? '' : g.reached ? '<span class="chip c-done">Nådd</span>' : waitsOn.length ? '<span class="chip c-na">Venter</span>' : '<span class="chip c-prog">Pågår</span>';
      return '<span>' + esc(x.name || 'Uten delmål') + (g && g.after.length ? ' <span class="why lk-small">etter: ' + g.after.map(function (n) { return '<a href="#" class="lk-go" data-dmgo="' + esc(n) + '">' + esc(n) + '</a>'; }).join(', ') + '</span>' : '') + '</span>' +
        '<span class="row">' + chipHtml + '<span class="dm-m">' + x.tasks.filter(function (t) { return !openTask(t); }).length + '/' + x.tasks.length + '</span><button type="button" class="btn small fladd" data-fladd="' + esc(r.id) + '|' + esc(x.name) + '">+ Ny oppgave</button></span>';
    };
    var body;
    if (view === 'flyt') {
      body = '<div class="flwrap"><div class="flcv" id="flCv" data-run="' + esc(r.id) + '">' + sections.map(function (x) {
        return '<section class="fldm" data-dmanchor="' + esc(x.name) + '"><h2>' + head2(x) + '</h2><div class="flrow">' + flColumns(x.tasks, rel) + '</div></section>';
      }).join('') + '<svg class="flsvg" id="flSvg"></svg></div></div>';
    } else {
      body = sections.map(function (x) {
        var list = x.tasks.slice().sort(function (a, b) { var A = openTask(a) ? (isLocked(a) ? 1 : 0) : 2, B = openTask(b) ? (isLocked(b) ? 1 : 0) : 2; return A - B || ((a.frist || provDue(a) || '9999') < (b.frist || provDue(b) || '9999') ? -1 : 1); });
        return '<section class="panel" data-dmanchor="' + esc(x.name) + '"><h2>' + head2(x) + '</h2>' + (list.length ? '<div class="tasklist">' + list.map(function (t) { return taskRow(t, { soft: true, noProject: true, rel: rel[t.id] }); }).join('') + '</div>' : '<div class="empty">Ingen oppgaver her.</div>') + '</section>';
      }).join('');
    }
    return '<div class="top"><div class="ptitle"><div class="short"><button class="plink" data-go="runde/' + esc(r.id) + '">← ' + esc(runName(r)) + '</button></div><h1>Oppgaver</h1></div>' +
      '<div class="tools"><button class="btn" data-act="newtask" data-run="' + esc(r.id) + '">+ Ny oppgave</button>' +
        '<span class="seg"><button type="button" data-rtview="liste" aria-pressed="' + (view !== 'flyt') + '">Liste</button><button type="button" data-rtview="flyt" aria-pressed="' + (view === 'flyt') + '">Flytskjema</button></span>' +
        (hasList ? '<button class="btn" data-act="runupdate" data-id="' + esc(r.id) + '">Oppdater fra listen</button>' : '') + '</div></div>' +
      '<div class="' + (view === 'flyt' ? '' : 'lkv-b ') + 'rtbody">' + body + '</div>';
  }
  // Flowchart columns for one delmål: a task stands one column to the right of what it waits for (inside the delmål).
  function flColumns(list, rel) {
    if (!list.length) return '<div class="empty">Ingen oppgaver her.</div>';
    var by = {}, lv = {};
    list.forEach(function (x) { by[x.id] = x; });
    var level = function (x, depth) {
      if (lv[x.id] != null) return lv[x.id];
      if (depth > 60) return 0;
      var pre = ids(x.laases_opp_av).filter(function (id) { return by[id]; });
      lv[x.id] = pre.length ? 1 + Math.max.apply(null, pre.map(function (id) { return level(by[id], depth + 1); })) : 0;
      return lv[x.id];
    };
    list.forEach(function (x) { level(x, 0); });
    var cols = []; sortTasks(list).forEach(function (x) { (cols[lv[x.id]] = cols[lv[x.id]] || []).push(x); });
    return cols.filter(Boolean).map(function (c) { return '<div class="flcol">' + c.map(function (x) { return flCard(x, by, rel); }).join('') + '</div>'; }).join('');
  }
  function flCard(x, by, rel) {
    var done = !openTask(x), locked = !done && isLocked(x), q = isAvk(x);
    var cls = 'flc' + (done ? ' done' : locked ? ' locked' : ' open') + (q ? ' q' : '') + (rel[x.id] === 'f' ? ' lk-f' : rel[x.id] === 'b' ? ' lk-b' : rel[x.id] === 'u' ? ' lk-u' : '');
    var box = locked || (q && !done) ? '<span class="box' + (q ? ' q">?' : '">') + '</span>' : '<button type="button" class="box lk-box" data-done="' + esc(x.id) + '" aria-label="' + (done ? 'Angre' : 'Kryss av') + '">' + (done ? '✓' : '') + '</button>';
    var sub = [];
    if (q) sub.push(x.auto_svar ? 'fylles fra året' : avkWho(x) ? 'spør: ' + esc(shortPerson(avkWho(x))) : 'avklaring');
    var ext = ids(x.laases_opp_av).map(function (id) { return byId('Oppgaver', id); }).filter(function (y) { return y && !by[y.id]; });
    var ea = ext.filter(function (y) { return !isAvk(y); }), en = ext.filter(isAvk);
    if (ea.length) sub.push('etter: ' + ea.map(function (y) { return esc(y.tittel) + (openTask(y) ? '' : ' ✓'); }).join(', '));
    if (en.length) sub.push('trenger: ' + en.map(function (y) { return esc(y.felt || y.tittel) + (openTask(y) ? '' : ' ✓'); }).join(', '));
    if (x.status === 'Venter på' && !done) sub.push('venter på svar fra ' + esc(whoList(x.venter_paa).map(shortPerson).join(', ') || '?'));
    var due = x.frist || provDue(x);
    if (due && !done) sub.push((x.frist ? '' : '~ ') + esc(fmtDateW(due)));
    return '<div class="' + cls + '" data-fl="' + esc(x.id) + '">' + box + '<div class="flt" data-task="' + esc(x.id) + '">' + (q ? 'Avklar: ' : '') + esc(x.tittel) + (sub.length ? '<small>' + sub.join('<br>') + '</small>' : '') + '</div>' +
      '<span class="flh" data-flh="' + esc(x.id) + '" title="Dra til en annen oppgave"></span></div>';
  }
  function flDraw() {
    var cv = $('flCv'), svg = $('flSvg'); if (!cv || !svg) return;
    var box = cv.getBoundingClientRect(), out = '', focus = state.focusTask;
    svg.setAttribute('width', cv.scrollWidth); svg.setAttribute('height', cv.scrollHeight);
    var rect = {};
    cv.querySelectorAll('[data-fl]').forEach(function (c) { rect[c.dataset.fl] = c; });
    state.d.Oppgaver.forEach(function (to) {
      if (!rect[to.id]) return;
      ids(to.laases_opp_av).forEach(function (fid) {
        var from = byId('Oppgaver', fid);
        if (!from || !rect[fid] || from.delmaal !== to.delmaal) return;   // links to another delmål are named on the card instead
        var cls = focus && to.id === focus ? 'hb' : focus && fid === focus ? 'hu' : !openTask(from) ? 'ok' : '';
        out += arrowPath(rect[fid].getBoundingClientRect(), rect[to.id].getBoundingClientRect(), box, cls, 'data-arrow="' + esc(fid) + '|' + esc(to.id) + '"');
      });
    });
    svg.innerHTML = out;
  }
  // Does task a wait (directly or through others) for task b?
  function waitsFor(a, b, depth) {
    if ((depth || 0) > 80) return false;
    var x = byId('Oppgaver', a); if (!x) return false;
    return ids(x.laases_opp_av).some(function (id) { return id === b || waitsFor(id, b, (depth || 0) + 1); });
  }
  // A chain from a back to b (a waits for … waits for b), or null.
  function waitPath(a, b, depth) {
    if ((depth || 0) > 80) return null;
    var x = byId('Oppgaver', a); if (!x) return null;
    var l = ids(x.laases_opp_av);
    for (var i = 0; i < l.length; i++) { if (l[i] === b) return [a, b]; var p = waitPath(l[i], b, (depth || 0) + 1); if (p) return [a].concat(p); }
    return null;
  }
  // Make task "to" wait for task "from". Refuses loops, links into an avklaring and links that already
  // exist through other tasks; removes direct links the new one makes unnecessary.
  function flAddLink(from, to) {
    var A = byId('Oppgaver', from), B = byId('Oppgaver', to);
    if (!A || !B || from === to) return;
    if (isAvk(B)) { toast('En avklaring kan ikke vente på noe. Den kan besvares når som helst.'); return; }
    if (ids(B.laases_opp_av).indexOf(from) >= 0) { toast('«' + B.tittel + '» venter allerede på «' + A.tittel + '».'); return; }
    if (waitsFor(from, to)) { toast('Det ville gitt en sløyfe: «' + A.tittel + '» venter allerede på «' + B.tittel + '».'); return; }
    var path = waitPath(to, from);
    if (path) { toast('Finnes allerede via «' + byId('Oppgaver', path[1]).tittel + '».'); return; }
    var rows = {}, removed = [];
    var cur = function (t) { return rows[t.id] ? ids(rows[t.id].laases_opp_av) : ids(t.laases_opp_av); };
    rows[to] = { id: to, laases_opp_av: ids(B.laases_opp_av).concat([from]).join(',') };
    // Links made unnecessary: B no longer needs to wait directly for what A already waits for.
    cur(B).forEach(function (l) { if (l !== from && waitsFor(from, l)) { rows[to].laases_opp_av = cur(B).filter(function (z) { return z !== l; }).join(','); removed.push('«' + B.tittel + '» → «' + (byId('Oppgaver', l) || {}).tittel + '»'); } });
    // Tasks that waited both for B and for something before B only need B.
    state.d.Oppgaver.forEach(function (y) {
      if (y.runde_id !== B.runde_id || y.id === to) return;
      var l = cur(y);
      if (l.indexOf(to) < 0) return;
      var keep = l.filter(function (z) { return z === to || !(z === from || waitsFor(from, z)); });
      if (keep.length < l.length) { l.filter(function (z) { return keep.indexOf(z) < 0; }).forEach(function (z) { removed.push('«' + y.tittel + '» → «' + (byId('Oppgaver', z) || {}).tittel + '»'); }); rows[y.id] = { id: y.id, laases_opp_av: keep.join(',') }; }
    });
    flSave(Object.keys(rows).map(function (k) { return rows[k]; }), [], '«' + B.tittel + '» venter nå på «' + A.tittel + '».' + (removed.length ? ' Fjernet (trengs ikke lenger): ' + removed.join(', ') + '.' : ''));
  }
  function flUnlink(from, to) {
    var B = byId('Oppgaver', to), A = byId('Oppgaver', from); if (!B) return;
    flSave([{ id: to, laases_opp_av: ids(B.laases_opp_av).filter(function (z) { return z !== from; }).join(',') }], [], '«' + B.tittel + '» venter ikke lenger på «' + (A ? A.tittel : '') + '».');
  }
  // Delete a task: the tasks that waited for it now wait for what it waited for (the chain stays whole).
  function flDelete(id) {
    var x = byId('Oppgaver', id); if (!x) return;
    if (!window.confirm('Slette «' + x.tittel + '»?')) return;
    var rows = dependents(id).map(function (y) {
      var l = ids(y.laases_opp_av).filter(function (z) { return z !== id; });
      if (!isAvk(y)) ids(x.laases_opp_av).forEach(function (z) { if (l.indexOf(z) < 0) l.push(z); });
      return { id: y.id, laases_opp_av: l.join(',') };
    });
    closeDrawer();
    flSave(rows, [id], '«' + x.tittel + '» er slettet. Det som ventet på den, venter nå på det den ventet på.');
  }
  // New task before / after a card (same delmål); the form opens with the title selected.
  function flNew(id, where) {
    var x = byId('Oppgaver', id); if (!x) return;
    var row = { tittel: 'Ny oppgave', runde_id: x.runde_id, aar: x.aar, fase: 'Felles', delmaal: x.delmaal || '', status: 'Ikke startet', type: 'oppgave', laases_opp_av: where === 'before' ? x.laases_opp_av || '' : x.id };
    state.flOld = flRects();
    save('Oppgaver', [row]).then(function (saved) {
      var nid = saved && saved[0] && saved[0].id;
      var next = where === 'before' && nid ? save('Oppgaver', [{ id: id, laases_opp_av: nid }]) : Promise.resolve();
      return next.then(function () { return load(true); }).then(function () { if (nid) { editTask(nid); var ti = document.querySelector('#drawerForm [name="tittel"]'); if (ti) ti.select(); } });
    });
  }
  function flSave(rows, remove, msg) {
    state.flOld = flRects();
    var p = rows.length ? save('Oppgaver', rows) : Promise.resolve();
    p.then(function () { return remove.length ? save('Oppgaver', [], remove) : null; }).then(function () { toast(msg); return load(true); });
  }
  function flRects() { var o = {}; document.querySelectorAll('#flCv [data-fl]').forEach(function (c) { var b = c.getBoundingClientRect(); o[c.dataset.fl] = { x: b.left, y: b.top }; }); return o; }
  // After a change the cards glide to their new place, then the arrows are drawn again.
  function flAnimate(old) {
    var svg = $('flSvg'); if (svg) svg.style.opacity = '0';
    var moved = false;
    document.querySelectorAll('#flCv [data-fl]').forEach(function (c) {
      var o = old[c.dataset.fl], b = c.getBoundingClientRect();
      if (!o) { c.style.opacity = '0'; moved = true; return; }
      var dx = o.x - b.left, dy = o.y - b.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) { c.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; moved = true; }
    });
    if (!moved) { flDraw(); if (svg) svg.style.opacity = ''; return; }
    void document.body.offsetWidth;
    document.querySelectorAll('#flCv [data-fl]').forEach(function (c) { c.style.transition = 'transform .45s ease, opacity .45s ease'; c.style.transform = ''; c.style.opacity = ''; });
    setTimeout(function () { flDraw(); var s2 = $('flSvg'); if (s2) { s2.style.transition = 'opacity .2s'; s2.style.opacity = '1'; } }, 470);
  }
  // Dragging: from the dot on a card's right (the other card waits for this one), or a whole card
  // onto another (the dragged card waits for the one it is dropped on).
  var flDrag = null, flNoClick = false;
  document.addEventListener('pointerdown', function (e) {
    if (state.view !== 'rundeoppg' || e.button !== 0) return;
    var dot = e.target.closest('[data-flh]'), card = e.target.closest('#flCv .flc');
    if (!dot && !card) return;
    if (!dot && e.target.closest('.lk-box')) return;
    flDrag = { from: dot ? dot.dataset.flh : card.dataset.fl, dot: !!dot, x: e.clientX, y: e.clientY, on: !!dot, el: card };
    if (dot) { e.preventDefault(); document.body.classList.add('fldragging'); }
  });
  document.addEventListener('pointermove', function (e) {
    if (!flDrag) return;
    if (!flDrag.on && Math.abs(e.clientX - flDrag.x) + Math.abs(e.clientY - flDrag.y) > 6) {
      flDrag.on = true; document.body.classList.add('fldragging');
      var g = flDrag.el.cloneNode(true); g.classList.add('flghost'); g.style.width = flDrag.el.offsetWidth + 'px'; document.body.appendChild(g); flDrag.ghost = g; flDrag.el.classList.add('flsrc');
    }
    if (!flDrag.on) return;
    if (flDrag.ghost) { flDrag.ghost.style.left = (e.clientX - 20) + 'px'; flDrag.ghost.style.top = (e.clientY - 14) + 'px'; }
    document.querySelectorAll('.flc.drop').forEach(function (c) { c.classList.remove('drop'); });
    var over = document.elementFromPoint(e.clientX, e.clientY), oc = over && over.closest('#flCv .flc');
    if (oc && oc.dataset.fl !== flDrag.from) oc.classList.add('drop');
    var svg = $('flSvg'), cv = $('flCv');
    if (flDrag.dot && svg && cv) {
      var box = cv.getBoundingClientRect(), a = flDrag.el.getBoundingClientRect();
      var old = svg.querySelector('path.drag'); if (old) old.remove();
      svg.insertAdjacentHTML('beforeend', '<path class="drag" d="M' + (a.right - box.left) + ' ' + (a.top + a.height / 2 - box.top) + ' L' + (e.clientX - box.left) + ' ' + (e.clientY - box.top) + '"/>');
    }
  });
  document.addEventListener('pointerup', function (e) {
    if (!flDrag) return;
    var d = flDrag; flDrag = null;
    document.body.classList.remove('fldragging');
    if (d.ghost) d.ghost.remove();
    if (d.el) d.el.classList.remove('flsrc');
    document.querySelectorAll('.flc.drop').forEach(function (c) { c.classList.remove('drop'); });
    var dl = document.querySelector('#flSvg path.drag'); if (dl) dl.remove();
    if (!d.on) return;
    flNoClick = true; setTimeout(function () { flNoClick = false; }, 0);
    var over = document.elementFromPoint(e.clientX, e.clientY), oc = over && over.closest('#flCv .flc');
    if (!oc || oc.dataset.fl === d.from) return;
    if (d.dot) flAddLink(d.from, oc.dataset.fl); else flAddLink(oc.dataset.fl, d.from);
  });
  document.addEventListener('click', function (e) { if (flNoClick) { e.stopPropagation(); e.preventDefault(); flNoClick = false; } }, true);
  // Right-click menus: on an arrow ("Slett pilen") and on a card.
  function flMenuClose() { var m = $('flMenu'); if (m) m.remove(); }
  function flMenu(ev, items) {
    flMenuClose();
    var m = document.createElement('div');
    m.id = 'flMenu'; m.className = 'flmenu';
    m.innerHTML = items.map(function (it, i) { return '<button type="button" data-flm="' + i + '"' + (it.del ? ' class="del"' : '') + '>' + esc(it.label) + '</button>'; }).join('');
    document.body.appendChild(m);
    m.style.left = Math.min(ev.clientX, window.innerWidth - m.offsetWidth - 8) + 'px';
    m.style.top = Math.min(ev.clientY, window.innerHeight - m.offsetHeight - 8) + 'px';
    m.addEventListener('click', function (e) { var b = e.target.closest('[data-flm]'); if (!b) return; e.stopPropagation(); flMenuClose(); items[Number(b.dataset.flm)].run(); });
  }
  document.addEventListener('contextmenu', function (e) {
    if (state.view !== 'rundeoppg') return;
    var ar = e.target.closest('[data-arrow]'), c = e.target.closest('#flCv .flc');
    if (ar) { e.preventDefault(); var p = ar.dataset.arrow.split('|'); flMenu(e, [{ label: 'Slett pilen', del: true, run: function () { flUnlink(p[0], p[1]); } }]); return; }
    if (!c) return;
    e.preventDefault();
    var x = byId('Oppgaver', c.dataset.fl), q = isAvk(x), items = [];
    if (!q) items.push({ label: 'Ny oppgave før denne', run: function () { flNew(x.id, 'before'); } });
    items.push({ label: 'Ny oppgave etter denne', run: function () { flNew(x.id, 'after'); } });
    items.push({ label: 'Åpne skjemaet', run: function () { editTask(x.id); } });
    items.push({ label: q ? 'Slett avklaringen' : 'Slett oppgaven', del: true, run: function () { flDelete(x.id); } });
    flMenu(e, items);
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('#flMenu')) flMenuClose(); }, true);
  window.addEventListener('resize', function () { if (state.view === 'rundeoppg') flDraw(); if (state.view === 'runde') dmFlowDraw(); });
  // After a page is drawn: arrows, the glide animation and the jump to a delmål.
  function afterRender() {
    if (state.view === 'runde') { dmFlowDraw(); masonry(); slAfter(); }   // v41: slAfter
    if (state.view === 'oversikt') eaSettle();   // v44
    if (state.view === 'progress') initYearPlan();   // v25
    if (state.view !== 'rundeoppg') return;
    if (state.flOld && $('flCv')) flAnimate(state.flOld); else flDraw();
    state.flOld = null;
    var want = state.dmJump; state.dmJump = '';
    if (want != null && want !== '') {
      var el = [].find.call(document.querySelectorAll('[data-dmanchor]'), function (x) { return x.dataset.dmanchor === want; });
      if (el) { el.scrollIntoView({ block: 'start' }); el.classList.remove('lk-flash'); void el.offsetWidth; el.classList.add('lk-flash'); }
    }
  }


  // ---- v19: "Oppdater fra listen": show what would change in this year, then apply the ticked ones ----
  // Done, started and waiting tasks are never changed.
  function runUpdateChanges(r, s) {
    var tasks = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; });
    var byTitle = {}; tasks.forEach(function (t) { if (!byTitle[t.tittel]) byTitle[t.tittel] = t; });
    var lines = fullTaskList(s), group = '', out = [], keep = [], seen = {};
    var dlIds = {}; deadlineList(s).forEach(function (f) { dlIds[String(f.navn || '').trim().toLowerCase()] = f.id; });
    var dates = runDeadlineDates(r, s);
    var idOf = function (n) { var t = byTitle[n] || tasks.find(function (x) { return isAvk(x) && x.felt === n; }); return t ? t.id : ''; };
    lines.forEach(function (l) {
      if (l.g) { group = l.name; return; }
      if (!l.name || seen[l.name]) return;
      seen[l.name] = 1;
      var t = byTitle[l.name];
      if (!t) { out.push({ key: 'new|' + l.name, on: true, text: (l.q ? 'Ny avklaring: «' : 'Ny oppgave: «') + l.name + '»' + (group ? ' i «' + group + '»' : '') }); return; }
      var diffs = [];
      if ((t.delmaal || '') !== group) diffs.push({ key: 'dm|' + t.id, row: { delmaal: group }, text: group ? 'Flytt «' + t.tittel + '» til delmålet «' + group + '»' : 'Ta «' + t.tittel + '» ut av delmålet «' + t.delmaal + '»' });
      var want = splitNames(l.after).concat(splitNames(l.need)).map(idOf).filter(function (id) { return id && id !== t.id; }), wantNames = splitNames(l.after).concat(splitNames(l.need));
      var have = ids(t.laases_opp_av);
      var unresolved = wantNames.filter(function (n) { return !idOf(n); });
      if (want.slice().sort().join(',') !== have.slice().sort().join(',') || unresolved.length)
        diffs.push({ key: 'lk|' + t.id, row: { laases_opp_av: want.join(',') }, text: wantNames.length ? '«' + t.tittel + '» venter nå på ' + wantNames.join(', ') : '«' + t.tittel + '» venter ikke lenger på noe' });
      var fromId = l.from ? dlIds[l.from.trim().toLowerCase()] || '' : '', days = l.days === '' && fromId ? '0' : l.days;
      if (String(t.mal_dager || '') !== String(days) || (t.mal_fra || '') !== fromId) {
        var base = fromId ? dates[fromId] : r.dato, due = base && days !== '' ? addDays(base, Number(days)) : '';
        diffs.push({ key: 'fr|' + t.id, row: { mal_dager: days, mal_fra: fromId, frist: due }, text: 'Ny frist for «' + t.tittel + '»: ' + (days === '' ? 'ingen' : daysText(days, l.from)) });
      }
      if (l.q && (String(t.spoer || '') !== String(l.who || '') || String(t.felt || '') !== String(l.felt || '') || String(t.auto_svar || '') !== String(l.auto || '')))
        diffs.push({ key: 'q|' + t.id, row: { spoer: l.who || '', felt: l.felt || '', auto_svar: l.auto || '' }, text: '«' + t.tittel + '»: spør ' + (l.auto ? '(fylles fra året)' : l.who || 'meg selv') + (l.felt ? ', felt {' + l.felt + '}' : '') });
      if (!diffs.length) return;
      if (t.status !== 'Ikke startet') { keep.push('«' + t.tittel + '» er ' + (t.status === 'Ferdig' ? 'ferdig' : t.status === 'Venter på' ? 'venter på svar' : t.status.toLowerCase()) + ', og blir stående som den er.'); return; }
      diffs.forEach(function (x) { x.on = true; x.id = t.id; out.push(x); });
    });
    tasks.forEach(function (t) {
      if (seen[t.tittel] || !openTask(t) || t.status !== 'Ikke startet' || (String(t.mal_dager || '') === '' && !t.delmaal)) return;
      out.push({ key: 'del|' + t.id, on: false, text: '«' + t.tittel + '» finnes ikke i listen lenger: slett den' });
    });
    return { changes: out, keep: keep };
  }
  function splitNames(a) { return String(a || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function runUpdate(rid) {
    var r = byId('Runder', rid), s = r && byId('Serier', r.serie_id);
    if (!s) return;
    var res = runUpdateChanges(r, s);
    openDrawer('<h2>Oppdater ' + esc(runName(r)) + ' fra listen</h2><p class="empty">Dette er det som er annerledes i oppgavelisten for ' + esc(s.navn) + '. Kryss av det du vil bruke i ' + esc(r.aar) + '.</p>' +
      (res.changes.length ? '<div class="cl">' + res.changes.map(function (c, i) { return '<label class="chg"><input type="checkbox" name="chg' + i + '"' + (c.on ? ' checked' : '') + '> <span>' + esc(c.text) + '</span></label>'; }).join('') + '</div>' : '<div class="empty">Året er allerede likt listen.</div>') +
      (res.keep.length ? '<span class="group-h">Endres ikke</span><div class="cl">' + res.keep.map(function (k) { return '<div class="chg off">✓ <span>' + esc(k) + '</span></div>'; }).join('') + '<p class="empty">Ferdige, påbegynte og ventende oppgaver blir aldri endret.</p></div>' : '') +
      (res.changes.length ? '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Bruk de avkryssede</button></span></div>' : '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Lukk</button></span></div>'),
      function (form) {
        var picked = res.changes.filter(function (c, i) { var b = form.querySelector('[name="chg' + i + '"]'); return b && b.checked; });
        if (!picked.length) { closeDrawer(); return; }
        var keys = picked.map(function (c) { return c.key; });
        var kun = picked.filter(function (c) { return c.key.indexOf('new|') === 0; }).map(function (c) { return c.key.slice(4); });
        closeDrawer();
        // New tasks first (the back end links their "etter"/"trenger"), then the rest, worked out again
        // so links to the new tasks can be set.
        (kun.length ? api('api_runTasks', { runde_id: rid, kun: kun }).then(function () { return load(true); }) : Promise.resolve()).then(function () {
          var again = runUpdateChanges(byId('Runder', rid), s).changes.filter(function (c) { return keys.indexOf(c.key) >= 0 && c.row; });
          var rows = again.map(function (c) { return Object.assign({ id: c.id }, c.row); });
          var del = picked.filter(function (c) { return c.key.indexOf('del|') === 0; }).map(function (c) { return c.key.slice(4); });
          return (rows.length ? save('Oppgaver', rows) : Promise.resolve()).then(function () { return del.length ? save('Oppgaver', [], del) : null; });
        }).then(function () { toast(picked.length + ' endringer brukt'); return load(true); }).catch(fail);
      });
  }


  // ---- Clicks, forms and filters -----------------------------------------------------------------
  // v21: a short "done" animation on the task's row before the page is drawn again: the circle (or the ? box)
  // turns green with a check, then the row fades and folds away on pages where finished tasks disappear.
  // Resolves when it is over (at once if the row isn't on screen).
  function celebrate(id) {
    var rows = Array.prototype.map.call(document.querySelectorAll('#main [data-done="' + id + '"], #main .lk-box[data-task="' + id + '"], #main .box[data-task="' + id + '"]'), function (b) { return b.closest('.task'); }).filter(Boolean);
    if (!rows.length) return Promise.resolve();
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var fold = ['oversikt', 'oppgaver', 'runde'].indexOf(state.view) >= 0;
    rows.forEach(function (row) { row.classList.add('fx-done'); var b = row.querySelector('.box.q'); if (b) b.textContent = '✓'; });
    return new Promise(function (ok) {
      setTimeout(function () {
        if (!fold) return ok();
        rows.forEach(function (row) { row.style.maxHeight = row.offsetHeight + 'px'; void row.offsetHeight; row.classList.add('fx-leave'); });
        setTimeout(ok, calm ? 0 : 450);
      }, calm ? 150 : 450);
    });
  }
  function setTaskStatus(id, status) {
    var t = byId('Oppgaver', id);
    var next = status || (t.status === 'Ferdig' ? 'Ikke startet' : 'Ferdig');
    var before = state.d.Oppgaver.length;
    var fx = next === 'Ferdig' ? celebrate(id) : Promise.resolve();
    var row = { id: id, status: next };
    if (next === 'Ferdig' && slKey(t)) row.sjekkliste = JSON.stringify(slPoints(t).map(function (x) { return { tekst: x.tekst, ferdig: true }; }));   // v41: the whole list is ticked
    Promise.all([save('Oppgaver', [row]), fx]).then(function () {
      // Finishing can add a "notes for next time" task, or unlock other tasks, on the server: reload then.
      render();   // v28: new notes task, unlocked and refund tasks come back with the save
      toast(next === 'Ferdig' ? 'Ferdig' : next === 'Pågående' ? 'Pågående' : 'Åpnet igjen');
      return before;
    });
  }


  // =====================================================================
  // Version 41: checklists (Sjekklister) on an activity year
  // =====================================================================
  // A checklist is a task on the year with kobling "<runId>|ck|<listId>"; its points are the task's sjekkliste
  // [{tekst, ferdig}], so the task and the list are the same thing. Ticking the last point marks the task done,
  // and ticking the task's circle ticks every point. The activity keeps reusable lists in Serier.sjekklister,
  // JSON [{id, navn, dager (days from the activity date, e.g. -1), punkter: [tekst]}]; a new year gets one task
  // per list (Kode.gs makeRunTasks_), and "Lag fra malen" adds missing ones to a year that already exists.
  function slKey(t) { var m = /^([^|]+)\|ck\|(.+)$/.exec((t && t.kobling) || ''); return m ? { rid: m[1], id: m[2] } : null; }
  function slTasks(r) { return state.d.Oppgaver.filter(function (t) { var k = slKey(t); return k && k.rid === r.id; }).sort(function (a, b) { return String(a.frist || '9').localeCompare(String(b.frist || '9')) || String(a.tittel).localeCompare(String(b.tittel), 'nb'); }); }
  function slTemplates(s) { var l = jsonOf(s && s.sjekklister, []); return Array.isArray(l) ? l : []; }
  function slPoints(t) { var l = jsonOf(t.sjekkliste, []); return Array.isArray(l) ? l : []; }
  function slName(t) { return String(t.tittel || '').replace(/^Sjekkliste:\s*/, ''); }
  function slStatus(pts, old) { var n = pts.filter(function (x) { return x.ferdig; }).length; return pts.length && n === pts.length ? 'Ferdig' : n ? 'Pågående' : old === 'Venter på' ? old : 'Ikke startet'; }
  function slBar(t) {   // a <progress> bar needs no inline width (the page's CSP blocks style="")
    var pts = slPoints(t), n = pts.filter(function (x) { return x.ferdig; }).length;
    return '<span class="sl-prog"><progress class="sl-bar" max="' + (pts.length || 1) + '" value="' + n + '" aria-hidden="true"></progress><span class="sl-n">' + n + '/' + pts.length + '</span></span>';
  }
  function slGoBtn(t) { return '<button type="button" class="btn small sl-go" data-slgo="' + esc(t.id) + '">Gå til sjekklisten</button>'; }
  function slMissing(r, s) { var have = slTasks(r).map(function (t) { return slKey(t).id; }); return slTemplates(s).filter(function (l) { return have.indexOf(l.id) < 0; }); }
  function slDue(r, dager) { return r.dato && dager !== '' && dager != null && !isNaN(Number(dager)) ? addDays(r.dato, Number(dager)) : ''; }
  function slTaskRow(r, l) {
    var due = slDue(r, l.dager);
    return { tittel: 'Sjekkliste: ' + l.navn, runde_id: r.id, aar: r.aar, fase: 'Felles', type: 'oppgave', liste: '', status: 'Ikke startet', frist: due, opprinnelig_frist: due,
      mal_dager: l.dager === '' || l.dager == null ? '' : String(l.dager), kobling: r.id + '|ck|' + l.id,
      sjekkliste: (l.punkter || []).length ? JSON.stringify(l.punkter.map(function (p) { return { tekst: p, ferdig: false }; })) : '' };
  }

  function slPanel(r, s) {
    var open = state.slOpen = state.slOpen || {}, list = slTasks(r), miss = s ? slMissing(r, s) : [];
    var rows = list.map(function (t) {
      var pts = slPoints(t), on = !!open[t.id];
      return '<div class="sl-row' + (on ? ' open' : '') + (t.status === 'Ferdig' ? ' done' : '') + '" id="sl_' + esc(t.id) + '">' +
        '<button type="button" class="sl-head" data-sltog="' + esc(t.id) + '" aria-expanded="' + on + '"><span class="sl-name"><b>' + esc(slName(t)) + '</b>' +
          '<small>' + (t.status === 'Ferdig' ? '✓ ferdig' : t.frist ? 'frist ' + esc(fmtDateW(t.frist)) : 'ingen frist') + '</small></span>' + slBar(t) + '<span class="sl-arrow" aria-hidden="true">' + (on ? '▾' : '▸') + '</span></button>' +
        (on ? '<div class="sl-body"><div class="sl-items">' + (pts.length ? pts.map(function (x, i) {
            return '<label class="sl-item' + (x.ferdig ? ' on' : '') + '"><input type="checkbox" data-slt="' + esc(t.id) + '|' + i + '"' + (x.ferdig ? ' checked' : '') + '> <span>' + esc(x.tekst) + '</span></label>';
          }).join('') : '<div class="empty">Ingen punkter ennå.</div>') + '</div>' +
          '<div class="sl-add"><input type="text" data-sladdin="' + esc(t.id) + '" placeholder="Nytt punkt" aria-label="Nytt punkt"><button type="button" class="btn small" data-sladd="' + esc(t.id) + '">Legg til</button></div>' +
          '<p class="sl-link">Oppgave: <button type="button" class="plink" data-task="' + esc(t.id) + '">' + esc(t.tittel) + '</button>' + (t.frist ? ' · frist ' + esc(fmtDateW(t.frist)) : '') + '. Den blir ferdig når alt er krysset av.</p>' +
          '<div class="row wrap"><button type="button" class="btn small" data-slprint="' + esc(t.id) + '">Skriv ut listen</button><button type="button" class="btn small" data-sledit="' + esc(t.id) + '">Rediger</button></div></div>' : '') +
        '</div>';
    }).join('');
    return '<section class="panel sl-panel"><h2><span>Sjekklister</span><button type="button" class="btn small" data-slnew="' + esc(r.id) + '">+ Sjekkliste</button></h2>' +
      (rows || (miss.length ? '' : '<div class="empty">Ingen sjekklister ennå. Lag en med + Sjekkliste.</div>')) +
      (miss.length ? '<div class="sl-miss"><span class="empty">Fra malen, ikke laget for ' + esc(r.aar) + ': ' + esc(miss.map(function (l) { return l.navn; }).join(', ')) + '</span> <button type="button" class="btn small" data-slmal="' + esc(r.id) + '">Lag fra malen</button></div>' : '') +
      '</section>';
  }

  // Ticks: shown at once, saved shortly after (several quick ticks become one save per list).
  var slTimers = {};
  function slSet(t, pts) {
    t.sjekkliste = pts.length ? JSON.stringify(pts) : ''; var was = t.status; t.status = slStatus(pts, t.status);
    state.keepScroll = true; render();
    if (t.status === 'Ferdig' && was !== 'Ferdig') toast('Alt er krysset av. «' + t.tittel + '» er ferdig.');
    clearTimeout(slTimers[t.id]);
    slTimers[t.id] = setTimeout(function () { delete slTimers[t.id]; save('Oppgaver', [{ id: t.id, sjekkliste: t.sjekkliste, status: t.status }]).then(function () {
      var c = byId('Oppgaver', t.id);
      if (slTimers[t.id] && c) { c.sjekkliste = t.sjekkliste; c.status = t.status; }   // newer ticks are waiting: keep showing them
      state.keepScroll = true; render();
    }); }, 700);
  }
  function slTick(arg, on) { var a = arg.split('|'), t = byId('Oppgaver', a[0]); if (!t) return; var pts = slPoints(t); if (!pts[Number(a[1])]) return; pts[Number(a[1])].ferdig = on; slSet(t, pts); }
  function slAddPoint(id) {
    var t = byId('Oppgaver', id), inp = document.querySelector('[data-sladdin="' + id + '"]'), txt = inp ? inp.value.trim() : ''; if (!t || !txt) return;
    var pts = slPoints(t); pts.push({ tekst: txt, ferdig: false }); slSet(t, pts);
    setTimeout(function () { var i = document.querySelector('[data-sladdin="' + id + '"]'); if (i) i.focus(); }, 30);
  }
  // "Gå til sjekklisten": open the year, unfold the list and point at it.
  function slGo(id) {
    var t = byId('Oppgaver', id), k = slKey(t); if (!k) return;
    closeDrawer(); (state.slOpen = state.slOpen || {})[id] = true; state.slJump = id;
    if (location.hash === '#runde/' + k.rid) render(); else location.hash = '#runde/' + k.rid;
  }
  function slAfter() {
    var id = state.slJump; state.slJump = ''; if (!id) return;
    var el = document.getElementById('sl_' + id); if (!el) return;
    el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90);
    el.classList.remove('lk-flash'); void el.offsetWidth; el.classList.add('lk-flash');
  }
  function slMakeFromTemplate(rid) {
    var r = byId('Runder', rid), s = r && byId('Serier', r.serie_id); if (!s) return;
    var rows = slMissing(r, s).map(function (l) { return slTaskRow(r, l); }); if (!rows.length) return;
    save('Oppgaver', rows).then(function () { state.keepScroll = true; render(); toast(rows.length === 1 ? 'Sjekklisten er laget' : rows.length + ' sjekklister er laget'); });
  }
  // New or edit: name, deadline, points (one per line) and whether the list is part of the activity's template.
  function slEdit(rid, id) {
    var t = id ? byId('Oppgaver', id) : null, r = byId('Runder', t ? slKey(t).rid : rid), s = r && byId('Serier', r.serie_id); if (!r) return;
    var lid = t ? slKey(t).id : 'ck' + Date.now().toString(36), tpl = slTemplates(s), inTpl = tpl.some(function (l) { return l.id === lid; });
    var pts = t ? slPoints(t) : [];
    openDrawer('<h2>' + (t ? 'Rediger sjekkliste' : 'Ny sjekkliste') + '</h2>' +
      field('Navn', 'navn', t ? slName(t) : '') +
      field('Frist', 'frist', t ? t.frist : '', 'date') +
      field('Punkter (ett per linje)', 'punkter', pts.map(function (x) { return x.tekst; }).join('\n'), 'textarea') +
      (s ? '<div class="cl"><label><input type="checkbox" name="mal"' + (!t || inTpl ? ' checked' : '') + '> Bruk listen hvert år (lagres i malen for ' + esc(s.navn) + ')</label></div>' +
        '<p class="empty">' + (r.dato ? 'Fristen lagres i malen som dager fra datoen for aktiviteten.' : 'Året har ingen dato ennå, så malen får ingen frist.') + ' Krysser du ikke av, gjelder listen bare ' + esc(r.aar) + '.</p>' : '') +
      actions(t ? '<button type="button" class="btn danger" data-sldel="' + esc(t.id) + '">Slett</button>' : ''),
      function (form) {
        var navn = (val(form, 'navn') || '').trim(); if (!navn) { toast('Skriv et navn'); return; }
        var frist = val(form, 'frist') || '', lines = (val(form, 'punkter') || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        var done = {}; pts.forEach(function (x) { if (x.ferdig) done[x.tekst] = true; });   // ticks follow the text
        var newPts = lines.map(function (x) { return { tekst: x, ferdig: !!done[x] }; });
        var dager = frist && r.dato ? String(daysBetween(r.dato, frist)) : '';
        var row = { tittel: 'Sjekkliste: ' + navn, frist: frist, mal_dager: dager, sjekkliste: newPts.length ? JSON.stringify(newPts) : '', status: slStatus(newPts, t ? t.status : '') };
        if (t) row.id = t.id; else Object.assign(row, { runde_id: r.id, aar: r.aar, fase: 'Felles', type: 'oppgave', liste: '', opprinnelig_frist: frist, kobling: r.id + '|ck|' + lid });
        var jobs = [save('Oppgaver', [row])];
        if (s) {
          var want = !!form.querySelector('[name="mal"]').checked, next = tpl.filter(function (l) { return l.id !== lid; });
          if (want) { var at = tpl.findIndex(function (l) { return l.id === lid; }), item = { id: lid, navn: navn, dager: dager, punkter: lines }; if (at >= 0) next.splice(at, 0, item); else next.push(item); }
          if (want || inTpl) jobs.push(save('Serier', [{ id: s.id, sjekklister: next.length ? JSON.stringify(next) : '' }]));
        }
        closeDrawer();
        Promise.all(jobs).then(function (res) {
          var nt = res[0] && res[0][0]; if (nt && nt.id) (state.slOpen = state.slOpen || {})[nt.id] = true;
          state.keepScroll = true; render(); toast(t ? 'Sjekklisten er lagret' : 'Sjekklisten er laget');
        });
      });
  }
  function slDelete(id) {
    var t = byId('Oppgaver', id); if (!t) return;
    if (!window.confirm('Slette «' + t.tittel + '» for ' + t.aar + '? Punktene og kryssene for dette året forsvinner. Malen for aktiviteten beholdes (fjern haken i Rediger for å ta listen ut av malen).')) return;
    closeDrawer();
    save('Oppgaver', [], [id]).then(function () { state.keepScroll = true; render(); toast('Sjekklisten er slettet'); });
  }
  // Print one list: the same sheet style as the agenda printout, a box per point (ticked ones keep their tick).
  function slPrintHtml(t) {
    var k = slKey(t), r = k && byId('Runder', k.rid);
    return '<div class="pr-wrap"><div class="pr-sheet"><div><div class="pr-k pr-sans">SPARK samfunnsinnovasjon · UiO</div><div class="pr-t">' + esc(slName(t)) + '</div>' +
      '<div class="pr-s pr-sans">' + esc(r ? runName(r) : '') + (t.frist ? ' · ' + esc(longDate(t.frist)) : '') + '</div></div>' +
      '<div class="sl-plist">' + slPoints(t).map(function (x) { return '<div class="sl-prow"><span class="sl-box">' + (x.ferdig ? '✓' : '') + '</span><span>' + esc(x.tekst) + '</span></div>'; }).join('') + '</div></div></div>';
  }
  function slPrint(id) {
    var t = byId('Oppgaver', id); if (!t) return;
    var area = $('printArea') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'printArea' }));
    area.innerHTML = slPrintHtml(t);
    window.print();
  }


  // =====================================================================
  // Version 44: Etterarbeid (the review after an activity year)
  // =====================================================================
  // Status of a year: planlagt → gjennomført (set by the daily run the morning after the date, or the end date for a
  // process) → ferdig (every step of Etterarbeid is green). The Etterarbeid page goes through the year: the open tasks
  // first (green when none are left), then every panel on the year page as it is, each with a "Til neste år" box and
  // "Merk som gjennomgått", then Generelt. Runder.etterarbeid = JSON {step key: date marked}. A note is saved as an
  // Erfaring pinned to the panel (fest_til 'panel:<key>', '' for Generelt) when its step is marked, so next year it
  // shows on that panel. The year stays on Oversikt until every step is green.
  function runHeld(r) { return r.status === 'gjennomført' || r.status === 'ferdig'; }
  function runHappened(r, s) { var stop = artOf(s) === 'prosess' ? r.sluttdato || r.dato : r.dato; return runHeld(r) || (!!stop && stop < today()); }
  function runOpenTasks(r) { return sortTasks(state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id && openTask(t); })); }
  function eaMarks(r) { var m = jsonOf(r.etterarbeid, {}); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
  function eaPanels(r, s) {
    var att = state.d.Deltakelse.filter(function (x) { return x.runde_id === r.id; });
    var tasks = state.d.Oppgaver.filter(function (t) { return t.runde_id === r.id; }), cands = state.d.Prosjekter.filter(function (p) { return ACTIVE.indexOf(p.fase) >= 0; });
    return seriesPanels(s).filter(function (p) { return p.on || panelHasData(p.k, r, s, att); })
      .map(function (p) { return { k: p.k, n: p.n, html: runPanelHtml(p.k, r, s, tasks, att, cands) }; }).filter(function (p) { return p.html; });
  }
  // The steps you mark yourself (panels + Generelt); the task step is green when no task is open.
  function eaSteps(r, s) { return eaPanels(r, s).map(function (p) { return p.k; }).concat(['gen']); }
  // v45: the Panelet step is green only when it is marked and the honorar is settled (everyone with Ja has answered,
  // and "Send honorar til administrasjonen" is done if someone wants it).
  function eaGreen(r, k, m) { return !!m[k] && (k !== 'panel' || honorarOk(r)); }
  function eaLeft(r, s) { var m = eaMarks(r); return eaSteps(r, s).filter(function (k) { return !eaGreen(r, k, m); }).length + (runOpenTasks(r).length ? 1 : 0); }
  // Finished = off Oversikt. A year with no Runder.etterarbeid was marked by hand (before v44, or with Rediger → Status)
  // and counts as done; the daily run gives the years it marks gjennomført an empty etterarbeid ('{}').
  function runDone(r) {
    if (r.arkivert === 'ja' || r.status === 'avlyst') return true;
    if (r.status === 'ferdig') return !r.etterarbeid || !runOpenTasks(r).length;
    if (r.status === 'gjennomført') return !r.etterarbeid;
    return false;
  }
  function pageAfterwork() {
    var r = byId('Runder', state.param), s = r && byId('Serier', r.serie_id);
    if (!r || !s) return head('Fant ikke året') + '<a href="#hendelser">Tilbake</a>';
    var draft = (state.eaDraft = state.eaDraft || {})[r.id] = (state.eaDraft[r.id] || {});
    var marks = eaMarks(r), open = runOpenTasks(r), panels = eaPanels(r, s);
    var steps = [['tasks', 'Oppgaver som gjenstår' + (open.length ? ' (' + open.length + ')' : ''), !open.length]]
      .concat(panels.map(function (p) { return [p.k, p.n, eaGreen(r, p.k, marks)]; }), [['gen', 'Generelt', !!marks.gen]]);
    var left = steps.filter(function (x) { return !x[2]; }).length;
    var stepBox = function (k, label) {
      var hwait = k === 'panel' && !honorarOk(r) ? (function () { var h = honorarState(r); return h.left.length ? 'Venter på honorarsvar fra ' + h.left.map(function (e) { return shortPerson(e.navn); }).join(', ') : '«Send honorar til administrasjonen» er ikke ferdig'; })() : '';   // v45
      if (marks[k]) return '<div class="ea-next' + (hwait ? '' : ' on') + '"><span><b>✓ Gjennomgått</b> ' + esc(fmtDate(marks[k])) + (hwait ? ' · blir grønt når honoraret er ordnet: ' + esc(hwait) : '') + '</span>' + expHtml(s, k === 'gen' ? '' : 'panel:' + k).replace(/<details[\s\S]*<\/details>/, '') +
        '<button type="button" class="btn small ghost" data-eamark="' + esc(r.id + '|' + k + '|0') + '">Åpne igjen</button></div>';
      return '<div class="ea-next"><label class="f ea-note"><span>' + esc(label) + '</span><textarea data-eanote="' + esc(r.id + '|' + k) + '" placeholder="Hva fungerte, hva bør gjøres annerledes? (kan stå tom)">' + esc(draft[k] || '') + '</textarea></label>' +
        '<div class="row wrap">' + (k === 'sjekk' && slTasks(r).length ? '<button type="button" class="btn small" data-easlmal="' + esc(r.id) + '">Bruk sjekklistene fra ' + esc(r.aar) + ' som mal</button>' : '') +
        (k === 'panel' || k === 'talere' ? '<button type="button" class="btn small" data-act="reviewpanel" data-id="' + esc(r.id) + '">Vurder ' + (k === 'panel' ? 'panelet' : 'foredragsholderne') + '</button>' : '') +
        (hwait ? '<p class="empty">Blir grønt når honoraret er ordnet: ' + esc(hwait) + '.</p>' : '') +
        '<button type="button" class="btn small primary" data-eamark="' + esc(r.id + '|' + k + '|1') + '">Merk som gjennomgått</button></div></div>';
    };
    return '<div class="top"><div class="ptitle"><div class="short"><a href="#hendelser">Aktiviteter</a> / <button class="plink" data-go="runde/' + esc(r.id) + '">' + esc(runName(r)) + '</button></div><h1>Etterarbeid: ' + esc(runName(r)) + '</h1>' +
        '<div class="sub">' + (left ? (steps.length - left) + ' av ' + steps.length + ' er grønne. Året er ferdig og forsvinner fra Oversikt når alle er grønne.' : '<span class="chip c-done">ferdig</span> Alt er gjennomgått.') + '</div></div></div>' +
      '<nav class="ea-steps" aria-label="Steg">' + steps.map(function (x, i) { return '<a href="#" class="' + (x[2] ? 'on' : '') + '" data-eajump="ea-' + esc(x[0]) + '">' + (x[2] ? '✓ ' : (i + 1) + '. ') + esc(x[1]) + '</a>'; }).join('') + '</nav>' +
      '<section class="panel ea-sec" id="ea-tasks"><h2><span>Oppgaver som gjenstår</span><button type="button" class="btn small" data-act="newtask" data-run="' + esc(r.id) + '">+ Ny oppgave</button></h2>' +
        (open.length ? '<div class="tasklist">' + open.map(function (t) { return taskRow(t, { soft: true, noProject: true, dm: true }); }).join('') + '</div><p class="empty">Dette steget blir grønt når alle oppgavene for året er ferdige.</p>' : '<div class="empty">✓ Alle oppgavene for året er ferdige.</div>') + '</section>' +
      panels.map(function (p) { return '<div class="ea-sec" id="ea-' + esc(p.k) + '">' + p.html + stepBox(p.k, 'Til neste år: ' + p.n) + '</div>'; }).join('') +
      '<section class="panel ea-sec" id="ea-gen"><h2>Generelt</h2>' + stepBox('gen', 'Til neste år: generelt om ' + s.navn) + '</section>';
  }
  // Mark a step (on = 1) or open it again (0). Marking saves the note in its box as an Erfaring.
  function eaMark(arg) {
    var a = arg.split('|'), r = byId('Runder', a[0]), s = r && byId('Serier', r.serie_id), k = a[1], on = a[2] === '1'; if (!r || !s) return;
    var draft = (state.eaDraft || {})[r.id] || {}, note = String(draft[k] || '').trim(), m = eaMarks(r);
    if (on) m[k] = today(); else delete m[k];
    var jobs = [];
    if (on && note) jobs.push(save('Erfaringer', [{ serie_id: seriesRoot(s), runde_id: r.id, aar: r.aar, tekst: note, hvorfor: '', fest_til: k === 'gen' ? '' : 'panel:' + k, endring: '', skjult: 'nei', opprettet: today() }]));
    r.etterarbeid = JSON.stringify(m);
    var all = !eaSteps(r, s).some(function (x) { return !eaGreen(r, x, m); }) && !runOpenTasks(r).length;   // v45
    var row = { id: r.id, etterarbeid: r.etterarbeid };
    if (all && r.status !== 'ferdig') row.status = 'ferdig';
    else if (!all && r.status === 'ferdig') row.status = 'gjennomført';
    jobs.push(save('Runder', [row]));
    Promise.all(jobs).then(function () {
      if (on) delete draft[k];
      state.keepScroll = true; render();
      toast(row.status === 'ferdig' ? 'Alt er grønt. Etterarbeidet er ferdig, og året er borte fra Oversikt.' : on ? (note ? 'Gjennomgått, og notatet er lagret' : 'Gjennomgått') : 'Åpnet igjen');
    });
  }
  // A year whose steps are all green gets status ferdig when its last task is done (checked when Oversikt is drawn).
  var eaFixing = {};
  function eaSettle() {
    state.d.Runder.forEach(function (r) {
      if (r.status !== 'gjennomført' || eaFixing[r.id] || !r.etterarbeid) return;
      var s = byId('Serier', r.serie_id); if (!s || eaLeft(r, s)) return;
      eaFixing[r.id] = 1; save('Runder', [{ id: r.id, status: 'ferdig' }]).then(function () { delete eaFixing[r.id]; if (state.view === 'oversikt') { state.keepScroll = true; render(); } });
    });
  }
  // "Bruk sjekklistene fra <år> som mal": every list on the year goes into the activity's template, with its points now.
  function slYearToTemplate(rid) {
    var r = byId('Runder', rid), s = r && byId('Serier', r.serie_id); if (!s) return;
    var tpl = slTemplates(s).slice();
    slTasks(r).forEach(function (t) {
      var id = slKey(t).id, item = { id: id, navn: slName(t), dager: t.frist && r.dato ? String(daysBetween(r.dato, t.frist)) : (t.mal_dager || ''), punkter: slPoints(t).map(function (x) { return x.tekst; }) };
      var at = tpl.findIndex(function (l) { return l.id === id; }); if (at >= 0) tpl[at] = item; else tpl.push(item);
    });
    save('Serier', [{ id: s.id, sjekklister: JSON.stringify(tpl) }]).then(function () { toast('Sjekklistene er lagret i malen for ' + s.navn + ' (gjelder nye år)'); });
  }

  // =====================================================================
  // Version 27: pitch slots, things that tick each other, milepæl deadlines per project
  // =====================================================================

  // ---- Pitch slots (Runder.tidspunkter, only on Pitch activities) ----
  // v28: the times come from the agenda. A slot: {id, rad (the agenda row id), prosjekt_id, merknad, digitalt ('ja')}.
  // A v27 slot has its own fra/til instead of rad: it is matched to the agenda row that starts at the same time
  // (Pitch rows first). One that matches no row keeps its own time and is shown as "passer ikke agendaen" (los).
  function agTimes(r, s) {
    s = s || (r && byId('Serier', r.serie_id)); if (!r || !s) return [];
    var a = pickedVariant(agendasOf(s), r, s) || agendasOf(s)[0]; if (!a) return [];
    var start = agStart(a, r), at = 0;
    return agRows(a).map(function (x) { var f = hhmm(start, at); at += Number(x.min) || 0; return { id: x.id, fra: f, til: hhmm(start, at), x: x }; });
  }
  function isPitchRow(x) { return x.art === 'pitch'; }
  function slotsOf(r) {
    var l = jsonOf(r && r.tidspunkter, []); if (!Array.isArray(l) || !l.length) return [];
    var rows = agTimes(r);
    return l.map(function (x) {
      var row = x.rad ? rows.find(function (o) { return o.id === x.rad; }) : null;
      if (!row && !x.rad && x.fra) row = rows.find(function (o) { return o.fra === x.fra && isPitchRow(o.x); }) || rows.find(function (o) { return o.fra === x.fra && !isBreak(o.x); });
      return Object.assign({}, x, row ? { fra: row.fra, til: row.til, rad: row.id, los: false } : { los: true });
    }).sort(function (a, b) { return String(a.fra || '') < String(b.fra || '') ? -1 : 1; });
  }
  function slotTime(x) { return (x.fra || '') + (x.til ? '–' + x.til : ''); }
  function slotText(x) { return slotTime(x) + (x.digitalt === 'ja' ? ' (digitalt)' : ''); }
  function slotOf(r, pid) { return slotsOf(r).find(function (x) { return x.prosjekt_id === pid; }) || null; }
  function isPitch(s) { return !!s && s.type === 'pitch'; }
  // {tidsplan}: the whole list, one line per slot with a project.
  function scheduleText(r) { return slotsOf(r).filter(function (x) { return x.prosjekt_id; }).map(function (x) { return slotTime(x) + ' ' + (shortName(x.prosjekt_id) || '?') + (x.digitalt === 'ja' ? ' (digitalt)' : '') + (x.merknad ? ' – ' + x.merknad : ''); }).join('\n'); }
  function digitalChip() { return '<span class="chip c-info">Digitalt</span>'; }
  // The default length of a Pitch row in the agenda (Innstillinger → pitch_min, 30 if not set).
  function pitchMin() { return String(Number(state.d.Innstillinger.pitch_min) || 30); }
  // In the agenda (year page): who pitches in a row, with Digitalt and an E-post button.
  function agendaSlotCell(r, row) {
    var here = slotsOf(r).filter(function (x) { return x.rad === row.id; });
    if (!here.length) return isPitchRow(row) ? ' <span class="meta ag-slot"><button type="button" class="plink" data-slotedit="' + esc(r.id) + '">velg prosjekt</button></span>' : '';   // v29: on the same line
    return here.map(function (x) {
      return ' <span class="meta ag-slot">' + (x.prosjekt_id ? '<button type="button" class="plink" ' + (byId('Prosjekter', x.prosjekt_id) ? 'data-go="prosjekt/' : 'data-edit-applicant="') + esc(x.prosjekt_id) + '">' + esc(shortName(x.prosjekt_id) || '?') + '</button>' : '<span class="empty">ingen prosjekt</span>') +
        (x.digitalt === 'ja' ? ' ' + digitalChip() : '') + (x.merknad ? ' · ' + esc(x.merknad) : '') +
        (x.prosjekt_id ? ' <button type="button" class="btn small ghost" data-slotmail="' + esc(r.id + '|' + x.id) + '" aria-label="E-post til ' + esc(shortName(x.prosjekt_id)) + '">✉ E-post</button>' : '') + '</span>';
    }).join('');
  }
  // Under the agenda table: the buttons, and old times that don't match a row any more.
  function agendaSlotFoot(r) {
    var list = slotsOf(r), los = list.filter(function (x) { return x.los; });
    return (los.length ? '<div class="banner"><div><b>Tider som ikke passer agendaen:</b> ' + los.map(function (x) { return esc(slotTime(x)) + ' ' + esc(shortName(x.prosjekt_id) || '?'); }).join(', ') +
        '. Velg prosjektene på pitch-radene i stedet, og fjern disse i «Velg prosjekter».</div></div>' : '') +
      '<div class="row wrap"><button type="button" class="btn small" data-slotedit="' + esc(r.id) + '">Velg prosjekter til pitchene</button>' +
      (list.some(function (x) { return x.prosjekt_id; }) ? '<button type="button" class="btn small ghost" data-slotcopy="' + esc(r.id) + '">Kopier tidsplanen</button>' : '') + '</div>';
  }
  // "Velg prosjekter til pitchene": one line per Pitch row in the agenda (time from the agenda), plus old times.
  function editSlots(rid) {
    var r = byId('Runder', rid), s = r && byId('Serier', r.serie_id); if (!r || !s) return;
    var have = slotsOf(r), rows = agTimes(r, s).filter(function (o) { return isPitchRow(o.x); });
    var lines = rows.map(function (o) { var x = have.find(function (y) { return y.rad === o.id; }) || {}; return { id: x.id || '', rad: o.id, fra: o.fra, til: o.til, hva: o.x.hva, prosjekt_id: x.prosjekt_id || '', digitalt: x.digitalt || '', merknad: x.merknad || '' }; })
      .concat(have.filter(function (x) { return x.los || (x.rad && !rows.some(function (o) { return o.id === x.rad; })); }).map(function (x) { return Object.assign({ old: true }, x); }));
    // v35: the choices are this year's active applicants (Søkere). A project or applicant already picked stays in the list.
    var picked = lines.map(function (x) { return x.prosjekt_id; }).filter(Boolean);
    var byName = function (a, b) { return String(a.kortnavn || '').localeCompare(String(b.kortnavn || ''), 'nb', { numeric: true }); };
    var onPitch = pitchApps(r).map(function (a) { return a.id; });   // v36: only applicants on the Pitch step
    var apps = state.d.Søkere.filter(function (a) { return picked.indexOf(a.id) >= 0 || onPitch.indexOf(a.id) >= 0; }).sort(byName);
    var before = picked.filter(function (id, i) { return picked.indexOf(id) === i && !apps.some(function (a) { return a.id === id; }); }).map(function (id) { return byId('Prosjekter', id); }).filter(Boolean).sort(byName);
    var pOpts = function (cur) {
      return option('', cur || '', '–') + (apps.length ? '<optgroup label="Søkere på Pitch ' + esc(r.aar || '') + '">' + apps.map(function (p) { return option(p.id, cur || '', p.kortnavn); }).join('') + '</optgroup>' : '') +
        (before.length ? '<optgroup label="Valgt fra før">' + before.map(function (p) { return option(p.id, cur || '', p.kortnavn); }).join('') + '</optgroup>' : '');
    };
    var rowHtml = function (x, i) {
      return '<div class="slot-row' + (x.old ? ' old' : '') + '" data-i="' + i + '"><span class="agt">' + esc(slotTime(x)) + (x.old ? '<small>passer ikke agendaen</small>' : x.hva && !/^pitch$/i.test(x.hva) ? '<small>' + esc(x.hva) + '</small>' : '') + '</span>' +
        '<select name="pr_' + i + '" aria-label="Prosjekt kl. ' + esc(x.fra) + '">' + pOpts(x.prosjekt_id) + '</select>' +
        '<label class="check"><input type="checkbox" name="dg_' + i + '"' + (x.digitalt === 'ja' ? ' checked' : '') + '> Digitalt</label>' +
        '<input type="text" name="me_' + i + '" value="' + esc(x.merknad || '') + '" placeholder="Merknad" aria-label="Merknad">' +
        (x.old ? '<label class="check"><input type="checkbox" name="rm_' + i + '"> Fjern</label>' : '<span></span>') + '</div>';
    };
    openDrawer('<h2>Pitcher: ' + esc(runName(r)) + '</h2>' +
      (rows.length ? '<p class="empty">Tidene kommer fra agendaen (pitch-radene). Velg blant søkerne som står på Pitch.</p>' + (apps.length ? '' : '<p class="empty">Ingen søkere står på Pitch for ' + esc(r.aar || '') + ' ennå. Flytt dem til Pitch på Søkere.</p>') :
        '<div class="banner"><div>Agendaen har ingen pitch-rader ennå. Rediger agendaen og trykk «+ Pitch» for hver pitch.</div></div>') +
      '<div id="slotRows" class="slot-rows">' + lines.map(rowHtml).join('') + '</div>' + actions(),
      function (form) {
        var g = function (k, i) { var el = form.querySelector('[name="' + k + '_' + i + '"]'); return el ? (el.type === 'checkbox' ? (el.checked ? 'ja' : '') : el.value.trim()) : ''; };
        var out = lines.map(function (x, i) {
          if (x.old && g('rm', i)) return null;
          var y = { id: x.id || ('t' + Date.now().toString(36) + i), prosjekt_id: g('pr', i), digitalt: g('dg', i), merknad: g('me', i) };
          if (x.old && !x.rad) { y.fra = x.fra; y.til = x.til; } else y.rad = x.rad;
          return y.prosjekt_id || y.merknad || x.old ? y : null;
        }).filter(Boolean), d = state.d, add = [];
        out.forEach(function (x) { if (x.prosjekt_id && byId('Prosjekter', x.prosjekt_id) && !d.Deltakelse.some(function (a) { return a.runde_id === r.id && a.prosjekt_id === x.prosjekt_id; }) && !add.some(function (a) { return a.prosjekt_id === x.prosjekt_id; })) add.push({ runde_id: r.id, prosjekt_id: x.prosjekt_id, status: 'Påmeldt' }); });
        // When the agenda has variants by number, signing projects up could switch the year to another variant and the
        // pitch rows would no longer match. So the variant the pitches are in is chosen for the year (Bruk denne).
        var agL = agendasOf(s), agU = pickedVariant(agL, r, s) || agL[0], lock = !r.variant && agL.length > 1 && agU && out.some(function (x) { return x.rad; });
        var rrow = { id: r.id, tidspunkter: out.length ? JSON.stringify(out) : '' }; if (lock) rrow.variant = agU.id;
        var lockTxt = lock ? ' Agendaen «' + variantLabel(agU, s) + '» er nå valgt for ' + r.aar + ', så tidene står fast.' : '';
        save('Runder', [rrow]).then(function () { return add.length ? save('Deltakelse', add) : null; }).then(function (made) {
          closeDrawer(); state.keepScroll = true; render();
          if (!add.length) { toast('Lagret.' + lockTxt); return; }
          // v27 (c): a pitch time signs the project up. Angre takes the sign-ups back (the times stay).
          toast('Lagret. Også meldt på ' + runName(r) + ': ' + add.map(function (a) { return shortName(a.prosjekt_id); }).join(', ') + '.' + lockTxt, function () {
            save('Deltakelse', [], (made || []).map(function (x) { return x.id; })).then(function () { toast('Påmeldingene er tatt bort igjen'); render(); });
          });
        });
      });
    $('drawer').classList.add('wide');
  }
  // One project's e-mail with its time: the activity's templates filled in, or a short plain e-mail.
  function slotMail(arg) {
    var p = arg.split('|'), r = byId('Runder', p[0]), s = r && byId('Serier', r.serie_id), x = r && slotsOf(r).find(function (y) { return y.id === p[1]; });
    var pr = x && (byId('Prosjekter', x.prosjekt_id) || byId('Søkere', x.prosjekt_id)); if (!pr) return;   // v35: or an applicant
    var to = pr.epost || emailOf(pr.leder) || '', cc = byId('Prosjekter', pr.id) ? projCc(pr) : '';
    var base = Object.assign({ arrangement: s.navn, tid: r.tid || '', sted: r.sted || '' }, avkVars(r), { prosjekt: pr.kortnavn, navn: firstName(pr.leder || ''), organisasjon: orgOf(pr.leder), pitchtid: slotText(x), tidsplan: scheduleText(r) });   // v29: organisasjon
    var tpls = templatesOf(s);
    var links = tpls.map(function (m) {
      var v = Object.assign({}, base, { dato: longDate(r.dato, m.spraak) }), pv = tplPick(m);   // v28: the variant picked in E-postmaler
      return '<div class="drow"><div><b>' + esc(m.navn) + '</b> <span class="chip c-na">' + esc((m.spraak || 'no').toUpperCase()) + '</span>' + (pv.of > 1 ? ' <span class="dm-m">variant ' + pv.n + '</span>' : '') + (/\{pitchtid\}|\{tidsplan\}/.test(pv.emne + pv.tekst) ? '' : ' <span class="chip c-na">uten {pitchtid}</span>') + '</div>' +
        '<span class="row wrap"><a class="btn small primary" href="' + esc(mailto(to, fillTpl(pv.emne, v), fillTpl(pv.tekst, v), cc)) + '">Åpne i e-post</a></span></div>';
    }).join('');
    var plain = mailto(to, runName(r) + ': tidspunkt for ' + pr.kortnavn, 'Hei ' + firstName(pr.leder || '') + ',\n\n' + pr.kortnavn + ' pitcher ' + longDate(r.dato) + ' kl. ' + slotText(x) + (r.sted && x.digitalt !== 'ja' ? ', ' + r.sted : '') + '.\n', cc);
    openDrawer('<h2>E-post til ' + esc(pr.kortnavn) + '</h2><p class="empty">Til ' + esc(to || '(ingen e-post)') + (cc ? ', kopi ' + esc(cc) : '') + '. {pitchtid} blir «' + esc(slotText(x)) + '».</p>' +
      (links || '<div class="empty">Ingen e-postmaler på aktiviteten.</div>') +
      '<div class="row wrap"><a class="btn small" href="' + esc(plain) + '">Kort e-post uten mal</a></div>' +
      '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Lukk</button></span></div>', function () { closeDrawer(); });
  }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
  // On the project page: the pitch times it has.
  function slotFacts(p) {
    return state.d.Runder.filter(function (r) { return slotOf(r, p.id); }).sort(function (a, b) { return a.aar < b.aar ? 1 : -1; }).slice(0, 2).map(function (r) {
      return '<div><span>Pitch ' + esc(r.aar) + '</span><button type="button" class="plink" data-go="runde/' + esc(r.id) + '">' + esc(slotText(slotOf(r, p.id))) + '</button></div>';
    }).join('');
  }

  // ---- Which phase an activity year counts for, for one project ----
  // Normally the calendar year (the same years the milepæl table uses). For a delayed project: the phase it
  // was actually in on the activity's date, from the phase changes in Historikk (Fasehistorikk).
  function phaseAtRun(p, r) {
    var date = r.dato || (r.aar + '-07-01'), y = Number(date.slice(0, 4));
    var byYear = ['1. år', '2. år', 'Avslutning'].find(function (ph) { return msSubjYear(p, ph) === y; }) || '';
    if (p.forsinket !== 'ja') return byYear;
    var h = (state.d.Fasehistorikk || []).filter(function (x) { return x.id === p.id; }).sort(function (a, b) { return a.tid < b.tid ? -1 : 1; });
    if (!h.length) return byYear;
    var before = h.filter(function (x) { return String(x.tid).slice(0, 10) <= date; }).pop();
    var ph = before ? before.til : h[0].fra;
    return ACTIVE.indexOf(ph) >= 0 ? ph : byYear;
  }
  // The activity years of the milepæl's activity that count for this project in this phase.
  function linkRuns(m, p, ph) {
    var s = byId('Serier', m.serie_id); if (!s) return [];
    return state.d.Runder.filter(function (r) { return sameAct(r.serie_id, s) && phaseAtRun(p, r) === ph; });
  }
  // v27 (a, b): a milepæl reached from a deadline delivery or from attendance. Returns {date, via} or null.
  function msLinkReached(m, p, ph) {
    var best = null;
    linkRuns(m, p, ph).forEach(function (r) {
      var hit = '';
      if (m.kilde === 'frist') { var lev = (dlState(r)[m.kilde_ref] || {}).levert || {}; if (lev[p.id]) hit = String(lev[p.id]).length === 10 ? lev[p.id] : (r.dato || today()); }
      if (m.kilde === 'deltakelse') { var a = state.d.Deltakelse.find(function (x) { return x.runde_id === r.id && x.prosjekt_id === p.id; }); if (a && (a.status === 'Deltatt' || a.status === 'Alternativ')) hit = r.dato || today(); }
      if (hit && (!best || hit < best.date)) best = { date: hit, via: (m.kilde === 'frist' ? 'Frister, ' : 'Deltatt, ') + runName(r) };
    });
    return best;
  }
  function msLinkText(m) {
    var s = byId('Serier', m.serie_id), sn = s ? s.navn : '(velg aktivitet)';
    if (m.kilde === 'frist') return 'nås når prosjektet har levert til fristen «' + (s ? dlNameOf(s, m.kilde_ref) || '?' : '?') + '» i ' + sn;
    return 'nås når prosjektet har vært med på ' + sn;
  }
  // What links to a deadline / an activity's attendance (shown on the year page, "the other side").
  function linksToDeadline(s, fid, rid) {
    var out = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && m.kilde === 'frist' && m.kilde_ref === fid && sameAct(m.serie_id, s); }).map(function (m) { return 'milepæl «' + m.navn + '»'; });
    state.d.Oppgaver.filter(function (t) { return t.kobling === rid + '|' + fid; }).forEach(function (t) { out.push('gruppeoppgave «' + t.tittel + '»'); });
    return out.length ? '<small class="dl-note link-note">Krysser også av: ' + esc(out.join(', ')) + '</small>' : '';
  }
  function linksToAttendance(s) {
    var out = msAll().filter(function (m) { return m.nivaa === 'prosjekt' && m.kilde === 'deltakelse' && sameAct(m.serie_id, s); }).map(function (m) { return '«' + m.navn + '»'; });
    return out.length ? '<p class="empty link-note">Deltatt krysser også av milepæl ' + esc(out.join(', ')) + '.</p>' : '';
  }

  // ---- Notices: what a tick also changed, with Angre ----
  // The milepæler a delivery / attendance can reach for one project, and whether each is reached now.
  function linkSnap(pid, r, kind, fid) {
    var p = byId('Prosjekter', pid), s = r && byId('Serier', r.serie_id), out = [];
    if (!p || !s) return out;
    msAll().filter(function (m) { return m.nivaa === 'prosjekt' && m.kilde === kind && sameAct(m.serie_id, s) && (kind !== 'frist' || m.kilde_ref === fid); }).forEach(function (m) {
      var ph = phaseAtRun(p, r);
      if (!ph || !msHas(m, ph)) { out.push({ m: m, p: p, skip: ph ? p.kortnavn + ' var i ' + ph + ' i ' + r.aar : p.kortnavn + ' var ikke i 1. år, 2. år eller Avslutning i ' + r.aar }); return; }
      out.push({ m: m, p: p, ph: ph, on: !!msProject(m, p, ph).reached });
    });
    return out;
  }
  function linkDiff(before, after, turnedOn) {
    var msg = [];
    after.forEach(function (a, i) {
      var b = before[i] || {};
      if (a.skip) { if (turnedOn) msg.push('«' + a.m.navn + '» ble ikke krysset av: ' + a.skip); return; }
      if (a.on && !b.on) msg.push('Også krysset av: «' + a.m.navn + '» for ' + a.p.kortnavn);
      if (!a.on && b.on) msg.push('Også tatt bort: «' + a.m.navn + '» for ' + a.p.kortnavn);
    });
    return msg;
  }
  // (d) a delivery ticked → the linked group tasks follow. Returns the messages and the rows to save.
  function syncGroupsFromDeadline(r, fid, pid, on) {
    var msg = [], rows = [];
    state.d.Oppgaver.filter(function (t) { return t.kobling === r.id + '|' + fid; }).forEach(function (t) {
      if (!taskMembers(t).some(function (x) { return x.id === pid; })) { if (on) msg.push(shortName(pid) + ' er ikke med i «' + t.tittel + '», så den ble ikke krysset av der'); return; }
      var tk = taskTicks(t), has = !!tk[pid];
      if (has === on) return;
      if (on) tk[pid] = today(); else delete tk[pid];
      var row = { id: t.id, avkrysset: Object.keys(tk).length ? JSON.stringify(tk) : '' };
      if (on && openTask(t) && groupReached(Object.assign({}, t, row))) row.status = 'Ferdig';
      rows.push(row);
      msg.push((on ? 'Også krysset av: ' : 'Også tatt bort: ') + '«' + t.tittel + '» for ' + shortName(pid));
    });
    return { msg: msg, rows: rows };
  }
  // (d) a group task ticked → the linked deadline follows.
  function syncDeadlineFromGroup(t, pid, on) {
    var k = String(t.kobling || '').split('|'), r = byId('Runder', k[0]), s = r && byId('Serier', r.serie_id), f = s && deadlineList(s).find(function (x) { return x.id === k[1]; });
    if (!f) return { msg: [] };
    if (!dlMembers(f, r).some(function (x) { return x.id === pid; })) return { msg: on ? [shortName(pid) + ' er ikke med i fristen «' + f.navn + '», så den ble ikke krysset av der'] : [] };
    var st = dlState(r), lev = Object.assign({}, (st[f.id] || {}).levert || {});
    if (!!lev[pid] === on) return { msg: [] };
    if (on) lev[pid] = today(); else delete lev[pid];
    st[f.id] = Object.assign({}, st[f.id] || {}, { levert: lev });
    return { msg: [(on ? 'Også krysset av under Frister: «' : 'Også tatt bort under Frister: «') + f.navn + '» for ' + shortName(pid)], r: r, f: f, json: JSON.stringify(st) };
  }
  // Linking a group task to a deadline: copy the ticks that are already there, both ways, for those on both lists.
  function linkCopy(t, kobling) {
    var k = String(kobling || '').split('|'), r = byId('Runder', k[0]), s = r && byId('Serier', r.serie_id), f = s && deadlineList(s).find(function (x) { return x.id === k[1]; });
    if (!f) return Promise.resolve('');
    var mem = taskMembers(t).map(function (x) { return x.id; }), dm = dlMembers(f, r).map(function (x) { return x.id; });
    var both = mem.filter(function (id) { return dm.indexOf(id) >= 0; });
    var tk = taskTicks(t), st = dlState(r), lev = Object.assign({}, (st[f.id] || {}).levert || {}), toTask = 0, toDl = 0;
    both.forEach(function (id) { if (lev[id] && !tk[id]) { tk[id] = lev[id]; toTask++; } else if (tk[id] && !lev[id]) { lev[id] = String(tk[id]).length === 10 ? tk[id] : today(); toDl++; } });
    var only = mem.filter(function (id) { return dm.indexOf(id) < 0; }).concat(dm.filter(function (id) { return mem.indexOf(id) < 0; }));
    st[f.id] = Object.assign({}, st[f.id] || {}, { levert: lev });
    var row = { id: t.id, avkrysset: Object.keys(tk).length ? JSON.stringify(tk) : '' };
    return Promise.all([toTask ? save('Oppgaver', [row]) : null, toDl ? save('Runder', [{ id: r.id, frist_status: JSON.stringify(st) }]) : null]).then(function () {
      var m = ['Koblet til «' + f.navn + '» (' + runName(r) + ')'];
      if (toTask || toDl) m.push('kopierte ' + (toTask ? toTask + ' kryss til oppgaven' : '') + (toTask && toDl ? ' og ' : '') + (toDl ? toDl + ' kryss til fristen' : ''));
      if (only.length) m.push('ikke på begge listene, så de følger ikke: ' + only.map(shortName).join(', '));
      return m.join(' · ');
    });
  }
  // The deadlines a group task can be linked to: deadlines for projects on that year's activity years.
  function koblingOptions(t) {
    var y = t.aar || today().slice(0, 4), out = option('', t.kobling || '', 'Ingen');
    state.d.Runder.filter(function (r) { return r.aar === y; }).forEach(function (r) {
      var s = byId('Serier', r.serie_id); if (!s) return;
      deadlineList(s).filter(function (f) { return f['for'] === 'prosjekter'; }).forEach(function (f) { out += option(r.id + '|' + f.id, t.kobling || '', runName(r) + ': ' + f.navn); });
    });
    return out;
  }
  function koblingText(t) {
    var k = String(t.kobling || '').split('|'), r = byId('Runder', k[0]), s = r && byId('Serier', r.serie_id), f = s && deadlineList(s).find(function (x) { return x.id === k[1]; });
    return f ? '<div class="gt link-note"><span class="why">Koblet til fristen «' + esc(f.navn) + '» (' + esc(runName(r)) + '): kryssene følger hverandre</span></div>' : '';
  }

  // ---- Milepæl deadlines per project (Prosjekter.milepael_frister) ----
  function msOwnDue(p, mid, y) { var o = jsonOf(p && p.milepael_frister, {}); return (o && o[mid + '|' + y]) || ''; }
  function msDueEdit(arg) {
    var a = arg.split('|'), m = byId('Milepaeler', a[0]), p = byId('Prosjekter', a[1]), y = a[2]; if (!m || !p) return;
    var own = msOwnDue(p, m.id, y), std = msDue(m, Number(y));
    openDrawer('<h2>' + esc(m.navn) + ': ' + esc(p.kortnavn) + '</h2><p class="empty">Vanlig frist: ' + esc(fmtDate(std)) + '. En egen frist gjelder bare dette prosjektet.</p>' +
      field('Egen frist', 'dato', own || std, 'date') + actions(own ? '<button type="button" class="btn ghost" id="msDueReset">Bruk vanlig frist</button>' : ''),
      function (form) { putOwnDue(p, m.id + '|' + y, val(form, 'dato') === std ? '' : val(form, 'dato')); });
    var rs = $('msDueReset'); if (rs) rs.addEventListener('click', function () { putOwnDue(p, m.id + '|' + y, ''); });
  }
  function putOwnDue(p, key, date) {
    var o = jsonOf(p.milepael_frister, {}); if (!o || typeof o !== 'object') o = {};
    if (date) o[key] = date; else delete o[key];
    save('Prosjekter', [{ id: p.id, milepael_frister: Object.keys(o).length ? JSON.stringify(o) : '' }]).then(function () { closeDrawer(); toast(date ? 'Fristen er flyttet for ' + p.kortnavn : 'Vanlig frist igjen'); render(); });
  }
  // The milepæler "Utsett prosjektet" can move: not reached, from the project's current phase on.
  function postponeMilestones(p) {
    var phases = ['1. år', '2. år', 'Avslutning'], from = Math.max(0, phases.indexOf(p.fase)), out = [];
    phases.slice(from).forEach(function (ph) {
      msAll().filter(function (m) { return m.nivaa === 'prosjekt' && msHas(m, ph); }).forEach(function (m) {
        var st = msProject(m, p, ph);
        if (st.reached || st.skipped || !st.due) return;
        out.push({ m: m, y: st.y, due: st.due, ph: ph });
      });
    });
    return out;
  }

  // v21: hold a task's circle (about half a second) = Shift-click: marks it as Pågående.
  var longPressed = false, pressTimer = null;
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest('[data-done]'); if (!b || e.pointerType === 'mouse') return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      var t = byId('Oppgaver', b.dataset.done); if (!t || t.status === 'Ferdig') return;
      longPressed = true;
      setTaskStatus(t.id, t.status === 'Pågående' ? 'Ikke startet' : 'Pågående');
    }, 500);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { document.addEventListener(ev, function () { clearTimeout(pressTimer); }); });
  document.addEventListener('contextmenu', function (e) { if (e.target.closest('[data-done]') && longPressed) e.preventDefault(); });
  document.addEventListener('change', function (e) { var a = e.target.dataset && e.target.dataset.slt; if (a) slTick(a, e.target.checked); });   // v41
  document.addEventListener('input', function (e) { var a = e.target.dataset && e.target.dataset.eanote; if (!a) return; var p = a.split('|'); ((state.eaDraft = state.eaDraft || {})[p[0]] = state.eaDraft[p[0]] || {})[p[1]] = e.target.value; });   // v44
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.sladdin) { e.preventDefault(); slAddPoint(e.target.dataset.sladdin); } });   // v41
  document.addEventListener('click', function (e) {
    var el = e.target.closest('td[data-pcell], button, a, tr, [data-task], [data-go], [data-step-edit], [data-hit], [data-tip], [data-wf], [data-expense], [data-msopen], [data-pedit], [data-rcpmore]');
    // v19: on a year's task page, a click outside the open form (and not on another task) closes it.
    if (state.view === 'rundeoppg' && !$('drawer').hidden && !e.target.closest('#drawer') && !e.target.closest('[data-task], [data-fl], .flmenu, [data-done]')) { closeDrawer(); if (!el) return; }
    if (!el) return;
    var ds = el.dataset;
    if (ds.close !== undefined) { closeDrawer(); return; }
    if (ds.avkfold) { var ao = state.filters.avkOpen = state.filters.avkOpen || {}; ao[ds.avkfold] = !ao[ds.avkfold]; state.keepScroll = true; render(); return; }   // v21
    if (ds.attbtn) { state.keepScroll = true; saveAttendance(ds.attbtn, ds.run, ds.val); return; }
    if (ds.psatt) { var psa = ds.psatt.split('|'); state.keepScroll = true; saveAttendance(psa[0], psa[1], psa[2]); return; }   // v23: Prosjekter, "Med"
    if (ds.psalt) { var psl = ds.psalt.split('|'); editAlternative(psl[0], psl[1]); return; }
    if (ds.psy) { state.filters.psy = ds.psy; state.keepScroll = true; render(); return; }   // v21: a pressed button again = no status
    if (ds.mergerow) { e.preventDefault(); var ms = state.mergeSel = state.mergeSel || {}; ms[ds.mergerow] = !ms[ds.mergerow]; state.keepScroll = true; render(); return; }   // v32
    if (ds.eajump) { e.preventDefault(); var ej = $(ds.eajump); if (ej) { ej.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); } return; }   // v44
    if (ds.eamark) { eaMark(ds.eamark); return; }
    if (ds.easlmal) { slYearToTemplate(ds.easlmal); return; }
    if (ds.slgo) { slGo(ds.slgo); return; }   // v41: checklists
    if (ds.sltog) { var slo = state.slOpen = state.slOpen || {}; slo[ds.sltog] = !slo[ds.sltog]; state.keepScroll = true; render(); return; }
    if (ds.slnew) { slEdit(ds.slnew); return; }
    if (ds.sledit) { slEdit('', ds.sledit); return; }
    if (ds.sldel) { slDelete(ds.sldel); return; }
    if (ds.sladd) { slAddPoint(ds.sladd); return; }
    if (ds.slprint) { slPrint(ds.slprint); return; }
    if (ds.slmal) { slMakeFromTemplate(ds.slmal); return; }
    if (ds.go) { e.preventDefault(); location.hash = '#' + ds.go; return; }
    if (ds.done) {
      if (longPressed) { longPressed = false; return; }
      if (e.shiftKey) { var st = byId('Oppgaver', ds.done); setTaskStatus(ds.done, st && st.status === 'Pågående' ? 'Ikke startet' : 'Pågående'); return; }   // v21
      setTaskStatus(ds.done); return;
    }
    if (ds.start) { setTaskStatus(ds.start, 'Pågående'); return; }
    if (ds.task) { editTask(ds.task); return; }
    if (ds.deltask) {
      var dt = byId('Oppgaver', ds.deltask), dstep = dt && dt.progress_id && !dt.prosjekt_id && !dt.runde_id ? byId('Progress', dt.progress_id) : null;
      var deps = dependents(ds.deltask).length;
      if (dstep) {   // v25: a general task from Årsplan: delete this year's copy and remember to skip the step this year
        if (!window.confirm('Dette sletter oppgaven for ' + dt.aar + '. Den kommer ikke tilbake i ' + dt.aar + ', men kommer som vanlig neste år.')) return;
        closeDrawer();
        var yrs = ids(dstep.hopp_aar); if (yrs.indexOf(dt.aar) < 0) yrs.push(dt.aar);
        save('Progress', [{ id: dstep.id, hopp_aar: yrs.sort().join(',') }]).then(function () { return save('Oppgaver', [], [ds.deltask]); }).then(function () {
          toast('Slettet for ' + dt.aar);
          if (window.confirm('Vil du også fjerne «' + dstep.tittel + '» fra Årsplan, så den ikke kommer de neste årene heller?')) return save('Progress', [], [dstep.id]).then(function () { toast('Fjernet fra Årsplan'); load(true); });
          render();   // v28
        });
        return;
      }
      closeDrawer(); save('Oppgaver', [], [ds.deltask]).then(function () { toast('Slettet'); render(); }); return;   // v28
    }
    if (ds.deldoc) { save('Dokumenter', [], [ds.deldoc]).then(render); return; }
    if (ds.view) { store(VIEW_KEY, ds.view); render(); return; }
    if (ds.step) { stepNext(ds.step); return; }   // v46: at once, saved in the background
    if (ds.au) { auClick(el); return; }   // v46: Automatikk
    if (ds.editApplicant) { editApplicant(ds.editApplicant); return; }
    if (ds.admit) { admit(ds.admit); return; }
    if (ds.decline) { decline(ds.decline); return; }
    if (ds.stepEdit) { editStep(ds.stepEdit); return; }
    if (ds.themeSet) { store(THEME_KEY, ds.themeSet); applyTheme(); render(); return; }
    if (ds.inTask) { var it = byId('Innboks', ds.inTask); editTask(null, { tittel: it.tekst, liste: 'Backlog' }); save('Innboks', [{ id: it.id, sortert: 'ja' }]); return; }
    if (ds.inLog) { inboxToLog(ds.inLog); return; }
    if (ds.inDone) { save('Innboks', [{ id: ds.inDone, sortert: 'ja' }]).then(render); return; }
    if (ds.month !== undefined) { shiftMonth(Number(ds.month)); return; }
    if (ds.export) { makeDoc(ds.export, ds.id); return; }
    if (ds.ktab) { state.filters.ktab = ds.ktab; render(); return; }
    if (ds.contactEdit) { editContact(ds.contactEdit); return; }
    if (ds.contact) { location.hash = '#person/' + ds.contact; return; }   // v22: the person page
    if (ds.note) { editNote(ds.note); return; }
    if (ds.hit) { openHit(ds.hit); return; }
    if (ds.contacttoday) { var inp = document.querySelector('#drawerForm [name="sist_kontakt"]'); if (inp) inp.value = today(); return; }
    if (ds.delcontact) { closeDrawer(); save('Kontakter', [], [ds.delcontact]).then(function () { toast('Slettet'); render(); }); return; }
    if (ds.delnote) { closeDrawer(); save('Kunnskap', [], [ds.delnote]).then(function () { toast('Slettet'); render(); }); return; }
    if (ds.setmonth) { state.filters.mmonth = ds.setmonth; render(); return; }
    if (ds.promote) { promote(ds.promote, ds.to); return; }
    if (ds.postpone) { postpone(ds.postpone); return; }
    if (ds.wkAll) { state.filters.wkAll = !state.filters.wkAll; render(); return; }
    if (ds.wkNext) { wkMoveNext(ds.wkNext); return; }
    if (ds.wkLater) { wkPostpone(ds.wkLater); return; }
    if (ds.wkFollow) { wkFollow(ds.wkFollow); return; }
    if (ds.wkLog) { wkLog(ds.wkLog); return; }
    if (ds.cpold) { state.filters.cpOld = state.filters.cpOld === ds.cpold ? '' : ds.cpold; render(); return; }
    // v8
    if (ds.tip) {
      if (ds.tpid) { state.filters.tlFocus = state.filters.tlFocus === ds.tpid ? null : ds.tpid; tlFocus(); }
      toast(ds.tip); return;
    }
    if (ds.tlz) { state.filters.tlz = ds.tlz; state.keepScroll = true; render(); return; }
    if (ds.tlaz) { state.filters.tlaz = ds.tlaz; state.keepScroll = true; render(); return; }
    if (ds.tlp) { state.keepScroll = true; toggleTlProject(ds.tlp); return; }
    if (ds.wfAdd) { wfAdd(ds.wfAdd, ds.id); return; }
    if (ds.wfDel) { wfDelete(ds.wfDel); return; }
    if (ds.wfEdit) { if (wfParse(state.filters.wfKey).kind === 'p') editStep(ds.wfEdit); else editTask(ds.wfEdit); return; }
    if (ds.wfClear) { state.filters.wfSel = []; state.keepScroll = true; render(); return; }
    if (ds.wf) { wfToggle(ds.wf); return; }
    if (ds.chart) { showChartInfo(el); return; }
    if (ds.bday) { stepDay(ds.bday); return; }
    if (ds.delpc) { closeDrawer(); var dp = ds.delpc.split('|'), dl = projContacts(byId('Prosjekter', dp[0])); dl.splice(Number(dp[1]), 1); saveContacts(dp[0], dl).then(function () { toast('Fjernet'); }); return; }
    if (ds.pay) { editPayment(ds.pay); return; }
    if (ds.post) { editPost(ds.post); return; }
    if (ds.budyear) { editSalary(Number(ds.budyear), true); return; }
    if (ds.expense) { editExpense(ds.expense); return; }
    if (ds.delexpense) { closeDrawer(); save('Utgifter', [], [ds.delexpense]).then(function () { toast('Slettet'); render(); }); return; }
    if (ds.delpost) { closeDrawer(); save('Budsjett', [], [ds.delpost]).then(function () { toast('Slettet (utgiftene ligger nå under «Uten post»)'); render(); }); return; }
    if (ds.deltpl) { closeDrawer(); save('Maler', [], [ds.deltpl]).then(function () { toast('Slettet'); render(); }); return; }
    if (ds.tlang !== undefined) { state.filters.tLang = ds.tlang; render(); return; }
    if (ds.tcopy) { copyText(tplPick(byId('Maler', ds.tcopy)).tekst); return; }
    if (ds.tuse) { var tm = byId('Maler', ds.tuse); invite(tm.type, '', tm.id); return; }
    if (ds.tedit !== undefined) { editTemplate(ds.tedit || null, ds.tserie); return; }
    // v28: ← → between a template's variants (in the E-postmaler panel)
    if (ds.tvar) { var tv = ds.tvar.split('|'), tvm = byId('Maler', tv[0]), tvn = tvm ? tplVariants(tvm).length : 1; state.filters.tplVar = state.filters.tplVar || {}; state.filters.tplVar[tv[0]] = ((Number(state.filters.tplVar[tv[0]] || 0) + Number(tv[1])) % tvn + tvn) % tvn; state.keepScroll = true; render(); return; }
    if (ds.invite) { invite(ds.invite, ds.id); return; }
    // v13
    if (ds.agvar) { var av = ds.agvar.split('|'); state.filters.agVar = state.filters.agVar || {}; state.filters.agVar[av[0] + '|' + av[1]] = av[2]; state.keepScroll = true; render(); return; }
    if (ds.aguse !== undefined) { var au = ds.aguse.split('|'); save('Runder', [{ id: au[0], variant: au[1] || '' }]).then(function () { toast(au[1] ? 'Brukes i år' : 'Velges etter antall'); state.filters.agVar = {}; state.keepScroll = true; render(); }); return; }
    if (ds.agedit !== undefined) { editAgenda(ds.agedit || null, ds.agserie, ds.agrun); return; }
    if (ds.delag) { if (!window.confirm('Slette denne agendavarianten?')) return; closeDrawer(); save('Agendaer', [], [ds.delag]).then(function () { toast('Slettet'); render(); }); return; }
    if (ds.expnew) { var en = ds.expnew.split('|'); writeExperience(en[0], en[1] || '', ''); return; }
    if (ds.exphide) { save('Erfaringer', [{ id: ds.exphide, skjult: 'ja' }]).then(function () { toast('Skjult. Den ligger fortsatt under «Alle erfaringer» på aktivitetssiden.'); state.keepScroll = true; render(); }); return; }
    if (ds.expshow) { save('Erfaringer', [{ id: ds.expshow, skjult: 'nei' }]).then(function () { toast('Vises igjen'); state.keepScroll = true; render(); }); return; }
    if (ds.typelist) { editTypeList(ds.typelist); return; }
    if (ds.docnew) { editDoc(null, ds.docnew); return; }
    if (ds.docedit) { editDoc(ds.docedit); return; }
    if (ds.delsdoc) { if (!window.confirm('Slette lenken til filen? Selve filen slettes ikke.')) return; closeDrawer(); save('Dokumenter', [], [ds.delsdoc]).then(function () { toast('Slettet'); render(); }); return; }
    // v12
    if (ds.dmtick) { tickGroup(ds.dmtick); return; }
    if (ds.dledit) { editDeadline(ds.dledit); return; }   // v16
    if (ds.tview) { var tv = ds.tview.split('|'); state.filters.tview = state.filters.tview || {}; state.filters.tview[tv[0] + '|' + tv[1]] = tv[2]; state.keepScroll = true; render(); return; }
    if (ds.tledit) { closeDrawer(); editTaskList(ds.tledit); return; }
    if (ds.matpa) { setFood(ds.matpa); return; }
    if (ds.matedit) { editMat(ds.matedit); return; }
    if (ds.matrest) { editRest(ds.matrest); return; }
    if (ds.matstd) { foodToStandard(ds.matstd); return; }
    if (ds.matadd) { addFoodTasks(ds.matadd); return; }
    if (ds.guestedit !== undefined) { editGuest(ds.guestedit); return; }
    if (ds.guestall) { addAllGuests(ds.guestall); return; }
    if (ds.dedupe) { dedupeRun(ds.dedupe); return; }   // v33
    if (ds.guestcopy) { copyText(guestsOf(byId('Runder', ds.guestcopy)).map(function (x) { var c = contactOf(x.navn); return '- ' + (c ? personName(c) : x.navn); }).join('\n')); return; }   // v31: one line per guest, "- Navn", always the full name from Personer
    if (ds.guestmail) {   // v42
      var gmr = byId('Runder', ds.guestmail), gm = guestMails(gmr);
      (state.guestMiss = state.guestMiss || {})[gmr.id] = gm.miss; state.keepScroll = true; render();
      if (!gm.mails.length) { toast('Ingen av deltakerne har e-post ennå'); return; }
      copyText(gm.mails.join('; '), 'Kopiert ' + gm.mails.length + ' e-post' + (gm.mails.length === 1 ? '' : 'er') + (gm.miss.length ? '. ' + gm.miss.length + ' mangler e-post' : ''));
      return;
    }
    if (ds.guestdel) { var gd = ds.guestdel.split('|'), gr = byId('Runder', gd[0]), gl = guestsOf(gr); gl.splice(Number(gd[1]), 1); saveGuests(gr, gl, 'Fjernet'); return; }
    if (ds.reltask) { relatedTask(ds.reltask); return; }
    if (ds.waittask) { closeDrawer(); waitTask(ds.waittask); return; }
    if (ds.gotans) { gotAnswer(ds.gotans); return; }
    if (ds.splittask) { splitTask(ds.splittask); return; }
    if (ds.panklar) { panelKlar(ds.panklar); return; }   // v36
    if (ds.panall) { state.panAll = state.panAll || {}; state.panAll[ds.panall] = !state.panAll[ds.panall]; state.keepScroll = true; render(); return; }
    if (ds.agprint) { agendaPrint(ds.agprint); return; }   // v37
    if (ds.dllev) { dlToggleLevert(ds.dllev); return; }
    if (ds.dlopen) { state.dlOpen = state.dlOpen || {}; state.dlOpen[ds.dlopen] = !state.dlOpen[ds.dlopen]; state.keepScroll = true; render(); return; }   // v36
    if (ds.dlrem) { dlReminderDone(ds.dlrem); return; }
    if (ds.dlmail) { dlCopyMail(ds.dlmail); return; }
    if (ds.fmon) { state.filters.fmon = ds.fmon; render(); return; }
    if (ds.mstick) { msToggle(ds.mstick); return; }
    if (ds.msalt) { msAlt(ds.msalt); return; }
    if (ds.pedit !== undefined) { var pe = ds.pedit.split('|'); editPerson(pe[0], pe[1]); return; }
    if (ds.scrollto) { var stEl = $(ds.scrollto); if (stEl) stEl.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }   // v30
    if (ds.rcpmore) { e.preventDefault(); rcp().more = !el.parentNode.open; el.parentNode.open = !el.parentNode.open; return; }
    if (ds.rcpkp !== undefined) { rcp().kp = ds.rcpkp; state.keepScroll = true; render(); return; }
    if (ds.rcpcopy) { var rt = $(ds.rcpcopy); if (rt) copyText(rt.value); return; }
    if (ds.rcpreset) { state.filters.rcp = {}; render(); return; }
    if (ds.altedit) { var ae = ds.altedit.split('|'); editAlternative(ae[0], ae[1]); return; }
    if (ds.altclear) { closeDrawer(); save('Deltakelse', [], [ds.altclear]).then(function () { toast('Fjernet'); render(); }); return; }
    if (ds.msopen) { msOpen(ds.msopen); return; }
    if (ds.msskip) { msSkip(ds.msskip); return; }   // v25
    if (ds.msedit !== undefined) { editMilestone(ds.msedit || null); return; }
    if (ds.msyear) { state.filters.msYear = ds.msyear; state.keepScroll = true; render(); return; }
    if (ds.delms) { if (!window.confirm('Slette milepælen? Avkryssingene for den slettes ikke, men vises ikke lenger.')) return; closeDrawer(); save('Milepaeler', [], [ds.delms]).then(function () { toast('Slettet'); render(); }); return; }
    // v19
    if (ds.kind !== undefined) { state.filters.kind = ds.kind; render(); return; }
    if (ds.rtview) { state.filters.rtView = ds.rtview; closeDrawer(); render(); return; }
    if (ds.fladd) { var fa = ds.fladd.split('|'), far = byId('Runder', fa[0]); editTask(null, { runde_id: fa[0], aar: far ? far.aar : '', delmaal: fa.slice(1).join('|'), liste: '', fase: 'Felles' }); return; }
    if (ds.avknew) { var anr = byId('Runder', ds.avknew); editTask(null, { type: 'avklaring', runde_id: ds.avknew, aar: anr ? anr.aar : '', liste: '' }); return; }
    if (ds.pcell) { panelCellEdit(el); return; }   // v28
    if (ds.honset !== undefined) { honorarSet(ds.honset); return; }   // v45
    if (ds.panedit !== undefined) { editPanelist(ds.panedit); return; }
    // v27: pitch slots and per-project milepæl deadlines
    if (ds.slotedit) { editSlots(ds.slotedit); return; }
    if (ds.slotmail) { slotMail(ds.slotmail); return; }
    if (ds.slotcopy) { copyText(scheduleText(byId('Runder', ds.slotcopy))); return; }
    if (ds.msdue) { msDueEdit(ds.msdue); return; }
    if (ds.gtick) { var gtp = ds.gtick.split('|'); groupTick(gtp[0], gtp.slice(1).join('|')); return; }   // v21
    if (ds.gmail) { var gmp = ds.gmail.split('|'); groupTick(gmp[0], gmp.slice(1).join('|'), true); return; }
    if (ds.pandel) { var pdl = ds.pandel.split('|'), pdr = byId('Runder', pdl[0]), pls = panelOf(pdr), pdp = pls[Number(pdl[1])]; if (!pdp || !window.confirm('Slette ' + (pdp.navn || 'denne personen') + ' fra listen?')) return; pls.splice(Number(pdl[1]), 1); savePanel(pdr, pls, 'Fjernet'); return; }   // v29: asks first
    if (ds.pansend) { panelMail(ds.pansend, false); return; }
    if (ds.panpurr) { panelMail(ds.panpurr, true); return; }
    if (ds.dmgo) { e.preventDefault(); state.dmJump = ds.dmgo; afterRender(); return; }
    if (ds.keep) { state.reviewed = state.reviewed || {}; state.reviewed[ds.keep] = 'ingen endring'; render(); return; }
    switch (ds.act) {
      case 'newtask': editTask(null, ds.project ? { prosjekt_id: ds.project, liste: '' } : ds.run ? { runde_id: ds.run, aar: (byId('Runder', ds.run) || {}).aar || today().slice(0, 4), liste: '', fase: 'Felles' } : null); break;
      case 'newseries': editSeries(null); break;
      case 'newcontact': editContact(null); break;
      case 'edittags': editTags(); break;   // v22
      case 'gather': gatherPeople(); break;
      case 'mergeon': state.mergeMode = true; state.mergeSel = {}; render(); break;   // v32
      case 'mergeoff': state.mergeMode = false; state.mergeSel = {}; render(); break;
      case 'mergego': mergePeople(Object.keys(state.mergeSel || {}).filter(function (k) { return state.mergeSel[k]; })); break;
      case 'newnote': editNote(null); break;
      case 'csv': downloadCsv($('csvTab').value); break;
      case 'outlooktips': outlookTips(); break;   // v47
      case 'editseries': editSeries(ds.id); break;
      case 'editvalg': editListSetting('valg'); break;   // v28
      case 'editkomp': editListSetting('komp'); break;   // v28
      case 'newrun': newRun(ds.id); break;
      case 'newversion': newVersion(ds.id); break;
      case 'editrun': editRun(ds.id); break;
      case 'wfrun': state.filters.wfKey = 'r|' + ds.id + '|'; state.filters.wfSel = []; location.hash = '#arbeidsflyt'; break;
      case 'runupdate': runUpdate(ds.id); break;   // v19
      case 'runtasks': run('api_runTasks', { runde_id: ds.id }).then(function (res) { toast(res && res.lagt_til ? res.lagt_til + ' oppgaver lagt til' : 'Alle oppgavene fra listen finnes allerede'); }); break;
      case 'delrun': deleteRun(ds.id); break;
      case 'finishrun': save('Runder', [{ id: ds.id, status: 'gjennomført' }]).then(function () { toast('Gjennomført. En «Notater til neste gang»-oppgave er lagt til.'); render(); reviewPanel(ds.id); }); break;   // v31: then Vurdering
      case 'reviewpanel': reviewPanel(ds.id); break;   // v31
      case 'reviewdone': run('api_reviewDone', null, 'Gjennomgangen er ferdig').then(function () { state.reviewed = {}; location.hash = '#oversikt'; }); break;
      case 'newproject': editProject(null); break;
      case 'editproject': editProject(ds.id); break;
      case 'phase': changePhase(ds.id); break;
      case 'newapplicant': editApplicant(null); break;
      case 'newstep': editStep(null); break;
      case 'makegeneral': run('api_makeGeneralTasks', { aar: today().slice(0, 4) }).then(function (n) { toast(n ? n + ' nye generelle oppgaver' : 'Alle finnes allerede'); }); break;
      case 'forget': forget(); break;
      case 'zipall': downloadAll(); break;
      case 'weekdone': wkFinish(); break;
      case 'newpost': editPost(null); break;
      case 'newexpense': editExpense(null); break;
      case 'tlall': state.filters.tlHide = {}; state.keepScroll = true; render(); break;
      case 'editsalary': editSalary(Number(state.filters.bYear || today().slice(0, 4)), false); break;
    }
  });

  function inboxToLog(id) {
    var it = byId('Innboks', id);
    var projects = state.d.Prosjekter.filter(function (p) { return p.fase !== 'Arkivert'; });
    openDrawer('<h2>Legg i prosjektloggen</h2>' + field('Prosjekt', 'pid', '', 'select', projects.map(function (p) { return option(p.id, '', p.kortnavn); }).join('')) +
      field('Tekst', 'tekst', it.tekst, 'textarea') + actions(),
      function (form) {
        save('Logg', [{ prosjekt_id: val(form, 'pid'), dato: today(), type: 'Notat', tekst: val(form, 'tekst') }])
          .then(function () { return save('Innboks', [{ id: id, sortert: 'ja' }]); })
          .then(function () { closeDrawer(); toast('Lagt i loggen'); render(); });
      });
  }

  // Inline forms (log, documents, inbox, settings).
  document.addEventListener('submit', function (e) {
    var f = e.target; if (f.id === 'drawerForm' || f.id === 'connectForm') return;
    e.preventDefault();
    var kind = f.dataset.form;
    if (kind === 'log') { var txt = $('logText').value.trim(); if (!txt) return; save('Logg', [{ prosjekt_id: f.dataset.id, dato: today(), type: $('logType').value, tekst: txt }]).then(render); }
    if (kind === 'doc') { var u = $('docUrl').value.trim(); if (!/^https?:\/\//i.test(u)) { toast('Lenken må starte med https://'); return; } save('Dokumenter', [{ prosjekt_id: f.dataset.id, tittel: $('docTitle').value.trim(), lenke: u }]).then(render); }
    if (kind === 'inbox') { quickAdd($('inText').value); }
    if (kind === 'pcontact') {
      var cn = $('pcName').value.trim(), cm = $('pcMail').value.trim(), cr = $('pcRole').value.trim();
      if (!cn && !cm) { toast('Skriv navn eller e-post'); return; }
      if (cm && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cm)) { toast('Sjekk e-postadressen'); return; }
      var pl = projContacts(byId('Prosjekter', f.dataset.id)); pl.push({ navn: cn, epost: cm, rolle: cr, kopi: 'ja' });
      saveContacts(f.dataset.id, pl).then(function () { toast('Lagt til'); });
    }
    if (kind === 'expense') { addExpense(f); }
    if (kind === 'wkadd') { var wt = $('wkText').value.trim(), wd = $('wkDate').value || weekDays().nextMon; if (!wt || badDates($('wkDate').parentNode)) return; save('Oppgaver', [{ tittel: wt, type: 'oppgave', status: 'Ikke startet', fase: 'Felles', frist: wd, opprinnelig_frist: wd, aar: wd.slice(0, 4) }]).then(function () { toast('Lagt til for ' + fmtDate(wd)); render(); }); }
    if (kind === 'settings') {
      api('api_saveSettings', { vises_dager_for: $('sDays').value, gjennomgang_dato: $('sReview').value, workshops_obligatoriske: $('sWs').value, mentormoter_kreves: $('sMm').value, ingen_kontakt_dager: $('sNc').value, prosjektmidler_per_aar: rawMoney($('sPm').value), stilling_spark: $('sSt').value, refusjon_dager: $('sRf').value, tagger: $('sTags').value, pitch_min: $('sPitch').value, panel_dager: $('sPanDays').value })
        .then(function (s) { state.d.Innstillinger = s; toast('Lagret'); }).catch(fail);
    }
  });

  // Amount fields: show the spaces again when you leave the field (10000 → 10 000).
  document.addEventListener('focusout', function (e) {
    var el = e.target;
    if (el && el.classList && el.classList.contains('money') && el.value.trim() !== '') {
      if (!moneyOk(el.value)) { el.classList.add('bad'); toast('Skriv beløpet med tall, for eksempel 1250, 1 250 eller 1250,50'); return; }   // v37: no more silent 0
      el.classList.remove('bad'); el.value = moneyVal(rawMoney(el.value));
    }
  });

  // Filters: remember the choice and redraw.
  document.addEventListener('change', function (e) {
    var map = { fFase: 'fase', fProsjekt: 'prosjekt', fType: 'type', fDone: 'showDone', fPfase: 'pfase', fKull: 'kull', fFak: 'fak', fDelayed: 'delayed', fSyear: 'syear', fGfase: 'gfase', fGtype: 'gtype' };
    var ds = e.target.dataset || {};
    if (ds.attend) { saveAttendance(ds.attend, ds.run, e.target.value); return; }
    if (ds.rcp) { rcp()[ds.rcp] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; state.keepScroll = true; render(); return; }
    if (ds.rcplist) { var ro = rcp(), rl = splitList(ro[ds.rcplist]).filter(function (x) { return x !== e.target.value; }); if (e.target.checked) rl.push(e.target.value); ro[ds.rcplist] = rl.join(','); state.keepScroll = true; render(); return; }
    if (ds.pccc) { var cp = ds.pccc.split('|'), cl = projContacts(byId('Prosjekter', cp[0])); if (cl[Number(cp[1])]) { cl[Number(cp[1])].kopi = e.target.checked ? 'ja' : 'nei'; saveContacts(cp[0], cl); } return; }
    if (ds.promoteSel) { if (e.target.value) promote(ds.promoteSel, e.target.value); return; }
    map.fTwhere = 'twhere'; map.fPetag = 'petag'; map.fPekind = 'pekind'; map.fPeyear = 'peyear'; map.fPeopen = 'peopen';   // v22
    map.fMmonth = 'mmonth'; map.fMyear = 'myear'; map.fArchSeries = 'archSeries';
    map.fStYear = 'stYear'; map.fBYear = 'bYear'; map.fTlArch = 'tlArch'; map.fLocked = 'showLocked';
    if (e.target.id === 'fWf') { if (e.target.value === '__new') { e.target.value = state.filters.wfKey || ''; wfNew(); } else { state.filters.wfKey = e.target.value; state.filters.wfSel = []; render(); } return; }
    var k = map[e.target.id]; if (!k) return;
    state.filters[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    render();
  });
  document.addEventListener('input', function (e) {
    var map = { fQ: 'q', fPq: 'pq', fKq: 'kq', fGq: 'gq', fTq: 'tq', fPeq: 'peq' }; var k = map[e.target.id]; if (!k) return;
    state.filters[k] = e.target.value;
    clearTimeout(state.typing);
    var id = e.target.id;
    state.typing = setTimeout(function () { render(); var el = $(id); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 300);
  });

  // Quick capture from anywhere.
  function quickAdd(text) {
    text = String(text || '').trim(); if (!text) return;
    save('Innboks', [{ tekst: text, opprettet: today(), sortert: 'nei' }]).then(function () { toast('Lagt i innboksen'); closeDrawer(); render(); });
  }
  $('fab').addEventListener('click', function () {
    openDrawer('<h2>Hurtignotat</h2>' + field('Hva vil du huske?', 'q', '', 'textarea') + '<div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Legg i innboksen</button></span></div>',
      function (form) { quickAdd(val(form, 'q')); });
  });
  $('drawerBg').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });


  // ---- Theme ----------------------------------------------------------------------------------------
  function applyTheme() {
    var t = store(THEME_KEY) || 'system';
    if (t === 'lys') document.documentElement.setAttribute('data-theme', 'light');
    else if (t === 'mørk') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
  }


  // ---- Connect screen ---------------------------------------------------------------------------------
  function validUrl(u) { return /^https:\/\/script\.google\.com\/(a\/macros\/[A-Za-z0-9.-]+\/|macros\/)s\/[A-Za-z0-9_-]+\/exec$/.test(u); }
  function showConnect(err) {
    $('shell').hidden = true; $('fab').hidden = true;
    var box = $('connect');
    if (!box.hidden) { if (err) { $('cErr').hidden = false; $('cErr').textContent = err; } return; }
    box.hidden = false;
    $('cUrl').value = store(URL_KEY); $('cKey').value = '';
    $('cErr').hidden = !err; $('cErr').textContent = err || '';
    (store(URL_KEY) ? $('cKey') : $('cUrl')).focus();
  }
  $('connectForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var url = $('cUrl').value.trim(), key = $('cKey').value.trim();
    if (!validUrl(url)) { $('cErr').hidden = false; $('cErr').textContent = 'Det ser ikke ut som en Apps Script-nettapplenke (https://script.google.com/macros/s/…/exec).'; return; }
    if (!/^[A-Za-z0-9]{32,}$/.test(key)) { $('cErr').hidden = false; $('cErr').textContent = 'Nøkkelen skal være en lang rekke bokstaver og tall.'; return; }
    if (!store(URL_KEY, url) || !store(APP_KEY, key)) { $('cErr').hidden = false; $('cErr').textContent = 'Nettleseren lar ikke siden lagre noe (privat vindu?). Bruk et vanlig vindu.'; return; }
    load(false);
  });
  function forget() {
    openDrawer('<h2>Glem nøkkelen?</h2><p class="empty">Du må skrive inn nøkkelen igjen for å bruke appen på denne enheten.</p><div class="actions"><span></span><span><button type="button" class="btn ghost" data-close>Avbryt</button> <button class="btn primary" type="submit">Glem nøkkelen</button></span></div>',
      function () { store(APP_KEY, null); closeDrawer(); state.d = null; $('main').innerHTML = ''; showConnect('Nøkkelen er fjernet fra denne enheten.'); });
  }


  // ---- Start ----------------------------------------------------------------------------------------------
  applyTheme();
  window.addEventListener('hashchange', route);
  route();
  if ((window.google && google.script && google.script.run) || (store(URL_KEY) && store(APP_KEY))) load(false); else showConnect('');

  // Installable app: the service worker caches the page files only, never your data.
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !(window.google && google.script)) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* works without it */ }); });
  }
})();
