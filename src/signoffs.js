/**
 * Sign-offs: PDFs (e.g. company policies) that people read and sign.
 *
 * The office makes a sign-off (a title, an optional message, one or more PDFs), then adds people (name + email,
 * and/or cell). Each person gets their own link by email (Resend) or text. The link opens a page where they open
 * each PDF, tick "I have read it", type their name and sign with a finger or mouse. One signature covers every PDF
 * in the sign-off. The office sees when each was sent, opened and signed, and can print a signed copy: the PDFs,
 * each page stamped "Signed by …", plus a signature page with the record (time, email, IP, device, file fingerprints).
 */
const crypto = require('node:crypto');
const config = require('./config');
const sms = require('./sms');

class SignError extends Error { constructor(m) { super(m); this.status = 400; } }
const MAX_PDF = 15 * 1024 * 1024;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const toBuf = (v) => (v == null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v));
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Send one email through Resend. Returns { ok, error }. */
async function sendEmailResend({ to, subject, text, html, replyTo }, { key = config.email.resendKey, from = config.email.from, fetchImpl = fetch, pause = 1100 } = {}) {
  if (!key || !from) return { ok: false, error: 'Email is not set up (RESEND_API_KEY and EMAIL_FROM)' };
  // Resend allows a few emails a second: if it says "too many", wait and try again (up to 3 times).
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
      });
      if (res.ok) return { ok: true };
      if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, pause * (attempt + 1))); continue; }
      const j = await res.json().catch(() => ({}));
      return { ok: false, error: j.message || `Email failed (${res.status})` };
    } catch (err) { return { ok: false, error: `Email failed: ${err.message}` }; }
  }
}

