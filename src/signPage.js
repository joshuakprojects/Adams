// The page someone opens from their "please read and sign" email: open each PDF, tick it, type your name, sign.
const config = require('./config');
const { localTime } = require('./signoffs');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nice = (name) => String(name || '').replace(/\.pdf$/i, '');

const CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f2ee; color: #111; font: 17px/1.45 -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
  header { background: #111; color: #fff; padding: 14px 18px; display: flex; align-items: center; gap: 12px; border-bottom: 5px solid #FFD101; }
  header img { width: 38px; height: 38px; border-radius: 9px; }
  header b { font-size: 17px; letter-spacing: .02em; } header span { display: block; color: #bbb; font-size: 13px; }
  main { max-width: 640px; margin: 0 auto; padding: 18px 16px 48px; }
  h1 { font-size: 25px; line-height: 1.2; margin: 6px 0 6px; }
  .lead { color: #444; margin: 0 0 14px; }
  .msg { background: #fff; border-left: 4px solid #FFD101; border-radius: 10px; padding: 12px 14px; margin: 0 0 18px; white-space: pre-wrap; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: .06em; color: #666; margin: 22px 0 8px; }
  .doc { background: #fff; border-radius: 14px; padding: 14px; margin: 0 0 10px; box-shadow: 0 1px 2px rgba(0,0,0,.06); }
  .doc .top { display: flex; align-items: center; gap: 12px; }
  .doc .ic { flex: none; width: 42px; height: 50px; border-radius: 6px; background: #fdecea; color: #c62828; font: 800 12px/50px Arial, sans-serif; text-align: center; }
  .doc .nm { flex: 1; min-width: 0; font-weight: 700; overflow-wrap: anywhere; } .doc .nm small { display: block; font-weight: 400; color: #666; font-size: 13px; }
  .open { flex: none; display: inline-block; background: #111; color: #fff; text-decoration: none; font-weight: 700; padding: 10px 16px; border-radius: 10px; font-size: 15px; }
  .open.seen { background: #fff; color: #111; border: 2px solid #111; padding: 8px 14px; }
  label.tick { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; padding-top: 12px; border-top: 1px solid #eee; cursor: pointer; }
  label.tick input { width: 24px; height: 24px; flex: none; margin: 0; accent-color: #111; }
  .field { display: block; margin: 0 0 14px; } .field span { display: block; font-weight: 700; margin-bottom: 6px; }
  input[type=text] { width: 100%; font: inherit; font-size: 19px; padding: 12px; border: 2px solid #ccc; border-radius: 10px; background: #fff; }
  input[type=text]:focus { border-color: #111; outline: none; }
  .pad { position: relative; background: #fff; border: 2px solid #ccc; border-radius: 12px; touch-action: none; }
  .pad.on { border-color: #111; }
  .pad canvas { display: block; width: 100%; height: 190px; border-radius: 10px; cursor: crosshair; }
  .pad .line { position: absolute; left: 18px; right: 18px; bottom: 46px; border-bottom: 2px dashed #ddd; pointer-events: none; }
  .pad .hint { position: absolute; left: 0; right: 0; top: 74px; text-align: center; color: #aaa; pointer-events: none; }
  .pad.on .hint { display: none; }
  .clear { background: none; border: 0; color: #555; text-decoration: underline; font: inherit; font-size: 15px; padding: 8px 0; cursor: pointer; }
  .agree { font-size: 14px; color: #555; margin: 14px 0; }
  .go { width: 100%; border: 0; border-radius: 12px; background: #FFD101; color: #111; font: 800 20px/1 inherit; font-family: inherit; padding: 18px; cursor: pointer; }
  .go:disabled { opacity: .6; }
  .err { background: #fdecea; color: #8a1c1c; border-radius: 10px; padding: 12px; margin: 12px 0 0; display: none; } .err.on { display: block; }
  .done { background: #fff; border-radius: 16px; padding: 22px 18px; text-align: center; }
  .done .big { width: 64px; height: 64px; border-radius: 50%; background: #1d7a3d; color: #fff; font-size: 36px; line-height: 64px; margin: 0 auto 12px; }
  .done.no .big { background: #888; }
  .done .copy { display: inline-block; margin-top: 14px; background: #111; color: #fff; text-decoration: none; padding: 12px 18px; border-radius: 10px; font-weight: 700; }
  footer { text-align: center; color: #888; font-size: 13px; padding: 10px; }`;

function page(title, body, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} – ${esc(config.companyName)}</title>
<link rel="icon" type="image/png" href="/brand/favicon-64.png"><style>${CSS}</style></head><body>
<header><img src="/brand/app-192.png" alt=""><div><b>${esc(config.companyName)}</b><span>Read and sign</span></div></header>
<main>${body}</main><footer>${esc(config.company?.legalName || config.companyName)}</footer>${script}</body></html>`;
}

function renderSignNotFound() {
  return page('Link not found', `<div class="done no"><div class="big">?</div><h1>This link doesn't work</h1>
    <p class="lead">It may have been typed wrong. Ask the office to send it again.</p></div>`);
}

/** x: { request, doc, files, viewed } from signoffs.forToken(). */
function renderSignPage(x, token) {
  const { request: r, doc: d, files, viewed } = x;
  const t = encodeURIComponent(token);
  const first = esc(String(r.name || '').split(/\s+/)[0]);
  if (r.cancelled_at) {
    return page(d.title, `<div class="done no"><div class="big">×</div><h1>This link was cancelled</h1>
      <p class="lead">There's nothing to sign here any more. If you think that's a mistake, ask the office.</p></div>`);
  }
  if (r.signed_at) {
    return page(d.title, `<div class="done"><div class="big">✓</div><h1>Signed. Thank you, ${first}!</h1>
      <p class="lead">You signed <b>${esc(d.title)}</b> as <b>${esc(r.signed_name)}</b> on ${esc(localTime(r.signed_at))}.</p>
      <a class="copy" href="/sign/${t}/signed.pdf">Download your signed copy</a></div>`);
  }
  const docs = files.map((f) => `<div class="doc"><div class="top"><div class="ic">PDF</div>
      <div class="nm">${esc(nice(f.name))}<small>${f.pages ? `${f.pages} page${f.pages === 1 ? '' : 's'}` : ''}</small></div>
      <a class="open ${viewed[f.id] ? 'seen' : ''}" href="/sign/${t}/file/${f.id}" target="_blank" rel="noopener" data-open="${f.id}">${viewed[f.id] ? 'Open again' : 'Open'}</a></div>
    <label class="tick"><input type="checkbox" name="read" value="${f.id}"><span>I have read and understand <b>${esc(nice(f.name))}</b></span></label></div>`).join('');
  const body = `<h1>${esc(d.title)}</h1>
  <p class="lead">Hi ${first}. Please open ${files.length === 1 ? 'the document' : `each of the ${files.length} documents`}, read ${files.length === 1 ? 'it' : 'them'}, then sign at the bottom.</p>
  ${d.message ? `<div class="msg">${esc(d.message)}</div>` : ''}
  <h2>1 · Read</h2>${docs}
  <form id="f" novalidate>
    <h2>2 · Sign</h2>
    <label class="field"><span>Your full name</span><input type="text" name="name" autocomplete="name" value="${esc(r.name)}" required></label>
    <div class="field"><span>Your signature</span>
      <div class="pad" id="pad"><canvas id="cv" aria-label="Draw your signature here"></canvas><div class="line"></div><div class="hint">Sign here with your finger</div></div>
      <button type="button" class="clear" id="clear">Clear and sign again</button></div>
    <p class="agree">By pressing Sign, I agree that this is my electronic signature, and that I have read and understood the document${files.length === 1 ? '' : 's'} above.</p>
    <button class="go" id="go">Sign</button>
    <div class="err" id="err" role="alert"></div>
  </form>`;
  const script = `<script>
(() => {
  const cv = document.getElementById('cv'), pad = document.getElementById('pad'), ctx = cv.getContext('2d');
  let drawn = false, last = null, dpr = 1;
  function size() {
    const keep = drawn ? cv.toDataURL() : null;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(cv.clientWidth * dpr); cv.height = Math.round(cv.clientHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    if (keep) { const im = new Image(); im.onload = () => ctx.drawImage(im, 0, 0, cv.clientWidth, cv.clientHeight); im.src = keep; }
  }
  size(); addEventListener('resize', () => { if (cv.width !== Math.round(cv.clientWidth * dpr)) size(); });
  const at = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); last = at(e); ctx.beginPath(); ctx.arc(last[0], last[1], 1.2, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); });
  cv.addEventListener('pointermove', (e) => { if (!last) return; const p = at(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p;
    if (!drawn) { drawn = true; pad.classList.add('on'); } });
  const up = () => { last = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  document.getElementById('clear').onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); drawn = false; pad.classList.remove('on'); };
  document.querySelectorAll('[data-open]').forEach((a) => a.addEventListener('click', () => { a.classList.add('seen'); a.textContent = 'Open again'; }));
  const err = document.getElementById('err'), go = document.getElementById('go');
  const fail = (m) => { err.textContent = m; err.classList.add('on'); err.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  function png() {
    // A smaller copy keeps the upload light: at most 600 px wide.
    const w = Math.min(600, cv.width), hgt = Math.round(cv.height * w / cv.width);
    const c = document.createElement('canvas'); c.width = w; c.height = hgt; c.getContext('2d').drawImage(cv, 0, 0, w, hgt);
    return c.toDataURL('image/png');
  }
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault(); err.classList.remove('on');
    const read = [...document.querySelectorAll('input[name=read]')].filter((i) => i.checked).map((i) => Number(i.value));
    const all = document.querySelectorAll('input[name=read]').length;
    const name = e.target.name.value.trim();
    if (read.length < all) return fail('Tick the box under each document to say you have read it.');
    if (name.length < 2) return fail('Type your full name.');
    if (!drawn) return fail('Sign in the box with your finger (or mouse).');
    go.disabled = true; go.textContent = 'Signing…';
    try {
      const res = await fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, read, signature: png() }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'That did not go through. Try again.');
      location.reload();
    } catch (x) { fail(x.message); go.disabled = false; go.textContent = 'Sign'; }
  });
})();
</script>`;
  return page(d.title, body, script);
}

module.exports = { renderSignPage, renderSignNotFound };
