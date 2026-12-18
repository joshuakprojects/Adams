/* ❄ Snow call: phone a crew (plowers, back-up plows, sanders or shovellers) at their own call-ahead times and see
   who's coming. Uses app.js (window.APP). On the page: each running call-out's live board (Coming / Waiting / Can't),
   each crew's last results with who actually came in (the morning check), starting a call-out, the crews and their
   phones, the history (who picked up, missed the call, came in) and the call voice. */
(function () {
  const A = window.APP;
  if (!A) return;
  const { api, esc, toast, prettyPhone } = A;
  let root = null;
  let data = null;
  let timer = null;
  let editing = null; // shoveler id being edited, or 'new'
  const form = { pick: new Set(), need: null, crew: '', day: '', time: '04:00', dayTouched: false, place: '', note: '', script: '', mode: 'ahead', notify: '', confirm: false };
  const hist = { shown: false, range: 'season', crew: 'all', data: null, open: null };
  const crewName = (k) => data.crews?.[k]?.name || 'Shovellers';

  const TZ = 'America/Toronto';
  const QUICK = ['03:00', '03:30', '04:00', '04:30', '05:00', '05:30', '06:00'];
  const AHEAD = [15, 20, 30, 45, 60, 75, 90, 120];
  const sayHm = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const localNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
  const todayYmd = () => ymdOf(localNow());
  const tomorrowYmd = () => { const d = localNow(); d.setDate(d.getDate() + 1); return ymdOf(d); };
  /** The next day the clock reads `hm`: today if that's still ahead, else tomorrow. */
  const nextDay = (hm) => { const n = localNow(); const [h, m] = hm.split(':').map(Number); return n.getHours() * 60 + n.getMinutes() < h * 60 + m ? todayYmd() : tomorrowYmd(); };
  const at = (day, hm) => new Date(`${day}T${hm}:00`);
  const clock = (d) => d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  const dayWord = (ymd) => (ymd === todayYmd() ? 'Today' : ymd === tomorrowYmd() ? 'Tomorrow' : new Date(ymd + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }));
  const whenText = (d) => `${dayWord(ymdOf(d))} ${clock(d)}`;
  const fromSql = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  function fromNow(d) {
    const min = Math.round((d - Date.now()) / 60000);
    if (min < 1) return 'now';
    if (min < 60) return `in ${min} min`;
    const h = Math.floor(min / 60);
    return `in ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  }
  /** How many are needed: what was picked, else the crew's usual (shovellers: 6), else everyone (0). */
  const needNow = () => (form.need ?? data.crews?.[form.crew]?.need ?? 0);
  /** The people in the crew being called (ticked or not). */
  const active = () => data.shovelers.filter((s) => s.active && (s.crew || 'shovel') === form.crew);
  // Nobody is ticked to start with: the overnight person picks who to call each time.
  const picked = () => active().filter((s) => form.pick.has(s.id));

  async function mount(el) {
    root = el;
    await load();
    clearInterval(timer);
    timer = setInterval(() => { if (A.state.tab === 'snow' && !document.hidden && data?.running?.length) load().catch(() => {}); }, 8000);
  }
  // What the phone call will say, word for word: the opening (the dispatcher's own, or the usual one),
  // the start time and place, the note, then which key to press. Matches parts().main in src/snow.js.
  const punct = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
  function callWords() {
    const p = data.phrases || { intro: '', press: 'Say yes, or press 1. Say no, or press 2.' };
    const script = form.script.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter((x) => !/\bpress\s*(?:1|2|one|two)\b/i.test(x)).join(' ').trim();
    const note = form.note.trim();
    // Left empty: the message saved on the phone app's Message tab (the usual one, their own words, or their recording).
    const m = script ? { kind: 'type', details: true } : (data.message || { kind: 'usual', details: true });
    const opening = script ? punct(script) : m.kind === 'rec' ? '[the recorded message]' : m.kind === 'type' && m.script ? punct(m.script) : (p.intros?.[form.crew] || p.intro);
    return [opening, ...(m.details ? [`Start at ${sayHm(form.time)}.`, `Report to ${form.place.trim() || 'the yard'}.`, ...(note ? [punct(note)] : [])] : []), p.press].join(' ');
  }
  const saysHtml = () => `<span class="muted">They'll hear:</span> “${esc(callWords())}”`;
  const refreshSays = () => { const el = root && root.querySelector('#sn-says'); if (el) el.innerHTML = saysHtml(); };

  async function load() {
    data = await api('/snow');
    if (!form.crew) {
      // Start on the first crew that has people (plowers first, as they come in earliest).
      form.crew = Object.keys(data.crews || { shovel: 1 }).find((k) => data.shovelers.some((s) => s.active && s.crew === k)) || 'shovel';
      form.time = data.crews?.[form.crew]?.start || '04:00';
    }
    // The crew picked is already running and nobody chose it: offer the next crew that has people.
    const busyCrews = new Set((data.running || []).map((c) => c.crew));
    if (busyCrews.has(form.crew) && !form.crewTouched) {
      const free = Object.keys(data.crews || {}).find((k) => !busyCrews.has(k) && data.shovelers.some((s) => s.active && s.crew === k));
      if (free) { form.crew = free; form.pick = new Set(); form.time = data.crews[free].start; form.day = nextDay(form.time); }
    }
    if (!form.day) { form.day = nextDay(form.time); form.place = data.place || 'the yard, 116 William St'; form.notify = (data.notify || []).map(prettyPhone).join(', '); }
    if (hist.shown && hist.data) await loadHistory();
    render();
  }
  /** When someone will be phoned for a start at `start`: their set call time, or their call-ahead time before it. */
  function dueLocal(s, start) {
    if (form.mode === 'now') return new Date();
    let due;
    if (s.call_at) {
      due = at(form.day, s.call_at);
      if (due - start > 12 * 3600e3) due = new Date(due - 24 * 3600e3);
      if (start - due > 12 * 3600e3) due = new Date(due.getTime() + 24 * 3600e3);
    } else due = new Date(start - s.call_ahead_min * 60000);
    return new Date(Math.max(Date.now(), due));
  }

  // ---------- views ----------
  function render() {
    const keep = document.activeElement?.id;
    const runningCrews = new Set((data.running || []).map((c) => c.crew));
    const phone = window.matchMedia('(max-width: 760px)').matches;
    root.innerHTML = `<div class="snow-page">
      ${phone ? '<a class="sn-card sn-phonelink" href="/snow-app">📱 <span><b>Open the phone Snow Call</b><span class="small">Big buttons, made for this screen</span></span><span aria-hidden="true">›</span></a>' : ''}
      ${(data.running || []).map(live).join('')}
      ${(data.lasts || []).filter((c) => !runningCrews.has(c.crew)).map(results).join('')}
      ${starter()}
      ${people()}
      ${historyBox()}
      ${A.state.can?.dispatch ? reportBox() : ''}
      <div class="sn-card sn-appnote"><span aria-hidden="true">📱</span><div><b>Snow Call phone app</b><div class="small">For the overnight person: open <b>${esc(location.origin)}/snow-app</b> on their phone, log in, and install it
        (iPhone: Share → Add to Home Screen. Android: ⋮ → Install app). <a href="/snow-app">Open it here</a></div></div></div>
      ${A.state.can?.dispatch ? voiceBox() : ''}
    </div>`;
    if (keep) document.getElementById(keep)?.focus();
  }

  function columns(c) {
    const by = (list) => c.people.filter((p) => list.includes(p.status));
    // Did they actually come in? Marked by the overnight person (or the office in the morning), whatever they answered.
    // A yes counts as came in. Only the corrections are marked: said yes but didn't show, or came without saying yes.
    const came = (p) => {
      if (['cancelled', 'reserve'].includes(p.status) || (p.status === 'not_needed' && !p.attempts && p.came_in == null)) return '';
      const who = p.came_in_by ? ` <span class="muted">· ${esc(p.came_in_by)}</span>` : '';
      const undo = `<button class="link small" data-snow="unmark" data-id="${p.id}">undo</button>`;
      if (p.came_in === 0 || p.came_in === false) return `<div class="sn-came no">🚫 Didn't show${who} ${undo}</div>`;
      if ((p.came_in === 1 || p.came_in === true) && p.status !== 'coming') return `<div class="sn-came yes">✅ Came in anyway${who} ${undo}</div>`;
      if (p.status === 'coming') return `<div class="sn-came ask"><button class="link small" data-snow="no_show" data-id="${p.id}">Didn't show?</button></div>`;
      if (running) return '';
      return `<div class="sn-came ask"><button class="link small" data-snow="came_in" data-id="${p.id}">Came in anyway?</button></div>`;
    };
    const tile = (p, actions) => `<div class="sn-person"><div><b>${esc(p.name)}</b><span>${esc(p.detail)}</span></div>${actions ? `<div class="sn-acts">${actions}</div>` : ''}${came(p)}</div>`;
    const running = c.status === 'running';
    const btn = (p, act, label) => `<button class="btn tiny" data-snow="${act}" data-id="${p.id}">${label}</button>`;
    const coming = by(['coming']).map((p) => tile({ ...p, detail: p.via === 'office' ? 'marked by the office' : `answered by ${p.via}` },
      running ? btn(p, 'not_coming', "Can't") : ''));
    const standby = by(['reserve']).map((p, i) => tile({ ...p, detail: `On standby #${i + 1}: called if someone can't` }, running ? btn(p, 'call_now', 'Call now') : ''));
    const notNeeded = by(['not_needed']).map((p) => tile({ ...p, detail: p.attempts ? 'Not needed: texted that we had enough' : 'Not needed (never called)' }, ''));
    const waiting = by(['waiting', 'calling', 'no_answer_retry']).map((p) => {
      const due = fromSql(p.due_at);
      const detail = p.status === 'calling' ? '📞 Ringing now…' : p.status === 'no_answer_retry' ? `No answer, calling again ${fromNow(due)} (call ${p.attempts + 1} of 3)`
        : due > new Date() ? `Called ${whenText(due)} (${fromNow(due)})` : 'Calling…';
      return tile({ ...p, detail }, running ? `${btn(p, 'call_now', 'Call now')}${btn(p, 'coming', 'Coming')}${btn(p, 'not_coming', "Can't")}` : '');
    });
    const notComing = by(['not_coming', 'no_answer', 'failed', 'cancelled']).map((p) => tile({ ...p,
      detail: p.status === 'not_coming' ? `Can't come (${p.via})` : p.status === 'cancelled' ? 'Not called (cancelled)' : `No answer after ${p.attempts} call${p.attempts === 1 ? '' : 's'}` },
      running && p.status !== 'cancelled' ? `${btn(p, 'call_now', 'Try again')}${btn(p, 'coming', 'Coming')}` : ''));
    const col = (cls, icon, title, list, empty) => `<section class="sn-col ${cls}"><h3>${icon} ${title} <span>${list.length}</span></h3>${list.join('') || `<p class="muted">${empty}</p>`}</section>`;
    return `<div class="sn-cols">
      ${col('ok', '✅', 'Coming', coming, 'Nobody yet')}
      ${running || waiting.length ? col('wait', '⏳', 'Waiting', [...waiting, ...standby], 'Everyone has answered') : ''}
      ${col('no', '❌', "Can't / no answer", notComing, 'Nobody')}
      ${notNeeded.length ? col('nn', '💤', 'Not needed', notNeeded, '') : ''}
    </div>`;
  }

  function live(c) {
    const start = fromSql(c.start_at);
    const next = c.people.filter((p) => ['waiting', 'no_answer_retry'].includes(p.status)).map((p) => fromSql(p.due_at)).sort((a, b) => a - b)[0];
    const status = next && next > new Date() ? `Next call ${whenText(next)} (${fromNow(next)})` : c.people.some((p) => p.status === 'calling') ? 'Calling now' : 'Waiting for answers';
    return `<div class="sn-hero running">
      <div class="sn-hero-top"><div><div class="sn-kicker">${CREW_ICON(c.crew, 18)} ${esc(c.crew_name || 'Snow')} call running</div>
        <h2>Start ${esc(sayHm(c.start_time))} · ${esc(dayWord(ymdOf(start)))}</h2>
        <div class="sn-sub">At ${esc(c.place)}${c.note ? ` · ${esc(c.note)}` : ''}${c.need ? ` · need ${c.need}` : ''} · ${esc(status)}</div></div>
        <div class="sn-big"><b>${c.counts.coming || 0}${c.need ? `<small>/${c.need}</small>` : ''}</b><span>coming</span></div></div>
      ${c.live ? '' : '<div class="note-warn">Test mode: nobody is really phoned (Twilio isn\'t set up). Use the buttons to try it.</div>'}
      ${c.voice ? `<div class="muted small">Voice: ${esc(c.voice)}</div>` : ''}
    </div>
    ${columns(c)}
    <div class="sn-foot"><span class="muted small">This page updates by itself.${c.notify.length ? ` When everyone has answered, the results are texted to ${esc(c.notify.map(prettyPhone).join(', '))}.` : ''}</span>
      <button class="btn danger" data-snow="cancel" data-call="${c.id}">Cancel the ${esc((c.crew_name || 'snow').toLowerCase())} call-out</button></div>`;
  }

  /** A crew's last call-out: who said yes, who missed it, and who actually came in (the morning check). */
  function results(c) {
    const start = fromSql(c.start_at);
    const recent = Date.now() - start < 36 * 3600 * 1000;
    const called = c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));
    const missed = (c.counts.no_answer || 0) + (c.counts.failed || 0);
    return `<div class="sn-hero ${c.status === 'cancelled' ? 'cancelled' : 'done'}">
      <div class="sn-hero-top"><div><div class="sn-kicker">${CREW_ICON(c.crew, 18)} Last ${esc((c.crew_name || 'snow').toLowerCase())} call${c.status === 'cancelled' ? ' (cancelled)' : ''}</div>
        <h2>Start ${esc(sayHm(c.start_time))} · ${esc(dayWord(ymdOf(start)))}</h2>
        <div class="sn-sub">At ${esc(c.place)} · ${called.length} called · ${c.counts.coming || 0} said yes · ${c.counts.not_coming || 0} said no · ${missed} missed the call</div></div>
        <div class="sn-bigs"><div class="sn-big"><b>${c.counts.coming || 0}</b><span>said yes</span></div>
          <div class="sn-big"><b>${c.counts.came_in || 0}</b><span>came in</span></div></div></div>
      <div class="sn-mark-note">A yes counts as came in. Only mark someone who said yes but didn't show, or who came without saying yes.</div>
      <div class="sn-hero-foot"><button class="btn tiny outline" data-snow="clear" data-call="${c.id}">Clear the board</button></div>
    </div>
    ${recent ? columns(c) : ''}`;
  }

  function starter() {
    const ppl = active();
    const chosen = picked();
    const start = at(form.day, form.time);
    const needRaw = needNow();
    const need = needRaw && needRaw < chosen.length ? needRaw : 0;
    const firstCall = !chosen.length ? new Date() : new Date(Math.min(...chosen.map((s) => dueLocal(s, start).getTime())));
    const busy = (data.running || []).find((c) => c.crew === form.crew);
    const crews = Object.entries(data.crews || {});
    const count = (k) => data.shovelers.filter((s) => s.active && (s.crew || 'shovel') === k).length;
    const warn = start < Date.now() ? 'That time has already passed.' : start - Date.now() > 20 * 3600 * 1000 ? "That's more than 20 hours away: check the day." : '';
    const custom = !QUICK.includes(form.time);
    const crewStep = `<div class="sn-step"><span class="sn-n">1</span><div class="sn-body"><div class="sn-q">Which crew?</div>
        <div class="sn-chips">${crews.map(([k, c]) => `<button type="button" class="sn-chip ${form.crew === k ? 'on' : ''}" data-crew="${k}">${CREW_ICON(k, 18)} ${esc(c.name)} <span class="muted small">${count(k)}</span></button>`).join('')}</div>
        <div class="muted small">Each crew is called on its own. Usual start: ${crews.map(([, c]) => `${esc(c.name.toLowerCase())} ${esc(sayHm(c.start))}`).join(', ')}.</div></div></div>`;
    if (busy) {
      return `<div class="sn-card"><h2>❄ Start a call-out</h2>${crewStep}
        <p class="muted">The ${esc(busy.crew_name.toLowerCase())} call-out is running above. Pick another crew, or wait for it to finish.</p></div>`;
    }
    return `<div class="sn-card">
      <h2>❄ Start a call-out</h2>
      ${crewStep}
      <div class="sn-step"><span class="sn-n">2</span><div class="sn-body"><div class="sn-q">When do they start?</div>
        <div class="sn-chips">${QUICK.map((t) => `<button type="button" class="sn-chip ${form.time === t ? 'on' : ''}" data-time="${t}">${sayHm(t)}</button>`).join('')}
          <label class="sn-chip other ${custom ? 'on' : ''}">Other <input type="time" id="sn-time" value="${esc(form.time)}" aria-label="Other start time"></label></div>
        <div class="sn-chips small">${[todayYmd(), tomorrowYmd()].map((d) => `<button type="button" class="sn-chip ${form.day === d ? 'on' : ''}" data-day="${d}">${dayWord(d)}</button>`).join('')}
          <label class="sn-chip other ${form.day !== todayYmd() && form.day !== tomorrowYmd() ? 'on' : ''}">Other day <input type="date" id="sn-day" value="${esc(form.day)}" aria-label="Other day"></label></div>
      </div></div>
      <div class="sn-step"><span class="sn-n">3</span><div class="sn-body"><div class="sn-q">Where?</div>
        <input class="sn-input" id="sn-place" value="${esc(form.place)}" maxlength="120" aria-label="Where to report">
        <input class="sn-input" id="sn-note" value="${esc(form.note)}" maxlength="160" placeholder="Anything else to say? (optional) e.g. Downtown route first" aria-label="Note"></div></div>
      <div class="sn-step"><span class="sn-n">✎</span><div class="sn-body"><div class="sn-q">What the call says <span class="muted small">· leave it empty for the saved message</span></div>
        <textarea class="sn-input sn-script" id="sn-script" rows="2" maxlength="300" placeholder="${esc((data.phrases || {}).intros?.[form.crew] || (data.phrases || {}).intro || '')}" aria-label="Your own opening for the call">${esc(form.script)}</textarea>
        <div class="sn-says" id="sn-says">${saysHtml()}</div>
        <div class="muted small">The start time, the place and “Say yes or press 1, say no or press 2” are always added, so the answers still work.</div></div></div>
      <div class="sn-step"><span class="sn-n">4</span><div class="sn-body"><div class="sn-q">Who? <span class="muted small">${chosen.length} of ${ppl.length} ·
          <button type="button" class="link" data-pick="all">all</button> · <button type="button" class="link" data-pick="none">none</button></span></div>
        ${ppl.length ? `<div class="sn-who">${ppl.map((s) => { const on = form.pick.has(s.id);
          const when = form.mode === 'now' ? 'right away' : whenText(dueLocal(s, start));
          const order = chosen.indexOf(s);
          const standby = on && need && order >= need;
          return `<label class="sn-pick ${on ? 'on' : ''} ${standby ? 'standby' : ''}"><input type="checkbox" data-who="${s.id}" ${on ? 'checked' : ''}><b>${esc(s.name)}${s.note ? ` <span class="muted">· ${esc(s.note)}</span>` : ''}</b><span>${!on ? 'not called' : standby ? `standby #${order - need + 1}: called if someone can't` : `called ${esc(when)}`}</span></label>`; }).join('')}</div>`
          : `<p class="muted">No ${esc(crewName(form.crew).toLowerCase())} yet. Add them below under Crews.</p>`}
        <label class="check sn-now"><input type="checkbox" id="sn-now" ${form.mode === 'now' ? 'checked' : ''}> Call everyone right now (not at their call-ahead times)</label></div></div>
      <div class="sn-step"><span class="sn-n">5</span><div class="sn-body"><div class="sn-q">How many do you need?</div>
        <div class="sn-chips">${[0, ...new Set([3, 4, 5, 6, 8, 10, need].filter((x) => x && x < chosen.length))].sort((a, b) => a - b).map((x) => `<button type="button" class="sn-chip ${need === x ? 'on' : ''}" data-need="${x}">${x ? x : 'Everyone'}</button>`).join('')}</div>
        <div class="muted small">${need ? `Calls the first ${need} in the list. If someone says no or misses the call, the next one is called. Once ${need} say yes, nobody else is called, and anyone already phoned gets a text that they're not needed.` : `Everyone ticked is called.`}</div></div></div>
      <details class="sn-more"><summary>Text me the results</summary>
        <input class="sn-input" id="sn-notify" value="${esc(form.notify)}" placeholder="Your cell, e.g. 705-555-0100" aria-label="Text the results to"></details>
      <div class="sn-go ${warn ? 'warn' : ''}"><div><b>Start ${esc(whenText(start))}</b> (${esc(fromNow(start))}) · ${!chosen.length ? '<b>Tick who to call</b>' : `First call ${form.mode === 'now' ? 'right away' : `${esc(whenText(firstCall))} (${esc(fromNow(firstCall))})`}`}
          ${warn ? `<div>⚠ ${esc(warn)}</div>` : ''}</div>
        <button class="btn primary big" id="sn-start" ${chosen.length ? '' : 'disabled'}>${form.confirm ? `Tap again to phone ${need || chosen.length}` : need ? `Call ${need} ${esc(crewName(form.crew).toLowerCase())}` : `Call the ${esc(crewName(form.crew).toLowerCase())}`}</button></div>
    </div>`;
  }

  let peopleOpen = false; // the crews list stays open when the screen redraws
  document.addEventListener('toggle', (e) => { if (e.target.matches?.('details.sn-people')) peopleOpen = e.target.open; }, true);
  function people() {
    const row = (s) => editing === s.id ? `<li class="sn-edit">${shovelerForm(s)}</li>`
      : `<li class="${s.active ? '' : 'inactive'}"><div><b>${esc(s.name)}</b>${s.note ? ` <span class="sn-tag">${esc(s.note)}</span>` : ''}
          <span class="muted">${esc(prettyPhone(s.phone))} · ${s.call_at ? `called at ${esc(sayHm(s.call_at))}` : `called ${s.call_ahead_min} min ahead`}${s.active ? '' : ' · not called'}</span>
          <div class="small ${s.setup_replied_at ? 'muted' : 'sn-warn-text'}">${s.setup_replied_at ? '✓ Replied SNOW and got our contact' : s.setup_texted_at ? '… Setup text sent: waiting for them to reply SNOW' : '⚠ Not sent the setup text yet'}</div></div>
        <span class="sn-rowbtns"><button class="btn tiny" data-snow="setup" data-scope="one" data-id="${s.id}" title="Text ${esc(s.name)} the setup text">${s.setup_texted_at ? 'Resend setup text' : 'Send setup text'}</button>
        <button class="btn tiny" data-snow-edit="${s.id}">Edit</button></span></li>`;
    const all = data.shovelers.filter((s) => s.active);
    const notSent = all.filter((s) => !s.setup_texted_at).length;
    const groups = Object.entries(data.crews || { shovel: { name: 'Shovellers', start: '04:00' } }).map(([k, c]) => {
      const list = data.shovelers.filter((s) => (s.crew || 'shovel') === k);
      return `<div class="sn-crew"><h4>${CREW_ICON(k, 18)} ${esc(c.name)} <span class="muted small">usually start ${esc(sayHm(c.start))} · ${list.filter((s) => s.active).length} people</span></h4>
        <ul class="sn-list">${list.map(row).join('') || '<li class="muted">Nobody yet.</li>'}</ul></div>`;
    }).join('');
    return `<details class="sn-card sn-people" ${data.shovelers.length && !editing && !peopleOpen ? '' : 'open'}><summary><h3>Crews and phones <span class="muted">(${all.length})</span></h3>
        ${notSent ? `<span class="pill warn">${notSent} not set up</span>` : ''}</summary>
      <div class="sn-setup"><p><b>So the call rings at 3 AM:</b> phones often silence or flag calls from numbers that aren't saved. <b>Send setup text</b> asks each person to reply SNOW
        (replying tells their phone we're not spam). Then they're sent our number${data.number ? ` (${esc(data.number)})` : ''} to save as "Adams Bros Snow Call", and how to make it a Favourite so it rings through Do Not Disturb.</p>
        <p class="muted">Not seeing the text? It may be in their spam or "Unknown senders" folder: ask them to open it, mark it "Not spam" and reply SNOW.</p>
        <div><button class="btn" data-snow="setup" data-scope="new">${notSent ? `Send setup text to the ${notSent} not set up` : 'Everyone has the setup text'}</button>
          <button class="btn tiny" data-snow="setup" data-scope="all">Send to everyone again</button></div></div>
      ${groups}
      ${editing === 'new' ? shovelerForm(null) : '<button class="btn" data-snow-edit="new">+ Add someone</button>'}
    </details>`;
  }
  function shovelerForm(s) {
    const ahead = s?.call_ahead_min ?? 60;
    const opts = [...new Set([...AHEAD, ahead])].sort((a, b) => a - b);
    const crew = s?.crew || form.crew || 'shovel';
    return `<form class="inline-form snow-shoveler" data-id="${s?.id || ''}">
      <input name="name" placeholder="Name" value="${esc(s?.name || '')}" required aria-label="Name">
      <input name="phone" placeholder="Cell, e.g. 705-555-0123" value="${esc(s ? prettyPhone(s.phone) : '')}" required aria-label="Cell number">
      <select name="crew" aria-label="Crew">${Object.entries(data.crews || {}).map(([k, c]) => `<option value="${k}" ${k === crew ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select name="call_ahead_min" aria-label="Call-ahead">${opts.map((m) => `<option value="${m}" ${m === ahead ? 'selected' : ''}>call ${m} min ahead</option>`).join('')}</select>
      <label class="small">or call at <input type="time" name="call_at" value="${esc(s?.call_at || '')}" aria-label="A set time to call them"></label>
      <input name="note" placeholder="Note, e.g. Sidewalk blower" value="${esc(s?.note || '')}" maxlength="80" aria-label="Note">
      ${s ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Call them</label>` : ''}
      <button class="btn primary" type="submit">Save</button> <button class="btn" type="button" data-snow-edit="">Cancel</button>
      ${s ? `<button class="btn danger tiny" type="button" data-snow="remove" data-id="${s.id}">Remove ${esc(s.name)}</button>` : ''}</form>`;
  }

  // ---------- history: who picked up, who missed the call, who came in ----------
  function histRange() {
    const to = tomorrowYmd(); // tonight's call-out for tomorrow morning counts too
    const back = (n) => { const d = localNow(); d.setDate(d.getDate() - n); return ymdOf(d); };
    if (hist.range === '30') return { from: back(30), to };
    if (hist.range === '7') return { from: back(7), to };
    const n = localNow(); // this winter: from October 1
    const y = n.getMonth() >= 9 ? n.getFullYear() : n.getFullYear() - 1;
    return { from: `${y}-10-01`, to };
  }

  async function loadHistory() {
    const r = histRange();
    hist.data = await api(`/snow/history?from=${r.from}&to=${r.to}`);
  }
  // The morning report: who came in, texted at a set time (Setup is here, dispatchers and admins only).
  let report = null;
  function reportBox() {
    if (!report) { api('/snow/report').then((r) => { report = r; render(); }).catch(() => {}); return ''; }
    return `<details class="sn-card"><summary><h3>Morning report: ${report.to.length ? `texted at ${esc(sayHm(report.time))} to ${esc(report.to.map(prettyPhone).join(', '))}` : 'not set up'}</h3></summary>
      <form class="inline-form sn-report">
        <p class="small muted" style="width:100%;margin:0">Once a day after a call-out: who came in, who said yes but didn't show, who said no, and who didn't answer.</p>
        <label>Send at <input type="time" name="time" value="${esc(report.time)}"></label>
        <label>To <input name="to" value="${esc(report.to.map(prettyPhone).join(', '))}" placeholder="Cell numbers, comma between"></label>
        ${Object.entries(data.crews || {}).map(([k, c]) => `<label class="check"><input type="checkbox" name="crews" value="${k}" ${report.crews.includes(k) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
        <button class="btn primary" type="submit">Save</button> <button class="btn" type="button" data-snow="report-send">Send it now</button>
      </form></details>`;
  }
  function historyBox() {
    const r = histRange();
    const body = window.SNOW_HISTORY ? window.SNOW_HISTORY.render(hist.data, hist, {
      personAttrs: (p, c) => `data-sh-mark="${p.id}" data-sh-name="${esc(p.name)}" title="Correct this one"`,
      hint: "A yes counts as came in. Click Fix to correct one: said yes but didn't show, or came in without saying yes.",
      csv: `/api/snow/history.csv?from=${r.from}&to=${r.to}`,
    }) : '';
    return `<details class="sn-card sn-history" id="sn-history" ${hist.shown ? 'open' : ''}><summary><h3>History: who answered and who came in</h3></summary>${body}</details>`;
  }


  let voices = null;
  function voiceBox() {
    const v = data.voice || {};
    const done = v.voice_id && v.usual && v.recorded >= v.usual;
    const library = v.voice_id ? `<div class="sn-library ${done ? 'ok' : ''}">
        <b>${done ? '✓ The usual lines are recorded' : `${v.recorded || 0} of ${v.usual || 0} usual lines recorded`}</b>
        <span class="small">The greeting, "Say yes, or press 1…", the thank-yous, start times 3:00 to 8:00 AM, and the place. Recorded once, kept forever and played on every call — no more ElevenLabs charges for them.${v.kept > v.recorded ? ` (${v.kept} lines kept in all.)` : ''}</span>
        ${!done && v.configured ? `<button class="btn primary" data-snow="record" id="sn-record">Record the usual lines now</button><span class="muted small">Takes about a minute; uses about 600 characters of ElevenLabs credit, once.</span>` : ''}
        ${done && v.configured ? '<span class="muted small">You can now remove ELEVENLABS_API_KEY from the Secrets if you like. Only a new place or a one-off note would then be read by the standard voice.</span>' : ''}
      </div>` : '';
    if (!v.configured) {
      return `<details class="sn-card"><summary><h3>Call voice: ${v.voice_id && v.recorded ? esc(v.voice_name || 'ElevenLabs') + ' (recorded)' : 'standard'}</h3></summary>
        ${library}
        <p class="small">${v.voice_id && v.recorded ? 'Calls play the kept recordings. A new place or a one-off note is read by the phone system\'s voice. To record more, add' : 'Calls use the phone system\'s voice. For a natural voice, add'} an ElevenLabs API key to Replit's Secrets as <code>ELEVENLABS_API_KEY</code>, Republish, and ${v.voice_id ? 'press Record here' : 'pick a voice here'}.</p></details>`;
    }
    return `<details class="sn-card" id="sn-voice" ${voices || (v.voice_id && !done) ? 'open' : ''}><summary><h3>Call voice: ${esc(v.voice_name || 'not picked yet (standard voice)')}</h3></summary>
      ${library}
      ${voices ? `<div class="sn-voices">${voices.map((x) => `<label class="sn-voice ${x.voice_id === v.voice_id ? 'on' : ''}"><input type="radio" name="sn-voice" value="${esc(x.voice_id)}" data-name="${esc(x.name)}" ${x.voice_id === v.voice_id ? 'checked' : ''}>
          <b>${esc(x.name)}</b><span>${esc(x.about || '')}</span>
          <button type="button" class="btn tiny" data-hear="${esc(x.voice_id)}">▶ Hear our call</button></label>`).join('')}</div>
        <p class="muted small">"Hear our call" plays this voice saying a real snow call. Pick one, then record the usual lines in it.</p>`
        : `<button class="btn ${v.voice_id ? 'outline' : 'primary'}" data-snow="voices">${v.voice_id ? 'Change the voice' : 'Choose a voice'}</button>`}
    </details>`;
  }

  // ---------- actions ----------
  const startUpdate = () => { form.confirm = false; render(); };
  document.addEventListener('click', async (e) => {
    if (!root || !root.contains(e.target)) return;
    const t = e.target;
    const time = t.closest('[data-time]');
    if (time) { form.time = time.dataset.time; if (!form.dayTouched) form.day = nextDay(form.time); return startUpdate(); }
    const day = t.closest('[data-day]');
    if (day) { form.day = day.dataset.day; form.dayTouched = true; return startUpdate(); }
    const cr = t.closest('[data-crew]');
    if (cr) { form.crew = cr.dataset.crew; form.crewTouched = true; form.pick = new Set(); form.need = null; form.time = data.crews?.[form.crew]?.start || form.time; if (!form.dayTouched) form.day = nextDay(form.time); return startUpdate(); }
    const sh = t.closest('[data-sh-range],[data-sh-crew],[data-sh-open],[data-sh-alltop]');
    if (sh) {
      const d = sh.dataset;
      if (d.shRange) { hist.range = d.shRange; hist.data = null; render(); await loadHistory().catch((err) => toast(err.message)); return render(); }
      if (d.shCrew) { hist.crew = d.shCrew; hist.open = null; }
      if (d.shOpen) hist.open = hist.open === d.shOpen ? null : d.shOpen;
      if (d.shAlltop) hist.allTop = !hist.allTop;
      return render();
    }
    const del = t.closest('[data-sh-del]');
    if (del) {
      if (!confirm('Delete this call-out for good? It comes out of the history and the counts.')) return;
      await api(`/snow/${del.dataset.shDel}/delete`, { method: 'POST' }).then(() => toast('Call-out deleted')).catch((err) => toast(err.message));
      hist.data = null; render(); await loadHistory().catch((err) => toast(err.message)); return render();
    }
    const mk = t.closest('[data-sh-mark]');
    if (mk) { return markMenu(mk); }
    const mm = t.closest('[data-mark-act]');
    if (mm) {
      try { await api(`/snow/people/${mm.dataset.id}`, { method: 'POST', body: { action: mm.dataset.markAct } }); document.querySelector('.sn-markmenu')?.remove(); await loadHistory(); await load(); }
      catch (err) { toast(err.message); }
      return;
    }
    const nd = t.closest('[data-need]');
    if (nd) { form.need = Number(nd.dataset.need); return startUpdate(); }
    const pk = t.closest('[data-pick]');
    if (pk) { form.pick = new Set(pk.dataset.pick === 'all' ? active().map((s) => s.id) : []); return startUpdate(); }
    const ed = t.closest('[data-snow-edit]');
    if (ed) { editing = ed.dataset.snowEdit === 'new' ? 'new' : ed.dataset.snowEdit ? Number(ed.dataset.snowEdit) : null; return render(); }
    const hear = t.closest('[data-hear]');
    if (hear) {
      e.preventDefault();
      hear.disabled = true; hear.textContent = '…';
      try {
        const res = await fetch('/api/snow/voice/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voice_id: hear.dataset.hear, text: callWords() }) });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not make the sample');
        new Audio(URL.createObjectURL(await res.blob())).play();
      } catch (err) { toast(err.message); }
      hear.disabled = false; hear.textContent = '▶ Hear our call';
      return;
    }
    if (t.closest('#sn-start')) {
      if (!form.confirm) { form.confirm = true; const n = needNow(); t.closest('#sn-start').textContent = `Tap again to phone ${n && n < picked().length ? n : picked().length}`; return; }
      form.confirm = false;
      try {
        await api('/snow/start', { method: 'POST', body: { need: needNow(), crew: form.crew, day: form.day, time: form.time, place: form.place, note: form.note, script: form.script,
          mode: form.mode, notify: form.notify, shovelers: picked().map((s) => s.id) } });
        toast(`${crewName(form.crew)} call started`);
        await load();
      } catch (err) { toast(err.message); render(); }
      return;
    }
    const b = t.closest('[data-snow]');
    if (!b) return;
    try {
      const act = b.dataset.snow;
      if (act === 'cancel') {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to cancel'; return; }
        await api(`/snow/${b.dataset.call}/cancel`, { method: 'POST' });
        toast("Call-out cancelled. Anyone not yet called won't be.");
      } else if (act === 'report-send') {
        const out = await api('/snow/report/send', { method: 'POST' });
        return toast(out.sent ? `Sent to ${out.sent}` : (out.reason || 'Nothing to send'));
      } else if (act === 'remove') {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to remove'; return; }
        await api(`/snow/shovelers/${b.dataset.id}/remove`, { method: 'POST' });
        editing = null;
        toast('Removed (their past call-outs stay in the history)');
      } else if (act === 'setup') {
        const ids = b.dataset.scope === 'one' ? [Number(b.dataset.id)] : b.dataset.scope === 'all' ? active().map((s) => s.id) : active().filter((s) => !s.setup_texted_at).map((s) => s.id);
        if (!ids.length) return toast('Everyone already has it');
        const out = await api('/snow/setup-text', { method: 'POST', body: { ids } });
        toast(`Setup text sent to ${out.results.filter((r) => r.ok).length}`);
      } else if (act === 'clear') {
        if (!confirm('Clear these results off the screen? (The call-out stays in the records.)')) return;
        await api(`/snow/${b.dataset.call}/clear`, { method: 'POST' });
        toast('Board cleared');
      } else if (act === 'record') {
        b.disabled = true;
        b.textContent = 'Recording… (about a minute)';
        const out = await api('/snow/voice/record', { method: 'POST' });
        toast(out.made ? `Recorded ${out.made} lines — kept for good` : 'Already recorded');
      } else if (act === 'voices') {
        voices = (await api('/snow/voices')).voices;
        return render();
      } else {
        await api(`/snow/people/${b.dataset.id}`, { method: 'POST', body: { action: act } });
      }
      await load();
    } catch (err) { toast(err.message); }
  });
  document.addEventListener('change', async (e) => {
    if (!root || !root.contains(e.target)) return;
    const t = e.target;
    if (t.matches('[data-who]')) {
      if (t.checked) form.pick.add(Number(t.dataset.who)); else form.pick.delete(Number(t.dataset.who));
      return startUpdate();
    }
    if (t.id === 'sn-now') { form.mode = t.checked ? 'now' : 'ahead'; return startUpdate(); }
    if (t.id === 'sn-time' && t.value) { form.time = t.value; if (!form.dayTouched) form.day = nextDay(form.time); return startUpdate(); }
    if (t.id === 'sn-day' && t.value) { form.day = t.value; form.dayTouched = true; return startUpdate(); }
    if (t.name === 'sn-voice') {
      try { data.voice = { ...data.voice, ...(await api('/snow/voice', { method: 'POST', body: { voice_id: t.value, name: t.dataset.name } })) }; toast(`Voice: ${t.dataset.name}`); render(); }
      catch (err) { toast(err.message); }
    }
  });
  document.addEventListener('input', (e) => {
    if (!root || !root.contains(e.target)) return;
    const t = e.target;
    if (t.id === 'sn-place') { form.place = t.value; refreshSays(); }
    if (t.id === 'sn-note') { form.note = t.value; refreshSays(); }
    if (t.id === 'sn-script') { form.script = t.value; refreshSays(); }
    if (t.id === 'sn-notify') form.notify = t.value;
  });
  document.addEventListener('submit', async (e) => {
    if (!root || !root.contains(e.target) || !e.target.matches('.sn-report')) return;
    e.preventDefault();
    const f = e.target.elements;
    try {
      report = await api('/snow/report', { method: 'POST', body: { time: f.time.value, to: f.to.value, crews: [...e.target.querySelectorAll('[name=crews]:checked')].map((x) => x.value) } });
      toast('Morning report saved'); render();
    } catch (err) { toast(err.message); }
  });
  document.addEventListener('submit', async (e) => {
    if (!root || !root.contains(e.target) || !e.target.matches('.snow-shoveler')) return;
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('/snow/shovelers', { method: 'POST', body: { id: e.target.dataset.id || null, name: f.name.value, phone: f.phone.value,
        call_ahead_min: f.call_ahead_min.value, crew: f.crew.value, call_at: f.call_at.value, note: f.note.value, active: f.active ? f.active.checked : true } });
      editing = null;
      toast('Saved');
      await load();
    } catch (err) { toast(err.message); }
  });

  // Opening the history loads it (and keeps it open when the page refreshes itself).
  document.addEventListener('toggle', async (e) => {
    if (e.target.id !== 'sn-history') return;
    hist.shown = e.target.open;
    if (hist.shown && !hist.data) { try { await loadHistory(); render(); } catch (err) { toast(err.message); } }
  }, true);
  /** A small menu by a name in the history: Came in / Didn't / Clear. */
  function markMenu(el) {
    document.querySelector('.sn-markmenu')?.remove();
    const id = el.dataset.shMark;
    const m = document.createElement('div');
    m.className = 'sn-markmenu';
    m.innerHTML = `<b>${esc(el.dataset.shName || '')}</b><button class="btn tiny" data-mark-act="no_show" data-id="${id}">✗ Didn't show</button>`
      + `<button class="btn tiny" data-mark-act="came_in" data-id="${id}">✓ Came in anyway</button><button class="btn tiny" data-mark-act="unmark" data-id="${id}">Undo</button>`;
    el.after(m);
  }

  window.SNOW_UI = { mount };
})();