function createSignoffs(db, { sendEmail = sendEmailResend, sendText = sms.sendSms, publicUrl = config.publicUrl, now = () => new Date(),
  emailReady = () => Boolean(config.email.resendKey && config.email.from), textReady = () => config.smsEnabled, background = true, gapMs = 550 } = {}) {
  const sqlNow = () => now().toISOString().replace('T', ' ').slice(0, 19);
  const link = (token) => `${publicUrl}/sign/${token}`;

  // Sending to everyone at once: one email at a time, about two a second (Resend's limit), in the background,
  // so the office screen comes straight back and shows "Sending…" until each one is out.
  const queued = new Set(); let queue = Promise.resolve();
  function sendAll(ids, from) {
    ids.forEach((id) => queued.add(Number(id)));
    const job = queue.then(async () => {
      for (const id of ids) {
        try { await sendLink(id, from); } catch (err) { console.error(`Sign-off link ${id} not sent:`, err.message); }
        queued.delete(Number(id));
        if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  // ---------- the office ----------
  async function create({ title, message }, user = {}) {
    title = str(title, 120);
    if (!title) throw new SignError('Give it a title, e.g. "Company policies 2026"');
    const r = await db.run('INSERT INTO sign_docs (title, message, created_by, created_by_email) VALUES (?, ?, ?, ?)',
      title, str(message, 2000), str(user.name || user.email, 80), str(user.email, 200));
    return get(r.lastInsertRowid);
  }
  async function update(id, { title, message }) {
    const d = await docRow(id);
    if (await db.get('SELECT id FROM sign_requests WHERE doc_id = ? AND signed_at IS NOT NULL', d.id) && title !== undefined && str(title, 120) !== d.title) {
      throw new SignError('Someone has already signed it, so the title stays the same. Make a new sign-off instead.');
    }
    await db.run('UPDATE sign_docs SET title = ?, message = ? WHERE id = ?', str(title ?? d.title, 120) || d.title, str(message ?? d.message, 2000), d.id);
    return get(d.id);
  }
  async function docRow(id) {
    const d = await db.get('SELECT * FROM sign_docs WHERE id = ?', Number(id));
    if (!d) throw new SignError('That sign-off was not found');
    return d;
  }
  async function addFile(docId, name, data) {
    const d = await docRow(docId);
    data = toBuf(data);
    if (!data || !data.length) throw new SignError('The file was empty');
    if (data.length > MAX_PDF) throw new SignError('That PDF is too big (15 MB at most)');
    if (data.subarray(0, 1024).indexOf('%PDF-') < 0) throw new SignError('Only PDF files can be sent for signing');
    if (await db.get('SELECT id FROM sign_requests WHERE doc_id = ?', d.id)) {
      throw new SignError('People have it already, so its PDFs stay the same (everyone signs the same thing). Make a new sign-off to change them.');
    }
    let pages = 0;
    try { const { PDFDocument } = require('pdf-lib'); pages = (await PDFDocument.load(data, { ignoreEncryption: true })).getPageCount(); }
    catch { throw new SignError('That PDF could not be read. Try saving it again as a PDF.'); }
    const clean = str(name, 140).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Document.pdf';
    const sha = crypto.createHash('sha256').update(data).digest('hex');
    await db.run('INSERT INTO sign_files (doc_id, name, size, pages, sha256, data) VALUES (?, ?, ?, ?, ?, ?)',
      d.id, /\.pdf$/i.test(clean) ? clean : `${clean}.pdf`, data.length, pages, sha, data);
    return get(d.id);
  }
  async function removeFile(docId, fileId) {
    const d = await docRow(docId);
    if (await db.get('SELECT id FROM sign_requests WHERE doc_id = ?', d.id)) throw new SignError('People have it already, so its PDFs stay the same');
    await db.run('DELETE FROM sign_files WHERE id = ? AND doc_id = ?', Number(fileId), d.id);
    return get(d.id);
  }
  const fileList = (docId) => db.all('SELECT id, name, size, pages, sha256 FROM sign_files WHERE doc_id = ? ORDER BY id', docId);
  function personOut(r) {
    const { signature, token, ...p } = r;
    const status = r.cancelled_at ? 'cancelled' : r.signed_at ? 'signed' : r.opened_at ? 'opened' : r.sent_at ? 'sent' : queued.has(Number(r.id)) ? 'sending' : r.send_error ? 'failed' : 'not_sent';
    return { ...p, viewed: parseJson(r.viewed, {}), status, has_signature: Boolean(signature), link: link(token) };
  }
  async function get(id) {
    const d = await docRow(id);
    const files = await fileList(d.id);
    const people = (await db.all('SELECT * FROM sign_requests WHERE doc_id = ? ORDER BY id', d.id)).map(personOut);
    const counts = { people: people.filter((p) => p.status !== 'cancelled').length, signed: people.filter((p) => p.status === 'signed').length };
    return { ...d, files, people, counts };
  }
  async function list({ archived = false } = {}) {
    const docs = await db.all(`SELECT * FROM sign_docs WHERE archived_at IS ${archived ? 'NOT ' : ''}NULL ORDER BY id DESC`);
    const out = [];
    for (const d of docs) {
      const c = await db.get(`SELECT COUNT(*) AS people, SUM(CASE WHEN signed_at IS NOT NULL THEN 1 ELSE 0 END) AS signed,
        MAX(signed_at) AS last_signed FROM sign_requests WHERE doc_id = ? AND cancelled_at IS NULL`, d.id);
      const f = await db.get('SELECT COUNT(*) AS n FROM sign_files WHERE doc_id = ?', d.id);
      out.push({ ...d, files: f.n, people: c.people || 0, signed: Number(c.signed || 0), last_signed: c.last_signed });
    }
    return out;
  }
  async function archive(id, on = true) { const d = await docRow(id); await db.run('UPDATE sign_docs SET archived_at = ? WHERE id = ?', on ? sqlNow() : null, d.id); return get(d.id); }

  /** Add people (and send them their link). people: [{ name, email, phone }]. */
  async function addPeople(docId, people, { send = true, from = {} } = {}) {
    const d = await docRow(docId);
    if (!(await fileList(d.id)).length) throw new SignError('Add the PDF first');
    const rows = [];
    for (const p of people || []) {
      const name = str(p.name, 80);
      const email = str(p.email, 200).toLowerCase();
      const phone = p.phone ? sms.normalizePhone(p.phone) : '';
      if (!name && !email && !phone) continue;
      if (!name) throw new SignError(`Add a name for ${email || p.phone}`);
      if (email && !EMAIL_RE.test(email)) throw new SignError(`Check the email for ${name}`);
      if (p.phone && !phone) throw new SignError(`Check the cell number for ${name}`);
      if (!email && !phone) throw new SignError(`Add an email (or a cell) for ${name}`);
      // Already has it (e.g. "everyone" again after adding a new hire): skip them.
      if (email && await db.get('SELECT id FROM sign_requests WHERE doc_id = ? AND email = ? AND cancelled_at IS NULL', d.id, email)) continue;
      if (!email && await db.get("SELECT id FROM sign_requests WHERE doc_id = ? AND phone = ? AND email = '' AND cancelled_at IS NULL", d.id, phone)) continue;
      if (rows.some((x) => (email && x.email === email) || (!email && x.phone === phone))) continue;
      rows.push({ name, email, phone });
    }
    if (!rows.length) throw new SignError('Everyone picked already has this sign-off');
    const ids = [];
    for (const r of rows) {
      const token = crypto.randomBytes(18).toString('base64url');
      const ins = await db.run('INSERT INTO sign_requests (doc_id, name, email, phone, token) VALUES (?, ?, ?, ?, ?)', d.id, r.name, r.email, r.phone, token);
      ids.push(ins.lastInsertRowid);
    }
    if (send) { const job = sendAll(ids, from); if (!background) await job; }
    return get(d.id);
  }
  async function requestRow(id) {
    const r = await db.get('SELECT * FROM sign_requests WHERE id = ?', Number(id));
    if (!r) throw new SignError('That person was not found');
    return r;
  }
  /** Email (and/or text) someone their link. Again later = a reminder. */
  async function sendLink(requestId, from = {}) {
    const r = await requestRow(requestId);
    if (r.signed_at) throw new SignError(`${r.name} has already signed`);
    if (r.cancelled_at) throw new SignError(`${r.name}'s link was cancelled`);
    const d = await docRow(r.doc_id);
    const files = await fileList(d.id);
    const url = link(r.token);
    const first = r.name.split(/\s+/)[0];
    const what = files.length === 1 ? files[0].name.replace(/\.pdf$/i, '') : `${files.length} documents`;
    const via = []; const errs = [];
    if (r.email && emailReady()) {
      const subject = `${r.sent_at ? 'Reminder: ' : ''}Please read and sign: ${d.title}`;
      const text = [`Hi ${first},`, '', `${config.companyName} has sent you ${what} to read and sign: ${d.title}.`, ...(d.message ? ['', d.message] : []), '',
        `Open this link to read and sign: ${url}`, '', 'It takes a couple of minutes on your phone or computer.', '', config.company.legalName].join('\n');
      const html = emailHtml({ first, title: d.title, message: d.message, url, files, reminder: Boolean(r.sent_at) });
      const out = await sendEmail({ to: r.email, subject, text, html, replyTo: config.email.replyTo || from.email || '' });
      if (out.ok) via.push('email'); else errs.push(out.error);
    } else if (r.email) errs.push('Email is not set up yet: copy the link and send it yourself');
    if (r.phone && textReady()) {
      try { await sendText(r.phone, `${config.companyName}: please read and sign "${d.title}": ${url}`); via.push('text'); } catch (err) { errs.push(`Text failed: ${err.message}`); }
    }
    if (via.length) await db.run('UPDATE sign_requests SET sent_at = ?, sent_via = ?, send_error = ? WHERE id = ?', sqlNow(), via.join(' + '), errs.join('; '), r.id);
    else await db.run('UPDATE sign_requests SET send_error = ? WHERE id = ?', errs.join('; ') || 'Not sent', r.id);
    return { ok: via.length > 0, via, error: errs.join('; '), link: url };
  }
  /** Send the link again to everyone who has it but hasn't signed. */
  async function remind(docId, from = {}) {
    const d = await docRow(docId);
    const ids = (await db.all('SELECT id FROM sign_requests WHERE doc_id = ? AND signed_at IS NULL AND cancelled_at IS NULL ORDER BY id', d.id)).map((r) => r.id);
    if (!ids.length) throw new SignError('Everyone has signed');
    const job = sendAll(ids, from); if (!background) await job;
    return { count: ids.length, doc: await get(d.id) };
  }
  /** One of the PDFs, for the office to look at. */
  async function fileData(docId, fileId) {
    const f = await db.get('SELECT * FROM sign_files WHERE id = ? AND doc_id = ?', Number(fileId), Number(docId));
    if (!f) throw new SignError('That PDF was not found');
    return { ...f, data: toBuf(f.data) };
  }
  /** "I sent it myself" (copied the link into an email or text). */
  async function markSent(requestId) {
    const r = await requestRow(requestId);
    if (!r.sent_at) await db.run("UPDATE sign_requests SET sent_at = ?, sent_via = 'link', send_error = '' WHERE id = ?", sqlNow(), r.id);
    return get(r.doc_id);
  }
  async function cancel(requestId) {
    const r = await requestRow(requestId);
    if (r.signed_at) throw new SignError(`${r.name} has already signed: it can't be cancelled`);
    await db.run('UPDATE sign_requests SET cancelled_at = ? WHERE id = ?', sqlNow(), r.id);
    return get(r.doc_id);
  }

  // ---------- the person signing (their link) ----------
  async function forToken(token) {
    const r = token ? await db.get('SELECT * FROM sign_requests WHERE token = ?', String(token)) : null;
    if (!r) return null;
    const d = await db.get('SELECT * FROM sign_docs WHERE id = ?', r.doc_id);
    return { request: r, doc: d, files: await fileList(d.id), viewed: parseJson(r.viewed, {}) };
  }
  async function opened(token) {
    const x = await forToken(token);
    if (x && !x.request.opened_at && !x.request.cancelled_at) await db.run('UPDATE sign_requests SET opened_at = ? WHERE id = ?', sqlNow(), x.request.id);
    return x;
  }
  /** One of the PDFs, for the person (records when they first opened it). */
  async function fileForToken(token, fileId) {
    const x = await forToken(token);
    if (!x || x.request.cancelled_at) return null;
    const f = await db.get('SELECT * FROM sign_files WHERE id = ? AND doc_id = ?', Number(fileId), x.doc.id);
    if (!f) return null;
    if (!x.viewed[f.id] && !x.request.signed_at) {
      x.viewed[f.id] = sqlNow();
      await db.run('UPDATE sign_requests SET viewed = ?, opened_at = COALESCE(opened_at, ?) WHERE id = ?', JSON.stringify(x.viewed), sqlNow(), x.request.id);
    }
    return { ...f, data: toBuf(f.data) };
  }
  /** Sign: their typed name, the drawn signature (a PNG data URL) and a tick for each PDF. */
  async function sign(token, { name, signature, read = [] }, { ip = '', userAgent = '' } = {}) {
    const x = await forToken(token);
    if (!x) throw new SignError('This link is not valid');
    if (x.request.cancelled_at) throw new SignError('This link was cancelled. Ask the office for a new one.');
    if (x.request.signed_at) throw new SignError('Already signed. Thank you!');
    name = str(name, 80);
    if (name.length < 2) throw new SignError('Type your full name');
    const ticked = new Set((Array.isArray(read) ? read : [read]).map(Number));
    const missing = x.files.filter((f) => !ticked.has(f.id));
    if (missing.length) throw new SignError(`Tick that you have read ${missing.map((f) => f.name.replace(/\.pdf$/i, '')).join(', ')}`);
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(signature || ''));
    const png = m ? Buffer.from(m[1], 'base64') : null;
    if (!png || png.length < 200 || png.length > 600 * 1024 || png.subarray(1, 4).toString() !== 'PNG') throw new SignError('Sign in the box with your finger or mouse');
    const at = sqlNow();
    const viewed = { ...x.viewed };
    for (const f of x.files) if (!viewed[f.id]) viewed[f.id] = ''; // ticked as read without opening it here
    const res = await db.run(`UPDATE sign_requests SET signed_at = ?, signed_name = ?, signature = ?, ip = ?, user_agent = ?, viewed = ?, opened_at = COALESCE(opened_at, ?)
      WHERE id = ? AND signed_at IS NULL`, at, name, png, str(ip, 60), str(userAgent, 300), JSON.stringify(viewed), at, x.request.id);
    if (!res.changes) throw new SignError('Already signed. Thank you!');
    // Let whoever sent it know.
    if (x.doc.created_by_email && emailReady()) {
      sendEmail({ to: x.doc.created_by_email, subject: `Signed: ${x.request.name} signed ${x.doc.title}`,
        text: `${x.request.name} signed "${x.doc.title}" (${name}) on ${localTime(at)}.\n\nSee everyone's progress and print the signed copy under Sign-offs in the dispatch app: ${publicUrl}/`,
      }).catch(() => {});
    }
    return { signed_at: at };
  }

  // ---------- the signed copy (to print) ----------
  async function signedPdf(requestId) {
    const r = await requestRow(requestId);
    if (!r.signed_at) throw new SignError(`${r.name} hasn't signed yet`);
    const d = await docRow(r.doc_id);
    const files = await db.all('SELECT * FROM sign_files WHERE doc_id = ? ORDER BY id', d.id);
    return buildSignedPdf({ doc: d, request: r, files });
  }
  /** Everyone's signature pages for one sign-off, in one PDF (the record for the office binder). */
  async function summaryPdf(docId) {
    const d = await docRow(docId);
    const files = await db.all('SELECT id, name, pages, sha256 FROM sign_files WHERE doc_id = ? ORDER BY id', d.id);
    const people = await db.all('SELECT * FROM sign_requests WHERE doc_id = ? AND signed_at IS NOT NULL ORDER BY signed_at', d.id);
    if (!people.length) throw new SignError('Nobody has signed yet');
    const { PDFDocument } = require('pdf-lib');
    const out = await PDFDocument.create();
    for (const r of people) await certificatePage(out, { doc: d, request: r, files });
    out.setTitle(`${d.title} - signatures`);
    return Buffer.from(await out.save());
  }
  async function csv(docId) {
    const d = await get(docId);
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [['Name', 'Email', 'Cell', 'Status', 'Sent', 'Sent by', 'Opened', 'Signed (Eastern time)', 'Signed name', 'IP address'].join(',')];
    for (const p of d.people) {
      lines.push([p.name, p.email, p.phone, p.status, localTime(p.sent_at), p.sent_via, localTime(p.opened_at), localTime(p.signed_at), p.signed_name, p.ip].map(cell).join(','));
    }
    return lines.join('\n') + '\n';
  }

  // ---------- the employee list (who sign-offs usually go to) ----------
  const listContacts = () => db.all('SELECT * FROM sign_contacts ORDER BY active DESC, name');
  function cleanContact(c) {
    const name = str(c.name, 80);
    const email = str(c.email, 200).toLowerCase();
    const phone = c.phone ? sms.normalizePhone(c.phone) : '';
    if (!name) throw new SignError(`Add a name${email ? ` for ${email}` : ''}`);
    if (email && !EMAIL_RE.test(email)) throw new SignError(`Check the email for ${name}`);
    if (c.phone && !phone) throw new SignError(`Check the cell number for ${name}`);
    if (!email && !phone) throw new SignError(`Add an email (or a cell) for ${name}`);
    return { name, email, phone, grp: str(c.group ?? c.grp, 60) };
  }
  async function saveContact(c) {
    const x = cleanContact(c);
    const id = Number(c.id) || null;
    if (x.email) {
      const dup = await db.get('SELECT id FROM sign_contacts WHERE email = ? AND id <> ?', x.email, id || 0);
      if (dup) throw new SignError(`${x.email} is already on the list`);
    }
    if (id) await db.run('UPDATE sign_contacts SET name = ?, email = ?, phone = ?, grp = ?, active = ? WHERE id = ?', x.name, x.email, x.phone, x.grp, c.active === false ? 0 : 1, id);
    else await db.run('INSERT INTO sign_contacts (name, email, phone, grp) VALUES (?, ?, ?, ?)', x.name, x.email, x.phone, x.grp);
    return listContacts();
  }
  async function removeContact(id) { await db.run('DELETE FROM sign_contacts WHERE id = ?', Number(id)); return listContacts(); }
  /**
   * Import from a spreadsheet (CSV) or pasted lines. Finds the name, email, cell and group columns by their
   * headings, or, with no headings, by what's in them (an @ is an email, 10 digits a cell, the rest the name).
   * Someone already on the list (same email) is updated. Returns { added, updated, skipped: [why] }.
   */
  async function importContacts(text) {
    const rows = parseRows(String(text || ''));
    if (!rows.length) throw new SignError('Nothing to import: paste names and emails, or choose a CSV file');
    const head = rows[0].map((h) => h.toLowerCase());
    const col = (re) => head.findIndex((h) => re.test(h));
    const hasHead = head.some((h) => /e-?mail|name|cell|phone|mobile/.test(h)) && !head.some((h) => h.includes('@'));
    const idx = hasHead ? { name: col(/^(full )?name|employee/), first: col(/^first/), last: col(/^last|surname/), email: col(/e-?mail/),
      phone: col(/cell|phone|mobile/), group: col(/group|crew|dept|department|position|role|title/) } : null;
    let added = 0; let updated = 0; const skipped = [];
    for (const r of hasHead ? rows.slice(1) : rows) {
      let c;
      if (idx) {
        const g = (i) => (i >= 0 ? r[i] || '' : '');
        c = { name: g(idx.name) || [g(idx.first), g(idx.last)].filter(Boolean).join(' '), email: g(idx.email), phone: g(idx.phone), group: g(idx.group) };
      } else {
        // "Bob Smith <bob@x.ca>" (copied from Outlook or Gmail) is a name and an email
        const cells = r.flatMap((x) => { const m = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(x); return m ? [m[1], m[2]] : [x]; }).map((x) => x.trim()).filter(Boolean);
        const email = cells.find((x) => /@/.test(x)) || '';
        const phone = cells.find((x) => x !== email && /^[+()\d\s.-]{10,}$/.test(x) && x.replace(/\D/g, '').length >= 10) || '';
        const rest = cells.filter((x) => x !== email && x !== phone);
        c = { name: rest[0] || '', email, phone, group: rest[1] || '' };
        if (!c.name && email) c.name = email.split('@')[0].replace(/[._]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
      }
      if (!c.name && !c.email && !c.phone) continue;
      try {
        const x = cleanContact(c);
        const have = x.email ? await db.get('SELECT id FROM sign_contacts WHERE email = ?', x.email)
          : await db.get('SELECT id FROM sign_contacts WHERE phone = ? AND phone <> \'\'', x.phone);
        if (have) { await db.run('UPDATE sign_contacts SET name = ?, phone = COALESCE(NULLIF(?, \'\'), phone), grp = COALESCE(NULLIF(?, \'\'), grp), active = 1 WHERE id = ?', x.name, x.phone, x.grp, have.id); updated++; }
        else { await db.run('INSERT INTO sign_contacts (name, email, phone, grp) VALUES (?, ?, ?, ?)', x.name, x.email, x.phone, x.grp); added++; }
      } catch (err) { skipped.push(`${r.join(', ').slice(0, 80)}: ${err.message}`); }
    }
    return { added, updated, skipped, contacts: await listContacts() };
  }

  return { listContacts, saveContact, removeContact, importContacts, create, update, get, list, archive, addFile, removeFile, addPeople, sendLink, markSent, cancel,
    forToken, opened, fileForToken, sign, signedPdf, summaryPdf, csv, link, remind, fileData, emailReady, textReady, sending: () => queued.size, drain: () => queue };
}

/** CSV (quoted cells allowed), tab-separated (pasted from Excel) or plain lines. */
function parseRows(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  const sep = lines.some((l) => l.includes('\t')) ? '\t' : lines.some((l) => l.includes(',')) ? ',' : lines.some((l) => l.includes(';')) ? ';' : null;
  return lines.map((line) => {
    if (!sep) { const m = /^(.*?)[\s<]*([^\s<>]+@[^\s<>]+?)>?\s*$/.exec(line); return m ? [m[1].trim(), m[2]] : [line.trim()]; }
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}

/** "2026-12-15 19:41:00" (UTC) → "Tue, Dec 15, 2026, 2:41 p.m. EST". */
function localTime(sql) {
  if (!sql) return '';
  const d = new Date(String(sql).replace(' ', 'T') + 'Z');
  return d.toLocaleString('en-CA', { timeZone: config.timeZone || 'America/Toronto', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

function emailHtml({ first, title, message, url, files, reminder }) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<!doctype html><html><body style="margin:0;background:#f2f2f0;font-family:Arial,Helvetica,sans-serif;color:#111">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f0;padding:24px 12px"><tr><td align="center">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;overflow:hidden">
    <tr><td style="background:#111;padding:18px 24px;border-bottom:4px solid #FFD101;color:#fff;font-weight:bold;font-size:18px;letter-spacing:2px">ADAMS BROS</td></tr>
    <tr><td style="padding:24px">
      <p style="margin:0 0 12px;font-size:16px">Hi ${esc(first)},</p>
      <p style="margin:0 0 12px;font-size:16px">${reminder ? 'A reminder: ' : ''}please read and sign <b>${esc(title)}</b>.</p>
      ${message ? `<p style="margin:0 0 12px;font-size:15px;white-space:pre-wrap;background:#f6f6f3;padding:12px;border-radius:8px">${esc(message)}</p>` : ''}
      <ul style="margin:0 0 18px;padding-left:20px;font-size:15px">${files.map((f) => `<li>${esc(f.name.replace(/\.pdf$/i, ''))}</li>`).join('')}</ul>
      <p style="margin:0 0 20px"><a href="${esc(url)}" style="display:inline-block;background:#FFD101;color:#111;text-decoration:none;font-weight:bold;font-size:17px;padding:14px 26px;border-radius:8px">Read and sign</a></p>
      <p style="margin:0;font-size:13px;color:#666">Or open this link: <a href="${esc(url)}" style="color:#666">${esc(url)}</a></p>
    </td></tr>
    <tr><td style="padding:14px 24px;background:#f6f6f3;font-size:12px;color:#777">${esc(config.company.legalName)} · ${esc(config.company.address)} · ${esc(config.company.phone)}</td></tr>
  </table></td></tr></table></body></html>`;
}

/** The PDFs with "Signed by …" on every page, then the signature page. */
async function buildSignedPdf({ doc, request, files }) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const stamp = `Signed by ${request.signed_name} · ${localTime(request.signed_at)} · ${doc.title}`;
  for (const f of files) {
    const src = await PDFDocument.load(toBuf(f.data), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) {
      out.addPage(p);
      const { width } = p.getSize();
      const size = 7;
      const text = ascii(stamp);
      const w = font.widthOfTextAtSize(text, size);
      p.drawRectangle({ x: (width - w) / 2 - 4, y: 6, width: w + 8, height: size + 5, color: rgb(1, 1, 1), opacity: 0.85 });
      p.drawText(text, { x: (width - w) / 2, y: 9, size, font, color: rgb(0.25, 0.25, 0.25) });
    }
  }
  await certificatePage(out, { doc, request, files });
  out.setTitle(`${doc.title} - signed by ${request.signed_name}`);
  out.setAuthor(config.company.legalName);
  return Buffer.from(await out.save());
}
const ascii = (s) => String(s ?? '').normalize('NFKD').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/·/g, '-').replace(/[^\x20-\x7E]/g, '');

/** A letter-size page: who signed what, when, and how (the record), with their signature. */
async function certificatePage(out, { doc, request: r, files }) {
  const { StandardFonts, rgb } = require('pdf-lib');
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const page = out.addPage([612, 792]);
  const ink = rgb(0.07, 0.07, 0.07); const grey = rgb(0.4, 0.4, 0.4); const yellow = rgb(1, 0.82, 0.004);
  const L = 56; let y = 740;
  const wrap = (text, f, size, max) => {
    const words = ascii(text).split(/\s+/); const lines = []; let line = '';
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (f.widthOfTextAtSize(t, size) > max && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line); return lines;
  };
  const text = (t, { f = font, size = 11, color = ink, x = L, max = 500, gap = 4 } = {}) => {
    for (const line of wrap(t, f, size, max)) { page.drawText(line, { x, y, size, font: f, color }); y -= size + gap; }
  };
  page.drawRectangle({ x: 0, y: 772, width: 612, height: 20, color: rgb(0.07, 0.07, 0.07) });
  page.drawRectangle({ x: 0, y: 768, width: 612, height: 4, color: yellow });
  page.drawText('ADAMS BROS', { x: L, y: 777, size: 11, font: bold, color: rgb(1, 1, 1) });
  y = 730;
  text('Signature record', { f: bold, size: 22, gap: 10 });
  text(doc.title, { f: bold, size: 14, gap: 14 });
  const row = (label, value) => {
    page.drawText(ascii(label), { x: L, y, size: 10, font: bold, color: grey });
    const lines = wrap(value || '-', font, 11, 360);
    lines.forEach((l, i) => page.drawText(l, { x: L + 130, y: y - i * 14, size: 11, font, color: ink }));
    y -= Math.max(1, lines.length) * 14 + 6;
  };
  row('Signed by', `${r.signed_name}${r.name && r.name.toLowerCase() !== r.signed_name.toLowerCase() ? ` (sent to ${r.name})` : ''}`);
  if (r.email) row('Email', r.email);
  if (r.phone) row('Cell', r.phone);
  row('Signed', `${localTime(r.signed_at)}  (${r.signed_at} UTC)`);
  row('Link sent', r.sent_at ? `${localTime(r.sent_at)}${r.sent_via ? ` by ${r.sent_via}` : ''}` : '-');
  row('First opened', localTime(r.opened_at));
  row('IP address', r.ip);
  row('Device', r.user_agent);
  y -= 6;
  text('Documents read and signed', { f: bold, size: 12, gap: 8 });
  const viewed = parseJson(r.viewed, {});
  for (const f of files) {
    text(`${f.name}  (${f.pages || '?'} page${f.pages === 1 ? '' : 's'})`, { f: bold, size: 10.5, gap: 3 });
    text(`Opened: ${viewed[f.id] ? localTime(viewed[f.id]) : 'ticked as read'}   Fingerprint (SHA-256): ${f.sha256}`, { size: 8, color: grey, gap: 8 });
  }
  y -= 6;
  text(`By signing, ${r.signed_name} confirmed that they have read and understood the document${files.length === 1 ? '' : 's'} above, and agreed to sign electronically.`, { size: 10.5, gap: 4 });
  y -= 14;
  // The signature, in a box.
  const sig = toBuf(r.signature);
  const boxH = 110; const boxW = 300;
  page.drawRectangle({ x: L, y: y - boxH, width: boxW, height: boxH, borderColor: rgb(0.8, 0.8, 0.78), borderWidth: 1 });
  if (sig) {
    try {
      const img = await out.embedPng(sig);
      const s = Math.min((boxW - 20) / img.width, (boxH - 20) / img.height);
      page.drawImage(img, { x: L + (boxW - img.width * s) / 2, y: y - boxH + (boxH - img.height * s) / 2, width: img.width * s, height: img.height * s });
    } catch { /* a broken image: the record still prints */ }
  }
  y -= boxH + 14;
  page.drawText(ascii(`${r.signed_name}  -  ${localTime(r.signed_at)}`), { x: L, y, size: 10, font, color: grey });
  page.drawText(ascii(`${config.company.legalName} · ${config.company.address}`), { x: L, y: 36, size: 8, font, color: grey });
  page.drawText(ascii(`Reference: SO-${doc.id}-${r.id}`), { x: 470, y: 36, size: 8, font, color: grey });
}

module.exports = { createSignoffs, SignError, sendEmailResend, localTime };
