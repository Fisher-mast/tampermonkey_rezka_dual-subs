// ==UserScript==
// @name         Dual Subtitles (UK + EN)
// @namespace    local.dualsubs
// @version      1.0
// @description  Показує українські та англійські субтитри одночасно
// @match        *://*/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ---- НАЛАШТУВАННЯ ----
  const POSITION = 'bottom';      // 'bottom' або 'top' (якщо лізе на рідні субтитри сайту)
  const HIDE_SELECTOR = '';       // CSS-селектор рідних субтитрів сайту, напр. '.jw-text-track-display, .vjs-text-track-display'

  const store = { uk: null, en: null };   // масиви cue: {s, e, t}
  const seen = new Set();

  // ---------- парсинг SRT / VTT ----------
  function toSec(m) {
    return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
  }
  const TIME = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[.,](\d+)/;
  function parse(text) {
    const cues = [];
    for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
      const lines = block.split('\n');
      const i = lines.findIndex(l => l.includes('-->'));
      if (i < 0) continue;
      const m = lines[i].match(TIME);
      if (!m) continue;
      const t = lines.slice(i + 1).join('\n')
        .replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
      if (t) cues.push({ s: toSec([0, m[1], m[2], m[3], m[4]]), e: toSec([0, m[5], m[6], m[7], m[8]]), t });
    }
    return cues;
  }

  // ---------- визначення мови за вмістом ----------
  function detect(cues) {
    const sample = cues.slice(0, 80).map(c => c.t).join(' ');
    const cyr = (sample.match(/[\u0400-\u04FF]/g) || []).length;
    const lat = (sample.match(/[A-Za-z]/g) || []).length;
    if (cyr > lat) return /[іїєґІЇЄҐ]/.test(sample) ? 'uk' : null; // російську ігноруємо
    return lat > 20 ? 'en' : null;
  }

  // PlayerJS: коли обидві мови завантажено, натискаємо "откл." у меню субтитрів
  function fire(el) {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const C = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new C(type, { bubbles: true, cancelable: true, view: window }));
    }
  }
  const visible = el => el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length > 0;

  const RE_UK = /^(українська|украинский|ukrainian)$/i;
  const RE_EN = /^(english|английский|англійська)$/i;
  const RE_OFF = /^(откл\.?|выкл\.?|вимк\.?|off)$/i;

  function findItem(re) {
    return [...document.querySelectorAll('[f2id]')]
      .find(e => re.test((e.textContent || '').trim()) && visible(e));
  }
  function openMenu() {
    const cc = document.getElementById('cdnplayer_control_cc');
    if (!cc) return false;
    fire(cc.lastElementChild || cc);        // останній pjsdiv — клікабельна зона кнопки CC
    return true;
  }

  // автоматично: відкрити меню CC → Українська → відкрити → English → відкрити → откл.
  let offDone = false, lastAct = 0, lastMenu = 0, autoStart = 0, autoTimer = null;
  function startAuto() {
    clearInterval(autoTimer);
    offDone = false; lastAct = 0; lastMenu = 0; autoStart = Date.now();
    autoTimer = setInterval(autoStep, 600);
  }
  // нова серія/сезон: скидаємо субтитри й запускаємо автоматику заново
  function resetForNewMedia(reason) {
    // якщо конфіг серії щойно прийшов (AJAX раніше за loadstart) — не стираємо свіжі субтитри
    if (Date.now() - lastIngest > 5000) { store.uk = null; store.en = null; seen.clear(); }
    console.log('[DualSubs] new media (' + reason + '), restarting');
    startAuto();
  }
  // PlayerJS API: шукаємо серед глобальних змінних об'єкт з методом api() і викликаємо api('subtitle', -1)
  let pjs = null;
  function findPlayerjs() {
    if (pjs && typeof pjs.api === 'function') return pjs;
    pjs = null;
    for (const k of Object.getOwnPropertyNames(window)) {
      try {
        const v = window[k];
        if (v && v !== window && typeof v === 'object' && typeof v.api === 'function' && v.api('id') != null) {
          pjs = v; console.log('[DualSubs] PlayerJS instance: window.' + k); return pjs;
        }
      } catch (e) {}
    }
    return null;
  }
  function disableNativeViaApi() {
    const p = findPlayerjs();
    if (!p) return false;
    try { p.api('subtitle', -1); console.log('[DualSubs] native subtitles off via api'); return true; }
    catch (e) { console.warn('[DualSubs] api subtitle failed', e); return false; }
  }

  function autoStep() {
    const now = Date.now();
    if (offDone || now - autoStart > 90000) { clearInterval(autoTimer); return; }
    if (store.uk && store.en && disableNativeViaApi()) { offDone = true; return; }
    if (!document.getElementById('cdnplayer_control_cc')) return;   // не кадр з плеєром
    if (now - lastAct < 1500) return;                               // даємо меню закритись/відкритись
    const re = !store.uk ? RE_UK : !store.en ? RE_EN : RE_OFF;
    const item = findItem(re);
    if (item) {
      fire(item);
      lastAct = now;
      if (re === RE_OFF) { offDone = true; console.log('[DualSubs] native subtitles switched off'); }
      else console.log('[DualSubs] auto:', re === RE_UK ? 'UK' : 'EN');
    } else if (now - lastMenu > 2000 && openMenu()) {
      lastMenu = now; lastAct = now - 800;
    }
  }
  startAuto();

  // події відео не спливають, тому слухаємо у фазі capture
  let lastSrc = '';
  for (const ev of ['loadstart', 'emptied']) {
    document.addEventListener(ev, e => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      const src = e.target.currentSrc || e.target.src || '';
      if (ev === 'loadstart' && src && src === lastSrc) return;
      lastSrc = src;
      resetForNewMedia(ev);
    }, true);
  }
  // SPA-навігація без перезавантаження сторінки
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) { lastHref = location.href; resetForNewMedia('url'); }
  }, 1000);
  function maybeDisableNative() {}

  function addSubs(text, key) {
    if (!text || seen.has(key)) return;
    if (!/-->/.test(text)) return;
    seen.add(key);
    const cues = parse(text);
    if (!cues.length) return;
    const lang = detect(cues);
    if (lang) {
      store[lang] = cues;
      console.log('[DualSubs]', lang, cues.length, 'cues', key);
      maybeDisableNative();
    }
  }

  // ---------- перехоплення мережі ----------
  const looksLikeSub = u => /\.(vtt|srt)(\?|#|$)/i.test(u) || /sub|caption|track|vtt|srt/i.test(u);

  const origFetch = window.fetch;

  // ---------- прямі посилання на .vtt з конфігурації плеєра ("subtitle":"[Українська]url,[English]url") ----------
  const RE_LABEL_UK = /^(українська|украинский|ukrainian)$/i;
  const RE_LABEL_EN = /^(english|английский|англійська)$/i;
  let lastIngest = 0;
  function ingestConfig(text) {
    if (!text || typeof text !== 'string') return;
    const m = text.match(/"subtitle"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (!m) return;
    let s;
    try { s = JSON.parse('"' + m[1] + '"'); } catch (e) { return; }
    const re = /\[([^\]]+)\]\s*(https?:[^,\s\[]+)/g;
    let x;
    while ((x = re.exec(s))) {
      const label = x[1].trim(), url = x[2];
      if (!RE_LABEL_UK.test(label) && !RE_LABEL_EN.test(label)) continue;
      if (seen.has(url)) continue;
      lastIngest = Date.now();
      origFetch(url).then(r => r.text()).then(t => addSubs(t, url))
        .catch(err => console.warn('[DualSubs] direct fetch failed', url, err));
    }
  }
  // перша серія: конфіг лежить в inline-скрипті сторінки
  function scanInlineScripts() {
    for (const sc of document.querySelectorAll('script:not([src])')) {
      if (sc.textContent.includes('"subtitle"')) ingestConfig(sc.textContent);
    }
  }
  document.addEventListener('DOMContentLoaded', scanInlineScripts);
  window.addEventListener('load', scanInlineScripts);

  const looksLikeConfig = u => /ajax|cdn_series|get_movie/i.test(u);

  window.fetch = function (...a) {
    const p = origFetch.apply(this, a);
    try {
      const url = typeof a[0] === 'string' ? a[0] : a[0].url;
      if (looksLikeSub(url)) p.then(r => r.clone().text()).then(t => addSubs(t, url)).catch(() => {});
      if (looksLikeConfig(url)) p.then(r => r.clone().text()).then(ingestConfig).catch(() => {});
    } catch (e) {}
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    try {
      if (looksLikeSub(String(url))) {
        this.addEventListener('load', () => {
          try { addSubs(this.responseText, String(url)); } catch (e) {}
        });
      }
      if (looksLikeConfig(String(url))) {
        this.addEventListener('load', () => {
          try { ingestConfig(this.responseText); } catch (e) {}
        });
      }
    } catch (e) {}
    return origOpen.apply(this, arguments);
  };

  // ---------- <track> елементи (якщо сайт їх використовує) ----------
  async function scanTracks() {
    for (const tr of document.querySelectorAll('video track[src]')) {
      const url = tr.src;
      if (seen.has(url)) continue;
      try { addSubs(await (await origFetch(url)).text(), url); } catch (e) {}
    }
  }
  setInterval(scanTracks, 2000);

  // ---------- відображення ----------
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;text-align:center;display:flex;flex-direction:column;align-items:center;gap:0.15em;line-height:1.25;height:auto;margin:0;padding:0;' +
    'font-family:Arial,sans-serif;text-shadow:0 0 3px #000,0 0 3px #000,1px 1px 2px #000;';
  const lineUk = document.createElement('div');
  const lineEn = document.createElement('div');
  lineUk.style.cssText = 'color:#fff;font-size:1.0em;line-height:1.25;white-space:pre-line;position:static;';
  lineEn.style.cssText = 'color:#ffd54a;font-size:0.85em;line-height:1.25;white-space:pre-line;position:static;';
  box.append(lineUk, lineEn);

  // сховати рідні субтитри сайту
  const st = document.createElement('style');
  st.textContent = 'video::cue{color:transparent!important;background:transparent!important;}' +
    (HIDE_SELECTOR ? HIDE_SELECTOR + '{display:none!important;}' : '') +
    '.jw-text-track-display,.jw-captions,.vjs-text-track-display,.plyr__captions,.shaka-text-container,.fp-subtitle,.fp-captions{display:none!important;}';
  (document.head || document.documentElement).appendChild(st);

  function active(cues, t) {
    if (!cues) return '';
    return cues.filter(c => t >= c.s && t <= c.e).map(c => c.t).join('\n');
  }

  function biggestVideo() {
    let best = null, area = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      if (r.width * r.height > area) { area = r.width * r.height; best = v; }
    }
    return best;
  }

  const norm = x => x.replace(/\s+/g, ' ').trim();

  // ховає рідні субтитри сайту (PlayerJS тощо): елемент, чий текст збігається з поточним cue
  function hideNative(v, texts) {
    const set = new Set(texts.map(norm).filter(Boolean));
    if (!set.size) return;
    const root = document.fullscreenElement || (v.parentElement && v.parentElement.parentElement) || document.body;
    const stop = new Set([document.body, document.documentElement, root, v]);
    for (const el of root.querySelectorAll('*')) {
      if (box.contains(el) || el === v || el.children.length > 0) continue;
      const t = norm(el.textContent || '');
      if (!t || !set.has(t)) continue;
      let n = el;
      while (n.parentElement && !stop.has(n.parentElement) && norm(n.parentElement.textContent) === t) n = n.parentElement;
      n.style.setProperty('visibility', 'hidden', 'important');
    }
  }

  setInterval(() => {
    const v = biggestVideo();
    if (!v || (!store.uk && !store.en)) { box.remove(); return; }
    const host = document.fullscreenElement && document.fullscreenElement !== v
      ? document.fullscreenElement : document.body;
    if (box.parentNode !== host) host.appendChild(box);

    const r = v.getBoundingClientRect();
    const fs = Math.max(14, Math.round(r.height / 30));
    box.style.fontSize = fs + 'px';
    box.style.left = r.left + r.width * 0.1 + 'px';
    box.style.width = r.width * 0.8 + 'px';
    if (POSITION === 'top') {
      box.style.bottom = 'auto';
      box.style.top = (r.top + r.height * 0.06) + 'px';
    } else {
      box.style.top = 'auto';
      box.style.bottom = (window.innerHeight - r.bottom + r.height * 0.08) + 'px';
    }
    // вимкнути рідне відображення треків (дані залишаються доступними)
    for (const tt of v.textTracks) if (tt.mode === 'showing') tt.mode = 'hidden';

    const uk = active(store.uk, v.currentTime), en = active(store.en, v.currentTime);
    lineUk.textContent = uk;
    lineEn.textContent = en;
    hideNative(v, [uk, en, ...uk.split('\n'), ...en.split('\n')]);
  }, 150);
})();
