/* Web/iPhone build only (injected by tools\publish-site.ps1 before data.js): there is no Statline server,
   so the app's fetch('api/...') calls are answered here. Stats come from data/ (refreshed by GitHub every
   6 hours); Ask calls Google Gemini straight from the browser with the user's key, saved on this device. */
(function () {
  'use strict';
  const MODEL = 'gemini-3.5-flash-lite'; // same model as the PC and Android apps
  const API = 'https://generativelanguage.googleapis.com/v1beta/';
  const KEY = 'statline-gemini-key';
  const realFetch = window.fetch.bind(window);
  const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  let systemTemplate = null;

  async function gemini(method, path, key, body) {
    let r;
    try {
      r = await realFetch(API + path, { method, headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw Object.assign(new Error("Couldn't reach Google. Check the internet connection."), { code: 502 });
    }
    const text = await r.text();
    if (r.ok) return text ? JSON.parse(text) : {};
    let err = {};
    try { err = JSON.parse(text).error || {}; } catch (e) { /* not JSON */ }
    const msg = err.message || '', details = JSON.stringify(err.details || []);
    const fail = (m, code) => Object.assign(new Error(m), { code });
    if (r.status === 400 && (details.indexOf('API_KEY_INVALID') >= 0 || msg.indexOf('API key not valid') >= 0)) throw fail('Google rejected that API key. Check it was copied in full.', 401);
    if (r.status === 429 || err.status === 'RESOURCE_EXHAUSTED') throw fail("You've reached Gemini's free-tier limit for now. It resets over time (daily limits reset at midnight Pacific).", 429);
    if (r.status === 403) throw fail("That key isn't allowed to use the Gemini API. In Google AI Studio, check the key's project.", 403);
    if (r.status === 404) throw fail(`Google doesn't offer the model ${MODEL} to this key.`, 404);
    throw fail(`Gemini API error ${r.status}: ${msg || err.status || 'unknown'}`, 502);
  }

  /** JSON Schema -> the OpenAPI subset Gemini's `parameters` accepts. */
  function clean(s) {
    if (Array.isArray(s)) return s.map(clean);
    if (s && typeof s === 'object') {
      const o = {};
      Object.keys(s).forEach((k) => { if (['additionalProperties', '$schema', 'default'].indexOf(k) < 0) o[k] = clean(s[k]); });
      return o;
    }
    return s;
  }

  async function ask(body) {
    const key = localStorage.getItem(KEY);
    if (!key) return json({ error: 'No Gemini API key saved yet.' }, 401);
    if (systemTemplate === null) systemTemplate = await (await realFetch('ask_system.txt')).text();
    const fw = body.full_week, mw = body.max_week;
    const vars = { season: body.season, max_week: mw, full_week: fw, pfr_week: body.pfr_week, partial: mw > fw ? `; week ${mw} is still in progress, so its numbers are partial` : '' };
    let system = systemTemplate.replace(/\{(season|max_week|full_week|pfr_week|partial)\}/g, (m, k) => String(vars[k]));
    system += `\n\nToday is ${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: '2-digit', year: 'numeric' })}.`;
    const decls = body.tools.map((t) => Object.assign({ name: t.name, description: t.description },
      t.input_schema && t.input_schema.properties && Object.keys(t.input_schema.properties).length ? { parameters: clean(t.input_schema) } : {}));
    try {
      const resp = await gemini('POST', `models/${MODEL}:generateContent`, key, {
        systemInstruction: { parts: [{ text: system }] }, contents: body.contents,
        tools: [{ functionDeclarations: decls }], generationConfig: { maxOutputTokens: 4096 }
      });
      const cand = (resp.candidates || [])[0];
      if (!cand) return json({ content: { role: 'model', parts: [] }, finish: 'BLOCKED:' + ((resp.promptFeedback || {}).blockReason || 'no answer') });
      return json({ content: cand.content || { role: 'model', parts: [] }, finish: cand.finishReason || '' });
    } catch (e) { return json({ error: e.message }, e.code || 500); }
  }

  async function saveKey(body) {
    const key = String(body.key || '').trim();
    if (key.length < 20 || key.indexOf(' ') >= 0) return json({ ok: false, error: "That doesn't look like a Gemini API key. Copy it from Google AI Studio › Get API key." });
    try { await gemini('GET', 'models/' + MODEL, key); } // model lookup: proves the key works without using quota
    catch (e) { return json({ ok: false, error: e.message }); }
    localStorage.setItem(KEY, key);
    return json({ ok: true });
  }

  async function status() {
    try {
      const r = await realFetch('data/status.json', { cache: 'no-cache' });
      if (r.ok) return json(await r.json());
    } catch (e) { /* offline: the cached copy (service worker) or the date-based default */ }
    return json({ season: null, updated: null, error: 'Stats status unavailable' });
  }

  window.fetch = async (input, opts) => {
    const here = new URL(document.baseURI); // the page's own address (respects <base>)
    const url = new URL(typeof input === 'string' ? input : input.url, here);
    const base = new URL('./', here).pathname;
    if (url.origin === here.origin && url.pathname.startsWith(base + 'api/')) {
      const ep = url.pathname.slice((base + 'api/').length);
      const body = opts && typeof opts.body === 'string' ? JSON.parse(opts.body || '{}') : {};
      if (ep === 'status' || ep === 'refresh') return status(); // stats refresh on GitHub's schedule
      if (ep === 'ai') return json({ configured: !!localStorage.getItem(KEY), model: MODEL, provider: 'Google Gemini (free tier)' });
      if (ep === 'key') return saveKey(body);
      if (ep === 'ask') return ask(body);
      return json({ error: 'not found' }, 404);
    }
    return realFetch(input, opts);
  };
  window.StatlineWeb = true;
  document.documentElement.classList.add('webapp');

  // Offline support + faster starts once installed on the home screen.
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
