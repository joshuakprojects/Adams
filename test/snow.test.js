const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TWILIO_ACCOUNT_SID = '';
const { testDb } = require('./helpers');
const { createSnow, zonedTime, sayTime, heard } = require('../src/snow');

const TZ = 'America/Toronto';

async function setup(t, { live = true } = {}) {
  const db = await testDb(t);
  let clock = new Date('2026-12-03T07:30:00Z'); // 2:30 AM in Parry Sound (EST, UTC-5)
  const texts = [];
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const p = new URLSearchParams(opts.body);
    calls.push({ to: p.get('To'), from: p.get('From'), url: p.get('Url'), status: p.get('StatusCallback') });
    return { ok: true, status: 201, json: async () => ({ sid: 'CA' + calls.length }) };
  };
  const snow = createSnow(db, { send: async (to, body) => { texts.push({ to, body }); }, now: () => clock, timeZone: TZ, publicUrl: 'https://dispatch.example',
    twilio: { accountSid: 'AC1', authToken: 'tok' }, voiceFrom: '+17055550000', fetchImpl, live });
  const bob = await snow.saveShoveler({ name: 'Bob Smith', phone: '705-555-0301', call_ahead_min: 60 });
  const sue = await snow.saveShoveler({ name: 'Sue Lee', phone: '705-555-0302', call_ahead_min: 30 });
  return { db, snow, texts, calls, bob, sue, at: (iso) => { clock = new Date(iso); } };
}

test('times: local start time to the real moment; said plainly', () => {
  assert.equal(zonedTime('2026-12-03', '04:00', TZ).toISOString(), '2026-12-03T09:00:00.000Z');
  assert.equal(zonedTime('2026-07-03', '04:00', TZ).toISOString(), '2026-07-03T08:00:00.000Z', 'summer time');
  assert.equal(sayTime('04:00'), '4 AM');
  assert.equal(sayTime('04:30'), '4:30 AM');
});

test('shovelers: name, cell and call-ahead time checked', async (t) => {
  const { snow } = await setup(t);
  await assert.rejects(() => snow.saveShoveler({ name: 'X', phone: '12', call_ahead_min: 30 }), /cell number/);
  await assert.rejects(() => snow.saveShoveler({ name: 'X', phone: '705-555-0399', call_ahead_min: 500 }), /0 to 240/);
  assert.equal((await snow.listShovelers()).map((s) => s.name).join(), 'Bob Smith,Sue Lee', 'longest call-ahead first');
});

test('snow call: each shoveler phoned and texted at their own call-ahead time; key presses and texts answer it', async (t) => {
  const { snow, texts, calls, at } = await setup(t);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard', note: 'Bring your own shovel', notify: '705-555-0100' }, 'Night Guy');
  assert.equal(c.say, '4 AM');
  assert.deepEqual(c.people.map((p) => [p.name, p.due_at]), [['Bob Smith', '2026-12-03 08:00:00'], ['Sue Lee', '2026-12-03 08:30:00']]);
  assert.equal(calls.length, 0, 'nobody is due at 2:30');
  await assert.rejects(() => snow.start({ day: '2026-12-03', time: '04:00' }), /already running/);

  at('2026-12-03T08:00:00Z'); // 3:00 AM: Bob
  await snow.tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, '+17055550301');
  assert.match(calls[0].url, /^https:\/\/dispatch\.example\/voice\/snow\/[\w-]+$/);
  assert.match(texts[0].body, /^ADAMS BROS SNOW CALL: start 4 AM at the yard\. Bring your own shovel\. Reply 1/);
  const token = calls[0].url.split('/').pop();
  const twiml = await snow.voiceTwiml(token);
  assert.match(twiml, /<Gather input="dtmf speech" numDigits="1"[^>]*action="\/voice\/snow\/[\w-]+\/answer"/);
  assert.match(twiml, /This is Adams Brothers calling, are you available for snow removal\? Start at 4 AM\. Report to the yard\. Bring your own shovel\. Say yes, or press 1\. Say no, or press 2\./);
  assert.match(await snow.voiceAnswer(token, '1'), /Thank you\. See you there\. Start at 4 AM\. Report to the yard\./);
  await snow.voiceStatus(token, 'completed'); // after pressing 1: stays "coming"

  at('2026-12-03T08:30:00Z'); // 3:30 AM: Sue, who texts back instead of answering
  await snow.tick();
  assert.equal(calls.length, 2);
  const reply = await snow.handleReply('+17055550302', 'no sorry sick');
  assert.match(reply.reply, /office has been told/);
  const done = await snow.get(c.id);
  assert.equal(done.status, 'done');
  assert.deepEqual(done.people.map((p) => [p.name, p.status, p.via]), [['Bob Smith', 'coming', 'call'], ['Sue Lee', 'not_coming', 'text']]);
  assert.equal(texts.at(-1).to, '+17055550100');
  assert.equal(texts.at(-1).body, "ADAMS BROS SNOW CALL 4 AM: 1 coming (Bob Smith). Can't: Sue Lee.");
  assert.equal(await snow.handleReply('+17055550302', '1'), null, 'no call-out running: not a snow reply');
  const sueH = (await snow.history({ from: '2026-12-01', to: '2026-12-31' })).people.find((p) => p.name === 'Sue Lee');
  assert.deepEqual([sueH.said_no, sueH.last_said_no], [1, '2026-12-03'], 'who said no is tracked');
});

