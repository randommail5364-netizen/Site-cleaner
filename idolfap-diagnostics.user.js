// ==UserScript==
// @name         IdolFap Diagnostics
// @namespace    local.idolfap.diagnostics
// @version      1.1
// @description  Logs how idolfap.com loads and when it shows "Sorry. Please try later". Changes nothing on the page and makes no requests of its own.
// @match        https://idolfap.com/*
// @match        https://*.idolfap.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/randommail5364-netizen/Site-cleaner/main/idolfap-diagnostics.user.js
// @downloadURL  https://raw.githubusercontent.com/randommail5364-netizen/Site-cleaner/main/idolfap-diagnostics.user.js
// ==/UserScript==

// !! DO NOT CHANGE @name OR @namespace (saved log is stored per script name).
// This script only READS timing information the browser already has. It never touches the
// page and never contacts the site, so it can't cause a block. Log stays on this device.

(function () {
  'use strict';
  const KEY = 'log', MAX = 150;
  const id = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const read = () => { try { const v = GM_getValue(KEY); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const r = x => (x == null || isNaN(x)) ? '?' : Math.round(x);
  const pad = n => String(n).padStart(2, '0');
  const stamp = d => `${d.getMonth() + 1}-${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  let hiddenSeen = document.hidden, lagMax = 0;

  // The site's real error page says "Sorry. Please try later" on an otherwise empty page.
  // (The site's own pop-up for a failed background request says "Request error: Please try later."
  // - that is NOT a block, so it is only noted.)
  const bodyText = () => (document.body ? document.body.innerText : '') || '';
  const hasContent = () => !!document.querySelector('.grid, article.post, video, .post-body, img.lazy');
  const isBlock = () => !hasContent() && /sorry\.?\s*please try later/i.test(bodyText()) && bodyText().length < 1500;

  function entry() {
    const nav = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource');
    const kb = res.reduce((a, q) => a + ((q.transferSize || q.encodedBodySize || 0) / 1024), 0);
    const now = Date.now();
    const log = read();
    const loads = m => log.filter(e => e.ts > now - m * 60e3 && e.id !== id).length;
    const c = navigator.connection || {};
    const p = location.pathname;
    const kind = p === '/' ? 'home' : p.startsWith('/post/') ? 'post' : /\/page\/\d+/.test(p) ? 'list' : 'other';
    return {
      id, ts: now,
      t: [
        stamp(new Date(now)),
        isBlock() ? '*** BLOCKED ***' : 'ok',
        `content=${hasContent() ? 1 : 0} text=${bodyText().length}${/try later/i.test(bodyText()) && !isBlock() ? ' notice="' + (bodyText().match(/.{0,25}try later.{0,5}/i) || [''])[0].replace(/\s+/g, ' ') + '"' : ''}`,
        `${kind} ${p.slice(0, 28)}`,
        `status=${nav && nav.responseStatus != null ? nav.responseStatus || '?' : '?'}`,
        `nav=${nav ? nav.type : '?'}`,
        nav ? `srv=${r(nav.responseStart)} parsed=${r(nav.domInteractive)} load=${r(nav.loadEventEnd)}` : 'nav=?',
        `req=${res.length}/${r(kb)}KB`,
        `lag=${r(lagMax)}`,
        `bg=${hiddenSeen ? 1 : 0}`,
        `loadsLast10min=${loads(10)} last60min=${loads(60)}`,
        `net=${c.type || c.effectiveType || '?'}${c.saveData ? '/saver' : ''}`,
        `title="${(document.title || '').slice(0, 30)}"`,
      ].join(' '),
    };
  }
  function save() {
    try {
      const e = entry();
      const log = read().filter(x => x.id !== id);
      log.push(e);
      GM_setValue(KEY, log.slice(-MAX));
    } catch (e) {}
  }

  // how long the page was frozen during the first 12 s (tells "phone busy" from "site slow")
  let last = performance.now(); const t0 = last;
  const timer = setInterval(() => { const n = performance.now(); lagMax = Math.max(lagMax, n - last - 100); last = n; if (n - t0 > 12000) clearInterval(timer); }, 100);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenSeen = true; save(); } });
  addEventListener('pagehide', save);
  const start = () => { setTimeout(save, 600); setTimeout(save, 4000); };
  if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });

  const text = () => {
    const log = read();
    const blocks = log.filter(e => e.t.includes('BLOCKED')).length;
    return `IdolFap Diagnostics v1.1 | ${log.length} page loads, ${blocks} blocked | cores=${navigator.hardwareConcurrency || '?'} | ` +
      navigator.userAgent.replace(/^Mozilla\/5.0 /, '').slice(0, 90) + '\n' +
      'This script makes no requests. bg=1: tab was in the background. status=? means the browser did not report one.\n' +
      log.map(e => e.t).join('\n');
  };
  GM_registerMenuCommand('Diagnostics: copy log', () => {
    save();
    try { GM_setClipboard(text(), 'text'); alert('Copied ' + read().length + ' page loads. Paste them into the chat.'); }
    catch (e) { prompt('Select all, copy, and paste into the chat:', text()); }
  });
  GM_registerMenuCommand('Diagnostics: save log as a file', () => {
    save();
    try {
      const url = URL.createObjectURL(new Blob([text()], { type: 'text/plain' }));
      const a = document.createElement('a'); a.href = url; a.download = 'idolfap-diagnostics.txt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      alert('Saved idolfap-diagnostics.txt to Downloads.');
    } catch (e) { alert('Could not save a file. Use "copy log" instead.'); }
  });
  GM_registerMenuCommand('Diagnostics: clear log', () => { if (confirm('Delete the log?')) { GM_setValue(KEY, []); alert('Cleared.'); } });
})();
