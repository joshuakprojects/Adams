/* Snow Call phone app (public/snow-app.html): the overnight person's whole job on one phone.
   Four tabs: Call (pick the crew, the start time and who), Who's coming (live call-outs, then each crew's last results and
   who actually came in), Crews (people and phones), History. Same /api/snow endpoints as the desktop Snow call tab. */
(() => {
  const TZ = 'America/Toronto';
  const $ = (s) => document.querySelector(s);
  const pretty = (p) => { const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(p || ''); };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = $('#sa-main');
  const CREW_IC = { plow: '🚜', backup: '🚜', sander: '🧂', shovel: '❄️' };
  const AHEAD = [15, 20, 30, 45, 60, 75, 90, 120];

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined });
    if (res.status === 401) { location.href = '/login?next=/snow-app'; throw new Error('Please log in'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status})`);
    return data;
  }
  let toastT;
  function toast(msg) { const t = $('#sa-toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }
  const buzz = () => { try { navigator.vibrate?.(12); } catch { /* not on iPhone */ } };

  // ---------- time ----------
  const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const localNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
  const todayYmd = () => ymdOf(localNow());
  const addDay = (ymd, n) => { const d = new Date(ymd + 'T12:00:00'); d.setDate(d.getDate() + n); return ymdOf(d); };
  const sayHm = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const shortHm = (hm) => sayHm(hm).replace(':00', '');
  const at = (day, hm) => new Date(`${day}T${hm}:00`);
  const clock = (d) => d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace(/\s?([ap])\.?m\.?/i, (m, a) => ` ${a.toUpperCase()}M`);
  const dayWord = (ymd) => (ymd === todayYmd() ? 'Today' : ymd === addDay(todayYmd(), 1) ? 'Tomorrow' : ymd === addDay(todayYmd(), -1) ? 'Yesterday'
    : new Date(ymd + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }));
  const fromSql = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  const whenText = (d) => `${ymdOf(d) === todayYmd() ? '' : dayWord(ymdOf(d)) + ' '}${clock(d)}`;
  function fromNow(d) {
    const min = Math.round((d - Date.now()) / 60000);
    if (min < 1) return 'now';
    if (min < 60) return `in ${min} min`;
    const h = Math.floor(min / 60);
    return `in ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  }
  /** The next day the clock reads hm: today if it's still ahead, else tomorrow. */
  const nextDay = (hm) => { const n = localNow(); const [h, m] = hm.split(':').map(Number); return n.getHours() * 60 + n.getMinutes() < h * 60 + m ? todayYmd() : addDay(todayYmd(), 1); };
  const shiftHm = (hm, min) => { const [h, m] = hm.split(':').map(Number); const t = ((h * 60 + m + min) % 1440 + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

  // ---------- state ----------
  let me = null;
  let data = null;
  let view = 'call';
  const form = { crew: '', crewTouched: false, time: '04:00', day: '', dayTouched: false, pick: new Set(), need: null, place: '', note: '', script: '', now: false, notify: '' };
  const hist = { range: 'season', mode: 'day', crew: 'all', data: null, open: null };
  const crewName = (k) => data?.crews?.[k]?.name || 'Shovellers';
  const crewOne = (k, n) => (n === 1 ? (data?.crews?.[k]?.one || 'person') : crewName(k).toLowerCase());
  const inCrew = (k, all = false) => data.shovelers.filter((s) => (all || s.active) && (s.crew || 'shovel') === k);
  const running = () => data?.running || [];
  const busy = (k) => running().find((c) => c.crew === k);

  async function load() {
    data = await api('/snow');
    if (!form.crew) {
      form.crew = Object.keys(data.crews).find((k) => !busy(k) && inCrew(k).length) || 'shovel';
      form.time = data.crews[form.crew]?.start || '04:00';
    }
    if (busy(form.crew) && !form.crewTouched) {
      const free = Object.keys(data.crews).find((k) => !busy(k) && inCrew(k).length);
      if (free) setCrew(free, false);
    }
    if (!form.day) { form.day = nextDay(form.time); form.place = data.place || 'the yard, 116 William St'; form.notify = (data.notify || []).join(', '); }
    $('#sa-test').hidden = data.live !== false;
    const n = running().length;
    $('#sa-live-n').hidden = !n; $('#sa-live-n').textContent = n;
  }
  function setCrew(k, touched = true) {
    form.crew = k; form.crewTouched = touched; form.pick = new Set(); form.need = null;
    form.time = data.crews[k]?.start || form.time;
    if (!form.dayTouched) form.day = nextDay(form.time);
  }

  // ---------- views ----------
  function go(v) {
    view = v;
    document.querySelectorAll('.sa-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (!data) return;
    main.innerHTML = view === 'live' ? liveView() : view === 'crews' ? crewsView() : view === 'history' ? historyView() : callView();
  }

  // ---------- Call ----------
  /** When someone is phoned for this start: their set time, or their call-ahead time before it. */
  function dueFor(s, start) {
    if (form.now) return new Date();
    let due;
    if (s.call_at) {
      due = at(form.day, s.call_at);
      if (due - start > 12 * 3600e3) due = new Date(due - 24 * 3600e3);
      if (start - due > 12 * 3600e3) due = new Date(due.getTime() + 24 * 3600e3);
    } else due = new Date(start - s.call_ahead_min * 60000);
    return new Date(Math.max(Date.now(), due));
  }
  const ticked = () => inCrew(form.crew).filter((s) => form.pick.has(s.id));
  const needNow = () => { const n = form.need ?? data.crews[form.crew]?.need ?? 0; return n && n < ticked().length ? n : 0; };
  function callWords() {
    const p = data.phrases || {};
    const punct = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
    const script = form.script.replace(/\s+/g, ' ').trim();
    return [script ? punct(script) : (p.intros?.[form.crew] || p.intro), `Start at ${shortHm(form.time)}.`, `Report to ${form.place.trim() || 'the yard'}.`,
      ...(form.note.trim() ? [punct(form.note.trim())] : []), p.press].join(' ');
  }

  function callView() {
    const crews = Object.entries(data.crews);
    const runBanner = running().length ? `<button class="btn dark big" data-go="live">📋 ${running().length === 1 ? `${esc(running()[0].crew_name)} call running` : `${running().length} call-outs running`}: see who's coming</button>` : '';
    const crewTiles = `<div class="card"><div class="lbl">1 · Which crew?</div><div class="grid2">
      ${crews.map(([k, c]) => `<button class="crew ${form.crew === k ? 'on' : ''} ${busy(k) ? 'busy' : ''}" data-crew="${k}"><span class="ic">${CREW_IC[k] || ''}</span><b>${esc(c.name)}</b>
        <span>${busy(k) ? 'calling now' : `${inCrew(k).length} ${inCrew(k).length === 1 ? 'person' : 'people'} · ${shortHm(c.start)}`}</span></button>`).join('')}</div></div>`;
    if (busy(form.crew)) {
      return `${runBanner}${crewTiles}<div class="card empty"><b>The ${esc(crewName(form.crew).toLowerCase())} are being called</b>Pick another crew, or see who's coming.</div>`;
    }
    const people = inCrew(form.crew);
    const start = at(form.day, form.time);
    const sel = ticked();
    const need = needNow();
    const order = sel.map((s) => s.id);
    const firstCall = sel.length ? new Date(Math.min(...sel.map((s) => dueFor(s, start).getTime()))) : null;
    const warn = start < Date.now() ? '⚠ That start time has passed' : start - Date.now() > 20 * 3600e3 ? '⚠ More than 20 hours away: check the day' : '';
    const usualNeed = data.crews[form.crew]?.need;
    const n = form.need ?? usualNeed ?? 0;
    return `${runBanner}${crewTiles}
      <div class="card"><div class="lbl">2 · They start at</div>
        <div class="when"><button class="round" data-step="-15" aria-label="15 minutes earlier">−</button>
          <div class="t"><b>${esc(sayHm(form.time))}</b><span>${esc(dayWord(form.day))} · ${esc(fromNow(start))}</span></div>
          <button class="round" data-step="15" aria-label="15 minutes later">+</button></div>
        <div class="seg">${['03:00', '03:30', '04:00', '04:30', '05:00', '05:30', '06:00'].map((t) => `<button class="chip ${form.time === t ? 'on' : ''}" data-time="${t}">${shortHm(t)}</button>`).join('')}</div>
        <div class="seg">${[todayYmd(), addDay(todayYmd(), 1)].map((d) => `<button class="chip ${form.day === d ? 'on' : ''}" data-day="${d}">${dayWord(d)}</button>`).join('')}</div>
        ${warn ? `<div class="warn small">${warn}</div>` : ''}</div>
      <div class="card"><div class="lbl">3 · Who to call <span>${sel.length} of ${people.length} <button class="linkbtn" data-all="1">All</button><button class="linkbtn" data-all="0">None</button></span></div>
        <div class="people">${people.map((s) => {
          const on = form.pick.has(s.id);
          const i = order.indexOf(s.id);
          const standby = on && need && i >= need;
          return `<button class="pp ${on ? 'on' : ''} ${standby ? 'standby' : ''}" data-who="${s.id}" aria-pressed="${on}"><span class="box">${on ? '✓' : ''}</span>
            <span><b>${esc(s.name)}${s.note ? `<span class="tag">${esc(s.note)}</span>` : ''}</b>
            <span class="sub">${!on ? (s.call_at ? `called at ${esc(shortHm(s.call_at))}` : `${s.call_ahead_min} min ahead`) : standby ? `Standby #${i - need + 1}: called if someone can't` : `Phoned ${esc(whenText(dueFor(s, start)))}`}</span></span></button>`;
        }).join('') || `<p class="empty">No ${esc(crewName(form.crew).toLowerCase())} yet.<br><button class="linkbtn" data-go="crews">Add them under Crews</button></p>`}</div></div>
      ${sel.length > 1 ? `<div class="card"><div class="lbl">4 · How many do you need?</div>
        <div class="stepper"><button class="round" data-need-step="-1" aria-label="Fewer">−</button><b>${n && n < sel.length ? n : 'All'}</b><button class="round" data-need-step="1" aria-label="More">+</button>
          ${n && n < sel.length ? '<button class="linkbtn" data-need="0">Everyone</button>' : ''}</div>
        <div class="small mut">${need ? `Phones ${need} first. Someone says no or misses it: the next one is called. Once ${need} say yes, the rest aren't called.` : 'Everyone ticked is phoned.'}</div></div>` : ''}
      <details class="card more"><summary>More: where, message, call now</summary>
        <label class="field">Where they report<input id="f-place" value="${esc(form.place)}" maxlength="120"></label>
        <label class="field">Anything else to say (optional)<input id="f-note" value="${esc(form.note)}" maxlength="160" placeholder="e.g. Downtown route first"></label>
        <label class="field">Your own message (optional)<textarea id="f-script" maxlength="300" placeholder="${esc(data.phrases?.intros?.[form.crew] || '')}">${esc(form.script)}</textarea></label>
        <div class="says" id="f-says"><b>They'll hear:</b> “${esc(callWords())}”</div>
        <label class="check"><input type="checkbox" id="f-now" ${form.now ? 'checked' : ''}> Call them right now (not at their usual times)</label>
        <label class="field">Text me the results (optional)<input id="f-notify" value="${esc(form.notify)}" inputmode="tel" placeholder="Your cell"></label>
      </details>
      <div class="go">
        <div class="sum">${sel.length ? `Start ${esc(whenText(start))} · first call ${form.now ? 'right away' : esc(fromNow(firstCall))}` : 'Tick who to call'}</div>
        <button class="btn y big" data-start ${sel.length ? '' : 'disabled'}>📞 Call ${need || sel.length || ''} ${esc(crewOne(form.crew, need || sel.length))}</button>
      </div>`;
  }

  function confirmStart() {
    const sel = ticked();
    const need = needNow();
    const start = at(form.day, form.time);
    const firstCall = new Date(Math.min(...sel.map((s) => dueFor(s, start).getTime())));
    sheet(`<h3>Call ${need || sel.length} ${esc(crewOne(form.crew, need || sel.length))}?</h3>
      <div class="small">Start <b>${esc(whenText(start))}</b> at ${esc(form.place || 'the yard')}.<br>First call <b>${form.now ? 'right away' : `${esc(whenText(firstCall))} (${esc(fromNow(firstCall))})`}</b>.
        ${need ? `<br>${sel.length - need} on standby.` : ''}</div>
      <div class="says">“${esc(callWords())}”</div>
      <div class="acts"><button class="btn y big" data-start-yes>Yes, start calling</button><button class="btn big" data-close>Not yet</button></div>`);
  }
  async function startNow(btn) {
    btn.disabled = true; btn.textContent = 'Starting…';
    try {
      await api('/snow/start', { body: { crew: form.crew, day: form.day, time: form.time, place: form.place, note: form.note, script: form.script,
        mode: form.now ? 'now' : 'ahead', notify: form.notify, need: needNow(), shovelers: ticked().map((s) => s.id) } });
      buzz(); closeSheet(); toast(`${crewName(form.crew)} call started`);
      form.pick = new Set(); form.crewTouched = false;
      await load(); go('live');
    } catch (err) { btn.disabled = false; btn.textContent = 'Yes, start calling'; toast(err.message); }
  }

  // ---------- Who's coming ----------
  const STATUS = {
    coming: ['✅ Coming', 'ok'], not_coming: ["❌ Can't", 'no'], no_answer: ['📵 No answer', 'no'], failed: ['📵 No answer', 'no'], calling: ['📞 Ringing', 'ring'],
    no_answer_retry: ['🔁 Missed', 'ring'], waiting: ['⏳ Waiting', 'wait'], reserve: ['⏸ Standby', 'zz'], not_needed: ['💤 Not needed', 'zz'], cancelled: ['Not called', 'zz'],
  };
  function personSub(p) {
    const due = fromSql(p.due_at);
    if (p.status === 'waiting') return due > new Date() ? `Phoned ${whenText(due)} (${fromNow(due)})` : 'Calling…';
    if (p.status === 'no_answer_retry') return `No answer · calling again ${fromNow(due)} (call ${p.attempts + 1} of 3)`;
    if (p.status === 'calling') return 'Phone is ringing now';
    if (p.status === 'reserve') return "Called if someone can't";
    if (p.status === 'no_answer' || p.status === 'failed') return `No answer after ${p.attempts} call${p.attempts === 1 ? '' : 's'}`;
    if (p.status === 'not_needed') return p.attempts ? 'Texted: we had enough' : 'Never called';
    if (['coming', 'not_coming'].includes(p.status)) return p.via === 'office' ? 'Marked by hand' : `Answered by ${p.via === 'call' ? 'phone' : p.via}`;
    return '';
  }
  // A yes counts as came in. Only the corrections show: said yes but didn't show, or came without saying yes.
  const cameLine = (p) => {
    if (p.came_in === 0 || p.came_in === false) return `<div class="came n">✗ Didn't show${p.came_in_by ? ` · marked by ${esc(p.came_in_by)}` : ''}</div>`;
    if ((p.came_in === 1 || p.came_in === true) && p.status !== 'coming') return `<div class="came y">✓ Came in anyway${p.came_in_by ? ` · marked by ${esc(p.came_in_by)}` : ''}</div>`;
    return '';
  };
  function callCard(c) {
    const isRun = c.status === 'running';
    const called = c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));
    const missed = (c.counts.no_answer || 0) + (c.counts.failed || 0);
    const start = fromSql(c.start_at);
    const goal = c.need || called.length || 1;
    const groups = isRun
      ? [['Coming', ['coming']], ['Being called', ['calling', 'no_answer_retry', 'waiting']], ['On standby', ['reserve']], ["Can't / no answer", ['not_coming', 'no_answer', 'failed']], ['Not needed', ['not_needed']]]
      : [['Said yes', ['coming']], ["Can't / no answer", ['not_coming', 'no_answer', 'failed']], ['Not needed', ['not_needed']], ['Not called', ['cancelled', 'reserve', 'waiting', 'calling', 'no_answer_retry']]];
    const list = groups.map(([title, sts]) => {
      const ps = c.people.filter((p) => sts.includes(p.status));
      return ps.length ? `<div class="grp">${title} · ${ps.length}</div><div class="rows">${ps.map((p) => `<button class="row" data-person="${p.id}" data-call="${c.id}">
        <span><b>${esc(p.name)}</b><span class="sub">${esc(personSub(p))}</span>${cameLine(p)}</span>
        <span class="st ${STATUS[p.status]?.[1] || ''}">${STATUS[p.status]?.[0] || esc(p.status)}</span></button>`).join('')}</div>` : '';
    }).join('');
    return `<section class="card" style="padding:10px">
      <div class="hero ${isRun ? '' : c.status === 'cancelled' ? 'cancelled' : 'done'}">
        <div class="k">${CREW_IC[c.crew] || ''} ${esc(c.crew_name)} · ${isRun ? 'calling now' : c.status === 'cancelled' ? 'cancelled' : 'last call-out'}</div>
        <h2>Start ${esc(shortHm(c.start_time))} · ${esc(dayWord(ymdOf(start)))}</h2>
        <div class="s">${esc(c.place)}${c.need ? ` · need ${c.need}` : ''}</div>
        <div class="nums"><div><b>${c.counts.coming || 0}${c.need ? `<small>/${c.need}</small>` : ''}</b><span>coming</span></div>
          ${isRun ? `<div><b>${(c.counts.calling || 0) + (c.counts.waiting || 0) + (c.counts.no_answer_retry || 0)}</b><span>being called</span></div>` : `<div><b>${c.counts.came_in || 0}</b><span>came in</span></div>`}
          <div><b>${(c.counts.not_coming || 0) + missed}</b><span>can't / missed</span></div></div>
        ${isRun ? `<div class="bar"><i style="width:${Math.min(100, Math.round(100 * (c.counts.coming || 0) / goal))}%"></i></div>` : ''}
        ${!isRun && called.length ? '<div class="mark">A yes counts as came in. Tap someone who said yes but didn\'t show, or who came without saying yes.</div>' : ''}
      </div>
      ${list}
      ${isRun ? `<button class="btn red big" data-cancel="${c.id}">Cancel the ${esc(c.crew_name.toLowerCase())} call-out</button>`
        : `<button class="linkbtn" data-clear="${c.id}">Done checking: clear this off the screen</button>`}
    </section>`;
  }
  function liveView() {
    const runs = running();
    const crewsRunning = new Set(runs.map((c) => c.crew));
    const lasts = (data.lasts || []).filter((c) => !crewsRunning.has(c.crew));
    if (!runs.length && !lasts.length) return `<div class="card empty"><b>No call-outs right now</b>Start one from the Call tab.<br><br><button class="btn y" data-go="call">📞 Start a call-out</button></div>`;
    return runs.map(callCard).join('') + (lasts.length ? `${runs.length ? '<div class="grp">Last call-outs</div>' : ''}${lasts.map(callCard).join('')}` : '');
  }
  function personSheet(callId, personId) {
    const c = [...running(), ...(data.lasts || []), ...(hist.data?.calls || [])].find((x) => x.id === callId);
    const p = c?.people.find((x) => x.id === personId);
    if (!p) return;
    const isRun = c.status === 'running';
    const a = (act, label, cls = '') => `<button class="btn big ${cls}" data-act="${act}" data-id="${p.id}">${label}</button>`;
    sheet(`<h3>${esc(p.name)}</h3><div class="small mut">${STATUS[p.status]?.[0] || ''} · ${esc(personSub(p))}</div>
      <div class="acts">
        <div class="lbl">${p.status === 'coming' ? 'They said yes' : 'They didn\'t say yes'}</div>
        ${cameLine(p) ? `${cameLine(p)}${a('unmark', p.status === 'coming' ? 'Undo: they did come in' : 'Undo: they didn\'t come in')}`
          : p.status === 'coming' ? a('no_show', "✗ They didn't show up", 'red') : a('came_in', '✓ They came in anyway', 'y')}
        ${isRun ? `<div class="lbl">Their answer</div>
          ${['waiting', 'no_answer_retry', 'reserve', 'no_answer', 'failed', 'not_coming', 'not_needed'].includes(p.status) ? a('call_now', '📞 Phone them now', 'dark') : ''}
          <div class="grid2">${p.status !== 'coming' ? a('coming', '✅ Coming') : ''}${p.status !== 'not_coming' ? a('not_coming', "❌ Can't") : ''}</div>` : ''}
        ${p.phone ? `<a class="btn big" href="tel:${esc(p.phone)}" style="text-align:center;text-decoration:none">☎ Call ${esc(p.name.split(' ')[0])} yourself</a>` : ''}
        <button class="btn big" data-close>Close</button>
      </div>`);
  }

  // ---------- Crews ----------
  function crewsView() {
    const notSent = data.shovelers.filter((s) => s.active && !s.setup_texted_at).length;
    return `${notSent ? `<div class="card"><b>${notSent} not set up yet</b><div class="small">So the call rings at night, each person gets a text to reply SNOW, then our number to save as a contact.</div>
        <button class="btn y" data-setup>Send the setup text to the ${notSent}</button></div>` : ''}
      ${Object.entries(data.crews).map(([k, c]) => {
        const list = inCrew(k, true);
        return `<div class="grp">${CREW_IC[k] || ''} ${esc(c.name)} · ${list.filter((s) => s.active).length} · usually ${esc(shortHm(c.start))}</div>
          <div class="rows">${list.map((s) => `<div class="crow ${s.active ? '' : 'off'}"><span><b>${esc(s.name)}</b>${s.note ? ` <span class="sub">· ${esc(s.note)}</span>` : ''}
              <span class="sub" style="display:block">${s.call_at ? `called at ${esc(shortHm(s.call_at))}` : `${s.call_ahead_min} min ahead`}${s.active ? '' : ' · not called'}${s.setup_replied_at ? '' : s.setup_texted_at ? ' · waiting for SNOW' : ' · <span class="warn">not set up</span>'}</span></span>
            <a class="tel" href="tel:${esc(s.phone)}" aria-label="Call ${esc(s.name)}">☎</a><button class="edit" data-edit="${s.id}" aria-label="Edit ${esc(s.name)}">✎</button></div>`).join('') || '<div class="small mut" style="padding:4px 2px">Nobody yet.</div>'}</div>`;
      }).join('')}
      <button class="btn y big" data-edit="new">+ Add someone</button>
      ${reportCard()}`;
  }
  // ---------- the morning report (who came in), texted at a set time ----------
  let report = null;
  function reportCard() {
    if (!report) { api('/snow/report').then((r) => { report = r; if (view === 'crews') render(); }).catch(() => {}); return ''; }
    const can = me?.can?.dispatch;
    const crews = Object.entries(data.crews);
    const toNames = report.to.map((p) => data.shovelers.find((s) => s.phone === p)?.name || pretty(p)).join(', ');
    if (!can) {
      return `<div class="card"><div class="lbl">Morning report</div><div class="small">${report.to.length ? `At <b>${esc(shortHm(report.time))}</b>, ${esc(toNames)} is texted who came in (${report.crews.map((k) => esc(crewName(k).toLowerCase())).join(', ')}).` : 'Not set up.'}</div></div>`;
    }
    return `<form class="card" id="rp"><div class="lbl">Morning report: who came in</div>
      <div class="small mut">Texted once a day after a call-out: who came in, who said yes but isn't marked, who didn't come, who missed the call.</div>
      <label class="field">Send it at<input type="time" name="time" value="${esc(report.time)}"></label>
      <label class="field">To (cell numbers, comma between)<input name="to" inputmode="tel" value="${esc(report.to.map(pretty).join(', '))}" placeholder="e.g. 705-773-2552"></label>
      <div class="field">For these crews<div class="seg wrap">${crews.map(([k, c]) => `<label class="chip ${report.crews.includes(k) ? 'on' : ''}"><input type="checkbox" name="crews" value="${k}" ${report.crews.includes(k) ? 'checked' : ''} hidden> ${esc(c.name)}</label>`).join('')}</div></div>
      <div class="grid2"><button class="btn y" type="submit">Save</button><button class="btn" type="button" data-report-send>Send it now</button></div></form>`;
  }
  function personForm(id) {
    const s = id === 'new' ? null : data.shovelers.find((x) => x.id === Number(id));
    const ahead = s?.call_ahead_min ?? 60;
    sheet(`<h3>${s ? `Edit ${esc(s.name)}` : 'Add someone'}</h3>
      <form id="pf" class="acts">
        <label class="field">Name<input name="name" value="${esc(s?.name || '')}" required autocomplete="off"></label>
        <label class="field">Cell<input name="phone" value="${esc(pretty(s?.phone))}" inputmode="tel" required placeholder="705-555-0123"></label>
        <label class="field">Crew<select name="crew">${Object.entries(data.crews).map(([k, c]) => `<option value="${k}" ${(s?.crew || form.crew) === k ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field">Phone them<select name="call_ahead_min">${[...new Set([...AHEAD, ahead])].sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === ahead ? 'selected' : ''}>${m} min before the start</option>`).join('')}</select></label>
        <label class="field">Or always at a set time (optional)<input type="time" name="call_at" value="${esc(s?.call_at || '')}"></label>
        <label class="field">Note (optional)<input name="note" value="${esc(s?.note || '')}" maxlength="80" placeholder="e.g. Sidewalk blower"></label>
        ${s ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Call them</label>` : ''}
        <button class="btn y big" type="submit">Save</button>
        ${s ? `<button class="btn red big" type="button" data-remove="${s.id}">Remove ${esc(s.name)}</button>` : ''}
        <button class="btn big" type="button" data-close>Cancel</button>
      </form>`);
    $('#pf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      try {
        await api('/snow/shovelers', { body: { id: s?.id || null, name: f.name.value, phone: f.phone.value, crew: f.crew.value, call_ahead_min: f.call_ahead_min.value,
          call_at: f.call_at.value, note: f.note.value, active: f.active ? f.active.checked : true } });
        closeSheet(); toast('Saved'); await load(); render();
      } catch (err) { toast(err.message); }
    });
  }

  // ---------- History ----------
  function histRange() {
    const today = todayYmd();
    const to = addDay(today, 1); // tonight's call-out for tomorrow morning counts too
    if (hist.range === '30') return { from: addDay(today, -30), to };
    if (hist.range === '7') return { from: addDay(today, -7), to };
    const n = localNow(); const y = n.getMonth() >= 9 ? n.getFullYear() : n.getFullYear() - 1;
    return { from: `${y}-10-01`, to };
  }
  async function loadHistory() { const r = histRange(); hist.data = await api(`/snow/history?from=${r.from}&to=${r.to}`); }
  function historyView() {
    const r = histRange();
    if (!hist.data) loadHistory().then(render).catch((err) => toast(err.message));
    return `<div class="card">${window.SNOW_HISTORY.render(hist.data, hist, {
      personAttrs: (p, c) => `data-person="${p.id}" data-call="${c.id}"`,
      hint: "A yes counts as came in. Tap a name to correct it: said yes but didn't show, or came without saying yes.",
      csv: `/api/snow/history.csv?from=${r.from}&to=${r.to}`,
    })}</div>`;
  }

  // ---------- sheet ----------
  function sheet(html) { const s = $('#sa-sheet'); s.querySelector('.sa-sheet-box').innerHTML = html; s.hidden = false; }
  function closeSheet() { $('#sa-sheet').hidden = true; }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button, a, [data-close]');
    if (!t) return;
    const d = t.dataset;
    try {
      if (d.close !== undefined) return closeSheet();
      if (d.view) return go(d.view);
      if (d.go) return go(d.go);
      if (d.crew) { buzz(); setCrew(d.crew); return render(); }
      if (d.step) { form.time = shiftHm(form.time, Number(d.step)); if (!form.dayTouched) form.day = nextDay(form.time); return render(); }
      if (d.time) { form.time = d.time; if (!form.dayTouched) form.day = nextDay(form.time); return render(); }
      if (d.day) { form.day = d.day; form.dayTouched = true; return render(); }
      if (d.who) { buzz(); const id = Number(d.who); if (form.pick.has(id)) form.pick.delete(id); else form.pick.add(id); return render(); }
      if (d.all) { form.pick = new Set(d.all === '1' ? inCrew(form.crew).map((s) => s.id) : []); return render(); }
      if (d.needStep) { const sel = ticked().length; let n = form.need ?? data.crews[form.crew]?.need ?? 0; if (!n || n >= sel) n = sel; n = Math.max(1, Math.min(sel, n + Number(d.needStep))); form.need = n >= sel ? 0 : n; return render(); }
      if (d.need !== undefined) { form.need = Number(d.need); return render(); }
      if (d.start !== undefined) return confirmStart();
      if (d.startYes !== undefined) return startNow(t);
      if (d.person) return personSheet(Number(d.call), Number(d.person));
      if (d.act) {
        await api(`/snow/people/${d.id}`, { body: { action: d.act } });
        buzz(); closeSheet();
        toast({ came_in: 'Marked: came in anyway', no_show: "Marked: didn't show", unmark: 'Undone', call_now: 'Phoning them now', coming: 'Marked coming', not_coming: "Marked can't" }[d.act] || 'Done');
        await load(); if (hist.data) await loadHistory(); return render();
      }
      if (d.cancel) {
        sheet(`<h3>Cancel this call-out?</h3><div class="small">Nobody else will be phoned. Anyone already coming is told.</div>
          <div class="acts"><button class="btn red big" data-cancel-yes="${d.cancel}">Yes, cancel it</button><button class="btn big" data-close>Keep calling</button></div>`);
        return;
      }
      if (d.cancelYes) { await api(`/snow/${d.cancelYes}/cancel`, { method: 'POST' }); closeSheet(); toast('Call-out cancelled'); await load(); return render(); }
      if (d.clear) { await api(`/snow/${d.clear}/clear`, { method: 'POST' }); toast('Cleared (it stays in the history)'); await load(); return render(); }
      if (d.edit) return personForm(d.edit);
      if (d.remove) {
        if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'Tap again to remove'; return; }
        await api(`/snow/shovelers/${d.remove}/remove`, { method: 'POST' }); closeSheet(); toast('Removed'); await load(); return render();
      }
      if (d.reportSend !== undefined) {
        const out = await api('/snow/report/send', { method: 'POST' });
        toast(out.sent ? `Sent to ${out.sent}` : (out.reason || 'Nothing to send')); return;
      }
      if (d.setup !== undefined) {
        const ids = data.shovelers.filter((s) => s.active && !s.setup_texted_at).map((s) => s.id);
        const out = await api('/snow/setup-text', { body: { ids } });
        toast(`Setup text sent to ${out.results.filter((r) => r.ok).length}`); await load(); return render();
      }
      if (d.shRange) { hist.range = d.shRange; hist.data = null; return render(); }
      if (d.shMode) { hist.mode = d.shMode; return render(); }
      if (d.shCrew) { hist.crew = d.shCrew; return render(); }
      if (d.shOpen) { const id = Number(d.shOpen); hist.open = hist.open === id ? null : id; return render(); }
    } catch (err) { toast(err.message); }
  });
  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'f-place') form.place = e.target.value; else if (id === 'f-note') form.note = e.target.value; else if (id === 'f-script') form.script = e.target.value;
    else if (id === 'f-notify') form.notify = e.target.value; else return;
    const says = $('#f-says'); if (says) says.innerHTML = `<b>They'll hear:</b> “${esc(callWords())}”`;
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'f-now') { form.now = e.target.checked; render(); }
    if (e.target.name === 'crews' && e.target.closest('#rp')) e.target.closest('label').classList.toggle('on', e.target.checked);
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'rp') return;
    e.preventDefault();
    const f = e.target.elements;
    try {
      report = await api('/snow/report', { body: { time: f.time.value, to: f.to.value, crews: [...e.target.querySelectorAll('[name=crews]:checked')].map((x) => x.value) } });
      toast('Morning report saved'); render();
    } catch (err) { toast(err.message); }
  });

  // ---------- menu ----------
  $('#sa-menu').addEventListener('click', () => {
    sheet(`<h3>${esc(me?.user?.name || '')}</h3><div class="acts">
      ${me?.can?.dispatch ? '<a class="btn big" href="/" style="text-align:center;text-decoration:none">Open the full dispatch site</a>' : ''}
      <button class="btn big" data-install-help>📲 How to install this app</button>
      <button class="btn big" data-logout>Log out</button><button class="btn big" data-close>Close</button></div>`);
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-logout]')) { await fetch('/api/logout', { method: 'POST' }); location.href = '/login?next=/snow-app'; }
    if (e.target.closest('[data-install-help]')) installHelp(true);
    if (e.target.closest('[data-install]')) { if (deferred) { deferred.prompt(); deferred = null; $('#sa-install').hidden = true; } }
    if (e.target.closest('[data-install-hide]')) { try { localStorage.setItem('sa-install-hidden', '1'); } catch { /* private mode */ } $('#sa-install').hidden = true; }
  });

  // ---------- install ----------
  let deferred = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; installHelp(); });
  function installHelp(force = false) {
    if (standalone()) { if (force) toast('Already installed: you are using the app'); return; }
    let hidden = false; try { hidden = localStorage.getItem('sa-install-hidden') === '1'; } catch { /* */ }
    if (hidden && !force) return;
    const box = $('#sa-install');
    const x = '<button class="x" data-install-hide aria-label="Hide">✕</button>';
    box.innerHTML = isIOS
      ? `<div>📲 <b>Install:</b> in Safari tap <b>Share</b> ⬆︎ then <b>Add to Home Screen</b>.</div>${x}`
      : deferred ? `<div>📲 <b>Install the Adams Bros app</b> on this phone: its own icon, full screen.</div>${x}<button class="btn y" data-install>Install</button>`
      : `<div>📲 <b>Install:</b> in Chrome tap <b>⋮</b> then <b>Install app</b> (or <b>Add to Home screen</b>).</div>${x}`;
    box.hidden = false;
    if (force) { closeSheet(); window.scrollTo(0, 0); }
  }

  // ---------- start ----------
  (async () => {
    try {
      me = await api('/me');
      $('#sa-who').textContent = me.user?.name || '';
      await load();
      go(running().length ? 'live' : 'call');
      // On a phone or tablet: how to install (Android swaps in an Install button when Chrome offers one).
      if (window.matchMedia('(pointer: coarse)').matches) installHelp();
    } catch (err) { main.innerHTML = `<div class="card empty"><b>Couldn't load</b>${esc(err.message)}<br><br><button class="btn y" onclick="location.reload()">Try again</button></div>`; }
    // Keep the live board fresh: every 8 s while a call-out runs, and whenever the app comes back to the front.
    setInterval(async () => { if (!document.hidden && running().length && $('#sa-sheet').hidden) { try { await load(); if (view !== 'call') render(); } catch { /* next time */ } } }, 8000);
    document.addEventListener('visibilitychange', async () => { if (!document.hidden) { try { await load(); render(); } catch { /* */ } } });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  })();
})();