test('snow call: no answer is called again 5 minutes later, 3 calls at most; everyone-now mode; cancel', async (t) => {
  const { snow, calls, texts, at } = await setup(t);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now', notify: ['705-555-0100'] });
  assert.equal(calls.length, 2, 'everyone at once');
  const bobToken = calls.find((x) => x.to === '+17055550301').url.split('/').pop();
  const sueToken = calls.find((x) => x.to === '+17055550302').url.split('/').pop();
  await snow.voiceAnswer(sueToken, '1');
  for (let i = 0; i < 3; i++) {
    await snow.voiceStatus(bobToken, 'no-answer');
    at(new Date(Date.parse('2026-12-03T07:30:00Z') + (i + 1) * 5 * 60e3 + 1000).toISOString());
    await snow.tick();
  }
  const after = await snow.get(c.id);
  const bob = after.people.find((p) => p.name === 'Bob Smith');
  assert.equal(bob.attempts, 3);
  assert.equal(bob.status, 'no_answer');
  assert.equal(after.status, 'done');
  assert.match(texts.at(-1).body, /1 coming \(Sue Lee\)\. No answer: Bob Smith\./);

  const c2 = await snow.start({ day: '2026-12-04', time: '05:00' });
  const cancelled = await snow.cancel(c2.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.people.every((p) => p.status === 'cancelled'));
});

test('snow call in test mode: nothing is phoned; answers can be marked on the screen', async (t) => {
  const { snow, calls } = await setup(t, { live: false });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now' });
  assert.equal(calls.length, 0);
  const bob = c.people.find((p) => p.name === 'Bob Smith');
  const after = await snow.act(bob.id, 'coming');
  assert.equal(after.people.find((p) => p.id === bob.id).status, 'coming');
});

