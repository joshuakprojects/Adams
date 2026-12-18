/* Snow Call phone app (public/snow-app.html): the overnight person's whole job on one phone.
   Four tabs: Call (pick the crew, the start time and who), Who's coming (live call-outs, then each crew's last results and
   who actually came in), Crews (people and phones), History. Same /api/snow endpoints as the desktop Snow call tab. */
(() => {
  const TZ = 'America/Toronto';
  const $ = (s) => document.querySelector(s);
  const pretty = (p) => { const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(p || ''); };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = $('#sa-main');
  const AHEAD = [15, 20, 30, 45, 60, 75, 90, 120];

  // ---------- icons (24×24 line icons, drawn in the text colour) ----------
  const PATHS = {
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
    live: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
    chart: '<path d="M3 3v18h18"/><path d="M8 17v-5"/><path d="M13 17V8"/><path d="M18 17v-8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>', chev: '<path d="m9 18 6-6-6-6"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
    stop: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>', alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    mobile: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/>', play: '<path d="M7 4v16l13-8z"/>',
    square: '<rect x="6" y="6" width="12" height="12" rx="2"/>', voice: '<path d="M3 10v4M7 6v12M11 3v18M15 7v10M19 10v4"/>', trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 15h10l1-15"/>', bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  };
  const I = (k, size = 20) => `<svg class="i" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[k] || ''}</svg>`;
  document.querySelectorAll('[data-ic]').forEach((el) => { el.innerHTML = I(el.dataset.ic, 24); });
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const hue = (name) => [...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const av = (name) => `<span class="av" style="--h:${hue(name)}">${esc(initials(name))}</span>`;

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
  const form = { crew: '', crewTouched: false, time: '04:00', day: '', dayTouched: false, pick: new Set(), need: null, place: '', note: '', now: false, notify: '' };
  const hist = { range: 'season', crew: 'all', data: null, open: null };
  const crewName = (k) => data?.crews?.[k]?.name || 'Shovellers';
  const crewOne = (k, n) => (n === 1 ? (data?.crews?.[k]?.one || 'person') : crewName(k).toLowerCase());
  const inCrew = (k, all = false) => data.shovelers.filter((s) => (all || s.active) && (s.crew || 'shovel') === k);
  const running = () => data?.running || [];
  const busy = (k) => running().find((c) => c.crew === k);

  async function load() {
    [data, recs] = await Promise.all([api('/snow'), api('/snow/recordings').catch(() => recs)]);
    if (!form.crew) {
      form.crew = Object.keys(data.crews).find((k) => !busy(k) && inCrew(k).length) || 'shovel';
      form.time = data.crews[form.crew]?.start || '04:00';
    }
    if (busy(form.crew) && !form.crewTouched) {
      const free = Object.keys(data.crews).find((k) => !busy(k) && inCrew(k).length);
      if (free) setCrew(free, false);
    }
    if (!form.day) { form.day = nextDay(form.time); form.notify = (data.notify || []).join(', '); }
    $('#sa-test').hidden = data.live !== false;
    const n = running().length;
    $('#sa-live-n').hidden = !n; $('#sa-live-n').textContent = n;
    $('#sa-sub').innerHTML = n ? `<span class="pulse"></span>${n === 1 ? `${esc(running()[0].crew_name)} call running` : `${n} call-outs running`}`
      : esc(localNow().toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' }));
  }
  function setCrew(k, touched = true) {
    form.crew = k; form.crewTouched = touched; form.pick = new Set(); form.need = null;
    form.time = data.crews[k]?.start || form.time;
    if (!form.dayTouched) form.day = nextDay(form.time);
  }

  // ---------- views ----------
  function go(v) {
    if (view === 'message' && v !== 'message' && msgDirty()) {
      if (!confirm("You haven't saved your message changes. Leave without saving?")) return;
      draft = null;
    }
    if (v === 'message' && !msgDirty()) draft = null;
    view = v;
    document.querySelectorAll('.sa-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    document.body.dataset.view = v;
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (!data) return;
    main.innerHTML = view === 'live' ? liveView() : view === 'message' ? messageView() : view === 'crews' ? crewsView() : view === 'history' ? historyView() : callView();
  }
  const sec = (title, right = '') => `<div class="sec"><h2>${title}</h2>${right}</div>`;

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
  function runBanner() {
    const r = running();
    if (!r.length) return '';
    const c = r[0];
    const coming = r.reduce((n, x) => n + (x.counts.coming || 0), 0);
    return `<button class="banner" data-go="live"><span class="pulse"></span>
      <span><b>${r.length === 1 ? `${esc(c.crew_name)} call running` : `${r.length} call-outs running`}</b><small>${coming} coming${r.length === 1 && c.need ? ` of ${c.need} needed` : ''} · tap to see who</small></span>${I('chev')}</button>`;
  }

  function callView() {
    const crews = Object.entries(data.crews);
    const crewTiles = `${sec('Crew')}<div class="crews">
      ${crews.map(([k, c]) => `<button class="crew ${form.crew === k ? 'on' : ''} ${busy(k) ? 'busy' : ''}" data-crew="${k}" aria-pressed="${form.crew === k}">
        <span class="cic">${CREW_ICON(k, 26)}</span><b>${esc(c.name)}</b>
        <small>${busy(k) ? '<span class="pulse"></span>calling now' : `${inCrew(k).length} ${inCrew(k).length === 1 ? 'person' : 'people'} · ${shortHm(c.start)}`}</small></button>`).join('')}</div>`;
    if (busy(form.crew)) {
      return `${runBanner()}${crewTiles}<div class="card empty"><b>The ${esc(crewName(form.crew).toLowerCase())} are being called</b>Pick another crew, or see who's coming.</div>`;
    }
    const people = inCrew(form.crew);
    const start = at(form.day, form.time);
    const sel = ticked();
    const need = needNow();
    const order = sel.map((s) => s.id);
    const firstCall = sel.length ? new Date(Math.min(...sel.map((s) => dueFor(s, start).getTime()))) : null;
    const warn = start < Date.now() ? 'That start time has passed' : start - Date.now() > 20 * 3600e3 ? 'More than 20 hours away: check the day' : '';
    const usualNeed = data.crews[form.crew]?.need;
    const n = form.need ?? usualNeed ?? 0;
    return `${runBanner()}${crewTiles}
      ${sec('Start time')}
      <div class="card time">
        <div class="tabs2">${[todayYmd(), addDay(todayYmd(), 1)].map((d) => `<button class="${form.day === d ? 'on' : ''}" data-day="${d}">${dayWord(d)}</button>`).join('')}</div>
        <div class="when"><button class="round" data-step="-15" aria-label="15 minutes earlier">${I('minus', 24)}</button>
          <div class="t"><b>${esc(sayHm(form.time).replace(/ (AM|PM)/, ''))}<sup>${sayHm(form.time).slice(-2)}</sup></b><span>${I('clock', 15)} starts ${esc(fromNow(start))}</span></div>
          <button class="round" data-step="15" aria-label="15 minutes later">${I('plus', 24)}</button></div>
        <div class="seg">${['03:00', '03:30', '04:00', '04:30', '05:00', '05:30', '06:00'].map((t) => `<button class="chip ${form.time === t ? 'on' : ''}" data-time="${t}">${shortHm(t)}</button>`).join('')}</div>
        ${warn ? `<div class="warnline">${I('alert', 16)} ${warn}</div>` : ''}
      </div>
      ${sec(`Who to call <span class="count">${sel.length}/${people.length}</span>`, people.length ? `<span class="sec-acts"><button class="linkbtn" data-all="1">All</button><button class="linkbtn" data-all="0">None</button></span>` : '')}
      <div class="list">${people.map((s) => {
          const on = form.pick.has(s.id);
          const i = order.indexOf(s.id);
          const standby = on && need && i >= need;
          return `<button class="pp ${on ? 'on' : ''} ${standby ? 'standby' : ''}" data-who="${s.id}" aria-pressed="${on}">${av(s.name)}
            <span class="pp-t"><b>${esc(s.name)}${s.note ? ` <span class="tag">${esc(s.note)}</span>` : ''}</b>
            <small>${!on ? (s.call_at ? `Called at ${esc(shortHm(s.call_at))}` : `${s.call_ahead_min} min ahead`) : standby ? `Standby #${i - need + 1} · called if someone can't` : `Phoned ${esc(whenText(dueFor(s, start)))}`}</small></span>
            <span class="tick">${on ? I(standby ? 'clock' : 'check', 18) : ''}</span></button>`;
        }).join('') || `<div class="card empty"><b>No ${esc(crewName(form.crew).toLowerCase())} yet</b><button class="linkbtn" data-go="crews">Add them under Crews</button></div>`}</div>
      ${sel.length > 1 ? `${sec('How many do you need?')}<div class="card">
        <div class="stepper"><button class="round" data-need-step="-1" aria-label="Fewer">${I('minus', 24)}</button><b>${n && n < sel.length ? n : 'All'}</b><button class="round" data-need-step="1" aria-label="More">${I('plus', 24)}</button></div>
        <div class="hint">${need ? `Phones ${need} first. If someone says no or misses it, the next one is called. Once ${need} say yes, the rest aren't called.` : 'Everyone ticked is phoned.'}
          ${n && n < sel.length ? ' <button class="linkbtn" data-need="0">Call everyone</button>' : ''}</div></div>` : ''}
      ${sec('The message')}
      <button type="button" class="card msgcard" data-go="message" aria-label="Change the message">
        <span class="msgtop">${I(savedMsg().kind === 'rec' ? 'mic' : 'msg', 18)}<b>${esc(msgLabel(savedMsg()))}</b><span class="msgchange">Change${I('chev', 16)}</span></span>
        <span class="says" id="f-says">“${esc(callWords())}”</span>
        <small class="msgvoice">${I('voice', 14)} ${esc(voiceName())}</small>
      </button>
      <details class="card more" ${moreOpen ? 'open' : ''}><summary>${I('edit', 18)}<span>More options</span></summary>
        <label class="field">Anything else to say, just this time (optional)<input id="f-note" value="${esc(form.note)}" maxlength="160" placeholder="e.g. Downtown route first"></label>
        <label class="switch"><input type="checkbox" id="f-now" ${form.now ? 'checked' : ''}><span></span>Call them right now (not at their usual times)</label>
        <label class="field">Text me the results (optional)<input id="f-notify" value="${esc(form.notify)}" inputmode="tel" placeholder="Your cell"></label>
      </details>
      <div class="go">
        <div class="sum">${sel.length ? `${I('clock', 14)} Start ${esc(whenText(start))} · first call ${form.now ? 'right away' : esc(fromNow(firstCall))}` : 'Tick who to call'}</div>
        <button class="btn y big" data-start ${sel.length ? '' : 'disabled'}>${I('phone', 20)} Call ${need || sel.length || ''} ${esc(crewOne(form.crew, need || sel.length))}</button>
      </div>`;
  }

  function confirmStart() {
    const sel = ticked();
    const need = needNow();
    const start = at(form.day, form.time);
    const firstCall = new Date(Math.min(...sel.map((s) => dueFor(s, start).getTime())));
    sheet(`<div class="sheet-ic">${CREW_ICON(form.crew, 30)}</div><h3>Call ${need || sel.length} ${esc(crewOne(form.crew, need || sel.length))}?</h3>
      <div class="facts"><div>${I('clock', 16)}<span>Start <b>${esc(whenText(start))}</b></span></div><div>${I('pin', 16)}<span>${esc(data.place || 'the yard')}</span></div>
        <div>${I('phone', 16)}<span>First call <b>${form.now ? 'right away' : `${esc(whenText(firstCall))} (${esc(fromNow(firstCall))})`}</b></span></div>
        ${need ? `<div>${I('users', 16)}<span>${sel.length - need} on standby</span></div>` : ''}</div>
      <div class="says"><b>They'll hear</b>“${esc(callWords())}”</div>
      <div class="acts"><button class="btn y big" data-start-yes>Yes, start calling</button><button class="btn big ghost" data-close>Not yet</button></div>`);
  }
  async function startNow(btn) {
    btn.disabled = true; btn.textContent = 'Starting…';
    try {
      const m = savedMsg();
      await api('/snow/start', { body: { crew: form.crew, day: form.day, time: form.time, place: m.place, note: form.note,
        script: m.kind === 'type' ? m.script : '', recording_id: m.kind === 'rec' ? m.recording_id : '', details: m.details,
        mode: form.now ? 'now' : 'ahead', notify: form.notify, need: needNow(), shovelers: ticked().map((s) => s.id) } });
      buzz(); closeSheet(); toast(`${crewName(form.crew)} call started`);
      form.pick = new Set(); form.crewTouched = false; moreOpen = false;
      await load(); go('live');
    } catch (err) { btn.disabled = false; btn.textContent = 'Yes, start calling'; toast(err.message); }
  }

  // ---------- the Message tab: how the call starts, the time and place, the voice ----------
  let moreOpen = false; // "More options" stays open when the screen is redrawn
  document.addEventListener('toggle', (e) => { if (e.target.matches?.('details.more')) moreOpen = e.target.open; }, true);
  let recs = []; // their saved recordings, newest first
  const rec = { state: 'idle', secs: 0, blob: null, url: '', stop: null, timer: null };
  let draft = null; // changes on the Message tab, until Save
  const secsText = (n) => `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')}`;
  const recName = (id) => recs.find((r) => r.id === id)?.name || 'your recording';
  // Same as the server: "press 1 / press 2" is always said at the end, so it's left out of their own words.
  const pressRe = /\bpress\s*(?:1|2|one|two)\b/i;
  const cleanScript = (t) => String(t || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter((x) => !pressRe.test(x)).join(' ').trim();
  const savedMsg = () => ({ kind: 'usual', script: '', recording_id: '', details: true, ...(data.message || {}), place: data.place || 'the yard' });
  const msgNow = () => draft || savedMsg();
  const msgDirty = () => !!draft && ['kind', 'script', 'recording_id', 'details', 'place'].some((k) => String(draft[k]) !== String(savedMsg()[k]));
  const msgLabel = (m) => (m.kind === 'rec' ? `Your recording: ${recName(m.recording_id)}` : m.kind === 'type' ? 'Your own words' : 'The usual message');
  const voiceName = () => (data.voice?.voice_id ? (data.voice.voice_name || 'ElevenLabs voice') : 'Standard phone voice');
  /** What the call says: how it starts, the time and place (unless turned off), and always "Say yes, or press 1…". */
  function callWords(m = savedMsg()) {
    const p = data.phrases || {};
    const punct = (x) => (/[.!?]$/.test(x) ? x : `${x}.`);
    const script = m.kind === 'type' ? cleanScript(m.script) : '';
    const opening = m.kind === 'rec' && m.recording_id ? `[your recording: ${recName(m.recording_id)}]` : script ? punct(script) : (p.intros?.[form.crew] || p.intro);
    const details = m.details ? [`Start at ${shortHm(form.time)}.`, `Report to ${String(m.place || '').trim() || 'the yard'}.`, ...(form.note.trim() ? [punct(form.note.trim())] : [])] : [];
    return [opening, ...details, p.press].join(' ');
  }
  function messageView() {
    if (!draft) draft = savedMsg();
    const m = draft;
    const p = data.phrases || {};
    const v = data.voice || {};
    const opt = (k, title, sub) => `<button type="button" class="msgopt ${m.kind === k ? 'on' : ''}" data-mk="${k}" aria-pressed="${m.kind === k}">
        <span class="radio"></span><span class="pp-t"><b>${title}</b><small>${sub}</small></span></button>`;
    if (voiceIncomplete() && !vsetup.running && !vsetup.error) setTimeout(finishVoice, 0);
    const hear = m.kind === 'rec' && m.recording_id ? `<button type="button" class="btn ghost" data-rec-play="${esc(m.recording_id)}">${I('play', 16)} Play your recording</button>`
      : v.configured ? `<button type="button" class="btn ghost" data-msg-hear>${I('play', 16)} Hear it in the call voice</button>` : '';
    return `<div class="msgtab">
      <p class="lead">This is what every call-out says, until you change it. Change it, then press <b>Save message</b>.</p>
      ${sec('1. How the call starts')}
      <div class="card msgopts">
        ${opt('usual', 'The usual message', `“${esc(p.intros?.[form.crew] || p.intro || '')}”`)}
        ${opt('type', 'Type your own words', 'Read out in the call voice')}
        ${m.kind === 'type' ? `<div class="msgedit"><textarea id="m-script" maxlength="300" rows="3" placeholder="e.g. Big storm tonight, we need everyone.">${esc(m.script)}</textarea>
          <div class="hint" id="m-scripthint">${scriptHint(m.script)}</div></div>` : ''}
        ${opt('rec', 'Record your own voice', 'Up to a minute, from this phone')}
        ${m.kind === 'rec' ? `<div class="msgedit">${recorderBox(m)}</div>` : ''}
      </div>
      ${sec('2. Then the time and place')}
      <div class="card">
        <label class="switch"><input type="checkbox" id="m-details" ${m.details ? 'checked' : ''}><span></span>Say the start time and where to report</label>
        ${m.details ? `<div class="hint">“Start at ${esc(shortHm(form.time))}. Report to …” The time is each call-out's own start time: each crew hears theirs.</div>
          <label class="field">Where they report<input id="m-place" value="${esc(m.place)}" maxlength="120"></label>`
        : '<div class="hint">Off: make sure your message says when to start and where to go.</div>'}
      </div>
      ${sec('3. It always ends with')}
      <div class="card"><div class="says lock">“${esc(p.press || '')}”</div><div class="hint">So they can answer. You don't need to say this yourself.</div></div>
      ${sec('Call voice')}
      <div class="card"><div class="voicerow">${I('voice', 22)}<div class="pp-t"><b>${esc(voiceName())}</b><small id="v-state">${voiceState()}</small></div>
        ${v.configured ? '<button type="button" class="btn ghost sm" data-voice-pick>Change</button>' : ''}</div>
        ${v.configured ? '' : '<div class="hint">To choose a natural-sounding voice, the office adds an ElevenLabs key to the app.</div>'}</div>
      ${sec("They'll hear", `<span class="sec-note">e.g. ${esc(crewName(form.crew).toLowerCase())}, start ${esc(shortHm(form.time))}</span>`)}
      <div class="card"><div class="says" id="m-says">“${esc(callWords(m))}”</div>${hear}</div>
      </div>
      <div class="go">${saveBar()}</div>`;
  }
  // Setting up a new voice: its usual lines are recorded a few at a time while the app is open, with a count.
  const vsetup = { running: false, error: '' };
  const voiceIncomplete = () => { const v = data.voice || {}; return !!(v.configured && v.voice_id && v.usual && v.recorded < v.usual); };
  function voiceState() {
    const v = data.voice || {};
    if (!v.voice_id) return 'Reads the time, place and the ending';
    if (!voiceIncomplete()) return 'Ready';
    if (vsetup.running) return `Setting up this voice: ${v.recorded} of ${v.usual} lines… Keep the app open.`;
    if (vsetup.error) return `Setup stopped at ${v.recorded} of ${v.usual} lines: ${esc(vsetup.error)} <button type="button" class="linkbtn" data-voice-finish>Try again</button>`;
    return `${v.recorded} of ${v.usual} lines set up <button type="button" class="linkbtn" data-voice-finish>Finish setting up</button>`;
  }
  const showVoiceState = () => { const el = $('#v-state'); if (el) el.innerHTML = voiceState(); };
  async function finishVoice() {
    if (vsetup.running || !voiceIncomplete()) return;
    vsetup.running = true; vsetup.error = ''; showVoiceState();
    try {
      for (;;) {
        const out = await api('/snow/voice/record', { body: { max: 3 } });
        Object.assign(data.voice, { recorded: out.recorded, usual: out.usual });
        showVoiceState();
        if (out.recorded >= out.usual || !out.made) break;
      }
    } catch (err) { vsetup.error = err.message; }
    vsetup.running = false; showVoiceState();
    if (!voiceIncomplete()) toast(`${voiceName()} is ready for the calls`);
  }
  const saveBar = () => (msgDirty()
    ? `<button class="btn y big" data-msg-save>${I('check', 20)} Save message</button><button type="button" class="linkbtn" data-msg-undo>Undo changes</button>`
    : `<div class="saved">${I('check', 16)} Saved. Every call-out uses this message.</div>`);
  const scriptHint = (t) => (pressRe.test(String(t || '')) ? 'The “press 1 / press 2” part is left out: the call always ends with it.'
    : 'Just how the call starts. The time, place and “press 1” are added after it.');
  /** After typing: update the preview and the Save button without redrawing (so the keyboard stays up). */
  function msgSync() {
    const says = $('#m-says'); if (says) says.textContent = `“${callWords(msgNow())}”`;
    const h = $('#m-scripthint'); if (h) h.textContent = scriptHint(draft?.script);
    const g = $('.msgtab ~ .go'); if (g) g.innerHTML = saveBar();
  }
  async function saveMsg() {
    const out = await api('/snow/message', { body: draft });
    data.message = out; data.place = draft.place.trim() || data.place;
    draft = null;
  }
  function recorderBox(m) {
    if (rec.state === 'recording') {
      return `<div class="recbox on"><div class="recdot"></div><b class="rectime">${secsText(rec.secs)}</b><span class="hint">Recording… say your message, then Stop.</span>
        <button type="button" class="btn red big" data-rec-stop>${I('square', 18)} Stop</button></div>`;
    }
    if (rec.state === 'done') {
      return `<div class="recbox"><div class="hint">Listen back:</div><audio controls src="${esc(rec.url)}" preload="auto"></audio>
        <label class="field">Name it (optional)<input id="f-recname" maxlength="60" placeholder="e.g. Heavy snow, start early"></label>
        <div class="grid2"><button type="button" class="btn y" data-rec-save>${I('check', 16)} Use this</button><button type="button" class="btn ghost" data-rec-redo>Record again</button></div></div>`;
    }
    return `<div class="recbox">
      ${recs.length ? `<div class="hint">Pick one of your recordings, or record a new one.</div><div class="reclist">${recs.map((r) => `<div class="recrow ${m.recording_id === r.id ? 'on' : ''}">
          <button type="button" class="recpick" data-rec-pick="${r.id}" aria-pressed="${m.recording_id === r.id}"><span class="tick">${m.recording_id === r.id ? I('check', 16) : ''}</span>
            <span class="pp-t"><b>${esc(r.name)}</b><small>${secsText(r.secs)}${r.created_by ? ` · ${esc(r.created_by)}` : ''}</small></span></button>
          <button type="button" class="iconbtn" data-rec-play="${r.id}" aria-label="Play ${esc(r.name)}">${I('play', 16)}</button>
          <button type="button" class="iconbtn" data-rec-del="${r.id}" aria-label="Delete ${esc(r.name)}">${I('trash', 16)}</button></div>`).join('')}</div>` : ''}
      <button type="button" class="btn ${recs.length ? 'ghost' : 'y'} big" data-rec-start>${I('mic', 18)} ${recs.length ? 'Record a new one' : 'Start recording'}</button>
      <div class="hint">Hold the phone like a call and speak clearly. If you say the time and place yourself, turn off step 2.</div>
    </div>`;
  }
  /** Record from the microphone as 16 kHz 16-bit WAV (what the phone system plays). */
  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This phone can\'t record here. Open the app from its icon, or in Safari/Chrome.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;
    const chunks = [];
    proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    Object.assign(rec, { state: 'recording', secs: 0, blob: null });
    const t0 = Date.now();
    rec.timer = setInterval(() => {
      rec.secs = (Date.now() - t0) / 1000;
      const el = document.querySelector('.rectime'); if (el) el.textContent = secsText(rec.secs);
      if (rec.secs >= 60) rec.stop();
    }, 250);
    rec.stop = () => {
      clearInterval(rec.timer); rec.stop = null;
      proc.disconnect(); src.disconnect(); stream.getTracks().forEach((tr) => tr.stop());
      const rate = ctx.sampleRate; ctx.close();
      const blob = toWav(chunks, rate, 16000);
      if (rec.url) URL.revokeObjectURL(rec.url);
      Object.assign(rec, { state: 'done', blob, url: URL.createObjectURL(blob) });
      render();
    };
    render();
  }
  function toWav(chunks, inRate, outRate) {
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    // Trim the silence at each end, then lift it to a good level.
    let a = 0, b = all.length - 1; const quiet = 0.02;
    while (a < b && Math.abs(all[a]) < quiet) a++;
    while (b > a && Math.abs(all[b]) < quiet) b--;
    const pad = Math.round(inRate * 0.25);
    const x = all.subarray(Math.max(0, a - pad), Math.min(all.length, b + pad));
    let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
    const gain = peak > 0.01 ? Math.min(4, 0.9 / peak) : 1;
    const n = Math.floor(x.length * outRate / inRate);
    const view = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (off, t) => { for (let i = 0; i < t.length; i++) view.setUint8(off + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, outRate, true); view.setUint32(28, outRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); str(36, 'data'); view.setUint32(40, n * 2, true);
    const step = inRate / outRate;
    for (let i = 0; i < n; i++) {
      // average the samples that fall in this slot (a simple low-pass, so it doesn't sound tinny)
      const s0 = Math.floor(i * step); const s1 = Math.max(s0 + 1, Math.floor((i + 1) * step));
      let sum = 0; for (let j = s0; j < s1 && j < x.length; j++) sum += x[j];
      const v = Math.max(-1, Math.min(1, (sum / (s1 - s0)) * gain));
      view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return new Blob([view], { type: 'audio/wav' });
  }
  let player = null;
  function play(url) { if (player) player.pause(); player = new Audio(url); player.play().catch(() => toast('Tap play again')); }

  // ---------- the call voice ----------
  async function voicePicker() {
    sheet('<h3>Call voice</h3><div class="hint">Loading the voices…</div>');
    const out = await api('/snow/voices');
    const cur = out.voice_id || '';
    const row = (id, name, about, sample) => `<div class="recrow ${cur === id ? 'on' : ''}">
      <button class="recpick" data-voice-use="${esc(id)}" data-voice-name="${esc(name)}"><span class="tick">${cur === id ? I('check', 16) : ''}</span><span class="pp-t"><b>${esc(name)}</b><small>${esc(about)}</small></span></button>
      ${sample ? `<button class="iconbtn" data-voice-sample="${esc(sample)}" aria-label="Hear ${esc(name)}">${I('play', 16)}</button>` : ''}</div>`;
    sheet(`<h3>Call voice</h3><div class="hint">Tap ▶ to hear a voice, then tap its name to use it.</div>
      <div class="reclist">${out.voices.map((v) => row(v.voice_id, v.name, v.about, v.preview_url)).join('')}${row('', 'Standard phone voice', 'The phone system\'s own voice', '')}</div>
      <div class="acts"><button class="btn big ghost" data-close>Close</button></div>`);
  }

  // ---------- Who's coming ----------
  const STATUS = {
    coming: ['Coming', 'ok'], not_coming: ["Can't", 'no'], no_answer: ['No answer', 'no'], failed: ['No answer', 'no'], calling: ['Ringing', 'ring'],
    no_answer_retry: ['Missed', 'ring'], waiting: ['Waiting', 'wait'], reserve: ['Standby', 'zz'], not_needed: ['Not needed', 'zz'], cancelled: ['Not called', 'zz'],
  };
  const pill = (st) => `<span class="st ${STATUS[st]?.[1] || ''}"><i></i>${esc(STATUS[st]?.[0] || st)}</span>`;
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
    if (p.came_in === 0 || p.came_in === false) return `<span class="came n">${I('x', 13)} Didn't show${p.came_in_by ? ` · marked by ${esc(p.came_in_by)}` : ''}</span>`;
    if ((p.came_in === 1 || p.came_in === true) && p.status !== 'coming') return `<span class="came y">${I('check', 13)} Came in anyway${p.came_in_by ? ` · marked by ${esc(p.came_in_by)}` : ''}</span>`;
    return '';
  };
  function ring(value, goal) {
    const r = 34; const c = 2 * Math.PI * r; const f = Math.max(0, Math.min(1, goal ? value / goal : 0));
    return `<svg class="ring" viewBox="0 0 80 80" width="96" height="96" aria-hidden="true"><circle cx="40" cy="40" r="${r}" class="ring-bg"/>
      <circle cx="40" cy="40" r="${r}" class="ring-fg" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 40 40)"/></svg>`;
  }
  function callCard(c) {
    const isRun = c.status === 'running';
    const called = c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));
    const missed = (c.counts.no_answer || 0) + (c.counts.failed || 0);
    const start = fromSql(c.start_at);
    const goal = c.need || called.length || 1;
    const coming = c.counts.coming || 0;
    const groups = isRun
      ? [['Coming', ['coming']], ['Being called', ['calling', 'no_answer_retry', 'waiting']], ['On standby', ['reserve']], ["Can't / no answer", ['not_coming', 'no_answer', 'failed']], ['Not needed', ['not_needed']]]
      : [['Said yes', ['coming']], ["Can't / no answer", ['not_coming', 'no_answer', 'failed']], ['Not needed', ['not_needed']], ['Not called', ['cancelled', 'reserve', 'waiting', 'calling', 'no_answer_retry']]];
    const list = groups.map(([title, sts]) => {
      const ps = c.people.filter((p) => sts.includes(p.status));
      return ps.length ? `${sec(`${title} <span class="count">${ps.length}</span>`)}<div class="list">${ps.map((p) => `<button class="row" data-person="${p.id}" data-call="${c.id}">
        ${av(p.name)}<span class="pp-t"><b>${esc(p.name)}</b><small>${esc(personSub(p))}</small>${cameLine(p)}</span>${pill(p.status)}</button>`).join('')}</div>` : '';
    }).join('');
    const state = isRun ? 'run' : c.status === 'cancelled' ? 'cancelled' : 'done';
    return `<section class="callout">
      <div class="hero ${state}">
        <div class="hero-k">${CREW_ICON(c.crew, 18)} ${esc(c.crew_name)} · ${isRun ? '<span class="pulse"></span>calling now' : c.status === 'cancelled' ? 'cancelled' : 'last call-out'}</div>
        <div class="hero-main">
          <div class="ringwrap">${ring(coming, goal)}<div><b>${coming}</b><small>${c.need ? `of ${c.need}` : 'coming'}</small></div></div>
          <div class="hero-t"><h2>Start ${esc(shortHm(c.start_time))}</h2><span>${esc(dayWord(ymdOf(start)))}</span><span>${I('pin', 14)} ${esc(c.place)}</span></div>
        </div>
        <div class="nums"><div><b>${coming}</b><span>coming</span></div>
          ${isRun ? `<div><b>${(c.counts.calling || 0) + (c.counts.waiting || 0) + (c.counts.no_answer_retry || 0)}</b><span>being called</span></div>` : `<div><b>${c.counts.came_in || 0}</b><span>came in</span></div>`}
          <div><b>${(c.counts.not_coming || 0) + missed}</b><span>can't / missed</span></div></div>
        ${!isRun && called.length ? `<div class="mark">${I('check', 15)} A yes counts as came in. Tap anyone who said yes but didn't show, or came without saying yes.</div>` : ''}
      </div>
      ${list}
      ${canAdd(c) ? `<button class="btn y big" data-add-to="${c.id}">${I('plus', 18)} Call more people</button>` : ''}
      ${isRun ? `<button class="btn red big" data-cancel="${c.id}">${I('stop', 18)} Cancel the ${esc(c.crew_name.toLowerCase())} call-out</button>`
        : `<button class="btn ghost" data-clear="${c.id}">${I('check', 16)} Done checking: clear this off the screen</button>`}
    </section>`;
  }
  function liveView() {
    const runs = running();
    const crewsRunning = new Set(runs.map((c) => c.crew));
    const lasts = (data.lasts || []).filter((c) => !crewsRunning.has(c.crew));
    if (!runs.length && !lasts.length) return `<div class="card empty big">${I('phone', 34)}<b>No call-outs right now</b>Start one from the Call tab.<button class="btn y" data-go="call">Start a call-out</button></div>`;
    return runs.map(callCard).join('') + (lasts.length ? `${runs.length ? sec('Last call-outs') : ''}${lasts.map(callCard).join('')}` : '');
  }
  // ---------- call more people on a call-out (short, and standby is used up) ----------
  const canAdd = (c) => c.status === 'running'
    || (c.status === 'done' && fromSql(c.start_at).getTime() > Date.now() - 3 * 3600e3 && !busy(c.crew));
  const addPick = new Set();
  function addSheet(callId) {
    const c = [...running(), ...(data.lasts || [])].find((x) => x.id === callId);
    if (!c) return;
    const on = new Set(c.people.map((p) => p.shoveler_id));
    const crews = [c.crew, ...Object.keys(data.crews).filter((k) => k !== c.crew)];
    const groups = crews.map((k) => {
      const ps = inCrew(k).filter((s) => !on.has(s.id));
      return ps.length ? `<div class="lbl">${CREW_ICON(k, 16)} ${esc(crewName(k))}</div><div class="list">${ps.map((s) => `<button type="button" class="pp ${addPick.has(s.id) ? 'on' : ''}" data-add-who="${s.id}" aria-pressed="${addPick.has(s.id)}">${av(s.name)}
          <span class="pp-t"><b>${esc(s.name)}</b><small>${esc(pretty(s.phone))}</small></span><span class="tick">${addPick.has(s.id) ? I('check', 18) : ''}</span></button>`).join('')}</div>` : '';
    }).join('');
    const n = addPick.size;
    sheet(`<h3>Call more people</h3>
      <div class="hint">Tick who else to call for the ${esc(c.crew_name.toLowerCase())} call-out (start ${esc(shortHm(c.start_time))}). They're phoned and texted right away, and show on this list.</div>
      ${groups || '<div class="card empty">Everyone is already on this call-out. Add someone new under Crews.</div>'}
      <div class="acts"><button class="btn y big" data-add-go="${c.id}" ${n ? '' : 'disabled'}>${I('phone', 18)} ${n ? `Call ${n} now` : 'Tick who to call'}</button>
        <button class="btn big ghost" data-close>Cancel</button></div>`);
  }
  function personSheet(callId, personId) {
    const c = [...running(), ...(data.lasts || []), ...(hist.data?.calls || [])].find((x) => x.id === callId);
    const p = c?.people.find((x) => x.id === personId);
    if (!p) return;
    const isRun = c.status === 'running';
    const a = (act, label, cls = '', ic = '') => `<button class="btn big ${cls}" data-act="${act}" data-id="${p.id}">${ic ? I(ic, 18) : ''}${label}</button>`;
    sheet(`<div class="sheet-person">${av(p.name)}<div><h3>${esc(p.name)}</h3><div class="sub">${pill(p.status)} ${esc(personSub(p))}</div></div></div>
      <div class="acts">
        <div class="lbl">${p.status === 'coming' ? 'They said yes' : 'They didn\'t say yes'}</div>
        ${cameLine(p) ? `<div>${cameLine(p)}</div>${a('unmark', p.status === 'coming' ? 'Undo: they did come in' : 'Undo: they didn\'t come in', 'ghost')}`
          : p.status === 'coming' ? a('no_show', "They didn't show up", 'red', 'x') : a('came_in', 'They came in anyway', 'y', 'check')}
        ${isRun ? `<div class="lbl">Their answer</div>
          ${['waiting', 'no_answer_retry', 'reserve', 'no_answer', 'failed', 'not_coming', 'not_needed'].includes(p.status) ? a('call_now', 'Phone them now', 'dark', 'phone') : ''}
          <div class="grid2">${p.status !== 'coming' ? a('coming', 'Coming', 'okb', 'check') : ''}${p.status !== 'not_coming' ? a('not_coming', "Can't", 'ghost', 'x') : ''}</div>` : ''}
        ${p.phone ? `<a class="btn big ghost" href="tel:${esc(p.phone)}">${I('phone', 18)} Call ${esc(p.name.split(' ')[0])} yourself</a>` : ''}
        <button class="btn big ghost" data-close>Close</button>
      </div>`);
  }

  // ---------- Crews ----------
  function crewsView() {
    const notSent = data.shovelers.filter((s) => s.active && !s.setup_texted_at).length;
    return `${notSent ? `<div class="card note">${I('bell', 22)}<div><b>${notSent} not set up yet</b><div class="hint">So the call rings at night, each person gets a text to reply SNOW, then our number to save as a contact.</div>
        <button class="btn y" data-setup>${I('send', 16)} Send the setup text to the ${notSent}</button></div></div>` : ''}
      ${Object.entries(data.crews).map(([k, c]) => {
        const list = inCrew(k, true);
        return `${sec(`${CREW_ICON(k, 18)} ${esc(c.name)} <span class="count">${list.filter((s) => s.active).length}</span>`, `<span class="sec-note">usually ${esc(shortHm(c.start))}</span>`)}
          <div class="list">${list.map((s) => `<div class="crow ${s.active ? '' : 'off'}">
            <button class="crow-main" data-edit="${s.id}" aria-label="Edit ${esc(s.name)}">${av(s.name)}<span class="pp-t"><b>${esc(s.name)}${s.note ? ` <span class="tag">${esc(s.note)}</span>` : ''}</b>
              <small>${s.call_at ? `Called at ${esc(shortHm(s.call_at))}` : `${s.call_ahead_min} min ahead`}${s.active ? '' : ' · not called'}${s.setup_replied_at ? '' : s.setup_texted_at ? ' · waiting for SNOW' : ' · <span class="warn">not set up</span>'}</small></span></button>
            <a class="iconbtn ok" href="tel:${esc(s.phone)}" aria-label="Call ${esc(s.name)}">${I('phone', 18)}</a></div>`).join('') || '<div class="card empty">Nobody yet.</div>'}</div>`;
      }).join('')}
      <button class="btn y big" data-edit="new">${I('plus', 20)} Add someone</button>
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
      return `${sec('Morning report')}<div class="card"><div class="hint">${report.to.length ? `At <b>${esc(shortHm(report.time))}</b>, ${esc(toNames)} is texted who came in (${report.crews.map((k) => esc(crewName(k).toLowerCase())).join(', ')}).` : 'Not set up.'}</div></div>`;
    }
    return `${sec('Morning report')}<form class="card" id="rp">
      <div class="hint">Texted once a day after a call-out: who came in, who said yes but didn't show, who said no, and who didn't answer.</div>
      <label class="field">Send it at<input type="time" name="time" value="${esc(report.time)}"></label>
      <label class="field">To (cell numbers, comma between)<input name="to" inputmode="tel" value="${esc(report.to.map(pretty).join(', '))}" placeholder="e.g. 705-773-2552"></label>
      <div class="field">For these crews<div class="seg wrap">${crews.map(([k, c]) => `<label class="chip ${report.crews.includes(k) ? 'on' : ''}"><input type="checkbox" name="crews" value="${k}" ${report.crews.includes(k) ? 'checked' : ''} hidden> ${esc(c.name)}</label>`).join('')}</div></div>
      <div class="grid2"><button class="btn y" type="submit">Save</button><button class="btn ghost" type="button" data-report-send>${I('send', 16)} Send it now</button></div></form>`;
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
        ${s ? `<label class="switch"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}><span></span>Call them</label>` : ''}
        <button class="btn y big" type="submit">Save</button>
        ${s ? `<div class="setupline"><span class="hint">${s.setup_replied_at ? '✓ Replied SNOW and has our contact' : s.setup_texted_at ? 'Setup text sent: waiting for them to reply SNOW' : 'Not sent the setup text yet'}</span>
          <button class="btn ghost big" type="button" data-setup-one="${s.id}">${I('send', 16)} ${s.setup_texted_at ? 'Send the setup text again' : `Send ${esc(s.name.split(' ')[0])} the setup text`}</button></div>` : ''}
        ${s ? `<button class="btn red big" type="button" data-remove="${s.id}">Remove ${esc(s.name)}</button>` : ''}
        <button class="btn big ghost" type="button" data-close>Cancel</button>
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
    return window.SNOW_HISTORY.render(hist.data, hist, {
      personAttrs: (p, c) => `data-person="${p.id}" data-call="${c.id}"`,
      hint: "A yes counts as came in. Tap Fix to correct one: said yes but didn't show, or came in without saying yes.",
      csv: `/api/snow/history.csv?from=${r.from}&to=${r.to}`,
    });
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
        sheet(`<h3>Cancel this call-out?</h3><div class="hint">Nobody else will be phoned. Anyone already coming is told.</div>
          <div class="acts"><button class="btn red big" data-cancel-yes="${d.cancel}">Yes, cancel it</button><button class="btn big ghost" data-close>Keep calling</button></div>`);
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
      if (d.setupOne) {
        t.disabled = true;
        const out = await api('/snow/setup-text', { body: { ids: [Number(d.setupOne)] } });
        const r = out.results[0];
        if (!r?.ok) { t.disabled = false; return toast(r?.error || 'Not sent'); }
        closeSheet(); toast(`Setup text sent to ${r.name.split(' ')[0]}`); await load(); return render();
      }
      if (d.setup !== undefined) {
        const ids = data.shovelers.filter((s) => s.active && !s.setup_texted_at).map((s) => s.id);
        const out = await api('/snow/setup-text', { body: { ids } });
        toast(`Setup text sent to ${out.results.filter((r) => r.ok).length}`); await load(); return render();
      }
      if (d.mk) {
        draft.kind = d.mk;
        if (d.mk === 'rec' && !draft.recording_id && recs[0]) draft.recording_id = recs[0].id;
        return render();
      }
      if (d.msgSave !== undefined) {
        t.disabled = true;
        try { await saveMsg(); } finally { t.disabled = false; }
        buzz(); toast('Message saved'); return render();
      }
      if (d.msgUndo !== undefined) { draft = null; return render(); }
      if (d.msgHear !== undefined) {
        t.disabled = true; const label = t.innerHTML; t.textContent = 'Getting it…';
        try {
          const res = await fetch('/api/snow/voice/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: callWords(msgNow()) }) });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not play it');
          play(URL.createObjectURL(await res.blob()));
        } finally { t.disabled = false; t.innerHTML = label; }
        return;
      }
      if (d.recStart !== undefined) { await startRecording(); return; }
      if (d.recStop !== undefined) { rec.stop?.(); return; }
      if (d.recRedo !== undefined) { rec.state = 'idle'; await startRecording(); return; }
      if (d.recSave !== undefined) {
        t.disabled = true;
        const name = $('#f-recname')?.value || '';
        const res = await fetch(`/api/snow/recordings?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: rec.blob });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) { t.disabled = false; throw new Error(out.error || 'Could not save it'); }
        recs = out; rec.state = 'idle';
        draft = { ...msgNow(), kind: 'rec', recording_id: recs[0]?.id || '' };
        await saveMsg(); toast('Saved. Calls now start with your recording.'); return render();
      }
      if (d.recPick) { draft.recording_id = d.recPick; return render(); }
      if (d.recPlay) return play(`/voice/rec/${encodeURIComponent(d.recPlay)}.wav`);
      if (d.recDel) {
        if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.classList.add('sure'); toast('Tap the bin again to delete it'); return; }
        recs = await api(`/snow/recordings/${encodeURIComponent(d.recDel)}/remove`, { method: 'POST' });
        if (draft?.recording_id === d.recDel) draft.recording_id = recs[0]?.id || '';
        data.message = (await api('/snow')).message; // if it was the saved one, calls go back to the usual message
        return render();
      }
      if (d.addTo) { addPick.clear(); return addSheet(Number(d.addTo)); }
      if (d.addWho) {
        buzz(); const id = Number(d.addWho); if (addPick.has(id)) addPick.delete(id); else addPick.add(id);
        const box = $('.sa-sheet-box'); const y = box.scrollTop;
        const cid = Number($('[data-add-go]').dataset.addGo); addSheet(cid); box.scrollTop = y; return;
      }
      if (d.addGo) {
        t.disabled = true; t.textContent = 'Calling…';
        try { await api(`/snow/${d.addGo}/add`, { body: { shovelers: [...addPick] } }); } catch (err) { t.disabled = false; t.textContent = 'Try again'; throw err; }
        const n = addPick.size; addPick.clear(); closeSheet(); buzz(); toast(`Calling ${n} more`);
        await load(); return render();
      }
      if (d.voicePick !== undefined) return voicePicker();
      if (d.voiceFinish !== undefined) { vsetup.error = ''; return finishVoice(); }
      if (d.voiceSample) return play(d.voiceSample);
      if (d.voiceUse !== undefined) {
        await api('/snow/voice', { body: { voice_id: d.voiceUse, name: d.voiceName } });
        closeSheet(); toast(d.voiceUse ? `Voice changed to ${d.voiceName}` : 'Using the standard phone voice');
        const keep = draft; await load(); draft = keep; vsetup.error = ''; render();
        return finishVoice();
      }
      if (d.shRange) { hist.range = d.shRange; hist.data = null; return render(); }
      if (d.shCrew) { hist.crew = d.shCrew; hist.open = null; return render(); }
      if (d.shOpen) { hist.open = hist.open === d.shOpen ? null : d.shOpen; return render(); }
      if (d.shAlltop) { hist.allTop = !hist.allTop; return render(); }
      if (d.shDel) {
        if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.classList.add('sure'); t.textContent = 'Tap again to delete'; toast('Tap Delete again to delete it for good'); return; }
        await api(`/snow/${d.shDel}/delete`, { method: 'POST' }); toast('Call-out deleted');
        hist.data = null; await load(); return render();
      }
    } catch (err) { toast(err.message); }
  });
  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'm-script' || id === 'm-place') { draft[id === 'm-script' ? 'script' : 'place'] = e.target.value; return msgSync(); }
    if (id === 'f-note') form.note = e.target.value; else if (id === 'f-notify') form.notify = e.target.value; else return;
    const says = $('#f-says'); if (says) says.textContent = `“${callWords()}”`;
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'f-now') { form.now = e.target.checked; render(); }
    if (e.target.id === 'm-details') { draft.details = e.target.checked; render(); }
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
    sheet(`<div class="sheet-person">${av(me?.user?.name || '?')}<div><h3>${esc(me?.user?.name || '')}</h3><div class="sub">${esc(me?.user?.email || '')}</div></div></div>
      <div class="acts menu">
      ${me?.can?.dispatch ? `<a class="mi" href="/">${I('grid', 20)}<span>Open the full dispatch site</span>${I('chev', 18)}</a>` : ''}
      ${standalone() ? '' : `<button class="mi" data-install-help>${I('download', 20)}<span>Install this app on your phone</span>${I('chev', 18)}</button>`}
      <button class="mi" data-logout>${I('logout', 20)}<span>Log out</span>${I('chev', 18)}</button>
      <button class="btn big ghost" data-close>Close</button></div>`);
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-logout]')) { await fetch('/api/logout', { method: 'POST' }); location.href = '/login?next=/snow-app'; }
    if (e.target.closest('[data-install-help]')) installHelp(true);
    if (e.target.closest('[data-install]')) { if (deferred) { deferred.prompt(); deferred = null; $('#sa-install').hidden = true; } }
    if (e.target.closest('[data-install-hide]')) { try { localStorage.setItem('sa-install-hidden', '1'); } catch { /* private mode */ } $('#sa-install').hidden = true; }
  });

  // ---------- install ----------
  // Android: the Adams Bros app file (it installs every time; Chrome's own "Install app" fails on some phones).
  // iPhone: Safari's Share → Add to Home Screen.
  let deferred = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || document.referrer.startsWith('android-app://');
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /android/i.test(navigator.userAgent);
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  function installHelp(force = false) {
    if (standalone()) { if (force) toast('Already installed: you are using the app'); return; }
    let hidden = false; try { hidden = localStorage.getItem('sa-install-hidden') === '1'; } catch { /* */ }
    if (hidden && !force) return;
    const box = $('#sa-install');
    const x = `<button class="x" data-install-hide aria-label="Hide">${I('x', 18)}</button>`;
    box.innerHTML = isIOS
      ? `<img src="/brand/app-192.png" alt=""><div><b>Install the app</b><span>In Safari tap <b>Share</b>, then <b>Add to Home Screen</b>.</span></div>${x}`
      : isAndroid ? `<img src="/brand/app-192.png" alt=""><div><b>Get the Android app</b><span>Download, tap Open, then Install.</span></div>${x}
        <a class="btn y" href="/download/adams-bros.apk" download>${I('download', 16)} Download</a>`
      : `<img src="/brand/app-192.png" alt=""><div><b>Install the app</b><span>Open this page on your phone to install it.</span></div>${x}`;
    box.hidden = false;
    if (force) { closeSheet(); window.scrollTo(0, 0); }
  }

  // ---------- start ----------
  (async () => {
    try {
      me = await api('/me');
      $('#sa-who').textContent = initials(me.user?.name || '?');
      $('#sa-menu').style.setProperty('--h', hue(me.user?.name || '?'));
      await load();
      go(running().length ? 'live' : 'call');
      if (window.matchMedia('(pointer: coarse)').matches) installHelp();
    } catch (err) { main.innerHTML = `<div class="card empty"><b>Couldn't load</b>${esc(err.message)}<button class="btn y" onclick="location.reload()">Try again</button></div>`; }
    // Keep the live board fresh: every 8 s while a call-out runs, and whenever the app comes back to the front.
    setInterval(async () => { if (!document.hidden && running().length && $('#sa-sheet').hidden) { try { await load(); if (view !== 'call') render(); } catch { /* next time */ } } }, 8000);
    document.addEventListener('visibilitychange', async () => { if (!document.hidden) { try { await load(); render(); } catch { /* */ } } });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  })();
})();
