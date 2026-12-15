const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TWILIO_ACCOUNT_SID = '';
const zlib = require('node:zlib');
const { testDb } = require('./helpers');
const { createSignoffs } = require('../src/signoffs');

async function makePdf(text, pages = 1) {
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([612, 792]).drawText(`${text} page ${i + 1}`, { x: 60, y: 700, size: 18, font: f });
  return Buffer.from(await d.save());
}
/** A small real PNG (a black line on white), like the signature box sends. */
function png(w = 120, h = 40) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) if (Math.abs(y - h / 2 - Math.sin(x / 8) * 8) < 2) raw.fill(0, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3); }
  const out = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + out.toString('base64');
}

async function setup(t, { email = true } = {}) {
  const db = await testDb(t);
  const emails = []; const texts = [];
  const s = createSignoffs(db, { publicUrl: 'https://dispatch.example', emailReady: () => email, textReady: () => true, background: false, gapMs: 0,
    sendEmail: async (m) => { emails.push(m); return { ok: true }; }, sendText: async (to, body) => { texts.push({ to, body }); } });
  return { db, s, emails, texts };
}

test('sign-offs: three policies, everyone emailed their own link, each reads, ticks and signs', async (t) => {
  const { s, emails } = await setup(t);
  const d = await s.create({ title: 'Company policies 2026', message: 'Please read all three.' }, { name: 'Vanessa', email: 'vanessa@adamsbros.ca' });
  await assert.rejects(() => s.addPeople(d.id, [{ name: 'Bob', email: 'bob@x.ca' }]), /Add the PDF first/);
  await assert.rejects(() => s.addFile(d.id, 'notes.txt', Buffer.from('hello')), /Only PDF/);
  await s.addFile(d.id, 'Health and Safety.pdf', await makePdf('H&S', 3));
  await s.addFile(d.id, 'Harassment', await makePdf('Harassment'));
  const withFiles = await s.addFile(d.id, 'Vehicle policy.pdf', await makePdf('Vehicles', 2));
  assert.deepEqual(withFiles.files.map((f) => [f.name, f.pages]), [['Health and Safety.pdf', 3], ['Harassment.pdf', 1], ['Vehicle policy.pdf', 2]]);

  const sent = await s.addPeople(d.id, [{ name: 'Bob Smith', email: 'Bob@X.ca' }, { name: 'Sue Lee', email: 'sue@x.ca' }, { name: 'Bob again', email: 'bob@x.ca' }], { from: { email: 'vanessa@adamsbros.ca' } });
  assert.equal(sent.people.length, 2, 'the same email twice is one person');
  assert.equal(emails.length, 2);
  assert.equal(emails[0].to, 'bob@x.ca');
  assert.equal(emails[0].subject, 'Please read and sign: Company policies 2026');
  assert.match(emails[0].text, /3 documents to read and sign/);
  const bob = sent.people[0];
  assert.match(bob.link, /^https:\/\/dispatch\.example\/sign\/[\w-]{20,}$/);
  assert.ok(emails[0].text.includes(bob.link) && emails[0].html.includes(bob.link));
  assert.equal(bob.status, 'sent');
  assert.equal(bob.token, undefined, 'the office list never shows the key itself, only the link');
  const late = await makePdf('late');
  await assert.rejects(() => s.addFile(d.id, 'Late.pdf', late), /People have it already/);
  await assert.rejects(() => s.addPeople(d.id, [{ name: 'Bob Smith', email: 'bob@x.ca' }]), /already has this sign-off/);

  // Bob opens his link, opens one PDF, then signs.
  const token = bob.link.split('/').pop();
  assert.equal((await s.opened(token)).doc.title, 'Company policies 2026');
  const f = await s.fileForToken(token, withFiles.files[0].id);
  assert.equal(f.data.subarray(0, 5).toString(), '%PDF-');
  assert.equal(await s.fileForToken(token, 999), null);
  let p = (await s.get(d.id)).people[0];
  assert.equal(p.status, 'opened');
  assert.ok(p.viewed[withFiles.files[0].id]);
  const ids = withFiles.files.map((x) => x.id);
  await assert.rejects(() => s.sign(token, { name: 'Bob Smith', signature: png(), read: ids.slice(0, 2) }), /Tick that you have read Vehicle policy/);
  await assert.rejects(() => s.sign(token, { name: 'B', signature: png(), read: ids }), /full name/);
  await assert.rejects(() => s.sign(token, { name: 'Bob Smith', signature: 'data:image/png;base64,AAAA', read: ids }), /Sign in the box/);
  await s.sign(token, { name: 'Robert Smith', signature: png(), read: ids }, { ip: '203.0.113.9', userAgent: 'iPhone Safari' });
  await assert.rejects(() => s.sign(token, { name: 'Robert Smith', signature: png(), read: ids }), /Already signed/);
  assert.equal(emails.at(-1).to, 'vanessa@adamsbros.ca', 'whoever sent it hears it was signed');
  assert.match(emails.at(-1).subject, /^Signed: Bob Smith signed Company policies 2026/);

  const after = await s.get(d.id);
  p = after.people[0];
  assert.equal(p.status, 'signed');
  assert.equal(p.signed_name, 'Robert Smith');
  assert.equal(p.ip, '203.0.113.9');
  assert.deepEqual(after.counts, { people: 2, signed: 1 });
  assert.equal((await s.list())[0].signed, 1);
  await assert.rejects(() => s.cancel(p.id), /already signed/);
  await assert.rejects(() => s.update(d.id, { title: 'Something else' }), /already signed/);

  // The signed copy: every page of all three, stamped, plus the signature page.
  const { PDFDocument } = require('pdf-lib');
  const copy = await PDFDocument.load(await s.signedPdf(p.id));
  assert.equal(copy.getPageCount(), 3 + 1 + 2 + 1);
  const all = await PDFDocument.load(await s.summaryPdf(d.id));
  assert.equal(all.getPageCount(), 1, "one signature page per person who's signed");
  await assert.rejects(() => s.signedPdf(after.people[1].id), /hasn't signed yet/);
  const csv = await s.csv(d.id);
  assert.match(csv, /Robert Smith/);
  assert.match(csv.split('\n')[0], /Name,Email/);

  // Sue's link cancelled: it stops working.
  const sueTok = after.people[1].link.split('/').pop();
  await s.cancel(after.people[1].id);
  await assert.rejects(() => s.sign(sueTok, { name: 'Sue Lee', signature: png(), read: ids }), /cancelled/);
  assert.equal(await s.fileForToken(sueTok, ids[0]), null);
  assert.deepEqual((await s.get(d.id)).counts, { people: 1, signed: 1 });
});

test('sign-offs: no email set up yet: copy the link and mark it sent; a cell gets a text', async (t) => {
  const { s, emails, texts } = await setup(t, { email: false });
  const d = await s.create({ title: 'Policy' });
  await s.addFile(d.id, 'Policy.pdf', await makePdf('P'));
  const out = await s.addPeople(d.id, [{ name: 'Al', email: 'al@x.ca' }, { name: 'Cy', phone: '705-555-0123' }]);
  assert.equal(emails.length, 0);
  assert.equal(out.people[0].status, 'failed');
  assert.match(out.people[0].send_error, /copy the link/);
  assert.equal(out.people[1].status, 'sent');
  assert.equal(texts[0].to, '+17055550123');
  assert.match(texts[0].body, /please read and sign "Policy": https:\/\/dispatch\.example\/sign\//);
  const marked = await s.markSent(out.people[0].id);
  assert.equal(marked.people[0].status, 'sent');
  assert.equal(marked.people[0].sent_via, 'link');
});

test('employee list: import a spreadsheet (with or without headings), then edit and remove', async (t) => {
  const { s } = await setup(t);
  const csv = 'First Name,Last Name,Email,Cell,Position\nBob,Smith,bob@x.ca,705-555-0101,Labourer\nSue,Lee,SUE@x.ca,,Office\n,,,,\nNo Email,,,,Labourer\n';
  const r = await s.importContacts(csv);
  assert.equal(r.added, 2);
  assert.equal(r.skipped.length, 1);
  assert.deepEqual(r.contacts.map((c) => [c.name, c.email, c.phone, c.grp]), [['Bob Smith', 'bob@x.ca', '+17055550101', 'Labourer'], ['Sue Lee', 'sue@x.ca', '', 'Office']]);
  const again = await s.importContacts('Robert Smith <bob@x.ca>\nTom Tan\ttom@x.ca\t7055550111');
  assert.equal(again.updated, 1, 'same email: updated, not added twice');
  assert.equal(again.added, 1);
  assert.deepEqual(again.contacts.map((c) => c.name), ['Robert Smith', 'Sue Lee', 'Tom Tan']);
  await assert.rejects(() => s.saveContact({ name: 'Dup', email: 'tom@x.ca' }), /already on the list/);
  const tom = again.contacts.find((c) => c.name === 'Tom Tan');
  await s.saveContact({ ...tom, name: 'Thomas Tan' });
  assert.ok((await s.listContacts()).some((c) => c.name === 'Thomas Tan'));
  assert.equal((await s.removeContact(tom.id)).length, 2);
});

test('sign-off pages: the office API, the link page, signing, and the printable copy', async (t) => {
  const db = await testDb(t);
  const { createUser } = require('../src/auth');
  const { createDispatch } = require('../src/dispatch');
  const { createApp } = require('../src/server');
  await createUser(db, { email: 'office@test.ca', name: 'Vanessa', password: 'password123', role: 'office' });
  await createUser(db, { email: 'night@test.ca', name: 'Night', password: 'password123', role: 'snow' });
  const emails = [];
  const signoffs = createSignoffs(db, { publicUrl: 'https://dispatch.example', emailReady: () => true, gapMs: 0, sendEmail: async (m) => { emails.push(m); return { ok: true }; } });
  const server = createApp({ db, dispatch: createDispatch(db), signoffs }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const login = async (email) => (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const cookie = await login('office@test.ca');
  const api = async (path, body, { type = 'application/json', c = cookie } = {}) => {
    const r = await fetch(base + '/api' + path, { method: body ? 'POST' : 'GET', headers: { cookie: c, 'Content-Type': type }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)) });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
  };
  assert.equal((await api('/me')).data.can.sign, true);
  const night = await login('night@test.ca');
  assert.equal((await api('/sign', null, { c: night })).status, 403, 'the snow-only login cannot see sign-offs');

  const d = (await api('/sign', { title: 'Policies' })).data;
  const bad = await api(`/sign/${d.id}/files?name=x.pdf`, Buffer.from('not a pdf'), { type: 'application/pdf' });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Only PDF/);
  const up = await api(`/sign/${d.id}/files?name=${encodeURIComponent('Safety Policy.pdf')}`, await makePdf('Safety', 2), { type: 'application/pdf' });
  assert.equal(up.status, 200);
  assert.equal(up.data.files[0].pages, 2);
  await api('/sign-contacts/import', { text: 'name,email\nBob Smith,bob@x.ca\nSue Lee,sue@x.ca' });
  const list = (await api('/sign')).data;
  assert.equal(list.contacts.length, 2);
  assert.equal(list.email_ready, true);
  let withPeople = (await api(`/sign/${d.id}/people`, { people: list.contacts })).data;
  assert.equal(withPeople.people.length, 2);
  assert.ok(withPeople.people.every((p) => p.status === 'sending' || p.status === 'sent'), 'sent in the background');
  await signoffs.drain();
  withPeople = (await api(`/sign/${d.id}`)).data;
  assert.ok(withPeople.people.every((p) => p.status === 'sent'));
  assert.equal(emails.length, 2);
  const link = withPeople.people[0].link.replace('https://dispatch.example', base);

  // The person's page: no login needed.
  const pg = await fetch(link);
  assert.equal(pg.status, 200);
  assert.equal(pg.headers.get('referrer-policy'), 'no-referrer');
  const html = await pg.text();
  assert.match(html, /Hi Bob\./);
  assert.match(html, /I have read and understand <b>Safety Policy<\/b>/);
  assert.equal((await fetch(base + '/sign/nope')).status, 404);
  const fileId = up.data.files[0].id;
  const pdf = await fetch(`${link}/file/${fileId}`);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^inline; filename="Safety Policy.pdf"/);
  const signIt = (body) => fetch(link, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const no = await signIt({ name: 'Bob Smith', signature: png(), read: [] });
  assert.equal(no.status, 400);
  assert.match((await no.json()).error, /Tick that you have read Safety Policy/);
  const ok = await signIt({ name: 'Bob Smith', signature: png(), read: [fileId] });
  assert.equal(ok.status, 200);
  assert.match(await (await fetch(link)).text(), /Signed\. Thank you, Bob!/);
  const mine = await fetch(`${link}/signed.pdf`);
  assert.equal(mine.status, 200);
  assert.match(mine.headers.get('content-disposition'), /^attachment; filename="Policies - signed by Bob Smith.pdf"/);

  // The office: who has signed, the printable copies.
  const now = (await api(`/sign/${d.id}`)).data;
  assert.deepEqual(now.counts, { people: 2, signed: 1 });
  const bobId = now.people.find((p) => p.status === 'signed').id;
  const copy = await api(`/sign/people/${bobId}/signed.pdf`);
  assert.equal(copy.headers.get('content-type'), 'application/pdf');
  assert.match(copy.headers.get('content-disposition'), /^inline/);
  assert.equal(copy.data.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await api(`/sign/${d.id}/signatures.pdf`)).status, 200);
  assert.match((await api(`/sign/${d.id}/csv`)).data.toString(), /Bob Smith/);
  const sue = now.people.find((p) => p.status !== 'signed');
  const resent = (await api(`/sign/people/${sue.id}/send`, {})).data;
  assert.equal(resent.ok, true);
  assert.match(emails.at(-1).subject, /^Reminder: Please read and sign: Policies/);
  assert.equal((await api(`/sign/people/${sue.id}/cancel`, {})).data.counts.people, 1);
  assert.equal((await fetch(withPeople.people[1].link.replace('https://dispatch.example', base))).status, 200);
});

test('emails: Resend says "too many" → waits and tries again', async () => {
  const { sendEmailResend } = require('../src/signoffs');
  let n = 0;
  const fetchImpl = async () => (++n < 3 ? { ok: false, status: 429, json: async () => ({ message: 'Too many requests' }) } : { ok: true, status: 200 });
  const out = await sendEmailResend({ to: 'a@x.ca', subject: 's', text: 't' }, { key: 'k', from: 'Adams Bros <office@adamsbros.ca>', fetchImpl, pause: 1 });
  assert.deepEqual(out, { ok: true });
  assert.equal(n, 3);
  const bad = await sendEmailResend({ to: 'a@x.ca', subject: 's', text: 't' }, { key: 'k', from: 'x@y.ca', fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ message: 'The adamsbros.ca domain is not verified' }) }) });
  assert.match(bad.error, /not verified/);
});
