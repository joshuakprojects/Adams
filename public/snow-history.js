/* Snow call history, the same on the desktop Snow call tab (snow-ui.js) and in the phone app (snow-app.js).
   It's about people: who didn't show up or didn't answer, and how often (first); a leaderboard of who has answered the
   most calls in a row; then everyone, each with their own record (tap to see every call-out and correct a mark). */
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = (k) => (window.CREW_ICON ? window.CREW_ICON(k, 15) : '');
  const sayHm = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  const dayLabel = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  const times = (n) => `${n}×`;
  const ANSWER = { coming: '✅ Said yes', not_coming: '❌ Said no', no_answer: "📵 Didn't answer", failed: "📵 Didn't answer", not_needed: '💤 Not needed',
    waiting: '⏳ Being called', calling: '📞 Ringing', no_answer_retry: '⏳ Being called' };

  function controls(h, st, ranges) {
    const crews = [...new Map((h.people || []).map((p) => [p.crew, p.crew_name])).entries()];
    const chip = (attr, val, on, label) => `<button type="button" class="sh-chip ${on ? 'on' : ''}" ${attr}="${esc(val)}">${label}</button>`;
    return `<div class="sh-controls">
      <div class="sh-seg">${ranges.map(([k, l]) => chip('data-sh-range', k, st.range === k, l)).join('')}</div>
      ${crews.length > 1 ? `<div class="sh-seg">${chip('data-sh-crew', 'all', !st.crew || st.crew === 'all', 'All crews')}${crews.map(([k, n]) => chip('data-sh-crew', k, st.crew === k, `${ICON(k)} ${esc(n)}`)).join('')}</div>` : ''}
    </div>`;
  }

  /** One person's call-outs, newest first; each can be corrected (didn't show / came in anyway). */
  function detail(p, opts) {
    if (!p.log.length) return '<div class="sh-log"><p class="sh-hint">Not called in these dates.</p></div>';
    return `<div class="sh-log">${p.log.map((e) => `<div class="sh-entry">
        <span class="sh-ed"><b>${esc(dayLabel(e.day))}</b><span>${esc(e.crew_name)} · ${esc(sayHm(e.start_time))}</span></span>
        <span class="sh-ea">${ANSWER[e.status] || esc(e.status)}${e.no_show ? '<em class="bad">🚫 Didn\'t show</em>' : e.came && e.status !== 'coming' ? '<em class="ok">✓ Came in anyway</em>' : ''}</span>
        ${opts.personAttrs ? `<button type="button" class="sh-fix" ${opts.personAttrs({ id: e.id, name: p.name }, { id: e.call_id })}>Fix</button>` : ''}
      </div>`).join('')}${opts.hint ? `<div class="sh-hint">${opts.hint}</div>` : ''}</div>`;
  }
  const row = (p, st, section, inner, opts) => {
    const k = `${section}:${p.key}`;
    const open = st.open === k;
    return `<div class="sh-row ${open ? 'open' : ''}"><button type="button" class="sh-rowhead" data-sh-open="${esc(k)}" aria-expanded="${open}">${inner}<span class="sh-arrow" aria-hidden="true">${open ? '▴' : '▾'}</span></button>
      ${open ? detail(p, opts) : ''}</div>`;
  };

  function noShows(people, st, opts) {
    const bad = people.filter((p) => p.no_show || p.missed).sort((a, b) => (b.no_show * 2 + b.missed) - (a.no_show * 2 + a.missed) || a.name.localeCompare(b.name));
    return `<section class="sh-sec"><h4 class="sh-h">🚫 Didn't show up or didn't answer</h4>
      ${bad.length ? `<div class="sh-list">${bad.map((p) => row(p, st, 'bad', `
        <span class="sh-who"><b>${esc(p.name)}</b><span>${ICON(p.crew)} ${esc(p.crew_name)} · came in ${p.came_in} of ${p.called}</span></span>
        <span class="sh-flags">${p.no_show ? `<span class="bad">Didn't show ${times(p.no_show)}${p.last_no_show ? ` · last ${esc(dayLabel(p.last_no_show))}` : ''}</span>` : ''}
          ${p.missed ? `<span class="bad">Didn't answer ${times(p.missed)}${p.last_missed ? ` · last ${esc(dayLabel(p.last_missed))}` : ''}</span>` : ''}</span>`, opts)).join('')}</div>`
        : people.some((p) => p.called) ? '<p class="sh-good">✓ Nobody missed a call, and everyone who said yes came in.</p>' : '<p class="sh-empty">No call-outs yet in these dates.</p>'}</section>`;
  }

  function saidNo(people, st, opts) {
    const list = people.filter((p) => p.said_no).sort((a, b) => b.said_no - a.said_no || b.said_no / b.called - a.said_no / a.called || a.name.localeCompare(b.name));
    return `<section class="sh-sec"><h4 class="sh-h">🙅 Said no</h4>
      ${list.length ? `<div class="sh-list">${list.map((p) => row(p, st, 'no', `
        <span class="sh-who"><b>${esc(p.name)}</b><span>${ICON(p.crew)} ${esc(p.crew_name)} · said no ${p.said_no} of ${p.called} call${p.called === 1 ? '' : 's'}</span></span>
        <span class="sh-flags"><span class="warn">Said no ${times(p.said_no)}${p.last_said_no ? ` · last ${esc(dayLabel(p.last_said_no))}` : ''}</span></span>`, opts)).join('')}</div>`
        : people.some((p) => p.called) ? '<p class="sh-good">✓ Nobody has said no in these dates.</p>' : '<p class="sh-empty">No call-outs yet in these dates.</p>'}
      <p class="sh-note">They picked up and said they couldn't come. Not a no-show, but worth knowing who says no a lot.</p></section>`;
  }

  function leaderboard(people, st, opts) {
    const all = people.filter((p) => p.answer_streak > 0).sort((a, b) => b.answer_streak - a.answer_streak || b.came_in - a.came_in || a.name.localeCompare(b.name));
    if (!all.length) {
      return `<section class="sh-sec"><h4 class="sh-h">🏆 Leaderboard: calls answered in a row</h4>
        <p class="sh-empty">Nobody has a run going yet. It fills in as people answer their calls.</p></section>`;
    }
    const top = st.allTop ? all : all.slice(0, 5);
    const medal = ['🥇', '🥈', '🥉'];
    return `<section class="sh-sec"><h4 class="sh-h">🏆 Leaderboard: calls answered in a row</h4>
      <div class="sh-list">${top.map((p, i) => row(p, st, 'top', `
        <span class="sh-rank">${medal[i] || `#${i + 1}`}</span>
        <span class="sh-who"><b>${esc(p.name)}</b><span>${ICON(p.crew)} ${esc(p.crew_name)} · best run ${p.best_answer_streak} · came in ${p.came_in} of ${p.called}</span></span>
        <span class="sh-streak">🔥 ${p.answer_streak}<small>in a row</small></span>`, opts)).join('')}</div>
      ${all.length > 5 ? `<button type="button" class="sh-more" data-sh-alltop="1">${st.allTop ? 'Show the top 5' : `Show all ${all.length}`}</button>` : ''}
      <p class="sh-note">A run counts each call they picked up and answered. Missing a call, or saying yes and not showing, starts it again.</p></section>`;
  }

  function everyone(people, st, opts) {
    const list = [...people].sort((a, b) => a.name.localeCompare(b.name));
    return `<section class="sh-sec"><h4 class="sh-h">👥 Everyone</h4>
      <div class="sh-list">${list.map((p) => row(p, st, 'all', `
        <span class="sh-who"><b>${esc(p.name)}</b><span>${ICON(p.crew)} ${esc(p.crew_name)}</span></span>
        <span class="sh-counts">${!p.called ? '<span>Not called yet</span>' : `<span class="ok">Came in <b>${p.came_in}</b>/${p.called}</span>`}${p.no_show ? `<span class="bad">Didn't show <b>${p.no_show}</b></span>` : ''}${p.missed ? `<span class="bad">No answer <b>${p.missed}</b></span>` : ''}${p.said_no ? `<span>Said no <b>${p.said_no}</b></span>` : ''}</span>`, opts)).join('')}</div></section>`;
  }

  /** Every call-out in these dates; a dispatcher or admin can delete one (a test call, or one started by mistake). */
  function callouts(calls, st, h) {
    if (!calls.length) return '';
    const open = st.open === 'calls';
    const called = (c) => c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));
    return `<section class="sh-sec"><div class="sh-row ${open ? 'open' : ''}"><button type="button" class="sh-rowhead" data-sh-open="calls" aria-expanded="${open}">
        <span class="sh-who"><b>🗂 Call-outs</b><span>${calls.length} in these dates${h.can_delete ? ' · delete test calls here' : ''}</span></span><span class="sh-arrow" aria-hidden="true">${open ? '▴' : '▾'}</span></button>
      ${open ? `<div class="sh-log">${calls.map((c) => {
        const ppl = called(c);
        const came = ppl.filter((p) => p.came_in === 1 || (p.came_in == null && p.status === 'coming')).length;
        const done = ['done', 'cancelled'].includes(c.status);
        return `<div class="sh-entry">
          <span class="sh-ed"><b>${esc(dayLabel(c.day))} · ${esc(sayHm(c.start_time))}</b><span>${ICON(c.crew)} ${esc(c.crew_name)} · ${c.status === 'cancelled' ? 'cancelled' : done ? `${came} of ${ppl.length} came in` : 'still running'}</span></span>
          <span></span>
          ${h.can_delete && done ? `<button type="button" class="sh-fix sh-del" data-sh-del="${c.id}" aria-label="Delete the ${esc(dayLabel(c.day))} call-out">Delete</button>` : '<span></span>'}
        </div>`;
      }).join('')}${h.can_delete ? '<div class="sh-hint">Deleting a call-out takes it out of the history and the counts for good.</div>' : ''}</div>` : ''}</div></section>`;
  }

  /**
   * h: the /api/snow/history answer. st: { range, crew, open }.
   * opts: { ranges: [[key, label]], personAttrs(p, call) → attributes for the Fix button (to correct a mark), hint, csv }.
   */
  function render(h, st, opts = {}) {
    const ranges = opts.ranges || [['season', 'This winter'], ['30', 'Last 30 days'], ['7', 'Last 7 days']];
    if (!h) return `${controls({}, st, ranges)}<p class="sh-empty">Loading…</p>`;
    const crew = st.crew && st.crew !== 'all' ? st.crew : null;
    const people = crew ? h.people.filter((p) => p.crew === crew) : h.people;
    const calls = crew ? h.calls.filter((c) => c.crew === crew) : h.calls;
    const sum = (k) => people.reduce((n, p) => n + (p[k] || 0), 0);
    return `<div class="sh">${controls(h, st, ranges)}
      <div class="sh-sum"><div><b>${calls.length}</b><span>call-out${calls.length === 1 ? '' : 's'}</span></div><div class="ok"><b>${sum('came_in')}</b><span>came in</span></div>
        <div class="${sum('no_show') ? 'bad' : ''}"><b>${sum('no_show')}</b><span>didn't show</span></div><div class="${sum('missed') ? 'bad' : ''}"><b>${sum('missed')}</b><span>didn't answer</span></div><div class="${sum('said_no') ? 'warn' : ''}"><b>${sum('said_no')}</b><span>said no</span></div></div>
      ${noShows(people, st, opts)}${saidNo(people, st, opts)}${leaderboard(people, st, opts)}${people.length ? everyone(people, st, opts) : ''}${callouts(calls, st, h)}
      ${opts.csv ? `<a class="sh-csv" href="${esc(opts.csv)}" download>⬇ Download for Excel</a>` : ''}</div>`;
  }

  window.SNOW_HISTORY = { render };
})();
