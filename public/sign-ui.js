/* Sign-offs: PDFs (policies, forms) that staff read and sign from a link in their email. The office uploads the
   PDFs, picks who gets them (usually everyone on the employee list), sends, and watches who has signed. Each signed
   copy prints with a signature page (name, time, IP, device). Uses app.js (window.APP). Server: src/signoffs.js. */
(function () {
  const A = window.APP;
  if (!A) return;
  const { api, esc, toast, prettyPhone } = A;
  let root = null;
  let view = { name: 'list', id: null }; // list | doc | people
  let list = null; // { docs, contacts, email_ready, text_ready }
  let doc = null;
  let timer = null;
  const ui = { filter: 'all', pick: null, search: '', group: '', adding: false, editing: null, archived: false, importing: false, justLinks: false };

  const STATUS = {
    not_sent: ['Not sent', 'grey'], sending: ['Sending…', 'blue'], failed: ['Not sent', 'red'], sent: ['Sent', 'blue'],
    opened: ['Opened', 'amber'], signed: ['Signed', 'green'], cancelled: ['Cancelled', 'grey'],
  };
  const fromSql = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z') : null);
  const when = (s) => {
    const d = fromSql(s);
    if (!d) return '';
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString('en-CA', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const nice = (n) => String(n || '').replace(/\.pdf$/i, '');
  const plural = (n, w) => `${n} ${w === 'person' ? (n === 1 ? 'person' : 'people') : `${w}${n === 1 ? '' : 's'}`}`;

  async function mount(el) {
    root = el;
    await show(view.name, view.id);
    clearInterval(timer);
    // While emails are going out, or people are signing, keep the screen fresh.
    timer = setInterval(() => {
      if (A.state.tab !== 'sign' || document.hidden) return;
      if (view.name === 'doc' && !ui.adding) refreshDoc().catch(() => {});
    }, 6000);
  }
  async function show(name, id = null) {
    view = { name, id };
    if (name === 'doc') { doc = await api(`/sign/${id}`); if (!list) list = await api('/sign'); }
    else list = await api('/sign' + (ui.archived ? '?archived=1' : ''));
    render();
  }
  async function refreshDoc() {
    const before = JSON.stringify(doc.people.map((p) => [p.status, p.signed_at]));
    doc = await api(`/sign/${doc.id}`);
    if (JSON.stringify(doc.people.map((p) => [p.status, p.signed_at])) !== before) render();
  }
  function render() {
    if (!root) return;
    root.innerHTML = `<div class="so">${view.name === 'doc' ? docView() : view.name === 'people' ? peopleView() : listView()}</div>`;
  }

  // ---------- the list of sign-offs ----------
  function emailNote() {
    if (list?.email_ready) return '';
    return `<div class="so-note"><b>Email isn't set up yet.</b> You can still make sign-offs: copy each person's link and send it yourself
      (or it's texted to anyone with a cell). To email links from here, add <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> to the app's Secrets.</div>`;
  }
  function listView() {
    const docs = list.docs;
    return `<div class="so-head"><div><h2>Sign-offs</h2><p class="muted">Policies and forms staff read and sign from a link in their email. You see who has signed, and when, and can print each signed copy.</p></div>
      <div class="so-acts"><button class="btn" data-go="people">Employee list (${list.contacts.length})</button><button class="btn primary" data-new>+ New sign-off</button></div></div>
      ${emailNote()}
      ${ui.adding ? newForm() : ''}
      ${docs.length ? `<div class="so-docs">${docs.map((d) => {
        const pct = d.people ? Math.round((d.signed / d.people) * 100) : 0;
        return `<button class="so-doc" data-open="${d.id}"><div class="so-doc-t">${esc(d.title)}</div>
          <div class="muted small">${plural(d.files, 'PDF')} · ${d.people ? `sent to ${plural(d.people, 'person')}` : 'not sent yet'}${d.last_signed ? ` · last signed ${esc(when(d.last_signed))}` : ''}</div>
          ${d.people ? `<div class="so-bar"><i style="width:${pct}%"></i></div><div class="so-count"><b>${d.signed}</b> of ${d.people} signed</div>` : ''}</button>`;
      }).join('')}</div>` : (ui.adding ? '' : `<div class="so-empty"><p><b>No sign-offs ${ui.archived ? 'put away' : 'yet'}.</b></p>${ui.archived ? '' : '<p class="muted">Press <b>New sign-off</b>, add the PDFs, then send them to everyone.</p>'}</div>`)}
      <p><button class="link small" data-archived>${ui.archived ? '← Back to current sign-offs' : 'Show put-away sign-offs'}</button></p>`;
  }
  function newForm() {
    return `<form class="so-card so-new" data-create>
      <label>Title <input name="title" required maxlength="120" placeholder="e.g. Company policies 2026"></label>
      <label>Note in the email (optional) <textarea name="message" rows="2" maxlength="2000" placeholder="e.g. Please read all three and sign by Friday."></textarea></label>
      <div class="so-row"><button class="btn primary">Make it, then add the PDFs</button><button type="button" class="link" data-cancel-new>Cancel</button></div></form>`;
  }

  // ---------- one sign-off ----------
  function docView() {
    const d = doc;
    const sent = d.people.length > 0; // once anyone has a link, the PDFs stay the same
    const live = d.people.filter((p) => p.status !== 'cancelled');
    const shown = d.people.filter((p) => ui.filter === 'all' ? p.status !== 'cancelled' : ui.filter === 'signed' ? p.status === 'signed' : ui.filter === 'cancelled' ? p.status === 'cancelled' : !['signed', 'cancelled'].includes(p.status));
    const waiting = live.filter((p) => p.status !== 'signed').length;
    const pct = live.length ? Math.round((d.counts.signed / live.length) * 100) : 0;
    return `<p><button class="link small" data-go="list">← All sign-offs</button></p>
    <div class="so-head"><div><h2>${esc(d.title)}</h2>${d.message ? `<p class="so-msg">${esc(d.message)}</p>` : ''}
      <p class="muted small">Made by ${esc(d.created_by || 'the office')} · ${esc(when(d.created_at))}${d.archived_at ? ' · put away' : ''}</p></div>
      <div class="so-acts"><button class="btn" data-edit-doc>Edit title</button><button class="btn" data-archive>${d.archived_at ? 'Bring back' : 'Put away'}</button></div></div>
    ${emailNote()}

    <section class="so-card"><h3><span class="so-n">1</span> The PDFs</h3>
      ${d.files.length ? `<ul class="so-files">${d.files.map((f) => `<li><span class="so-pdf">PDF</span><a href="/api/sign/${d.id}/files/${f.id}" target="_blank" rel="noopener">${esc(nice(f.name))}</a>
        <span class="muted small">${plural(f.pages || 0, 'page')} · ${Math.max(1, Math.round(f.size / 1024))} KB</span>
        ${sent ? '' : `<button class="link small danger" data-rmfile="${f.id}">Remove</button>`}</li>`).join('')}</ul>` : '<p class="muted">No PDFs yet.</p>'}
      ${sent ? '<p class="muted small">People have it already, so the PDFs stay as they are. To change them, make a new sign-off.</p>'
        : `<label class="btn so-upload">+ Add PDFs<input type="file" accept="application/pdf,.pdf" multiple data-upload hidden></label>
           <span class="muted small">They'll sign all of them at once. Up to 15 MB each.</span>`}
    </section>

    <section class="so-card"><h3><span class="so-n">2</span> Who gets it</h3>
      ${d.files.length ? pickBox() : '<p class="muted">Add the PDFs first.</p>'}
    </section>

    ${d.people.length ? `<section class="so-card"><h3><span class="so-n">3</span> Who has signed</h3>
      <div class="so-sum"><div class="so-big"><b>${d.counts.signed}</b> of ${live.length} signed</div><div class="so-bar"><i style="width:${pct}%"></i></div></div>
      <div class="so-row so-tools">
        ${['all', 'waiting', 'signed', 'cancelled'].map((k) => `<button class="so-chip ${ui.filter === k ? 'on' : ''}" data-filter="${k}">${{ all: 'Everyone', waiting: `Not signed (${waiting})`, signed: `Signed (${d.counts.signed})`, cancelled: 'Cancelled' }[k]}</button>`).join('')}
        <span class="so-sp"></span>
        ${waiting && (list?.email_ready || list?.text_ready) ? `<button class="btn" data-remind>Remind the ${waiting} who haven't signed</button>` : ''}
        ${d.counts.signed ? `<a class="btn" href="/api/sign/${d.id}/signatures.pdf" target="_blank" rel="noopener">Print all signatures</a>` : ''}
        <a class="btn" href="/api/sign/${d.id}/csv">Download list (CSV)</a>
      </div>
      <table class="so-table"><thead><tr><th>Name</th><th>Status</th><th>Sent</th><th>Opened</th><th>Signed</th><th></th></tr></thead><tbody>
      ${shown.map(personRow).join('') || `<tr><td colspan="6" class="muted">Nobody here.</td></tr>`}</tbody></table>
    </section>` : ''}`;
  }
  function personRow(p) {
    const [label, tone] = STATUS[p.status] || [p.status, 'grey'];
    const acts = [];
    if (p.status === 'signed') acts.push(`<a class="btn tiny" href="/api/sign/people/${p.id}/signed.pdf" target="_blank" rel="noopener">Print signed copy</a>`);
    if (!['signed', 'cancelled'].includes(p.status)) {
      acts.push(`<button class="btn tiny" data-copy="${esc(p.link)}">Copy link</button>`);
      if (p.status !== 'sending' && (p.email ? list?.email_ready : list?.text_ready || p.phone)) acts.push(`<button class="btn tiny" data-send="${p.id}">${p.sent_at ? 'Send again' : 'Send'}</button>`);
      if (!p.sent_at && p.status !== 'sending') acts.push(`<button class="btn tiny" data-marksent="${p.id}" title="You sent the link yourself">Mark sent</button>`);
      acts.push(`<button class="link small danger" data-cancel="${p.id}">Cancel</button>`);
    }
    return `<tr><td><b>${esc(p.name)}</b><div class="muted small">${esc(p.email || prettyPhone(p.phone))}</div>
        ${p.status === 'signed' && p.signed_name && p.signed_name !== p.name ? `<div class="muted small">signed as “${esc(p.signed_name)}”</div>` : ''}
        ${p.status === 'failed' && p.send_error ? `<div class="so-err small">${esc(p.send_error)}</div>` : ''}</td>
      <td><span class="so-pill ${tone}">${label}</span></td>
      <td class="small">${esc(when(p.sent_at))}${p.sent_via ? `<div class="muted">${esc(p.sent_via === 'link' ? 'by you' : p.sent_via)}</div>` : ''}</td>
      <td class="small">${esc(when(p.opened_at))}</td>
      <td class="small"><b>${esc(when(p.signed_at))}</b></td>
      <td class="so-pacts">${acts.join(' ')}</td></tr>`;
  }
  function pickBox() {
    const has = new Set(doc.people.filter((p) => p.status !== 'cancelled').map((p) => (p.email || p.phone || '').toLowerCase()));
    const contacts = list.contacts.filter((c) => c.active !== 0);
    const fresh = contacts.filter((c) => !has.has((c.email || c.phone || '').toLowerCase()));
    if (ui.pick === null) ui.pick = new Set(fresh.map((c) => c.id));
    const groups = [...new Set(contacts.map((c) => c.grp).filter(Boolean))].sort();
    const q = ui.search.trim().toLowerCase();
    const shown = contacts.filter((c) => (!ui.group || c.grp === ui.group) && (!q || `${c.name} ${c.email} ${c.grp}`.toLowerCase().includes(q)));
    const n = [...ui.pick].filter((id) => fresh.some((c) => c.id === id)).length;
    return `${contacts.length ? `<div class="so-row so-tools"><input class="so-search" type="search" placeholder="Find someone" value="${esc(ui.search)}" data-search>
        ${groups.length ? `<select data-group><option value="">Everyone</option>${groups.map((g) => `<option ${g === ui.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
        <button class="link small" data-pickall="1">Tick all</button><button class="link small" data-pickall="0">Untick all</button>
        <span class="so-sp"></span><button class="link small" data-go="people">Edit the employee list</button></div>
      <div class="so-pick">${shown.map((c) => {
        const got = has.has((c.email || c.phone || '').toLowerCase());
        return `<label class="${got ? 'got' : ''}"><input type="checkbox" data-pick="${c.id}" ${got ? 'disabled' : ui.pick.has(c.id) ? 'checked' : ''}>
          <span><b>${esc(c.name)}</b> <span class="muted small">${esc(c.email || prettyPhone(c.phone))}${c.grp ? ` · ${esc(c.grp)}` : ''}</span></span>${got ? '<span class="muted small">has it</span>' : ''}</label>`;
      }).join('') || '<p class="muted small">Nobody matches.</p>'}</div>`
      : `<p class="muted">The employee list is empty. <button class="link" data-go="people">Add or import your staff</button>, or add people one at a time below.</p>`}
      <details class="so-more"><summary>Add someone who isn't on the list</summary>
        <form class="so-inline" data-addone><input name="name" placeholder="Name" required><input name="email" type="email" placeholder="Email"><input name="phone" placeholder="Cell (optional)">
        <label class="check small"><input type="checkbox" name="save" checked> Also add to the employee list</label><button class="btn">Add</button></form></details>
      <div class="so-send">${!fresh.length && contacts.length ? '<p class="muted">Everyone on the employee list has this one.</p>' : `
        <button class="btn primary big" data-sendpicked ${n ? '' : 'disabled'}>${list.email_ready ? `Email it to ${plural(n, 'person')}` : `Make links for ${plural(n, 'person')}`}</button>
        ${list.email_ready ? `<label class="check small"><input type="checkbox" data-justlinks ${ui.justLinks ? 'checked' : ''}> Don't email them: just make their links</label>` : ''}`}
      </div>`;
  }

  // ---------- the employee list ----------
  function peopleView() {
    const cs = list.contacts;
    return `<p><button class="link small" data-go="list">← All sign-offs</button></p>
    <div class="so-head"><div><h2>Employee list</h2><p class="muted">Who sign-offs usually go to. Import it from a spreadsheet once, then add new hires as they start.</p></div>
      <div class="so-acts"><button class="btn" data-import>Import from a spreadsheet</button><button class="btn primary" data-editc="new">+ Add someone</button></div></div>
    ${ui.importing ? `<form class="so-card" data-doimport><h3>Import</h3>
      <p class="muted small">Choose a CSV file (in Excel: File → Save As → CSV), or copy the rows from the spreadsheet and paste them here. Columns it looks for: name (or first and last name), email, cell, and group (crew, department or position). Someone already on the list (same email) is updated, not added twice.</p>
      <input type="file" accept=".csv,.txt,text/csv,text/plain" data-importfile>
      <textarea name="text" rows="7" placeholder="Name, Email, Cell, Group&#10;Bob Smith, bob@example.com, 705-555-0101, Labourers&#10;Sue Lee, sue@example.com"></textarea>
      <div class="so-row"><button class="btn primary">Import</button><button type="button" class="link" data-import>Cancel</button></div></form>` : ''}
    ${ui.editing ? contactForm(ui.editing === 'new' ? {} : cs.find((c) => c.id === ui.editing) || {}) : ''}
    ${cs.length ? `<table class="so-table"><thead><tr><th>Name</th><th>Email</th><th>Cell</th><th>Group</th><th></th></tr></thead><tbody>
      ${cs.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.email)}</td><td>${esc(prettyPhone(c.phone))}</td><td>${esc(c.grp)}</td>
        <td class="so-pacts"><button class="btn tiny" data-editc="${c.id}">Edit</button> <button class="link small danger" data-rmc="${c.id}">Remove</button></td></tr>`).join('')}</tbody></table>
      <p class="muted small">${plural(cs.length, 'person')} · ${cs.filter((c) => c.email).length} with an email</p>`
      : (ui.importing || ui.editing ? '' : '<div class="so-empty"><p><b>Nobody on the list yet.</b></p><p class="muted">Press <b>Import from a spreadsheet</b> to load everyone at once.</p></div>')}`;
  }
  function contactForm(c) {
    return `<form class="so-card so-inline" data-savec="${c.id || ''}"><input name="name" placeholder="Name" value="${esc(c.name || '')}" required>
      <input name="email" type="email" placeholder="Email" value="${esc(c.email || '')}"><input name="phone" placeholder="Cell (optional)" value="${esc(c.phone ? prettyPhone(c.phone) : '')}">
      <input name="group" placeholder="Group, e.g. Labourers (optional)" value="${esc(c.grp || '')}"><button class="btn primary">Save</button><button type="button" class="link" data-editc="">Cancel</button></form>`;
  }

  // ---------- actions ----------
  const busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { await fn(); } catch (err) { toast(err.message); } finally { if (btn && document.contains(btn)) btn.disabled = false; }
  };
  async function upload(files) {
    for (const f of files) {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { toast(`${f.name} isn't a PDF`); continue; }
      toast(`Adding ${f.name}…`);
      const res = await fetch(`/api/sign/${doc.id}/files?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: f });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { toast(j.error || `${f.name} could not be added`); continue; }
      doc = j;
    }
    render();
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Link copied: paste it into an email or text'); }
    catch { window.prompt('Copy this link:', text); }
  }

  document.addEventListener('click', (e) => {
    if (!root || !root.contains(e.target)) return;
    const t = e.target.closest('button, a');
    if (!t) { const row = e.target.closest('[data-open]'); if (row) show('doc', row.dataset.open); return; }
    const d = t.dataset;
    if (d.go) { e.preventDefault(); ui.pick = null; ui.editing = null; ui.importing = false; return void busy(null, () => show(d.go)); }
    if (d.open) return void busy(null, () => { ui.pick = null; ui.filter = 'all'; return show('doc', d.open); });
    if ('new' in d) { ui.adding = true; render(); root.querySelector('[name=title]')?.focus(); return; }
    if ('cancelNew' in d) { ui.adding = false; return render(); }
    if ('archived' in d) { ui.archived = !ui.archived; return void busy(null, () => show('list')); }
    if (d.filter) { ui.filter = d.filter; return render(); }
    if (d.copy) return void copy(d.copy);
    if (d.pickall) { const on = d.pickall === '1'; root.querySelectorAll('[data-pick]:not(:disabled)').forEach((b) => { const id = Number(b.dataset.pick); if (on) ui.pick.add(id); else ui.pick.delete(id); }); return render(); }
    if ('editDoc' in d) {
      const title = prompt('Title', doc.title); if (title === null) return;
      const message = prompt('Note in the email (optional)', doc.message || ''); if (message === null) return;
      return void busy(t, async () => { doc = await api(`/sign/${doc.id}`, { method: 'POST', body: { title, message } }); render(); });
    }
    if ('archive' in d) return void busy(t, async () => { doc = await api(`/sign/${doc.id}/archive`, { method: 'POST', body: { archived: !doc.archived_at } }); toast(doc.archived_at ? 'Put away' : 'Brought back'); list = null; await show('list'); });
    if (d.rmfile) return void busy(t, async () => { doc = await api(`/sign/${doc.id}/files/${d.rmfile}/remove`, { method: 'POST', body: {} }); render(); });
    if ('sendpicked' in d) {
      const people = list.contacts.filter((c) => ui.pick.has(c.id)).map((c) => ({ name: c.name, email: c.email, phone: c.phone }));
      const send = list.email_ready && !ui.justLinks;
      if (!confirm(`${send ? 'Email' : 'Make links for'} ${plural(people.length, 'person')}: “${doc.title}”${send ? '' : '\n\nNothing is emailed: copy each link from the list and send it yourself.'}?`)) return;
      return void busy(t, async () => { doc = await api(`/sign/${doc.id}/people`, { method: 'POST', body: { people, send } }); ui.pick = null; list = await api('/sign'); toast(send ? 'Sending now: watch them change to Sent' : 'Links made'); render(); });
    }
    if (d.send) return void busy(t, async () => { const out = await api(`/sign/people/${d.send}/send`, { method: 'POST', body: {} }); doc = out.doc; toast(out.ok ? `Sent by ${out.via.join(' and ')}` : out.error); render(); });
    if (d.marksent) return void busy(t, async () => { doc = await api(`/sign/people/${d.marksent}/mark-sent`, { method: 'POST', body: {} }); render(); });
    if (d.cancel) {
      if (!confirm('Cancel this person\'s link? It stops working.')) return;
      return void busy(t, async () => { doc = await api(`/sign/people/${d.cancel}/cancel`, { method: 'POST', body: {} }); render(); });
    }
    if ('remind' in d) {
      const n = doc.people.filter((p) => !['signed', 'cancelled'].includes(p.status)).length;
      if (!confirm(`Send the link again to the ${plural(n, 'person')} who haven't signed?`)) return;
      return void busy(t, async () => { const out = await api(`/sign/${doc.id}/remind`, { method: 'POST', body: {} }); doc = out.doc; toast(`Reminding ${plural(out.count, 'person')}`); render(); });
    }
    if ('import' in d) { ui.importing = !ui.importing; ui.editing = null; return render(); }
    if ('editc' in d) { ui.editing = d.editc === 'new' ? 'new' : d.editc ? Number(d.editc) : null; ui.importing = false; render(); root.querySelector('[data-savec] [name=name]')?.focus(); return; }
    if (d.rmc) {
      const c = list.contacts.find((x) => x.id === Number(d.rmc));
      if (!confirm(`Take ${c?.name || 'them'} off the employee list? (Sign-offs they already have stay.)`)) return;
      return void busy(t, async () => { list.contacts = await api(`/sign-contacts/${d.rmc}/remove`, { method: 'POST', body: {} }); render(); });
    }
  });
  document.addEventListener('change', (e) => {
    if (!root || !root.contains(e.target)) return;
    const el = e.target;
    if (el.matches('[data-upload]')) { const files = [...el.files]; el.value = ''; return void busy(null, () => upload(files)); }
    if (el.matches('[data-pick]')) { const id = Number(el.dataset.pick); if (el.checked) ui.pick.add(id); else ui.pick.delete(id); return render(); }
    if (el.matches('[data-group]')) { ui.group = el.value; return render(); }
    if (el.matches('[data-justlinks]')) { ui.justLinks = el.checked; return render(); }
    if (el.matches('[data-importfile]')) {
      const f = el.files[0]; if (!f) return;
      f.text().then((txt) => { root.querySelector('[data-doimport] [name=text]').value = txt; toast(`${f.name} loaded: press Import`); });
    }
  });
  document.addEventListener('input', (e) => {
    if (!root || !root.contains(e.target) || !e.target.matches('[data-search]')) return;
    ui.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const s = root.querySelector('[data-search]'); s.focus(); s.setSelectionRange(pos, pos);
  });
  document.addEventListener('submit', (e) => {
    if (!root || !root.contains(e.target)) return;
    e.preventDefault();
    const f = e.target; const v = Object.fromEntries(new FormData(f));
    const btn = f.querySelector('button:not([type=button])');
    if ('create' in f.dataset) return void busy(btn, async () => { const d = await api('/sign', { method: 'POST', body: v }); ui.adding = false; ui.pick = null; await show('doc', d.id); });
    if ('doimport' in f.dataset) return void busy(btn, async () => {
      const out = await api('/sign-contacts/import', { method: 'POST', body: { text: v.text } });
      list.contacts = out.contacts; ui.importing = false; render();
      toast(`Added ${out.added}, updated ${out.updated}${out.skipped.length ? `, skipped ${out.skipped.length}` : ''}`);
      if (out.skipped.length) alert(`Skipped (fix these and import again, or add them by hand):\n\n${out.skipped.slice(0, 30).join('\n')}`);
    });
    if ('savec' in f.dataset) return void busy(btn, async () => {
      list.contacts = await api('/sign-contacts', { method: 'POST', body: { ...v, id: f.dataset.savec || undefined } }); ui.editing = null; render();
    });
    if ('addone' in f.dataset) return void busy(btn, async () => {
      const person = { name: v.name, email: v.email, phone: v.phone };
      if (v.save) list.contacts = await api('/sign-contacts', { method: 'POST', body: person });
      const send = list.email_ready && !ui.justLinks;
      doc = await api(`/sign/${doc.id}/people`, { method: 'POST', body: { people: [person], send } });
      toast(send ? `Sending to ${v.name}` : `Link made for ${v.name}`); render();
    });
  });

  window.SIGN_UI = { mount };
})();
