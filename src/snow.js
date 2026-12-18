/**
 * Snow call-outs: the overnight person presses one button and every shoveler is phoned (and texted) at their own
 * call-ahead time before the start, e.g. start 4:00 AM → Bob (60 min ahead) is called at 3:00, Sue (30 min) at 3:30.
 *
 * The call is a voice through Twilio: "This is Adams Brothers calling, are you available for snow removal? Start at
 * 4 AM. Report to the yard. Say yes or press 1. Say no or press 2." The dispatcher can type their own opening instead (script) Saying yes / no or pressing a key (or texting back 1 / 2) marks them coming or not. No answer: called again
 * 5 minutes later, up to 3 calls. Each person also gets a text with the details. When everyone is done, the
 * results are texted to the numbers given when the call-out started.
 *
 * How many are needed (need): only that many are called at first, in list order; the rest wait on standby ('reserve').
 * Someone says no or misses a call: the next one on standby is called. Once enough have said yes, nobody else is called,
 * and anyone already phoned who hasn't answered is texted that they're not needed ('not_needed').
 *
 * Without Twilio set up (test mode) calls are only written to the log, and the screen can mark the answers by hand.
 */
const crypto = require('node:crypto');
const config = require('./config');
const sms = require('./sms');
const { PHRASES } = require('./voice');
/** Keys or a spoken answer: "yes" / "no" (and the usual ways of saying them). */
const GATHER = 'input="dtmf speech" numDigits="1" timeout="8" speechTimeout="auto" language="en-US" hints="yes, no, yeah, yep, nope, I can, I can\'t"';
/** What someone said on the call → '1' (yes), '2' (no), or '' if it wasn't clear (the question is asked again). */
function heard(text) {
  const t = ` ${String(text).toLowerCase().replace(/[^a-z' ]+/g, ' ')} `;
  const no = /\b(no|nope|nah|not|can't|cannot|can not|won't|unavailable|sick|sorry)\b/.test(t);
  const yes = /\b(yes|yeah|yep|yup|ya|sure|okay|ok|coming|available|i can|absolutely|definitely|be there)\b/.test(t);
  if (no && !/\bno problem\b/.test(t)) return yes && !/\b(not|can't|cannot|won't|no)\b/.test(t) ? '1' : '2';
  return yes ? '1' : '';
}

// The crews, each called on its own: plowers come in earliest. start: the usual start time.
/**
 * Their own words for the opening: one line, and without "press 1 / press 2" (the call always ends with that,
 * so typing it too would have it said twice).
 */
function cleanScript(text) {
  const one = String(text || '').replace(/\s+/g, ' ').trim();
  const kept = one.split(/(?<=[.!?])\s+/).filter((x) => !/\bpress\s*(?:1|2|one|two)\b/i.test(x));
  return kept.join(' ').trim().slice(0, 300);
}
const CREWS = {
  plow: { name: 'Plowers', one: 'plower', start: '03:00' },
  backup: { name: 'Back-up plows', one: 'back-up plow', start: '03:00' },
  sander: { name: 'Sanders', one: 'sander', start: '04:00' },
  shovel: { name: 'Shovellers', one: 'shoveller', start: '04:00', need: 6 },
};
/**
 * Did they come in? A "yes" on the call counts as coming in. The overnight person only marks the exceptions:
 * "didn't show" (came_in = 0) for someone who said yes, or "came in" (came_in = 1) for someone who came without saying yes.
 */
const cameIn = (p) => p.came_in === 1 || p.came_in === true || (p.status === 'coming' && p.came_in !== 0 && p.came_in !== false);
const noShow = (p) => p.came_in === 0 || p.came_in === false;
const crewOf = (k) => (CREWS[k] ? k : 'shovel');
const RETRY_MINUTES = 5;
const MAX_CALLS = 3;
const parseJson = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };
const sqlTime = (d) => d.toISOString().replace('T', ' ').slice(0, 19);
const fromSql = (s) => new Date(String(s).replace(' ', 'T') + 'Z');

class SnowError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** "2026-12-03" + "04:00" in the given time zone → a Date (UTC instant). */
function zonedTime(day, hm, timeZone) {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hm.split(':').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    guess += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(guess);
}