test('the overnight snow dispatcher login: the Snow call and nothing else', async (t) => {
  const db = await testDb(t);
  const { createUser } = require('../src/auth');
  const { createDispatch } = require('../src/dispatch');
  const { createApp } = require('../src/server');
  await createUser(db, { email: 'night@test.ca', name: 'Night', password: 'password123', role: 'snow' });
  const server = createApp({ db, dispatch: createDispatch(db) }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'night@test.ca', password: 'password123' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const api = async (path, body) => {
    const r = await fetch(base + '/api' + path, { method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const me = (await api('/me')).data;
  assert.equal(me.can.snow_only, true);
  assert.equal(me.can.snow, true);
  assert.equal(me.can.dispatch, false);
  for (const path of ['/board', '/jobs?from=2026-01-01&to=2026-12-31', '/customers', '/prices', '/settings', '/sites/board']) {
    assert.equal((await api(path)).status, 403, path);
  }
  assert.equal((await api('/snow/shovelers', { name: 'Bob', phone: '705-555-0301', call_ahead_min: 60 })).status, 200);
  assert.equal((await api('/snow')).status, 200);
  assert.equal((await api('/snow')).data.shovelers.length, 1);

  // The phone app: the overnight login goes straight there; its install files need no login.
  const page = (path, withCookie = true) => fetch(base + path, { redirect: 'manual', headers: withCookie ? { cookie } : {} });
  assert.equal((await page('/')).headers.get('location'), '/snow-app');
  const app = await page('/snow-app');
  assert.equal(app.status, 200);
  assert.match(await app.text(), /rel="manifest" href="\/app.webmanifest"/);
  assert.equal((await page('/snow-app', false)).headers.get('location'), '/login?next=/snow-app');
  const manifest = await (await page('/app.webmanifest', false)).json();
  assert.equal(manifest.start_url, '/', 'one app for everyone: each login lands on its own page');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  assert.equal((await page('/sw.js', false)).status, 200);
  assert.match(await (await page('/login', false)).text(), /rel="manifest" href="\/app.webmanifest"/);
  // The Android app: downloadable from the login page, before logging in; the site vouches for it (so it opens full screen).
  const login = await (await page('/login', false)).text();
  assert.match(login, /href="\/download\/adams-bros.apk"/);
  const apk = await page('/download/adams-bros.apk', false);
  assert.equal(apk.status, 200);
  assert.equal(apk.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.ok((await apk.arrayBuffer()).byteLength > 100000);
  const links = await (await page('/.well-known/assetlinks.json', false)).json();
  assert.equal(links[0].target.package_name, 'ca.adamsbros.dispatch');
  assert.match(links[0].target.sha256_cert_fingerprints[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

  // Using the app keeps the login going: a login with 5 days left is good for 30 days again.
  await db.run('UPDATE sessions SET expires_at = ?', new Date(Date.now() + 5 * 864e5).toISOString());
  const renewed = await page('/api/me');
  assert.match(renewed.headers.get('set-cookie') || '', /Expires=/);
  const left = (new Date((await db.get('SELECT expires_at FROM sessions')).expires_at) - Date.now()) / 864e5;
  assert.ok(left > 29, `renewed to ${left} days`);
  assert.equal((await page('/brand/snow-192.png', false)).status, 200);
});

test('ElevenLabs voice: the usual lines are recorded once and kept; calls then need no key', async (t) => {
  const db = await testDb(t);
  const { createVoice } = require('../src/voice');
  const spoken = [];
  const fetchImpl = async (url, opts) => {
    assert.equal(opts.headers['xi-api-key'], 'k');
    if (url.endsWith('/voices')) return { ok: true, json: async () => ({ voices: [{ voice_id: 'v2', name: 'Zoe', labels: { accent: 'canadian' } }, { voice_id: 'v1', name: 'Adam', preview_url: 'https://x/p.mp3' }] }) };
    spoken.push(JSON.parse(opts.body).text);
    return { ok: true, arrayBuffer: async () => Buffer.from('MP3:' + JSON.parse(opts.body).text) };
  };
  const voice = createVoice(db, { key: 'k', fetchImpl });
  assert.deepEqual((await voice.voices()).map((v) => v.name), ['Adam', 'Zoe']);
  await assert.rejects(() => voice.recordUsual(['the yard']), /Pick a voice/);
  await voice.choose('v1', 'Adam');
  const few = await voice.recordUsual(['the yard'], 3); // the phone app: a few at a time
  assert.equal(few.made, 3);
  assert.equal(few.recorded, 3);
  const made = await voice.recordUsual(['the yard']);
  assert.equal(made.made + 3, made.usual);
  assert.equal(made.recorded, made.usual);
  assert.ok(spoken.includes('Start at 4:30 AM.') && spoken.includes('Report to the yard.'));
  const once = spoken.length;
  assert.equal((await voice.recordUsual(['the yard'])).made, 0, 'already kept: nothing recorded again');
  assert.equal(spoken.length, once);

  // No key from here on: the kept recordings are played.
  const noKey = createVoice(db, { key: '', fetchImpl: async () => { throw new Error('should not call ElevenLabs'); } });
  let clock = new Date('2026-12-03T07:30:00Z');
  const snow = createSnow(db, { send: async () => {}, now: () => clock, timeZone: TZ, publicUrl: 'https://dispatch.example', live: false, voice: noKey });
  await snow.saveShoveler({ name: 'Bob', phone: '705-555-0301', call_ahead_min: 60 });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard', note: 'Bring a scraper' });
  const row = await db.get('SELECT token FROM snow_call_people WHERE call_id = ?', c.id);
  const twiml = await snow.voiceTwiml(row.token);
  const plays = [...twiml.matchAll(/<Play>https:\/\/dispatch\.example\/voice\/clip\/([\w-]+)\.mp3<\/Play>/g)].map((m) => m[1]);
  assert.ok(plays.length >= 8, twiml); // greeting, time, place, press — twice
  assert.equal((await snow.audio(plays[0])).toString(), 'MP3:This is Adams Brothers calling, are you available for snow removal?');
  // The one-off note was never recorded and there's no key: just that part in the standard voice.
  assert.match(twiml, /<Say voice="Polly\.Joanna-Neural">Bring a scraper\.<\/Say>/);
  assert.doesNotMatch(await snow.voiceAnswer(row.token, '1'), /<Say/);
  assert.equal(await snow.audio('nope'), null);
  await snow.cancel(c.id);

  // With the key, a new place or note is recorded the first time and kept.
  const withKey = createSnow(db, { send: async () => {}, now: () => clock, timeZone: TZ, publicUrl: 'https://dispatch.example', live: false, voice });
  const c2 = await withKey.start({ day: '2026-12-03', time: '04:00', place: 'the Bowes St lot' });
  assert.ok(spoken.includes('Report to the Bowes St lot.'));
  assert.equal((await db.get('SELECT voice FROM snow_calls WHERE id = ?', c2.id)).voice, 'Adam');
  await withKey.cancel(c2.id);

  // ElevenLabs down: the call-out still starts; the missing part is spoken.
  const down = createSnow(db, { send: async () => {}, now: () => clock, timeZone: TZ, live: false,
    voice: { chosen: async () => ({ voice_id: 'v1' }), ensure: async () => { throw new Error('502'); }, clip: async () => null } });
  const c3 = await down.start({ day: '2026-12-03', time: '04:00' });
  const tok = (await db.get('SELECT token FROM snow_call_people WHERE call_id = ?', c3.id)).token;
  assert.match(await down.voiceTwiml(tok), /<Say voice="Polly\.Joanna-Neural">This is Adams Brothers calling, are you available for snow removal\? Start at 4 AM/);
});

test('snow call: only the ticked shovelers; results stay on screen after; setup text and contact card', async (t) => {
  const { db, snow, texts, bob } = await setup(t, { live: false });
  await assert.rejects(() => snow.start({ day: '2026-12-03', time: '04:00', shovelers: [] }), /Tick who to call/);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now', shovelers: [bob.id] });
  assert.deepEqual(c.people.map((p) => p.name), ['Bob Smith']);
  await snow.act(c.people[0].id, 'coming');
  assert.equal(await snow.current(), null, 'finished');
  const last = await snow.last();
  assert.equal(last.id, c.id);
  assert.deepEqual(last.people.map((p) => [p.name, p.status]), [['Bob Smith', 'coming']]);
  // "Clear the board": the results come off the screen; a running call-out can't be cleared.
  await snow.clear(c.id);
  assert.equal(await snow.last(), null);
  const c2 = await snow.start({ day: '2026-12-03', time: '04:00', shovelers: [bob.id] });
  await assert.rejects(() => snow.clear(c2.id), /still running/);
  await snow.cancel(c2.id);
  assert.equal((await snow.last()).id, c2.id, 'the next call-out shows again');
  const out = await snow.sendSetupText();
  assert.equal(out.results.length, 2);
  // Step 1: no link (links from a new number look like spam), asks for a reply.
  assert.match(texts.at(-1).body, /^Hi \w+, it's Adams Bros\. .*phone you from 705-555-0000, .*reply SNOW/);
  assert.doesNotMatch(texts.at(-1).body, /https?:/);
  assert.equal(await snow.handleReply(bob.phone, 'hello'), null, 'not the setup reply, no call running');
  // Step 2: they reply SNOW and get the contact and how to let it ring.
  const r = await snow.handleReply(bob.phone, 'Snow');
  assert.match(r.reply, /Save our number 705-555-0000 as "Adams Bros Snow Call" .*\/snow\/contact\.vcf.*Favourite/);
  assert.ok((await db.get('SELECT setup_replied_at FROM shovelers WHERE id = ?', bob.id)).setup_replied_at);
  const card = snow.contactCard();
  assert.match(card, /^BEGIN:VCARD\r\nVERSION:3\.0\r\nFN:Adams Bros Snow Call\r\n/);
  assert.match(card, /TEL;TYPE=WORK,VOICE:\+17055550000/);
});

test("snow call: the dispatcher's own opening replaces the usual one; time, place and the keys are still said", async (t) => {
  const { snow, calls, at } = await setup(t);
  await snow.start({ day: '2026-12-03', time: '05:30', place: 'the plaza', script: '  Big storm last night,\n we need everyone  ', mode: 'now' }, 'Night Guy');
  at('2026-12-03T08:00:00Z');
  await snow.tick();
  const twiml = await snow.voiceTwiml(calls[0].url.split('/').pop());
  assert.match(twiml, /Big storm last night, we need everyone\. Start at 5:30 AM\. Report to the plaza\. Say yes, or press 1\. Say no, or press 2\./);
  assert.doesNotMatch(twiml, /Adams Brothers calling/);
});

test('crews: plowers and shovellers are called separately, each its own call-out; a set call time; plow wording', async (t) => {
  const { snow, calls, texts, at } = await setup(t);
  await snow.saveShoveler({ name: 'Pat Plow', phone: '705-555-0401', call_ahead_min: 60, crew: 'plow' });
  await snow.saveShoveler({ name: 'Al Pickup', phone: '705-555-0402', call_ahead_min: 60, crew: 'plow', call_at: '03:30', note: 'Pick-up truck run' });
  await assert.rejects(() => snow.saveShoveler({ name: 'X', phone: '705-555-0403', call_ahead_min: 30, call_at: '3:30am' }), /03:30/);
  assert.deepEqual((await snow.listShovelers({ crew: 'plow' })).map((s) => s.name).sort(), ['Al Pickup', 'Pat Plow']);
  assert.deepEqual((await snow.listShovelers({ crew: 'shovel' })).map((s) => s.name), ['Bob Smith', 'Sue Lee'], 'the shovellers are separate');

  at('2026-12-03T06:30:00Z'); // 1:30 AM
  const plow = await snow.start({ crew: 'plow', day: '2026-12-03', time: '03:00', place: 'the yard' });
  assert.equal(plow.crew_name, 'Plowers');
  const due = Object.fromEntries(plow.people.map((p) => [p.name, p.due_at]));
  assert.equal(due['Pat Plow'], '2026-12-03 07:00:00', '2 AM: an hour before 3');
  assert.equal(due['Al Pickup'], '2026-12-03 08:30:00', 'his set time, 3:30 AM');
  await assert.rejects(() => snow.start({ crew: 'plow', day: '2026-12-03', time: '03:00' }), /plowers call is already running/);
  const shovel = await snow.start({ crew: 'shovel', day: '2026-12-03', time: '04:00', place: 'the yard' });
  assert.deepEqual(shovel.people.map((p) => p.name).sort(), ['Bob Smith', 'Sue Lee'], 'only shovellers, at the same time as the plowers');
  assert.equal((await snow.running()).length, 2);

  at('2026-12-03T07:00:00Z'); // 2 AM: Pat is due
  await snow.tick();
  assert.equal(calls.length, 1);
  assert.match(texts[0].body, /^ADAMS BROS PLOW CALL: start 3 AM/);
  assert.match(await snow.voiceTwiml(calls[0].url.split('/').pop()), /are you available for snow removal\?/);
});

test('who came in: marked from the screen after the call; history and the spreadsheet show answers and who came', async (t) => {
  const { snow, at } = await setup(t, { live: false });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now' }, 'Night Guy');
  const bob = c.people.find((p) => p.name === 'Bob Smith');
  const sue = c.people.find((p) => p.name === 'Sue Lee');
  await snow.act(bob.id, 'coming');
  for (let m = 40; m <= 160; m += 10) { at(new Date(Date.parse('2026-12-03T07:00:00Z') + m * 60e3).toISOString()); await snow.tick(); } // Sue never answers
  let done = await snow.get(c.id);
  assert.equal(done.status, 'done');
  assert.equal(done.people.find((p) => p.name === 'Sue Lee').status, 'no_answer');

  await snow.act(bob.id, 'no_show', 'Night Guy'); // said yes, didn't come
  await snow.act(sue.id, 'came_in', 'Night Guy'); // missed the call but showed up anyway
  done = await snow.get(c.id);
  assert.deepEqual([done.counts.came_in, done.counts.no_show], [1, 1]);
  assert.equal(done.people.find((p) => p.name === 'Sue Lee').came_in_by, 'Night Guy');
  assert.equal((await snow.lastByCrew()).length, 1, 'the morning check shows it');

  const h = await snow.history({ from: '2026-12-01', to: '2026-12-31' });
  assert.equal(h.calls.length, 1);
  const by = Object.fromEntries(h.people.map((p) => [p.name, p]));
  assert.deepEqual([by['Bob Smith'].said_yes, by['Bob Smith'].no_show, by['Bob Smith'].yes_no_show], [1, 1, 1]);
  assert.deepEqual([by['Sue Lee'].missed, by['Sue Lee'].came_in], [1, 1]);
  const csv = await snow.historyCsv({ from: '2026-12-01', to: '2026-12-31' });
  assert.match(csv, /^Date,Crew,Start,Name/);
  assert.match(csv, /2026-12-03,Shovellers,4 AM,Bob Smith,\+17055550301,Yes,office,\d,No \(didn't show\),Night Guy/);
  assert.match(csv, /Sue Lee,\+17055550302,No answer,,3,Yes,Night Guy/);
  await assert.rejects(() => snow.history({ from: 'x', to: '2026-12-31' }), /dates/);
});

test('call 6 in: only the number needed are called; a no or a missed call calls the next; stops at enough and tells the rest', async (t) => {
  const { snow, calls, texts, at } = await setup(t);
  for (let i = 1; i <= 4; i++) await snow.saveShoveler({ name: `Extra ${i}`, phone: `705-555-05${10 + i}`, call_ahead_min: 30 });
  // 6 people, in list order: Bob (60 min), then Extra 1-4 and Sue (30 min). Need 3.
  const c = await snow.start({ day: '2026-12-03', time: '04:00', need: 3, mode: 'now' });
  const people = async () => (await snow.get(c.id)).people;
  const first3 = (await people()).filter((p) => p.status !== 'reserve');
  assert.equal(first3.length, 3);
  assert.equal(calls.length, 3, 'only 3 phoned');

  await snow.handleReply(first3[0].phone, '1'); // yes
  await snow.handleReply(first3[1].phone, '2'); // no → the next one is called
  await snow.tick();
  assert.equal(calls.length, 4, 'a no brings in the next one');
  assert.equal((await people()).filter((p) => p.status === 'reserve').length, 2);

  // The third misses the call: the next one is called straight away (and the third is tried again later).
  // (The fourth, called after the no, misses it too.) Both are tried again later; the next two are called at the next check.
  at('2026-12-03T07:34:00Z');
  await snow.tick();
  const third = first3[2].name;
  assert.equal((await people()).find((p) => p.name === third).status, 'no_answer_retry');
  at('2026-12-03T07:35:00Z');
  await snow.tick();
  assert.equal(calls.length, 6, 'each missed call brings in the next one');

  // Two more say yes: 3 coming = enough. Nobody else is called; anyone phoned is texted they're not needed.
  for (const p of (await people()).filter((x) => x.status === 'calling')) await snow.handleReply(p.phone, 'yes');
  const done = await snow.get(c.id);
  assert.equal(done.counts.coming, 3);
  assert.equal(done.status, 'done');
  assert.equal(done.counts.reserve, 0);
  assert.equal(done.people.find((p) => p.name === third).status, 'not_needed');
  assert.ok(texts.some((x) => x.to === first3[2].phone && /not needed today/.test(x.body)), 'the one who missed it is told');
  const h = await snow.history({ from: '2026-12-01', to: '2026-12-31' });
  assert.equal(h.people.length, 6);
});

test('call 6 in: a yes after enough is thanked and not needed; the office can still mark anyone coming', async (t) => {
  const { snow } = await setup(t, { live: false });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', need: 1, mode: 'now' });
  const [bob, sue] = ['Bob Smith', 'Sue Lee'].map((n) => c.people.find((p) => p.name === n));
  assert.equal(sue.status, 'reserve');
  await snow.act(bob.id, 'call_now');
  const twimlTok = (await snow.get(c.id)).people.find((p) => p.name === 'Bob Smith');
  assert.ok(twimlTok);
  await snow.act(sue.id, 'coming'); // the office marks Sue coming: allowed
  const after = await snow.get(c.id);
  assert.equal(after.people.find((p) => p.name === 'Sue Lee').status, 'coming');
  assert.equal(after.people.find((p) => p.name === 'Bob Smith').status, 'not_needed', 'enough now: Bob stops');
});

test('removing someone: gone from the list, their past call-outs stay; not while they are in a running call-out', async (t) => {
  const { snow, bob, sue } = await setup(t, { live: false });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now', shovelers: [bob.id] });
  await assert.rejects(() => snow.removeShoveler(bob.id), /running/);
  await snow.removeShoveler(sue.id);
  assert.deepEqual((await snow.listShovelers({ all: true })).map((s) => s.name), ['Bob Smith']);
  await snow.cancel(c.id);
  await snow.removeShoveler(bob.id);
  assert.equal((await snow.listShovelers({ all: true })).length, 0);
  assert.equal((await snow.get(c.id)).people[0].name, 'Bob Smith', 'history keeps the name');
});

test('morning report: at its time, once, who came in from that morning; nothing on a morning with no call-out', async (t) => {
  const { snow, texts, at } = await setup(t, { live: false });
  await assert.rejects(() => snow.saveReportSettings({ time: '6:15', to: '705-773-2552' }), /time/);
  await assert.rejects(() => snow.saveReportSettings({ time: '06:15', to: 'danielle' }), /cell number/);
  const s = await snow.saveReportSettings({ time: '06:15', to: '705-773-2552', crews: ['shovel'] });
  assert.deepEqual(s, { time: '06:15', to: ['+17057732552'], crews: ['shovel'] });

  at('2026-12-03T08:00:00Z'); // 3 AM
  assert.equal(await snow.runReport(), null, 'too early');
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now' }, 'Night');
  const [bob, sue] = ['Bob Smith', 'Sue Lee'].map((n) => c.people.find((p) => p.name === n).id);
  await snow.act(bob, 'coming'); await snow.act(sue, 'coming');
  await snow.act(bob, 'came_in', 'Night');
  texts.length = 0;
  at('2026-12-03T11:15:00Z'); // 6:15 AM
  const out = await snow.runReport();
  assert.equal(out.sent, 1);
  assert.equal(texts[0].to, '+17057732552');
  assert.match(texts[0].body, /^ADAMS BROS snow call, Thu, Dec\.? 3\nShovellers \(4 AM start\)\nCame in \(2\): Bob Smith, Sue Lee$/, 'a yes counts as came in');
  at('2026-12-03T11:30:00Z');
  assert.equal(await snow.runReport(), null, 'once a day');
  at('2026-12-04T11:16:00Z'); // next morning, no call-out
  assert.equal(await snow.runReport(), null);
  assert.equal(texts.length, 1);
});

test('history: each person: no-shows and missed calls with the last date; answered streaks for the leaderboard', async (t) => {
  const { snow, db, bob, sue } = await setup(t, { live: false });
  // Four mornings, oldest first. Bob: yes, missed, yes, yes (then on the last one he didn't show). Sue: yes every time.
  const mornings = [['2026-12-01', 'coming'], ['2026-12-02', 'no_answer'], ['2026-12-03', 'coming'], ['2026-12-04', 'coming']];
  for (const [day, bobAnswer] of mornings) {
    const r = await db.run(`INSERT INTO snow_calls (day, start_time, start_at, place, status, crew) VALUES (?, '04:00', ?, 'the yard', 'done', 'shovel')`, day, `${day} 09:00:00`);
    const id = Number(r.lastInsertRowid);
    for (const [s, st] of [[bob, bobAnswer], [sue, 'coming']]) {
      await db.run(`INSERT INTO snow_call_people (call_id, shoveler_id, name, phone, due_at, token, status, attempts) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        id, s.id, s.name, s.phone, `${day} 08:00:00`, `tok-${day}-${s.id}`, st);
    }
  }
  const last = await db.get(`SELECT p.id FROM snow_call_people p JOIN snow_calls c ON c.id = p.call_id WHERE c.day = '2026-12-04' AND p.name = 'Bob Smith'`);
  await snow.act(last.id, 'no_show', 'Night');
  const h = await snow.history({ from: '2026-12-01', to: '2026-12-31' });
  const by = Object.fromEntries(h.people.map((p) => [p.name, p]));
  assert.deepEqual([by['Bob Smith'].no_show, by['Bob Smith'].last_no_show, by['Bob Smith'].missed, by['Bob Smith'].last_missed], [1, '2026-12-04', 1, '2026-12-02']);
  assert.equal(by['Bob Smith'].answer_streak, 0, "the last one: said yes but didn't show");
  assert.equal(by['Bob Smith'].best_answer_streak, 1);
  assert.deepEqual([by['Sue Lee'].answer_streak, by['Sue Lee'].best_answer_streak, by['Sue Lee'].came_streak], [4, 4, 4]);
  assert.deepEqual(by['Sue Lee'].log.map((e) => e.day), ['2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01'], 'newest first');
});

test('morning report "Send it now": the evening before, it sends tomorrow morning\'s call-out', async (t) => {
  const { snow, texts, at } = await setup(t, { live: false });
  await snow.saveReportSettings({ time: '06:15', to: '705-773-2552', crews: ['shovel'] });
  at('2026-12-02T23:00:00Z'); // 6 PM on Dec 2
  const c = await snow.start({ day: '2026-12-03', time: '04:00' });
  await snow.act(c.people[0].id, 'coming');
  const out = await snow.sendReport();
  assert.equal(out.sent, 1);
  assert.match(texts.at(-1).body, /^ADAMS BROS snow call, Thu, Dec\.? 3\n/);
});

test('snow call: a spoken yes / no counts like pressing 1 / 2', () => {
  for (const s of ['Yes', 'yeah', 'Yep, I can', 'Sure.', 'OK coming', 'yes I will be there', 'no problem, I can come', 'sorry yes'])
    assert.equal(heard(s), '1', s);
  for (const s of ['No', 'nope', "I can't", 'Not today', 'no sorry I am sick', 'I am unavailable', 'yeah no I cannot'])
    assert.equal(heard(s), '2', s);
  for (const s of ['', 'hello?', 'what time'])
    assert.equal(heard(s), '', s);
});

test('snow call: answering by voice on the call', async (t) => {
  const { snow, calls, at, bob } = await setup(t);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard', people: [bob.id] }, 'Night Guy');
  at('2026-12-03T08:00:00Z');
  await snow.tick();
  const token = calls[0].url.split('/').pop();
  assert.match(await snow.voiceAnswer(token, '', 'Hmm what'), /<Gather/, 'not clear: asked again');
  assert.match(await snow.voiceAnswer(token, '', 'Yeah, I can'), /Thank you\. See you there\./);
  assert.equal((await snow.get(c.id)).people.find((p) => p.name === 'Bob Smith').status, 'coming');
});

/** A short WAV like the phone app makes: 16 kHz, 16-bit, mono. */
function wav(secs = 2) {
  const n = 16000 * secs; const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), 44 + i * 2);
  return b;
}

test('their own recorded message: played in place of the opening, or as the whole message', async (t) => {
  const { snow, at, calls } = await setup(t);
  await assert.rejects(() => snow.saveRecording(Buffer.from('not audio'), 'x'), /could not be read/);
  await assert.rejects(() => snow.saveRecording(wav(0.5), 'x'), /too short/);
  const recs = await snow.saveRecording(wav(3), 'Heavy snow tonight', 'Night Guy');
  assert.equal(recs.length, 1);
  assert.equal(recs[0].name, 'Heavy snow tonight');
  assert.equal(recs[0].secs, 3);
  assert.equal(recs[0].data, undefined, 'the list never carries the audio');
  const id = recs[0].id;
  assert.equal((await snow.recordingData(id)).subarray(0, 4).toString(), 'RIFF');
  await assert.rejects(() => snow.start({ day: '2026-12-03', time: '04:00', recording_id: 'nope' }), /deleted/);

  const c = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard', recording_id: id, script: 'ignored when recorded' }, 'Night Guy');
  at('2026-12-03T08:00:00Z');
  await snow.tick();
  const token = calls[0].url.split('/').pop();
  const twiml = await snow.voiceTwiml(token);
  assert.match(twiml, /<Gather [^>]*><Play>https:\/\/dispatch\.example\/voice\/rec\/[\w-]+\.wav<\/Play><Say[^>]*>Start at 4 AM\. Report to the yard\. Say yes, or press 1\. Say no, or press 2\.<\/Say><\/Gather>/);
  assert.doesNotMatch(twiml, /Adams Brothers calling|ignored/);
  await assert.rejects(() => snow.removeRecording(id), /running uses it/);
  await snow.cancel(c.id);

  const all = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard', recording_id: id, recording_all: true }, 'Night Guy');
  at('2026-12-03T08:31:00Z');
  await snow.tick();
  const tok2 = calls[calls.length - 1].url.split('/').pop();
  assert.match(await snow.voiceTwiml(tok2), /<Play>[^<]+\.wav<\/Play><Say[^>]*>Say yes, or press 1\. Say no, or press 2\.<\/Say><\/Gather>/, 'the recording says it all: just "press 1" after it');
  await snow.cancel(all.id);
  assert.equal((await snow.removeRecording(id)).length, 0);
});

test('the overnight login can record a message and pick the call voice', async (t) => {
  const db = await testDb(t);
  const { createUser } = require('../src/auth');
  const { createDispatch } = require('../src/dispatch');
  const { createApp } = require('../src/server');
  const { createVoice } = require('../src/voice');
  await createUser(db, { email: 'night@test.ca', name: 'Night', password: 'password123', role: 'snow' });
  const fetchImpl = async (url) => (String(url).endsWith('/voices')
    ? { ok: true, json: async () => ({ voices: [{ voice_id: 'v1', name: 'Nicole', preview_url: 'https://x/n.mp3', labels: { gender: 'female' } }] }) }
    : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  const voice = createVoice(db, { key: 'k', fetchImpl });
  const snow = createSnow(db, { voice, publicUrl: 'https://dispatch.example', live: false });
  snow.voice = voice;
  const server = createApp({ db, dispatch: createDispatch(db), snow }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'night@test.ca', password: 'password123' }) }))
    .headers.get('set-cookie').split(';')[0];
  const api = async (path, body, type = 'application/json') => {
    const r = await fetch(base + '/api' + path, { method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': type }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)) });
    return { status: r.status, data: await r.json() };
  };
  const v = await api('/snow/voices');
  assert.equal(v.status, 200);
  assert.equal(v.data.voices[0].name, 'Nicole');
  assert.equal((await api('/snow/voice', { voice_id: 'v1', name: 'Nicole' })).data.voice_name, 'Nicole');
  assert.equal((await api('/snow')).data.voice.voice_name, 'Nicole');
  const saved = await api('/snow/recordings?name=Tonight', wav(2), 'audio/wav');
  assert.equal(saved.status, 200);
  assert.equal(saved.data[0].name, 'Tonight');
  const audio = await fetch(`${base}/voice/rec/${saved.data[0].id}.wav`);
  assert.equal(audio.status, 200, 'the phone system fetches it with no login');
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.equal((await fetch(`${base}/voice/rec/nope.wav`)).status, 404);
  assert.equal((await api(`/snow/recordings/${saved.data[0].id}/remove`, {})).data.length, 0);
});

test('a finished call-out can be deleted (a test call): it leaves the history', async (t) => {
  const { snow } = await setup(t);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', place: 'the yard' }, 'Josh');
  await assert.rejects(() => snow.removeCall(c.id), /still running/);
  await snow.cancel(c.id);
  assert.equal((await snow.history({ from: '2026-12-01', to: '2026-12-05' })).calls.length, 1);
  assert.deepEqual(await snow.removeCall(c.id), { ok: true });
  const h = await snow.history({ from: '2026-12-01', to: '2026-12-05' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.people.reduce((n, p) => n + p.called, 0), 0);
  await assert.rejects(() => snow.removeCall(c.id), /No such/);
});

test('the saved message: their own words lose a typed "press 1", and the time and place can be left out', async (t) => {
  const { cleanScript } = require('../src/snow');
  assert.equal(cleanScript('Are you able to come in for snow removal? Say yes or, press 1. Say no or, press 2.'), 'Are you able to come in for snow removal?');
  assert.equal(cleanScript('  Big   storm tonight. '), 'Big storm tonight.');
  const { snow, at, calls } = await setup(t);
  assert.deepEqual(await snow.savedMessage(), { kind: 'usual', script: '', recording_id: '', details: true });
  await assert.rejects(() => snow.saveMessage({ kind: 'type', script: 'Press 1 for yes.' }), /Type the words/);
  await assert.rejects(() => snow.saveMessage({ kind: 'rec', recording_id: 'nope' }), /Record your message first/);
  const saved = await snow.saveMessage({ kind: 'type', script: 'Big storm, we need everyone at 3. Press 1 for yes.', details: false, place: 'the shop' });
  assert.deepEqual(saved, { kind: 'type', script: 'Big storm, we need everyone at 3.', recording_id: '', details: false });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', script: saved.script, details: false }, 'Night Guy');
  at('2026-12-03T08:00:00Z');
  await snow.tick();
  const twiml = await snow.voiceTwiml(calls[0].url.split('/').pop());
  assert.match(twiml, />Big storm, we need everyone at 3\. Say yes, or press 1\. Say no, or press 2\.</);
  assert.doesNotMatch(twiml, /Start at|Report to/);
  await snow.cancel(c.id);
});

test('short of people: call more on the same call-out, from any crew, even after it finished', async (t) => {
  const { snow, at, calls, texts, bob, sue } = await setup(t);
  const pat = await snow.saveShoveler({ name: 'Pat Plow', phone: '705-555-0303', call_ahead_min: 60, crew: 'plow' });
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now', shovelers: [bob.id], need: 0 }, 'Night Guy');
  assert.equal(calls.length, 1);
  await snow.handleReply('+17055550301', '2'); // Bob can't: the call-out is finished, one short
  assert.equal((await snow.get(c.id)).status, 'done');
  await assert.rejects(() => snow.addPeople(c.id, [bob.id]), /Tick who to call/, 'already on it');
  const more = await snow.addPeople(c.id, [sue.id, pat.id], 'Night Guy');
  assert.equal(more.status, 'running', 'opened again');
  assert.deepEqual(more.people.map((p) => p.name).sort(), ['Bob Smith', 'Pat Plow', 'Sue Lee']);
  assert.equal(calls.length, 3, 'both phoned right away');
  assert.ok(texts.some((x) => x.to === '+17055550302' && /Reply 1/.test(x.body)));
  await snow.handleReply('+17055550303', '1');
  assert.equal((await snow.get(c.id)).people.find((p) => p.name === 'Pat Plow').status, 'coming');
  at('2026-12-03T13:00:00Z'); // 8 AM: long after the start
  await snow.cancel(c.id).catch(() => {});
  await assert.rejects(() => snow.addPeople(c.id, [bob.id]), /cancelled|over/);
});

test('with a number needed: adding more raises it, so the new ones are not told "not needed"', async (t) => {
  const { snow, bob, sue } = await setup(t);
  const c = await snow.start({ day: '2026-12-03', time: '04:00', mode: 'now', shovelers: [bob.id, sue.id], need: 1 }, 'Night Guy');
  await snow.handleReply('+17055550301', '1'); // Bob: enough
  const pat = await snow.saveShoveler({ name: 'Pat', phone: '705-555-0304', call_ahead_min: 60 });
  const more = await snow.addPeople(c.id, [pat.id]);
  assert.equal(more.need, 2);
  assert.equal(more.people.find((p) => p.name === 'Pat').status, 'calling');
});
