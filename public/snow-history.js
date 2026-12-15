/* Snow call history, drawn the same way on the desktop Snow call tab (snow-ui.js) and in the phone app (snow-app.js).
   Two views: By day (each call-out: how many were called, said yes, came in, missed; then the names) and By person
   (each person: came in X of Y, and only the problems: missed calls, no-shows, said no). */
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = { plow: '🚜', backup: '🚜', sander: '🧂', shovel: '❄️' };
  const sayHm = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  const dayLabel = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  const yes = (p) => p.came_in === 1 || p.came_in === true;
  const no = (p) => p.came_in === 0 || p.came_in === false;
  /** People who were actually phoned (not standby, not cancelled before their call). */
  const phoned = (c) => c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));

  function controls(h, st, ranges) {
    const crews = [...new Map(h.calls.map((c) => [c.crew, c.crew_name])).entries()];
    const chip = (attr, val, on, label) => `<button type="button" class="sh-chip ${on ? 'on' : ''}" ${attr}="${esc(val)}">${label}</button>`;
    return `<div class="sh-controls">
      <div class="sh-seg">${ranges.map(([k, l]) => chip('data-sh-range', k, st.range === k, l)).join('')}</div>
      <div class="sh-seg">${chip('data-sh-mode', 'day', st.mode !== 'person', 'By day')}${chip('data-sh-mode', 'person', st.mode === 'person', 'By person')}
        ${crews.length > 1 ? `<span class="sh-gap"></span>${chip('data-sh-crew', 'all', !st.crew || st.crew === 'all', 'All crews')}${crews.map(([k, n]) => chip('data-sh-crew', k, st.crew === k, `${ICON[k] || ''} ${esc(n)}`)).join('')}` : ''}</div>
    </div>`;
  }

  function summary(calls) {
    let called = 0; let said = 0; let came = 0; let missed = 0;
    for (const c of calls) for (const p of phoned(c)) { called++; if (p.status === 'coming') said++; if (yes(p)) came++; if (['no_answer', 'failed'].includes(p.status)) missed++; }
    return `<div class="sh-sum">
      <div><b>${calls.length}</b><span>call-out${calls.length === 1 ? '' : 's'}</span></div>
      <div><b>${called}</b><span>phoned</span></div><div><b>${said}</b><span>said yes</span></div>
      <div class="ok"><b>${came}</b><span>came in</span></div><div class="${missed ? 'bad' : ''}"><b>${missed}</b><span>missed</span></div></div>`;
  }

  function byDay(calls, st, opts) {
    if (!calls.length) return '<p class="sh-empty">No call-outs in these dates.</p>';
    return `<div class="sh-list">${calls.map((c) => {
      const ppl = phoned(c);
      const n = (f) => ppl.filter(f).length;
      const open = st.open === c.id;
      const groups = [
        ['ok', '✅ Came in', ppl.filter(yes)],
        ['warn', '❓ Said yes, not marked', ppl.filter((p) => p.status === 'coming' && p.came_in == null)],
        ['bad', "🚫 Didn't come in", ppl.filter(no)],
        ['bad', '📵 Missed the call', ppl.filter((p) => ['no_answer', 'failed'].includes(p.status) && p.came_in == null)],
        ['', '❌ Said no', ppl.filter((p) => p.status === 'not_coming' && p.came_in == null)],
        ['', '💤 Not needed', ppl.filter((p) => p.status === 'not_needed' && p.came_in == null)],
        ['', '⏳ Still being called', ppl.filter((p) => ['waiting', 'calling', 'no_answer_retry'].includes(p.status) && p.came_in == null)],
      ].filter((g) => g[2].length);
      return `<article class="sh-card ${open ? 'open' : ''}">
        <button type="button" class="sh-head" data-sh-open="${c.id}" aria-expanded="${open}">
          <span class="sh-when"><b>${esc(dayLabel(c.day))}</b><span>${ICON[c.crew] || ''} ${esc(c.crew_name)} · start ${esc(sayHm(c.start_time))}${c.status === 'cancelled' ? ' · cancelled' : c.status === 'running' ? ' · running' : ''}</span></span>
          <span class="sh-arrow" aria-hidden="true">${open ? '▴' : '▾'}</span>
        </button>
        <div class="sh-nums"><span><b>${ppl.length}</b>phoned</span><span><b>${n((p) => p.status === 'coming')}</b>said yes</span>
          <span class="ok"><b>${n(yes)}</b>came in</span><span class="${n((p) => ['no_answer', 'failed'].includes(p.status)) ? 'bad' : ''}"><b>${n((p) => ['no_answer', 'failed'].includes(p.status))}</b>missed</span></div>
        ${open ? `<div class="sh-groups">${groups.map(([cls, title, ps]) => `<div class="sh-group ${cls}"><div class="sh-gt">${title} · ${ps.length}</div>
            <div class="sh-names">${ps.map((p) => `<button type="button" class="sh-name" ${opts.personAttrs ? opts.personAttrs(p, c) : ''}>${esc(p.name)}</button>`).join('')}</div></div>`).join('')}
          ${opts.hint ? `<div class="sh-hint">${opts.hint}</div>` : ''}</div>` : ''}
      </article>`;
    }).join('')}</div>`;
  }

  function byPerson(people, crewNames) {
    if (!people.length) return '<p class="sh-empty">Nobody was phoned in these dates.</p>';
    const groups = new Map();
    for (const p of people) { if (!groups.has(p.crew)) groups.set(p.crew, []); groups.get(p.crew).push(p); }
    return [...groups.entries()].map(([crew, list]) => `<div class="sh-gt sh-crew">${ICON[crew] || ''} ${esc(crewNames[crew] || list[0].crew_name)}</div>
      <div class="sh-list">${list.map((p) => {
        const flags = [
          p.missed ? `<span class="bad">${p.missed} missed call${p.missed === 1 ? '' : 's'}</span>` : '',
          p.yes_no_show ? `<span class="bad">${p.yes_no_show} no-show after yes</span>` : '',
          p.no_show - p.yes_no_show > 0 ? `<span class="bad">${p.no_show - p.yes_no_show} didn't come</span>` : '',
          p.said_no ? `<span>${p.said_no} said no</span>` : '',
          p.yes_unmarked ? `<span class="warn">${p.yes_unmarked} said yes, not marked</span>` : '',
        ].filter(Boolean).join('');
        const pct = p.called ? Math.round(100 * p.came_in / p.called) : 0;
        return `<div class="sh-person">
          <div class="sh-pn"><b>${esc(p.name)}</b><span>Came in <b>${p.came_in}</b> of ${p.called} call${p.called === 1 ? '' : 's'}</span></div>
          <div class="sh-meter" aria-hidden="true"><i style="width:${pct}%"></i></div>
          <div class="sh-flags">${flags || '<span class="ok">✓ No problems</span>'}</div>
        </div>`;
      }).join('')}</div>`).join('');
  }

  /**
   * h: the /api/snow/history answer. st: { range, mode: 'day' | 'person', crew, open }.
   * opts: { ranges: [[key, label]], personAttrs(p, call) → attributes for a name (to mark them), hint, csv }.
   */
  function render(h, st, opts = {}) {
    const ranges = opts.ranges || [['season', 'This winter'], ['30', 'Last 30 days'], ['7', 'Last 7 days']];
    if (!h) return `${controls({ calls: [] }, st, ranges)}<p class="sh-empty">Loading…</p>`;
    const crew = st.crew && st.crew !== 'all' ? st.crew : null;
    const calls = crew ? h.calls.filter((c) => c.crew === crew) : h.calls;
    const people = crew ? h.people.filter((p) => p.crew === crew) : h.people;
    const crewNames = Object.fromEntries(h.calls.map((c) => [c.crew, c.crew_name]));
    return `<div class="sh">${controls(h, st, ranges)}${summary(calls)}
      ${st.mode === 'person' ? byPerson(people, crewNames) : byDay(calls, st, opts)}
      ${opts.csv ? `<a class="sh-csv" href="${esc(opts.csv)}" download>⬇ Download for Excel</a>` : ''}</div>`;
  }

  window.SNOW_HISTORY = { render };
})();