/** "4 AM", "4:30 AM" (how the voice and the text say the start time). */
function sayTime(hm) {
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

function createSnow(db, {
  send = sms.sendSms, now = () => new Date(), timeZone = config.timeZone, publicUrl = config.publicUrl,
  twilio = config.twilio, voiceFrom = process.env.TWILIO_VOICE_FROM || config.twilio.fromNumber,
  fetchImpl = (...a) => fetch(...a), live = config.smsEnabled && config.smsProvider === 'twilio', voice = null,
} = {}) {
  const FALLBACK_VOICE = 'Polly.Joanna-Neural'; // Twilio's own voice, when there's no ElevenLabs voice
  let active = null; // null = not known yet; false = no call-out running (minute checks then ask the database nothing)

  // ---------- shovelers ----------
  async function listShovelers({ all = false, crew = null } = {}) {
    const where = [all ? '' : 'active = 1', crew ? 'crew = ?' : ''].filter(Boolean);
    return db.all(`SELECT * FROM shovelers ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY call_ahead_min DESC, name`, ...(crew ? [crewOf(crew)] : []));
  }
  async function saveShoveler(input) {
    const name = String(input.name || '').trim().slice(0, 80);
    const phone = sms.normalizePhone(input.phone);
    if (!name) throw new SnowError('Enter a name');
    if (!phone) throw new SnowError('Enter a cell number, e.g. 705-555-0123');
    const ahead = Math.round(Number(input.call_ahead_min));
    if (!(ahead >= 0 && ahead <= 240)) throw new SnowError('Call-ahead time must be 0 to 240 minutes');
    const activeFlag = input.active === undefined ? 1 : input.active ? 1 : 0;
    const crew = crewOf(input.crew);
    const note = String(input.note || '').trim().slice(0, 80);
    const callAt = String(input.call_at || '').trim();
    if (callAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(callAt)) throw new SnowError('Set call time must look like 03:30');
    if (input.id) {
      await db.run('UPDATE shovelers SET name = ?, phone = ?, call_ahead_min = ?, active = ?, crew = ?, note = ?, call_at = ? WHERE id = ?',
        name, phone, ahead, activeFlag, crew, note, callAt, Number(input.id));
      return db.get('SELECT * FROM shovelers WHERE id = ?', Number(input.id));
    }
    const r = await db.run('INSERT INTO shovelers (name, phone, call_ahead_min, active, crew, note, call_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      name, phone, ahead, activeFlag, crew, note, callAt);
    return db.get('SELECT * FROM shovelers WHERE id = ?', Number(r.lastInsertRowid));
  }

  /** Take someone off the list for good. Their past call-outs stay in the history (by name). */
  async function removeShoveler(id) {
    const s = await db.get('SELECT id FROM shovelers WHERE id = ?', Number(id));
    if (!s) throw new SnowError('Not found', 404);
    const busy = await db.get(`SELECT p.id FROM snow_call_people p JOIN snow_calls c ON c.id = p.call_id WHERE c.status = 'running' AND p.shoveler_id = ?`, s.id);
    if (busy) throw new SnowError('They are in a call-out that is running: wait for it to finish');
    await db.run('DELETE FROM shovelers WHERE id = ?', s.id);
    return { ok: true };
  }

  // ---------- starting a call-out ----------
  /** When to phone someone for a call-out starting at startAt: their set call time if they have one, else their call-ahead time. */
  function dueFor(p, day, startAt, mode) {
    if (mode === 'now') return now();
    let due;
    if (p.call_at) {
      due = zonedTime(day, p.call_at, timeZone);
      // A set time belongs to the night of this start: the evening before, or the same morning.
      if (due.getTime() - startAt.getTime() > 12 * 3600e3) due = new Date(due.getTime() - 24 * 3600e3);
      if (startAt.getTime() - due.getTime() > 12 * 3600e3) due = new Date(due.getTime() + 24 * 3600e3);
    } else due = new Date(startAt.getTime() - p.call_ahead_min * 60e3);
    return new Date(Math.max(now().getTime(), due.getTime()));
  }

  /** { crew, day, time, place, note, script, mode: 'ahead' | 'now', notify: [phones] }. script: the dispatcher's own opening line(s). */
  async function start(input, userName = '') {
    const crew = crewOf(input.crew);
    if (await db.get("SELECT id FROM snow_calls WHERE status = 'running' AND crew = ?", crew)) {
      throw new SnowError(`A ${CREWS[crew].name.toLowerCase()} call is already running. Finish or cancel it first.`);
    }
    const day = String(input.day || '');
    const time = String(input.time || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new SnowError('Pick the start date and time');
    const startAt = zonedTime(day, time, timeZone);
    if (startAt.getTime() < now().getTime() - 60 * 60e3) throw new SnowError('That start time has already passed');
    const place = String(input.place || '').trim().slice(0, 120) || 'the yard';
    const note = String(input.note || '').trim().slice(0, 160);
    const script = cleanScript(input.script);
    const recordingId = String(input.recording_id || '');
    if (recordingId && !(await db.get('SELECT id FROM snow_recordings WHERE id = ?', recordingId))) throw new SnowError('That recording was deleted: record it again');
    // Leave out "Start at 4 AM. Report to the yard." (their own words or recording say it already).
    const recordingAll = input.details === false || input.recording_all ? 1 : 0;
    const mode = input.mode === 'now' ? 'now' : 'ahead';
    const need = Math.max(0, Math.min(99, Math.round(Number(input.need) || 0)));
    const notify = [...new Set((Array.isArray(input.notify) ? input.notify : String(input.notify || '').split(/[\n,;]+/)).map(sms.normalizePhone).filter(Boolean))].slice(0, 5);
    let people = await listShovelers({ crew });
    if (!people.length) throw new SnowError(`Add the ${CREWS[crew].name.toLowerCase()} first (their name, cell and call-ahead time)`);
    // Only some of them this time (the ticks on the screen).
    if (Array.isArray(input.shovelers)) {
      const pick = new Set(input.shovelers.map(Number));
      people = people.filter((p) => pick.has(p.id));
      if (!people.length) throw new SnowError('Tick who to call');
    }
    const r = await db.run(`INSERT INTO snow_calls (day, start_time, start_at, place, note, script, mode, notify, status, created_by, crew, need, recording_id, recording_all)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?)`, day, time, sqlTime(startAt), place, note, recordingId ? '' : script, mode, JSON.stringify(notify), String(userName).slice(0, 80), crew,
      need && need < people.length ? need : 0, recordingId, recordingAll);
    const callId = Number(r.lastInsertRowid);
    await record(callId);
    // In list order: the first `need` are called; the rest are on standby until someone can't come.
    for (const [i, p] of people.entries()) {
      const due = dueFor(p, day, startAt, mode);
      await db.run(`INSERT INTO snow_call_people (call_id, shoveler_id, name, phone, due_at, token, status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        callId, p.id, p.name, p.phone, sqlTime(due), crypto.randomBytes(12).toString('base64url'), need && i >= need ? 'reserve' : 'waiting');
    }
    active = true;
    await tick();
    return get(callId);
  }

  /**
   * Call more people on a call-out (short of people, and the standby list is used up): anyone not already on it, from any
   * crew, is phoned and texted right away. A call-out that just finished is opened again (until 3 hours after its start).
   */
  async function addPeople(callId, ids, userName = '') {
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', Number(callId));
    if (!call) throw new SnowError('No such snow call', 404);
    if (call.status === 'cancelled') throw new SnowError('That call-out was cancelled: start a new one');
    if (call.status !== 'running' && fromSql(call.start_at).getTime() < now().getTime() - 3 * 3600e3) throw new SnowError('That call-out is over: start a new one');
    if (call.status !== 'running' && await db.get("SELECT id FROM snow_calls WHERE status = 'running' AND crew = ?", crewOf(call.crew))) {
      throw new SnowError(`A newer ${CREWS[crewOf(call.crew)].name.toLowerCase()} call is running: add them to that one`);
    }
    const already = new Set((await db.all('SELECT shoveler_id FROM snow_call_people WHERE call_id = ?', call.id)).map((r) => Number(r.shoveler_id)));
    const pick = [...new Set((Array.isArray(ids) ? ids : []).map(Number))].filter((id) => !already.has(id));
    const people = [];
    for (const id of pick) { const s = await db.get('SELECT * FROM shovelers WHERE id = ?', id); if (s) people.push(s); }
    if (!people.length) throw new SnowError('Tick who to call');
    // Wanting more than were asked for: raise how many are needed, so the new ones aren't told "not needed".
    const coming = Number((await db.get("SELECT COUNT(*) AS n FROM snow_call_people WHERE call_id = ? AND status = 'coming'", call.id)).n);
    if (Number(call.need) && coming + people.length > Number(call.need)) await db.run('UPDATE snow_calls SET need = ? WHERE id = ?', coming + people.length, call.id);
    if (call.status !== 'running') await db.run("UPDATE snow_calls SET status = 'running', finished_at = NULL, cleared_at = NULL WHERE id = ?", call.id);
    for (const p of people) {
      await db.run(`INSERT INTO snow_call_people (call_id, shoveler_id, name, phone, due_at, token, status) VALUES (?, ?, ?, ?, ?, ?, 'waiting')`,
        call.id, p.id, p.name, p.phone, sqlTime(now()), crypto.randomBytes(12).toString('base64url'));
    }
    console.log(`Snow call ${call.id}: ${people.map((p) => p.name).join(', ')} added by ${userName || 'someone'}`);
    active = true;
    await tick();
    return get(call.id);
  }

  /** Every call-out still running (one per crew at most), newest first. */
  async function running() {
    const rows = await db.all("SELECT id FROM snow_calls WHERE status = 'running' ORDER BY id DESC");
    active = rows.length > 0;
    return Promise.all(rows.map((r) => get(r.id)));
  }
  /** The newest running call-out, or null. */
  async function current() {
    return (await running())[0] || null;
  }

  async function get(id) {
    const c = await db.get('SELECT * FROM snow_calls WHERE id = ?', Number(id));
    if (!c) return null;
    c.notify = parseJson(c.notify, []);
    c.crew = crewOf(c.crew);
    c.crew_name = CREWS[c.crew].name;
    c.people = await db.all(`SELECT id, shoveler_id, name, phone, due_at, status, attempts, last_attempt_at, answered_at, via, came_in, came_in_by, came_in_at
      FROM snow_call_people WHERE call_id = ? ORDER BY due_at, name`, c.id);
    c.counts = { coming: 0, not_coming: 0, no_answer: 0, waiting: 0, calling: 0, cancelled: 0, failed: 0, reserve: 0, not_needed: 0, came_in: 0, no_show: 0 };
    for (const p of c.people) {
      c.counts[p.status] = (c.counts[p.status] || 0) + 1;
      p.came = cameIn(p);
      if (p.came) c.counts.came_in++;
      if (noShow(p)) c.counts.no_show++;
    }
    c.say = sayTime(c.start_time);
    c.live = live;
    return c;
  }
  /** The last call-out that's finished (its results stay on the screen until the next one starts). */
  /** The last finished call-out, for the results on screen, unless it's been cleared off. */
  async function last() {
    return (await lastByCrew())[0] || null;
  }
  /** Each crew's last finished call-out that hasn't been cleared off the screen: the morning check. */
  async function lastByCrew() {
    const out = [];
    for (const crew of Object.keys(CREWS)) {
      const row = await db.get("SELECT id, cleared_at FROM snow_calls WHERE status IN ('done', 'cancelled') AND crew = ? ORDER BY id DESC LIMIT 1", crew);
      if (row && !row.cleared_at) out.push(await get(row.id));
    }
    return out.sort((a, b) => b.id - a.id);
  }
  /** "Clear the board": take a finished call-out's results off the screen (it stays in the records). */
  async function clear(id) {
    const call = await db.get('SELECT id, status FROM snow_calls WHERE id = ?', Number(id));
    if (!call) throw new SnowError('No such snow call', 404);
    if (!['done', 'cancelled'].includes(call.status)) throw new SnowError('That call-out is still running: cancel it first');
    await db.run("UPDATE snow_calls SET cleared_at = datetime('now') WHERE id = ?", call.id);
    return { ok: true };
  }
  /**
   * The call message, saved on the Message tab and used for every call-out until it's changed:
   * { kind: 'usual' | 'type' | 'rec', script, recording_id, details }. details: say the start time and place.
   */
  async function savedMessage() {
    let m = {};
    try { m = JSON.parse((await db.get('SELECT value FROM settings WHERE key = ?', 'snow_message'))?.value || '{}'); } catch { /* fall back to the usual */ }
    const out = { kind: ['usual', 'type', 'rec'].includes(m.kind) ? m.kind : 'usual', script: cleanScript(m.script), recording_id: String(m.recording_id || ''), details: m.details !== false };
    if (out.recording_id && !(await db.get('SELECT id FROM snow_recordings WHERE id = ?', out.recording_id))) out.recording_id = '';
    if (out.kind === 'rec' && !out.recording_id) out.kind = 'usual';
    if (out.kind === 'type' && !out.script) out.kind = 'usual';
    return out;
  }
  async function saveMessage(input = {}) {
    const kind = ['usual', 'type', 'rec'].includes(input.kind) ? input.kind : 'usual';
    const script = cleanScript(input.script);
    const recordingId = String(input.recording_id || '');
    if (kind === 'type' && !script) throw new SnowError('Type the words for the start of the call');
    if (kind === 'rec' && !(recordingId && await db.get('SELECT id FROM snow_recordings WHERE id = ?', recordingId))) throw new SnowError('Record your message first, or pick one of your recordings');
    const m = { kind, script, recording_id: recordingId, details: input.details !== false };
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'snow_message', JSON.stringify(m));
    if (typeof input.place === 'string' && input.place.trim()) {
      await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'snow_place', input.place.trim().slice(0, 120));
    }
    return savedMessage();
  }

  /** Delete a finished call-out for good (a test call, or one started by mistake): it leaves the history too. */
  async function removeCall(id) {
    const call = await db.get('SELECT id, status FROM snow_calls WHERE id = ?', Number(id));
    if (!call) throw new SnowError('No such snow call', 404);
    if (!['done', 'cancelled'].includes(call.status)) throw new SnowError('That call-out is still running: cancel it first');
    await db.tx(async (t) => {
      await t.run('DELETE FROM snow_call_people WHERE call_id = ?', call.id);
      await t.run('DELETE FROM snow_audio WHERE call_id = ?', call.id);
      await t.run('DELETE FROM snow_calls WHERE id = ?', call.id);
    });
    return { ok: true };
  }
  async function recent(limit = 5) {
    return db.all('SELECT id, day, start_time, place, status, created_at FROM snow_calls ORDER BY id DESC LIMIT ?', limit);
  }

  // ---------- calling ----------
  const message = (c) => `${c.recording_id ? '[their recording] ' : ''}${parts(c).main.join(' ')}`;
  // Everything the call can say, in parts: each part is its own recording, so the usual ones are reused forever.
  // How the texts name the call-out: "SNOW CALL" for shovellers, "PLOW CALL", "SANDING CALL".
  const callWord = (c) => ({ plow: 'PLOW CALL', backup: 'PLOW CALL', sander: 'SANDING CALL' }[crewOf(c.crew)] || 'SNOW CALL');
  const parts = (c) => ({
    // How it starts (the usual opening, their own words, or their recording, played first: see speech),
    // then the start time and place (unless they turned that off), then always "Say yes, or press 1…".
    main: [...(c.recording_id ? [] : [c.script ? PHRASES.script(c.script) : PHRASES.intros[crewOf(c.crew)]]),
      ...(c.recording_all ? [] : [PHRASES.start(c.start_time), PHRASES.place(c.place), ...(c.note ? [PHRASES.note(c.note)] : [])]), PHRASES.press],
    coming: [PHRASES.coming, PHRASES.start(c.start_time), PHRASES.place(c.place)],
    not_coming: [PHRASES.not_coming],
    not_needed: [PHRASES.not_needed],
    no_answer: [PHRASES.no_answer],
    cancelled: [PHRASES.cancelled],
  });

  /**
   * With an ElevenLabs voice: make sure every part of this call-out is recorded (the usual ones already are; a new
   * place or note is recorded now and kept). Never stops a call-out: a part that can't be recorded is spoken instead.
   */
  async function record(callId) {
    if (!voice || !(await voice.chosen().catch(() => ({}))).voice_id) return false;
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', callId);
    let all = true;
    let failed = null;
    for (const text of new Set(Object.values(parts(call)).flat())) {
      if (failed) { all = false; break; } // ElevenLabs is down: don't hold up the call-out trying every line
      try { if (!(await voice.ensure(text))) all = false; } catch (err) { all = false; failed = err; }
    }
    if (failed) console.error('Snow call recording failed (the missing parts are read by the standard voice):', failed.message);
    const chosen = await voice.chosen();
    await db.run('UPDATE snow_calls SET voice = ? WHERE id = ?', `${chosen.voice_name || 'ElevenLabs'}${all ? '' : ' (some parts in the standard voice)'}`, callId);
    return all;
  }
  /** A recorded line, for the phone system to play. */
  async function audio(id) { return voice ? voice.clipData(id) : null; }
  /** TwiML for one part of the call: the recordings where there are some, else the standard voice. */
  async function speech(call, kind) {
    const base = publicUrl.replace(/\/$/, '');
    let out = '';
    let say = []; // parts with no recording run together, so the standard voice reads them as one sentence
    const flush = () => { if (say.length) out += `<Say voice="${FALLBACK_VOICE}">${xml(say.join(' '))}</Say>`; say = []; };
    if (kind === 'main' && call.recording_id) out += `<Play>${xml(base)}/voice/rec/${xml(call.recording_id)}.wav</Play>`;
    for (const text of parts(call)[kind]) {
      const clip = voice ? await voice.clip(text).catch(() => null) : null;
      if (clip) { flush(); out += `<Play>${xml(base)}/voice/clip/${xml(clip.id)}.mp3</Play>`; } else say.push(text);
    }
    flush();
    return out;
  }

  async function placeCall(person, call) {
    const token = person.token;
    if (!live) {
      console.log(`[Snow call not live — would phone ${person.phone} (${person.name}): ${message(call)}]`);
      return { sid: 'local-' + crypto.randomBytes(4).toString('hex') };
    }
    const base = publicUrl.replace(/\/$/, '');
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${twilio.accountSid}/Calls.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: person.phone, From: voiceFrom, Url: `${base}/voice/snow/${token}`, Method: 'POST', Timeout: '30',
        StatusCallback: `${base}/voice/snow/${token}/status`, StatusCallbackMethod: 'POST' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `Twilio error ${res.status}`);
    return { sid: data.sid };
  }

  /** Called every minute (and right after starting): phone whoever is due, retry no-answers, finish when done. */
  async function tick() {
    if (active === false) return null;
    let out = null;
    for (const c of await running()) out = (await tickCall(c)) || out;
    return out;
  }
  async function tickCall(c) {
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', c.id);
    const t = now();
    const due = await db.all(`SELECT * FROM snow_call_people WHERE call_id = ? AND status IN ('waiting', 'no_answer_retry') AND due_at <= ?`, c.id, sqlTime(t));
    for (const p of due) {
      const attempts = p.attempts + 1;
      try {
        const out = await placeCall(p, call);
        await db.run(`UPDATE snow_call_people SET status = 'calling', attempts = ?, last_call_sid = ?, last_attempt_at = ? WHERE id = ?`, attempts, out.sid, sqlTime(t), p.id);
      } catch (err) {
        await db.run(`UPDATE snow_call_people SET status = ?, attempts = ?, last_attempt_at = ?, due_at = ? WHERE id = ?`,
          attempts >= MAX_CALLS ? 'failed' : 'no_answer_retry', attempts, sqlTime(t), sqlTime(new Date(t.getTime() + RETRY_MINUTES * 60e3)), p.id);
        console.error(`Snow call to ${p.name} failed:`, err.message);
      }
      // The text goes with the first call: the details in writing, and a way to answer without picking up.
      if (attempts === 1) {
        await send(p.phone, `ADAMS BROS ${callWord(call)}: start ${sayTime(call.start_time)} at ${call.place}.${call.note ? ' ' + call.note + '.' : ''} Reply 1 if you're coming, 2 if you can't.`)
          .catch((err) => console.error(`Snow call text to ${p.name} failed:`, err.message));
      }
    }
    // A call still "calling" after 3 minutes with no answer from Twilio: treat as no answer.
    const stuck = await db.all(`SELECT * FROM snow_call_people WHERE call_id = ? AND status = 'calling' AND last_attempt_at <= ?`, c.id, sqlTime(new Date(t.getTime() - 3 * 60e3)));
    for (const p of stuck) await noAnswer(p);
    return finishIfDone(c.id);
  }

  async function noAnswer(p) {
    const t = now();
    if (p.attempts >= MAX_CALLS) await db.run(`UPDATE snow_call_people SET status = 'no_answer' WHERE id = ?`, p.id);
    else await db.run(`UPDATE snow_call_people SET status = 'no_answer_retry', due_at = ? WHERE id = ?`, sqlTime(new Date(t.getTime() + RETRY_MINUTES * 60e3)), p.id);
    await topUp(p.call_id);
  }

  /**
   * "Call 6 in": keep enough people being phoned to reach the number needed. A missed call counts as a gap straight
   * away (they're still called again, but the next one on standby is called too). Once enough say yes, stop.
   */
  async function topUp(callId) {
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', callId);
    const need = Number(call?.need) || 0;
    if (!need || call.status !== 'running') return;
    const n = async (list) => Number((await db.get(`SELECT COUNT(*) AS n FROM snow_call_people WHERE call_id = ? AND status IN (${list.map(() => '?').join(', ')})`, callId, ...list)).n);
    const coming = await n(['coming']);
    if (coming >= need) {
      // Enough: nobody else is called. Anyone already phoned who hasn't answered is told by text.
      const rest = await db.all(`SELECT * FROM snow_call_people WHERE call_id = ? AND status IN ('waiting', 'calling', 'no_answer_retry', 'reserve')`, callId);
      for (const p of rest) {
        await db.run(`UPDATE snow_call_people SET status = 'not_needed' WHERE id = ?`, p.id);
        if (p.attempts > 0) {
          await send(p.phone, `ADAMS BROS ${callWord(call)}: thanks ${p.name.split(' ')[0]}, we have enough people this morning. You're not needed today.`)
            .catch((err) => console.error(`Snow call "not needed" text to ${p.name} failed:`, err.message));
        }
      }
      return;
    }
    const gap = need - coming - (await n(['waiting', 'calling']));
    if (gap <= 0) return;
    const next = await db.all(`SELECT id, due_at FROM snow_call_people WHERE call_id = ? AND status = 'reserve' ORDER BY id LIMIT ?`, callId, gap);
    for (const p of next) {
      // Called at their own time, or now if that's passed.
      await db.run(`UPDATE snow_call_people SET status = 'waiting', due_at = ? WHERE id = ?`, sqlTime(new Date(Math.max(now().getTime(), fromSql(p.due_at).getTime()))), p.id);
    }
    if (next.length) active = true;
  }

  async function finishIfDone(callId) {
    await topUp(callId);
    const open = await db.get(`SELECT COUNT(*) AS n FROM snow_call_people WHERE call_id = ? AND status IN ('waiting', 'calling', 'no_answer_retry')`, callId);
    if (Number(open.n)) return null;
    const c = await get(callId);
    if (c.status !== 'running') return null;
    await db.run(`UPDATE snow_calls SET status = 'done', finished_at = ? WHERE id = ?`, sqlTime(now()), callId);
    active = null; // another crew's call-out may still be running
    const names = (s) => c.people.filter((p) => p.status === s).map((p) => p.name);
    const body = `ADAMS BROS ${callWord(c)} ${sayTime(c.start_time)}: ${c.counts.coming} coming${names('coming').length ? ` (${names('coming').join(', ')})` : ''}.`
      + (names('not_coming').length ? ` Can't: ${names('not_coming').join(', ')}.` : '')
      + ([...names('no_answer'), ...names('failed')].length ? ` No answer: ${[...names('no_answer'), ...names('failed')].join(', ')}.` : '')
      + (names('not_needed').length ? ` Not needed: ${names('not_needed').join(', ')}.` : '');
    for (const p of c.notify) await send(p, body).catch(() => {});
    return { done: true, body };
  }

  // ---------- answers ----------
  async function personByToken(token) {
    return db.get('SELECT * FROM snow_call_people WHERE token = ?', String(token || ''));
  }
  async function answer(personId, choice, via) {
    let status = choice === 'coming' ? 'coming' : 'not_coming';
    const me = await db.get('SELECT p.status, c.need, c.id AS call_id FROM snow_call_people p JOIN snow_calls c ON c.id = p.call_id WHERE p.id = ?', personId);
    // A yes after enough have already said yes: thank them, they're not needed (the office can still mark anyone coming).
    if (status === 'coming' && via !== 'office' && Number(me?.need)) {
      const coming = Number((await db.get(`SELECT COUNT(*) AS n FROM snow_call_people WHERE call_id = ? AND status = 'coming' AND id <> ?`, me.call_id, personId)).n);
      if (me.status === 'not_needed' || coming >= Number(me.need)) status = 'not_needed';
    }
    await db.run('UPDATE snow_call_people SET status = ?, answered_at = ?, via = ? WHERE id = ?', status, sqlTime(now()), via, personId);
    const p = await db.get('SELECT call_id FROM snow_call_people WHERE id = ?', personId);
    await finishIfDone(p.call_id);
    return status;
  }

  /** TwiML for the call (Twilio asks when the person picks up). */
  async function voiceTwiml(token) {
    const p = await personByToken(token);
    if (!p) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', p.call_id);
    if (call.status === 'cancelled') return `<?xml version="1.0" encoding="UTF-8"?><Response>${await speech(call, 'cancelled')}</Response>`;
    if (p.status === 'not_needed') return `<?xml version="1.0" encoding="UTF-8"?><Response>${await speech(call, 'not_needed')}</Response>`;
    const action = `/voice/snow/${xml(token)}/answer`;
    const main = await speech(call, 'main');
    return '<?xml version="1.0" encoding="UTF-8"?><Response>'
      + `<Gather ${GATHER} action="${action}" method="POST">${main}</Gather>`
      + `<Gather ${GATHER} action="${action}" method="POST">${main}</Gather>`
      + `${await speech(call, 'no_answer')}</Response>`;
  }
  async function voiceAnswer(token, digits, said = '') {
    const p = await personByToken(token);
    if (!p) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', p.call_id);
    if (!digits && said) digits = heard(said);
    if (digits === '1' || digits === '2') {
      const status = await answer(p.id, digits === '1' ? 'coming' : 'not_coming', 'call');
      return `<?xml version="1.0" encoding="UTF-8"?><Response>${await speech(call, status)}</Response>`;
    }
    return voiceTwiml(token);
  }
  /** Twilio's call status: busy / no answer / failed with no key pressed → try again later. */
  async function voiceStatus(token, status) {
    const p = await personByToken(token);
    if (!p || p.status !== 'calling') return;
    if (['busy', 'no-answer', 'failed', 'canceled', 'completed'].includes(status)) await noAnswer(p);
    await finishIfDone(p.call_id);
  }

  /** A text from a shoveler during a running call-out: "1" / "yes" = coming, "2" / "no" = can't. Null if it isn't one. */
  async function handleReply(phone, body) {
    const setup = await setupReply(phone, body);
    if (setup) return setup;
    if (active === false) return null;
    const p = await db.get(`SELECT p.* FROM snow_call_people p JOIN snow_calls c ON c.id = p.call_id
      WHERE c.status = 'running' AND p.phone = ? ORDER BY p.id DESC LIMIT 1`, phone);
    if (!p) return null;
    const t = String(body || '').trim().toLowerCase();
    const choice = /^(1|y|yes|ok|coming|on my way|omw)\b/.test(t) ? 'coming' : /^(2|n|no|can'?t|cannot|sick)\b/.test(t) ? 'not_coming' : null;
    if (!choice) return { reply: 'Snow call: reply 1 if you are coming, 2 if you can\'t.' };
    const status = await answer(p.id, choice, 'text');
    const call = await db.get('SELECT * FROM snow_calls WHERE id = ?', p.call_id);
    if (status === 'not_needed') return { reply: `Thanks ${p.name.split(' ')[0]}, we already have enough people this morning. You're not needed today.` };
    return { reply: choice === 'coming' ? `Thanks ${p.name.split(' ')[0]}, see you at ${sayTime(call.start_time)}.` : 'Thanks, the office has been told.' };
  }

  // ---------- from the screen ----------
  async function act(personId, what, userName = '') {
    const p = await db.get('SELECT * FROM snow_call_people WHERE id = ?', Number(personId));
    if (!p) throw new SnowError('Not found', 404);
    if (['came_in', 'no_show', 'unmark'].includes(what)) {
      // Who actually came in: the overnight person's (or the office's) check, whatever they answered on the phone.
      await db.run('UPDATE snow_call_people SET came_in = ?, came_in_by = ?, came_in_at = ? WHERE id = ?',
        what === 'unmark' ? null : what === 'came_in' ? 1 : 0, what === 'unmark' ? '' : String(userName).slice(0, 80), what === 'unmark' ? null : sqlTime(now()), p.id);
    } else if (what === 'coming' || what === 'not_coming') await answer(p.id, what, 'office');
    else if (what === 'call_now') {
      await db.run(`UPDATE snow_call_people SET status = 'waiting', due_at = ? WHERE id = ?`, sqlTime(now()), p.id);
      active = true;
      await tick();
    } else throw new SnowError('Unknown action');
    return get(p.call_id);
  }
  async function cancel(callId) {
    await db.run(`UPDATE snow_calls SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'running'`, sqlTime(now()), Number(callId));
    // Anyone not yet called, or whose phone is ringing right now (if they pick up, the call says it was cancelled).
    await db.run(`UPDATE snow_call_people SET status = 'cancelled' WHERE call_id = ? AND status IN ('waiting', 'no_answer_retry', 'calling', 'reserve')`, Number(callId));
    active = null;
    return get(callId);
  }

  // ---------- history: who picked up, who missed the call, who came in ----------
  /** Call-outs whose start day is from..to (YYYY-MM-DD), newest first, with everyone in each; and a total per person. */
  async function history({ from, to, crew = null } = {}) {
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
    if (!ok(from) || !ok(to)) throw new SnowError('Pick the dates');
    const rows = await db.all(`SELECT id FROM snow_calls WHERE day >= ? AND day <= ? ${crew ? 'AND crew = ?' : ''} ORDER BY day DESC, start_time DESC, id DESC`,
      from, to, ...(crew ? [crewOf(crew)] : []));
    const calls = [];
    for (const r of rows) calls.push(await get(r.id));
    const people = new Map();
    for (const c of calls) {
      for (const p of c.people) {
        if (p.status === 'cancelled' || p.status === 'reserve' || (p.status === 'not_needed' && !p.attempts)) continue; // never phoned
        const key = p.shoveler_id ? `id${p.shoveler_id}` : `n${p.name}`;
        const t = people.get(key) || { key, name: p.name, crew: c.crew, crew_name: c.crew_name, called: 0, said_yes: 0, said_no: 0, missed: 0, came_in: 0, no_show: 0,
          yes_no_show: 0, last_no_show: null, last_missed: null, last_said_no: null, log: [] };
        t.called++;
        if (p.status === 'coming') t.said_yes++;
        else if (p.status === 'not_coming') { t.said_no++; t.last_said_no = t.last_said_no || c.day; }
        else if (['no_answer', 'failed'].includes(p.status)) { t.missed++; t.last_missed = t.last_missed || c.day; }
        if (cameIn(p)) t.came_in++;
        if (noShow(p)) { t.no_show++; t.last_no_show = t.last_no_show || c.day; if (p.status === 'coming') t.yes_no_show++; }
        // Their call-outs, newest first (calls are newest first): for streaks and their own page.
        t.log.push({ call_id: c.id, id: p.id, day: c.day, crew_name: c.crew_name, start_time: c.start_time, status: p.status, attempts: p.attempts,
          came: cameIn(p), no_show: noShow(p), came_in: p.came_in, came_in_by: p.came_in_by });
        people.set(key, t);
      }
    }
    // Everyone on the crews, even if they haven't been called yet in these dates.
    for (const s of await listShovelers({ crew })) {
      const key = `id${s.id}`;
      if (!people.has(key)) {
        const k = crewOf(s.crew);
        people.set(key, { key, name: s.name, crew: k, crew_name: CREWS[k].name, called: 0, said_yes: 0, said_no: 0, missed: 0, came_in: 0, no_show: 0,
          yes_no_show: 0, last_no_show: null, last_missed: null, last_said_no: null, log: [] });
      }
    }
    // Streaks, for the leaderboard. Answered: picked up and said yes or no (a missed call ends it).
    // Came in: came in when called. Calls still running, or where they weren't needed, don't count either way.
    for (const t of people.values()) {
      const runs = (counts, breaks) => {
        let cur = 0; let best = 0; let run = 0; let current = true;
        for (const e of t.log) { // newest first
          if (counts(e)) { run++; if (current) cur = run; } else if (breaks(e)) { best = Math.max(best, run); run = 0; current = false; }
        }
        return { current: cur, best: Math.max(best, run) };
      };
      const answered = (e) => ['coming', 'not_coming'].includes(e.status) && !e.no_show;
      const missedIt = (e) => ['no_answer', 'failed'].includes(e.status) || e.no_show;
      const a = runs(answered, missedIt);
      const c = runs((e) => e.came, (e) => !e.came && (missedIt(e) || e.status === 'not_coming'));
      t.answer_streak = a.current; t.best_answer_streak = a.best;
      t.came_streak = c.current; t.best_came_streak = c.best;
    }
    const order = Object.keys(CREWS);
    return { from, to, calls, people: [...people.values()].sort((a, b) => order.indexOf(a.crew) - order.indexOf(b.crew) || a.name.localeCompare(b.name)) };
  }
  /** The history as a spreadsheet (CSV): one row per person per call-out. */
  async function historyCsv(range) {
    const h = await history(range);
    const STATUS = { coming: 'Yes', not_coming: 'No', no_answer: 'No answer', failed: 'No answer', cancelled: 'Not called', waiting: 'Waiting', calling: 'Calling', no_answer_retry: 'Waiting', reserve: 'Standby (not called)', not_needed: 'Not needed' };
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [['Date', 'Crew', 'Start', 'Name', 'Phone', 'Answer', 'Answered by', 'Calls made', 'Came in', 'Marked by'].join(',')];
    for (const c of h.calls) for (const p of c.people) {
      lines.push([c.day, c.crew_name, sayTime(c.start_time), p.name, p.phone, STATUS[p.status] || p.status, p.via, p.attempts,
        cameIn(p) ? 'Yes' : noShow(p) ? 'No (didn\'t show)' : '', p.came_in_by].map(cell).join(','));
    }
    return lines.join('\n') + '\n';
  }

  // ---------- the morning report: who came in, texted at a set time (e.g. 6:15 AM to Danielle) ----------
  const getSetting = async (k, fallback = '') => (await db.get('SELECT value FROM settings WHERE key = ?', k))?.value ?? fallback;
  const setSetting = (k, v) => db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
  /** The local date and time now: { day: 'YYYY-MM-DD', hm: 'HH:MM' }. */
  function localNow() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(now()).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
  }
  async function reportSettings() {
    const s = parseJson(await getSetting('snow_report', '{}'), {});
    return { time: /^\d{2}:\d{2}$/.test(s.time || '') ? s.time : '06:15', to: Array.isArray(s.to) ? s.to : [], crews: Array.isArray(s.crews) && s.crews.length ? s.crews : ['shovel'] };
  }
  async function saveReportSettings(input) {
    const time = String(input.time || '06:15');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new SnowError('Pick the time to send it');
    const raw = Array.isArray(input.to) ? input.to : String(input.to || '').split(/[\n,;]+/);
    const to = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean).map((x) => {
      const n = sms.normalizePhone(x);
      if (!n) throw new SnowError(`"${x}" doesn't look like a cell number`);
      return n;
    }))].slice(0, 5);
    const crews = (Array.isArray(input.crews) ? input.crews : []).filter((k) => CREWS[k]);
    const s = { time, to, crews: crews.length ? crews : ['shovel'] };
    await setSetting('snow_report', JSON.stringify(s));
    return s;
  }
  /** The report text for a day's call-outs of those crews, or null if there were none. */
  async function reportText(day, crews) {
    const rows = await db.all(`SELECT id FROM snow_calls WHERE day = ? AND status <> 'cancelled' AND crew IN (${crews.map(() => '?').join(', ')}) ORDER BY crew, id`, day, ...crews);
    if (!rows.length) return null;
    const date = new Date(day + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const parts = [];
    for (const { id } of rows) {
      const c = await get(id);
      const ppl = c.people.filter((p) => !['cancelled', 'reserve'].includes(p.status) && !(p.status === 'not_needed' && !p.attempts));
      const names = (f) => ppl.filter(f).map((p) => p.name);
      const came = names(cameIn);
      const didntShow = names((p) => noShow(p) && p.status === 'coming');
      const no = names((p) => p.status === 'not_coming' && !cameIn(p));
      const missed = names((p) => ['no_answer', 'failed'].includes(p.status) && !cameIn(p));
      parts.push([`${c.crew_name} (${sayTime(c.start_time)} start)`,
        `Came in (${came.length}): ${came.join(', ') || 'nobody'}`,
        didntShow.length ? `Said yes but didn't show: ${didntShow.join(', ')}` : '',
        no.length ? `Said no: ${no.join(', ')}` : '',
        missed.length ? `Didn't answer: ${missed.join(', ')}` : ''].filter(Boolean).join('\n'));
    }
    return `ADAMS BROS snow call, ${date}\n${parts.join('\n\n')}`;
  }
  /**
   * Send the report now (the "Send it now" button): for the day given, or else this morning's call-outs, or, the evening
   * before, tomorrow morning's.
   */
  async function sendReport(day = null) {
    const s = await reportSettings();
    if (!s.to.length) throw new SnowError('Add a cell number to send it to');
    let body = null;
    if (day) body = await reportText(day, s.crews);
    else {
      const today = localNow().day;
      const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
      body = (await reportText(today, s.crews)) || (await reportText(tomorrow, s.crews));
    }
    if (!body) return { sent: 0, body: null, reason: 'No call-outs for those crews that day' };
    const results = [];
    for (const to of s.to) {
      try { await send(to, body); results.push({ to, ok: true }); } catch (err) { results.push({ to, ok: false, error: err.message }); }
    }
    return { sent: results.filter((r) => r.ok).length, results, body };
  }
  /** Checked every minute: at the set time, once a day, if there was a call-out that morning. Not after noon. */
  async function runReport() {
    const s = await reportSettings();
    if (!s.to.length) return null;
    const { day, hm } = localNow();
    if (hm < s.time || hm >= '12:00' || (await getSetting('snow_report_sent_day', '')) === day) return null;
    await setSetting('snow_report_sent_day', day);
    const out = await sendReport(day);
    return out.sent ? out : null; // (a day is always given here: only this morning's call-outs)
  }

  // ---------- so the call rings at 3 AM ----------
  /** The snow call number as a contact card (opened from the setup text: one tap saves it). */
  function contactCard() {
    const tel = (n) => String(n || '').replace(/[^+\d]/g, '');
    const numbers = [...new Set([tel(voiceFrom), tel(config.twilio.fromNumber)].filter(Boolean))];
    return ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Adams Bros Snow Call', 'N:Snow Call;Adams Bros;;;', 'ORG:Adams Bros Construction',
      ...numbers.map((n, i) => `TEL;TYPE=${i ? 'CELL' : 'WORK,VOICE'}:${n}`),
      'NOTE:Early-morning snow call-outs. Mark this contact as a favourite so it rings through Do Not Disturb.', 'END:VCARD', ''].join('\r\n');
  }
  // ---------- their own recorded message ----------
  const MAX_REC = 2.5 * 1024 * 1024; // about a minute at 16 kHz
  /** A WAV recorded on the phone (16-bit PCM, made by the app so the phone system can play it). */
  async function saveRecording(data, name, userName = '') {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || []);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new SnowError('That recording could not be read: try again');
    if (buf.length > MAX_REC) throw new SnowError('That recording is too long: keep it under a minute');
    const fmt = buf.indexOf('fmt ', 12, 'ascii');
    const byteRate = fmt > 0 ? buf.readUInt32LE(fmt + 16) : 0;
    const secs = byteRate ? Math.round(((buf.length - 44) / byteRate) * 10) / 10 : 0;
    if (secs < 1) throw new SnowError('That recording is too short');
    const id = crypto.randomBytes(12).toString('base64url');
    const label = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || `Recorded ${new Intl.DateTimeFormat('en-CA', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(now())}`;
    await db.run('INSERT INTO snow_recordings (id, name, secs, data, created_by) VALUES (?, ?, ?, ?, ?)', id, label, secs, buf, String(userName).slice(0, 80));
    return listRecordings();
  }
  const listRecordings = () => db.all('SELECT id, name, secs, created_by, created_at FROM snow_recordings ORDER BY created_at DESC, id LIMIT 20');
  async function removeRecording(id) {
    if (await db.get("SELECT id FROM snow_calls WHERE recording_id = ? AND status = 'running'", String(id))) throw new SnowError('A call-out that is running uses it: wait until it is done');
    await db.run('DELETE FROM snow_recordings WHERE id = ?', String(id));
    return listRecordings();
  }
  async function recordingData(id) {
    const r = await db.get('SELECT data FROM snow_recordings WHERE id = ?', String(id || ''));
    return r ? Buffer.from(r.data) : null;
  }

  /** Text shovelers (all, or the ids given) how to save the number so the call rings at night and isn't flagged as spam. */
  /**
   * The setup text, in two steps so it isn't taken for spam: the first text has no link and asks for a reply
   * (a number they've texted back is "known" to the phone); the contact to save goes out once they reply SNOW.
   */
  async function sendSetupText(ids = null) {
    let people = await listShovelers();
    if (Array.isArray(ids)) { const pick = new Set(ids.map(Number)); people = people.filter((p) => pick.has(p.id)); }
    const number = sms.prettyPhone(voiceFrom);
    const results = [];
    for (const p of people) {
      const body = `Hi ${p.name.split(' ')[0]}, it's Adams Bros. This winter our snow call-outs will phone you from ${number}, `
        + 'usually early in the morning. Please reply SNOW so we know you got this, and we will send you the contact to save.';
      try {
        await send(p.phone, body);
        await db.run('UPDATE shovelers SET setup_texted_at = ? WHERE id = ?', sqlTime(now()), p.id);
        results.push({ id: p.id, name: p.name, ok: true });
      } catch (err) { results.push({ id: p.id, name: p.name, ok: false, error: err.message }); }
    }
    return { results, number };
  }
  /** A shoveler answering the setup text with SNOW: send the contact and how to let it ring at night. */
  async function setupReply(phone, body) {
    if (!/^\W*snow\b/i.test(String(body || '').trim())) return null;
    const p = await db.get('SELECT * FROM shovelers WHERE phone = ? AND setup_texted_at IS NOT NULL ORDER BY id DESC LIMIT 1', phone);
    if (!p) return null;
    await db.run('UPDATE shovelers SET setup_replied_at = ? WHERE id = ?', sqlTime(now()), p.id);
    const link = `${publicUrl.replace(/\/$/, '')}/snow/contact.vcf`;
    return { reply: `Thanks ${p.name.split(' ')[0]}! Save our number ${sms.prettyPhone(voiceFrom)} as "Adams Bros Snow Call" (or open ${link} to add it). `
      + 'Then make it a Favourite so the call rings through Do Not Disturb at night.' };
  }

  return { addPeople, savedMessage, saveMessage, removeCall, saveRecording, listRecordings, removeRecording, recordingData, reportSettings, saveReportSettings, reportText, sendReport, runReport, listShovelers, saveShoveler, removeShoveler, start, current, running, last, lastByCrew, history, historyCsv, clear, get, recent, tick, voiceTwiml, voiceAnswer, voiceStatus, handleReply, act, cancel, sayTime,
    audio, contactCard, sendSetupText, voiceFrom: () => voiceFrom, voice, live: () => live };
}

module.exports = { cleanScript, createSnow, zonedTime, sayTime, SnowError, CREWS, heard };
