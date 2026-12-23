// ==UserScript==
// @name         IdolFap - Hide Creators
// @namespace    local.idolfap.hidecreators
// @version      1.38
// @description  Hide posts by creators and idols you choose, skip posts you already opened, and load more posts as you scroll on idolfap.com
// @match        https://idolfap.com/*
// @match        https://*.idolfap.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @updateURL    https://raw.githubusercontent.com/randommail5364-netizen/Site-cleaner/main/idolfap-hide-creators.user.js
// @downloadURL  https://raw.githubusercontent.com/randommail5364-netizen/Site-cleaner/main/idolfap-hide-creators.user.js
// @run-at       document-idle
// ==/UserScript==

// !! DO NOT CHANGE @name OR @namespace. Tampermonkey stores your saved lists per
// !! script name, so renaming this script makes it forget everything.

(function () {
  'use strict';
  const VERSION = '1.37';
  const T_START = performance.now();   // for the speed report

  // ---- Warn if another copy of this script is installed ----
  // Two copies (e.g. an old renamed one) both run on the page and fight over the
  // same lists, which looks like blocks randomly appearing and disappearing.
  function banner(msg) {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#b00;color:#fff;' +
      'padding:8px 12px;font:14px sans-serif;text-align:center;cursor:pointer';
    d.textContent = msg + '  (click to dismiss)';
    d.onclick = () => d.remove();
    document.body.appendChild(d);
  }
  const root = document.documentElement;
  if (root.dataset.ifhcVersion) {
    banner(`IdolFap script: two copies are installed (v${root.dataset.ifhcVersion} and v${VERSION}). ` +
      'Open the Tampermonkey dashboard and delete or disable the older one.');
    return;
  }
  root.dataset.ifhcVersion = VERSION;
  // copies older than this one don't tag their buttons with data-v
  setTimeout(() => {
    if (document.querySelector('.ifhc-btn:not([data-v])')) {
      banner('IdolFap script: an OLDER copy is also installed. ' +
        'Open the Tampermonkey dashboard and delete or disable the older one.');
    }
  }, 3000);

  // ---- Storage: Tampermonkey storage + a copy in the site's own localStorage ----
  // localStorage is shared by every copy/version of the script and survives deleting,
  // reinstalling or renaming it. On load the two copies are merged (lists are unioned),
  // then both are brought back in sync.
  const BK = 'ifhc_';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const store = {
    get(k, d) {
      const gm = GM_getValue(k);
      let ls;
      try { const raw = localStorage.getItem(BK + k); if (raw !== null) ls = JSON.parse(raw); } catch (e) {}
      let v;
      if (Array.isArray(gm) || Array.isArray(ls)) {
        v = [...new Set([...(Array.isArray(gm) ? gm : []), ...(Array.isArray(ls) ? ls : [])])];
      } else {
        v = ls !== undefined ? ls : gm;
      }
      if (v !== undefined) {
        if (!same(gm, v)) GM_setValue(k, v);
        try { if (!same(ls, v)) localStorage.setItem(BK + k, JSON.stringify(v)); } catch (e) {}
      }
      return v === undefined ? d : v;
    },
    set(k, v) {
      GM_setValue(k, v);
      try { localStorage.setItem(BK + k, JSON.stringify(v)); } catch (e) {}
    },
  };

  // Ignore case, spaces, underscores, dashes: "Nocturne Art" == "nocturne_art"
  const norm = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  // Two block lists that work the same way. Storage keys must never change.
  const KINDS = {
    creator: { key: 'blockedCreators', re: /\/creator\/([^/?#]+)/i, plural: 'creators', example: 'Svyn' },
    idol:    { key: 'blockedIdols',    re: /\/idols\/([^/?#]+)/i,   plural: 'idols',    example: 'Karina' },
  };
  for (const k of Object.values(KINDS)) k.set = new Set(store.get(k.key, []).map(norm));
  const saveKind = k => store.set(k.key, [...k.set]);

  // Posts whose title contains one of these words are hidden (matches words that START with it,
  // so "dance" hides "Dance", "dances" but not "abundance").
  let titleWords = new Set(store.get('blockedWords', ['dance', 'dancing', 'dancer']).map(w => String(w).toLowerCase().trim()).filter(Boolean));
  const saveWords = () => store.set('blockedWords', [...titleWords]);
  const titleHit = title => { for (const w of titleWords) {
    let i = title.indexOf(w);
    while (i !== -1) { if (i === 0 || !/[\p{L}\p{N}]/u.test(title[i - 1])) return true; i = title.indexOf(w, i + 1); }
  } return false; };
  // Titles shaped like "Name - nude": hidden when the part after the dash is exactly one of these.
  const normEnd = t => String(t).toLowerCase().replace(/\s+/g, ' ').trim();
  let titleEnds = new Set(store.get('blockedTitleEnds', ['nude', 'shows tits', 'public nude']).map(normEnd).filter(Boolean));
  const saveEnds = () => store.set('blockedTitleEnds', [...titleEnds]);
  const endHit = title => {
    const m = title.match(/^.+?\s[-\u2013\u2014]\s+(.+)$/);
    if (m && titleEnds.has(normEnd(m[1]))) return true;
    // multi-word endings ("public nude") also match without the dash: "Name public nude"
    for (const e of titleEnds) if (e.includes(' ') && title.length > e.length + 1 && title.endsWith(' ' + e)) return true;
    return false;
  };
  let hidePhotos = store.get('hidePhotos', true);
  let hideSeen = store.get('hideSeen', true);
  // video prefetch: 'off' | 'wifi' (only when the browser says it's on Wi-Fi) | 'always'
  // Loading speed: how hard the script hits the site. Slower = fewer requests at once.
  //   burst: pages loaded in a row | skip: hidden pages skipped in a row | ahead: pages fetched in advance
  //   gap: ms between requests | restore: pages reloaded after Back | pause: ms before a new burst
  const SPEEDS = {
    normal: { label: 'Normal',      burst: 10, skip: 300, ahead: 3, gap: 0,    restore: 300, pause: 300,  prefetch: true },
    gentle: { label: 'Gentle',      burst: 6,  skip: 40,  ahead: 1, gap: 350,  restore: 15,  pause: 800,  prefetch: true },
    slow:   { label: 'Very gentle', burst: 3,  skip: 12,  ahead: 0, gap: 1500, restore: 6,   pause: 2500, prefetch: false },
  };
  let speed = store.get('loadSpeed', 'slow');
  if (!SPEEDS[speed]) speed = 'slow';
  const P = () => SPEEDS[speed];
  // "epoch" goes up whenever something is UN-hidden (undo, unhide, reset). The skip-ahead memory
  // (see "Skip pages already known to be hidden") is only trusted for the same epoch.
  let epoch = +store.get('epoch', 0) || 0;
  const loosen = () => { epoch++; store.set('epoch', epoch); };
  let siteBlocked = false;   // set when the site answers with its "Sorry. Please try later" page
  let prefetchMode = store.get('prefetchMode', store.get('prefetchVideos', true) === false ? 'off' : 'wifi');

  // Group tags (ITZY, TWICE, MEDIA...) are learned from the posts: the first idol tag
  // on a post that lists several idols is a group. See idol rule in apply().
  const groupSet = new Set(store.get('idolGroups', []).map(norm));

  // ---- Seen posts ----
  // Posts clicked in earlier visits get hidden; posts clicked right now are only
  // remembered (so nothing vanishes right after you click) and hide on your next visit.
  const seenStored = new Set(store.get('seenIds', []).map(String));
  const seenBefore = new Set(seenStored);
  // Posts you opened during this browsing session (this tab) stay visible when you come back,
  // even though the page reloads; they hide in a later session. Kept in sessionStorage.
  const SESS_KEY = 'ifhc_sessionSeen';
  const seenThisSession = new Set();
  try { for (const id of JSON.parse(sessionStorage.getItem(SESS_KEY) || '[]')) seenThisSession.add(String(id)); } catch (e) {}
  // Only Back/Forward keeps them visible. A refresh, or opening a list page fresh, hides them.
  try {
    const nt = performance.getEntriesByType('navigation')[0];
    const onPost = location.pathname.startsWith('/post/');
    if (nt && (nt.type === 'reload' || (nt.type === 'navigate' && !onPost))) { seenThisSession.clear(); sessionStorage.removeItem(SESS_KEY); }
  } catch (e) {}
  const saveSession = () => { try { sessionStorage.setItem(SESS_KEY, JSON.stringify([...seenThisSession])); } catch (e) {} };
  let resetting = false;
  const saveSeen = () => {
    // merge with whatever other tabs saved so tabs don't overwrite each other
    if (!resetting) for (const id of store.get('seenIds', [])) seenStored.add(String(id));
    store.set('seenIds', [...seenStored]);
  };
  addEventListener('pagehide', saveSeen);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveSeen(); });

  // A post counts as seen when you click it (also middle/ctrl-click), or open its page.
  const markSeen = id => {
    if (!id) return;
    if (!seenThisSession.has(id)) { seenThisSession.add(id); saveSession(); }
    if (!seenStored.has(id)) { seenStored.add(id); saveSeen(); }
  };
  const onClick = e => {
    const a = e.target.closest?.('article.post a[href*="/post/"]');
    if (a) markSeen(a.closest('article.post').dataset.id);
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
  const here = location.pathname.match(/^\/post\/(\d+)/);
  if (here) markSeen(here[1]);

  // ---- Individually hidden posts (the 🗑 button on each card) ----
  const hiddenPosts = new Set(store.get('hiddenPosts', []).map(String));
  const saveHiddenPosts = () => {
    for (const id of store.get('hiddenPosts', [])) hiddenPosts.add(String(id));   // merge other tabs
    store.set('hiddenPosts', [...hiddenPosts]);
  };

  // ---- Undo popup (shown after hiding something with a button) ----
  let toastEl = null, toastTimer;
  function toast(msg, undo) {
    clearTimeout(toastTimer);
    toastEl?.remove();
    const d = document.createElement('div');
    d.className = 'ifhc-toast';
    const t = document.createElement('span');
    t.textContent = msg;
    const u = document.createElement('button');
    u.type = 'button'; u.textContent = 'Undo';
    const close = () => { clearTimeout(toastTimer); d.remove(); if (toastEl === d) toastEl = null; };
    u.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); close(); undo(); });
    if (undo) d.append(t, u); else d.append(t);
    document.body.appendChild(d);
    toastEl = d;
    toastTimer = setTimeout(close, 6000);
  }

  // ---- Styles + block buttons ----
  const style = document.createElement('style');
  style.textContent = `
    .ifhc-hidden { display: none !important; }
    /* tag + its block button stay together on one line */
    .ifhc-group { display: inline-flex; align-items: center; white-space: nowrap; }
    .ifhc-group > a { margin-right: 2px !important; }
    .ifhc-btn { cursor: pointer; margin: 4px 6px 4px 0; padding: 0 5px; border-radius: 4px;
      color: #fff; font-size: 12px; line-height: 18px; display: inline-block; border: 0; }
    .ifhc-creator { background: rgba(0,0,0,.7); }
    .ifhc-creator:hover { background: #c00; }
    .ifhc-idol { background: rgba(110,50,170,.85); }
    .ifhc-idol:hover { background: #c0c; }
    .ifhc-toast { position: fixed; left: 50%; transform: translateX(-50%); z-index: 2147483646;
      bottom: calc(16px + env(safe-area-inset-bottom, 0px)); max-width: calc(100vw - 24px); box-sizing: border-box;
      display: flex; align-items: center; gap: 14px; padding: 8px 8px 8px 16px; border-radius: 12px;
      background: #222; color: #fff; font: 15px/1.3 sans-serif; box-shadow: 0 4px 18px rgba(0,0,0,.5); }
    .ifhc-toast span { min-width: 0; overflow-wrap: anywhere; }
    .ifhc-toast button { flex: none; min-height: 44px; min-width: 72px; border: 0; border-radius: 8px; padding: 0 14px;
      background: #7ba2ff; color: #0d1220; font: 700 15px sans-serif; cursor: pointer; }
    /* per-post hide button: bottom right of the picture, just above the title bar */
    .ifhc-x { position: absolute; right: 8px; bottom: 52px; z-index: 3; width: 34px; height: 34px; padding: 0;
      border: 0; border-radius: 8px; background: rgba(0,0,0,.65); color: #fff; font-size: 17px; line-height: 34px;
      text-align: center; cursor: pointer; }
    .ifhc-x:hover { background: #c00; }
    /* phones/tablets: fingertip-sized buttons */
    @media (pointer: coarse) {
      .ifhc-btn { min-width: 42px; height: 36px; padding: 0 8px; font-size: 20px; line-height: 1;
        border-radius: 10px; margin: 4px 10px 4px 4px; }
      .ifhc-group > a { margin-right: 4px !important; }
      .ifhc-x { width: 44px; height: 44px; line-height: 44px; font-size: 22px; border-radius: 10px; }
    }
  `;
  document.head.appendChild(style);

  const ICONS = { creator: '🚫', idol: '🙈' };   // different graphic per type
  function addHideButton(post) {
    const wrap = post.querySelector('.post-image-wrapper');
    if (!wrap || wrap.querySelector('.ifhc-x')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ifhc-x';
    b.dataset.v = VERSION;
    b.textContent = '🗑';
    b.title = 'Hide this post';
    b.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      const id = String(post.dataset.id);
      const title = (post.querySelector('.post-details-left')?.textContent || '').trim().slice(0, 40);
      hiddenPosts.add(id); saveHiddenPosts(); refilter();
      toast(`Hid post${title ? ': ' + title : ' ' + id}`, () => { loosen(); hiddenPosts.delete(id); store.set('hiddenPosts', [...hiddenPosts]); refilter(); });
    });
    wrap.appendChild(b);
  }
  function addBlockButton(link, kind, slug) {
    if (link.parentElement?.classList.contains('ifhc-group')) return;
    const group = document.createElement('span');
    group.className = 'ifhc-group';
    const b = document.createElement('button');
    b.className = `ifhc-btn ifhc-${kind}`;
    b.dataset.v = VERSION;
    b.textContent = ICONS[kind];
    b.title = `Hide all posts by this ${kind} (${link.textContent.trim()})`;
    b.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      const k = KINDS[kind];
      const had = k.set.has(slug);
      k.set.add(slug); saveKind(k); refilter();
      toast(`Hidden ${kind}: ${link.textContent.trim()}`, () => { loosen(); if (!had) k.set.delete(slug); saveKind(k); refilter(); });
    });
    link.before(group);
    group.append(link, b);
  }

  // For a tag link, which list does it belong to, and what names identify it?
  // A name matches either the URL slug or the visible text, so typing "Yuna"
  // works even when the URL slug is "itzy-yuna".
  function describe(a) {
    const href = a.getAttribute('href') || '';
    for (const [kind, k] of Object.entries(KINDS)) {
      const m = href.match(k.re);
      if (m) {
        const slug = norm(decodeURIComponent(m[1]));
        return { kind, slug, names: [slug, norm(a.textContent)] };
      }
    }
    return null;
  }
  const isBlocked = d => d.names.some(n => KINDS[d.kind].set.has(n));
  const TAG_SELECTOR = 'a[href*="/creator/"], a[href*="/idols/"]';

  // ---- Filtering ----
  // Each post is examined once and stamped with data-ifhc = "rules version". Only posts
  // without the current stamp are processed, so scrolling through hundreds of posts stays
  // fast. Changing any list/setting bumps the version, which re-checks every post once.
  let rules = 1;
  const parsedCache = new WeakMap();
  function parsed(post) {
    let p = parsedCache.get(post);
    if (!p) {
      const tags = [];
      for (const a of post.querySelectorAll(TAG_SELECTOR)) {
        const d = describe(a);
        if (d && d.slug) tags.push({ a, d });
      }
      const title = (post.querySelector('.post-details-left')?.textContent || '').toLowerCase().replace(/\s+/g, ' ').trim();
      p = { tags, title, hasVideo: !!post.querySelector('.post-details-set .icon-video') };
      parsedCache.set(post, p);
    }
    return p;
  }

  function evaluate(post) {
    const { tags, title, hasVideo } = parsed(post);
    let hide = false, why = '';
    const mark = r => { hide = true; if (!why) why = r; };   // first reason wins, for the counts
    if (hiddenPosts.has(post.dataset.id)) mark('hidden one by one (🗑)');
    if (titleWords.size && titleHit(title)) mark('title word (e.g. dance)');
    if (titleEnds.size && endHit(title)) mark('title "Name - nude" style');
    const idols = [];
    for (const { a, d } of tags) {
      const blocked = isBlocked(d);
      if (!blocked) addBlockButton(a, d.kind, d.slug);
      // A blocked creator hides the post.
      if (d.kind === 'creator') { if (blocked) mark('blocked creator'); }
      else idols.push({ d, blocked });
    }
    // Idols: hide only if ALL of the post's idols are blocked, so blocking one
    // person keeps posts that also feature someone you still want to see.
    // Group tags are judged separately from members, so a post is hidden when
    // every member is blocked, or every group tag is blocked.
    if (idols.length) {
      const members = idols.filter(i => !groupSet.has(i.d.slug));
      const groups = idols.filter(i => groupSet.has(i.d.slug));
      const all = list => list.length > 0 && list.every(i => i.blocked);
      if (all(members) || all(groups)) mark('blocked idols');
    }
    // Video posts carry an <i class="icon-video">; photo sets use icon-picture,
    // single photos have no icon. So "no video icon" = photo-only.
    if (hidePhotos && !hasVideo) mark('photo-only');
    if (hideSeen && seenBefore.has(post.dataset.id) && !seenThisSession.has(post.dataset.id)) mark('already seen');
    if (!hide) addHideButton(post);
    (post.closest('.item') || post).classList.toggle('ifhc-hidden', hide);
    post.dataset.ifhc = rules;
    if (why) post.dataset.ifhcWhy = why; else delete post.dataset.ifhcWhy;
    if (viewObserver && hasVideo) { hide ? viewObserver.unobserve(post) : viewObserver.observe(post); }
  }

  function apply() {
    for (;;) {
      const todo = document.querySelectorAll(`article.post:not([data-ifhc="${rules}"])`);
      if (!todo.length) return;
      // learn group tags from the new posts first; a new group changes earlier verdicts
      let learned = false;
      for (const post of todo) {
        const idols = parsed(post).tags.filter(t => t.d.kind === 'idol');
        if (idols.length >= 2 && !groupSet.has(idols[0].d.slug)) { groupSet.add(idols[0].d.slug); learned = true; }
      }
      if (learned) { store.set('idolGroups', [...groupSet]); rules++; run = null; continue; }   // a new group tag can change earlier verdicts
      for (const post of todo) evaluate(post);
      return;
    }
  }
  // call after any list/setting change: re-checks every post once
  function refilter() { rules++; apply(); }

  // ---- Video prefetch: warm the browser cache before you open a video ----
  // A video post otherwise needs 4-5 separate requests before the first frame appears
  // (the site's player restarts loading the file). Downloading the file in the background
  // means it opens from cache. Videos are cacheable for years.
  //  - mouse: when you rest the pointer on a video card
  //  - touch: when a video card has been mostly on screen for a moment
  const touchDevice = matchMedia('(hover: none)').matches;
  const PREFETCH_DWELL_MS = touchDevice ? 700 : 150;
  const PREFETCH_MAX_MB = touchDevice ? 30 : 60;          // skip videos bigger than this
  const PREFETCH_SESSION_MB = touchDevice ? 150 : 400;    // stop after this much per page visit
  const PREFETCH_PARALLEL = touchDevice ? 1 : 2;
  const prefetched = new Set();
  let prefetchedMB = 0, prefetchActive = 0;

  // Is prefetching allowed right now? Never with the browser's data saver on. In 'wifi'
  // mode the browser has to say it's on Wi-Fi/ethernet (Chrome-based browsers do);
  // when it won't say (e.g. Firefox), desktops are allowed but phones are not -
  // choose 'always' from the menu if you are on Wi-Fi/unlimited data.
  function connectionLabel() {
    const c = navigator.connection;
    return c ? (c.type || c.effectiveType || 'unknown') : 'unknown';
  }
  function allowPrefetch() {
    if (siteBlocked || !P().prefetch || prefetchMode === 'off' || navigator.connection?.saveData) return false;
    if (prefetchMode === 'always') return true;
    const type = navigator.connection?.type;
    if (type) return type === 'wifi' || type === 'ethernet';
    return !touchDevice;
  }

  async function prefetchVideo(postId) {
    if (!allowPrefetch() || prefetched.has(postId) || prefetchActive >= PREFETCH_PARALLEL || prefetchedMB >= PREFETCH_SESSION_MB) return;
    prefetched.add(postId);
    prefetchActive++;
    try {
      // the video file's address is on the post page (it can't be reliably guessed from the card)
      noteRequest();
      const html = await (await fetch(`/post/${postId}/`, { credentials: 'same-origin' })).text();
      if (/sorry\.?\s*please try later/i.test(html) && !/<video/i.test(html)) { siteBlocked = true; recordBlock('prefetch'); return; }
      const m = html.match(/<video[\s\S]*?<source[^>]*\ssrc="([^"]+\.mp4[^"]*)"/i);
      if (!m) return;
      const ctl = new AbortController();
      noteRequest();
      const r = await fetch(new URL(m[1], location.origin).href, { signal: ctl.signal, priority: 'low' });
      const mb = (+r.headers.get('content-length') || 0) / 1048576;
      if (!r.ok || mb > PREFETCH_MAX_MB) { ctl.abort(); return; }
      const reader = r.body.getReader();
      while (!(await reader.read()).done) { /* just let it land in the cache */ }
      prefetchedMB += mb;
    } catch (e) { prefetched.delete(postId); }
    finally { prefetchActive--; }
  }

  let viewObserver = null;   // phones: watches video cards
  if (touchDevice) {
    const dwell = new Map();
    viewObserver = new IntersectionObserver(entries => {
      for (const e of entries) {
        const post = e.target;
        clearTimeout(dwell.get(post));
        if (e.isIntersecting) dwell.set(post, setTimeout(() => prefetchVideo(post.dataset.id), PREFETCH_DWELL_MS));
        else dwell.delete(post);
      }
    }, { threshold: 0.5 });
  } else {
    let hoverPost = null, hoverTimer;
    document.addEventListener('mouseover', e => {
      const post = e.target.closest?.('article.post') || null;
      if (post === hoverPost) return;
      clearTimeout(hoverTimer);
      hoverPost = post;
      if (post && post.querySelector('.post-details-set .icon-video')) {
        hoverTimer = setTimeout(() => prefetchVideo(post.dataset.id), PREFETCH_DWELL_MS);
      }
    }, { passive: true });
  }

  // ---- Speed report: where does the loading time go? ----
  let startupMs = null;
  function speedReport() {
    const ms = x => Math.round(x) + ' ms';
    const nav = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource');
    const kb = r => (r.transferSize || r.encodedBodySize || 0) / 1024;
    const name = r => { try { const u = new URL(r.name); return (u.host === location.host ? '' : u.host + '/') + u.pathname.split('/').pop().slice(-22); } catch (e) { return r.name.slice(-24); } };
    const lines = [];
    const v = [];
    if (nav) {
      const dclRun = nav.domContentLoadedEventEnd - nav.domContentLoadedEventStart;
      const parseWait = nav.domInteractive - nav.responseEnd;
      lines.push(`Server answered after: ${ms(nav.responseStart)}`);
      lines.push(`Page text arrived by: ${ms(nav.responseEnd)}`);
      lines.push(`Parsing finished at: ${ms(nav.domInteractive)}  (waited ${ms(parseWait)})`);
      lines.push(`Site start-up code ran: ${ms(dclRun)}`);
      lines.push(`Page ready at: ${ms(nav.domContentLoadedEventEnd)}`);
      lines.push(`Everything loaded: ${nav.loadEventEnd ? ms(nav.loadEventEnd) : 'still loading'}`);
      if (nav.responseStart > 700) v.push('The site\'s server is slow to answer (their side).');
      if (parseWait > 800) v.push(`The browser spent ${ms(parseWait)} between receiving the page and finishing it. Look at "Blocking files" below: if they ended early, the time went on running the site's scripts/styles on this phone, or this tab was loading in the background.`);
      if (dclRun > 500) v.push(`The site's own start-up code took ${ms(dclRun)} on this phone.`);
    }
    const fp = performance.getEntriesByName('first-contentful-paint')[0];
    if (fp) lines.push(`First thing drawn: ${ms(fp.startTime)}`);
    if (startupMs !== null) {
      lines.push(`This script's start-up work: ${ms(startupMs)}`);
      if (startupMs > 400) v.push('This script adds noticeable delay at start-up.');
    }
    // files the page must have before it can draw
    const blocking = res.filter(r => /^(link|script|css)$/.test(r.initiatorType) && r.responseEnd > 0)
      .sort((a, b) => b.responseEnd - a.responseEnd).slice(0, 4);
    lines.push('', 'Blocking files (start to end):');
    for (const r of blocking) lines.push(`  ${name(r)}  ${Math.round(r.startTime)} to ${Math.round(r.responseEnd)}  ${Math.round(kb(r))} KB`);
    const bytes = res.reduce((a, r) => a + kb(r), 0);
    const vids = res.filter(r => /\.mp4/i.test(r.name));
    lines.push('', `${res.length} requests, ${Math.round(bytes)} KB` + (vids.length ? `, of which video: ${vids.length} requests, ${Math.round(vids.reduce((a, r) => a + kb(r), 0))} KB` : ''));
    const third = [...new Set(res.map(r => { try { return new URL(r.name).host; } catch (e) { return ''; } }).filter(h => h && h !== location.host))];
    if (third.length) lines.push(`Other sites: ${third.join(', ')}`);
    const c = navigator.connection;
    if (c) {
      lines.push(`Connection: ${c.type || ''} ${c.effectiveType || ''} ~${c.downlink || '?'} Mbps${c.saveData ? ', data saver ON' : ''}`);
      if (c.rtt > 300) v.push('Your connection has a long round trip.');
    }
    lines.push('', v.length ? 'Likely causes:\n- ' + v.join('\n- ') : 'Nothing stands out as unusually slow.');
    alert(`IdolFap speed report (v${VERSION})\n${location.pathname.slice(0, 30)}\n\n` + lines.join('\n'));
  }

  // ---- Diagnostics: quietly log how each page load went, so it can be sent for analysis ----
  // One short line per page visit, kept on this device only (nothing is sent anywhere).
  // Menu: "Diagnostics: copy log" puts the lines on the clipboard so you can paste them to Claude.
  const DIAG_KEY = 'perfLog', DIAG_MAX = 40;
  let diagOn = store.get('diagOn', true);
  const diag = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), pages: [], trace: [], cachedPages: new Set(), lagMax: 0, vid: null, hiddenSeen: document.hidden, saved: false, base: null };
  const diagRead = () => { try { const v = GM_getValue(DIAG_KEY); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  function diagLine() {
    const nav = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource');
    const r = x => (x == null || isNaN(x)) ? '?' : Math.round(x);
    const d = new Date();
    const kind = location.pathname.startsWith('/post/') ? 'post' : (location.pathname === '/' ? 'home' : 'other');
    const fp = performance.getEntriesByName('first-contentful-paint')[0];
    const kb = res.reduce((a, q) => a + ((q.transferSize || q.encodedBodySize || 0) / 1024), 0);
    const vids = res.filter(q => /\.mp4/i.test(q.name));
    const blk = res.filter(q => /^(link|script|css)$/.test(q.initiatorType)).map(q => q.responseEnd);
    const c = navigator.connection || {};
    const pg = diag.pages.length ? `${diag.pages.length}x avg${r(diag.pages.reduce((a, b) => a + b, 0) / diag.pages.length)}/max${r(Math.max(...diag.pages))}` : '-';
    return [
      `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      `${kind}${kind === 'post' ? location.pathname.split('/')[2] : ''}`,
      `nav=${nav ? nav.type : '?'}`,
      `hidden=${diag.hiddenSeen ? 1 : 0}`,
      nav ? `srv=${r(nav.responseStart)} txt=${r(nav.responseEnd)} parsed=${r(nav.domInteractive)} dcl=${r(nav.domContentLoadedEventEnd)} dclrun=${r(nav.domContentLoadedEventEnd - nav.domContentLoadedEventStart)} load=${r(nav.loadEventEnd)}` : 'nav=?',
      `fcp=${fp ? r(fp.startTime) : '?'}`,
      `blockEnd=${blk.length ? r(Math.max(...blk)) : '?'}`,
      `js=${startupMs === null ? '?' : r(startupMs)}`,
      `lag=${r(diag.lagMax)}`,
      `req=${res.length}/${r(kb)}KB`,
      `vid=${vids.length}/${r(vids.reduce((a, q) => a + (q.transferSize || 0) / 1024, 0))}KB` + (diag.vid != null ? ` frame=${r(diag.vid)}` : ''),
      `scrollpages=${pg}${diag.cached ? '+' + diag.cached + 'cached' : ''} skipped=${diag.skipped || 0}`,
      `trace=${diag.trace.length > 60 ? diag.trace.slice(0, 20).join(' ') + ' … ' + diag.trace.slice(-40).join(' ') : diag.trace.join(' ') || '-'}`,
      `net=${c.type || c.effectiveType || '?'}/${c.downlink || '?'}Mbps/rtt${c.rtt ?? '?'}${c.saveData ? '/saver' : ''}`,
      `pf=${prefetchMode}`,
    ].join(' ');
  }
  function diagFlush() {
    if (!diagOn) return;
    try {
      const log = diagRead().filter(e => e.id !== diag.id);
      log.push({ id: diag.id, t: diagLine() });
      GM_setValue(DIAG_KEY, log.slice(-DIAG_MAX));
    } catch (e) {}
  }
  if (diagOn) {
    // measures how long the page was frozen (busy) during the first seconds
    let last = performance.now(); const t0 = last;
    const lagTimer = setInterval(() => {
      const now = performance.now();
      diag.lagMax = Math.max(diag.lagMax, now - last - 100);
      last = now;
      if (now - t0 > 12000) clearInterval(lagTimer);
    }, 100);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { diag.hiddenSeen = true; diagFlush(); } });
    addEventListener('pagehide', diagFlush);
    const vid = document.querySelector('video');
    if (vid) {
      if (vid.readyState >= 2) diag.vid = 0;
      else vid.addEventListener('loadeddata', () => { diag.vid = performance.now(); diagFlush(); }, { once: true });
    }
    const start = () => { setTimeout(diagFlush, 800); setTimeout(diagFlush, 3500); };
    if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
  }
  // Request ledger: when did this script ask the site for something (any page, any tab)?
  // Together with the block log it shows whether blocks follow bursts of requests.
  const LEDGER_KEY = 'reqLog', BLOCK_KEY = 'blockLog';
  const reqTimes = [];
  const readList = k => { try { const v = GM_getValue(k); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  function noteRequest() { reqTimes.push(Date.now()); reqSinceFlush++; }
  let reqSinceFlush = 0;
  function ledgerFlush() {
    if (!reqTimes.length) return;
    try {
      const cut = Date.now() - 3600e3;
      const all = readList(LEDGER_KEY).filter(t => t > cut).concat(reqTimes.splice(0));
      GM_setValue(LEDGER_KEY, all.slice(-1500));
    } catch (e) {}
  }
  setInterval(ledgerFlush, 4000);
  addEventListener('pagehide', ledgerFlush);
  const recent = (list, mins) => list.filter(t => t > Date.now() - mins * 60e3).length;
  function recordBlock(where) {
    ledgerFlush();
    try {
      const led = readList(LEDGER_KEY);
      const loads = readList(DIAG_KEY).filter(e => { const m = /^(\d+)-(\d+) (\d+):(\d+)/.exec(e.t); return m; }).length;
      const c = navigator.connection || {};
      const d = new Date();
      const line = `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} BLOCKED(${where}) ${location.pathname.slice(0, 30)} ` +
        `speed=${speed} script requests: last1min=${recent(led, 1)} last10min=${recent(led, 10)} last60min=${recent(led, 60)} ` +
        `net=${c.type || c.effectiveType || '?'} pf=${prefetchMode} cookies=${document.cookie ? 'yes' : 'none'}`;
      const log = readList(BLOCK_KEY);
      if (log.length && log[log.length - 1].slice(0, 11) === line.slice(0, 11) && log[log.length - 1].includes(`(${where})`)) return;   // same minute, same place
      log.push(line);
      GM_setValue(BLOCK_KEY, log.slice(-20));
    } catch (e) {}
  }
  // is this very page the site's error page?
  { const bt = document.body?.innerText || '';
    if (!document.querySelector('.grid, article.post, video, .post-body, img.lazy') && /sorry\.?\s*please try later/i.test(bt) && bt.length < 1500) recordBlock('page'); }

  const diagText = () => {
    const log = diagRead();
    const c = navigator.connection || {};
    return `IdolFap diagnostics v${VERSION} | ${log.length} page loads | cores=${navigator.hardwareConcurrency || '?'} mem=${navigator.deviceMemory || '?'}GB | ${navigator.userAgent.replace(/^Mozilla\/5.0 /, '').slice(0, 90)}\n` +
      `Script requests to the site: last 10 min ${recent(readList(LEDGER_KEY), 10)}, last 60 min ${recent(readList(LEDGER_KEY), 60)}\n` +
      'BLOCK EVENTS (the site showed "Sorry. Please try later"):\n' + (readList(BLOCK_KEY).join('\n') || '(none recorded)') + '\n\n' +
      'Times are ms from the start of loading. hidden=1 means the tab was in the background at some point.\n' + log.map(e => e.t).join('\n');
  };

  // ---- Menu ----
  GM_registerMenuCommand(`Diagnostics: copy log (${diagOn ? 'ON' : 'OFF'})`, () => {
    diagFlush();
    const txt = diagText();
    try { GM_setClipboard(txt, 'text'); alert('Diagnostics copied (' + diagRead().length + ' page loads). Paste them into the chat.'); }
    catch (e) { prompt('Select all, copy, and paste into the chat:', txt); }
  });
  GM_registerMenuCommand('Diagnostics: save log as a file', () => {
    diagFlush();
    try {
      const url = URL.createObjectURL(new Blob([diagText()], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'idolfap-diagnostics.txt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      alert('Saved idolfap-diagnostics.txt to your Downloads folder. Send me that file (or its text).');
    } catch (e) { alert('Could not save a file here. Use "Diagnostics: copy log" instead.'); }
  });
  GM_registerMenuCommand('Diagnostics: turn on/off', () => {
    diagOn = !diagOn; store.set('diagOn', diagOn);
    alert('Diagnostics logging is now ' + (diagOn ? 'ON' : 'OFF') + '. Reload the page for it to take effect.');
  });
  GM_registerMenuCommand('Diagnostics: clear log', () => {
    if (confirm('Delete the diagnostics log?')) { GM_setValue(DIAG_KEY, []); GM_setValue(BLOCK_KEY, []); GM_setValue(LEDGER_KEY, []); alert('Cleared.'); }
  });
  GM_registerMenuCommand('Speed report: why is it slow?', speedReport);
  GM_registerMenuCommand('How many posts are hidden?', () => {
    const all = document.querySelectorAll('article.post');
    const counts = {};
    let hiddenN = 0;
    for (const a of all) { const w = a.dataset.ifhcWhy; if (w) { counts[w] = (counts[w] || 0) + 1; hiddenN++; } }
    const rows = Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([w, n]) => `${n}  ${w}`);
    alert(`On this page (all loaded so far):\n${hiddenN} hidden, ${all.length - hiddenN} shown, ${all.length} total\n\n` +
      (rows.length ? rows.join('\n') : 'Nothing hidden.') + '\n\nA post is counted once, under its first reason.');
  });
  GM_registerMenuCommand('Show status / version', () => {
    alert(`IdolFap script v${VERSION}\n\nHidden creators: ${KINDS.creator.set.size}\nHidden idols: ${KINDS.idol.set.size}` +
      `\nSingle posts hidden: ${hiddenPosts.size}\nSeen posts remembered: ${seenStored.size}\nKnown group tags: ${groupSet.size}\n` +
      `Loading speed: ${P().label}${siteBlocked ? ' (site is refusing requests)' : ''}\nPhoto-only posts hidden: ${hidePhotos}\nSeen posts hidden: ${hideSeen}\nVideo prefetch: ${prefetchMode} (connection: ${connectionLabel()}, ${touchDevice ? 'touch' : 'mouse'} device, ${allowPrefetch() ? 'active' : 'not active now'})`);
  });
  GM_registerMenuCommand('Loading speed: cycle Very gentle / Normal / Gentle', () => {
    speed = { slow: 'normal', normal: 'gentle', gentle: 'slow' }[speed] || 'slow';
    store.set('loadSpeed', speed);
    alert(`Loading speed: ${P().label.toUpperCase()}\n\nVery gentle = fewest requests (slowest scrolling, no video prefetch)\nGentle = in between\nNormal = fastest, most requests\n\nFully applies after you reload the page.`);
  });
  GM_registerMenuCommand('Video prefetch: cycle Off / Wi-Fi only / Always', () => {
    prefetchMode = { off: 'wifi', wifi: 'always', always: 'off' }[prefetchMode] || 'wifi';
    store.set('prefetchMode', prefetchMode);
    alert(`Video prefetch: ${prefetchMode.toUpperCase()}\n\n` +
      'Off = never\nWi-Fi only = only when the browser reports Wi-Fi (Firefox cannot tell, so on a phone use Always when on Wi-Fi)\n' +
      `Always = whenever the browser's data saver is off\n\nDetected connection: ${connectionLabel()}`);
  });
  GM_registerMenuCommand('Hidden single posts: show count / unhide all', () => {
    if (!hiddenPosts.size) { alert('You have not hidden any single posts.'); return; }
    if (confirm(`${hiddenPosts.size} single posts are hidden with the 🗑 button.\n\nUnhide ALL of them?`)) {
      loosen(); hiddenPosts.clear(); store.set('hiddenPosts', []); refilter();
    }
  });
  GM_registerMenuCommand('Hidden title words (e.g. dance)…', () => {
    const n = prompt('Posts with these words in the title are hidden (comma separated).\nA word also matches longer words that start with it ("dance" hides "dances"), but not "abundance".', [...titleWords].join(', '));
    if (n !== null) { titleWords = new Set(n.split(',').map(w => w.toLowerCase().trim()).filter(Boolean)); saveWords(); refilter(); }
  });
  GM_registerMenuCommand('Hidden "Name - ___" titles (nude, shows tits)…', () => {
    const n = prompt('Hide posts titled like "Name - nude". Words after the dash, comma separated (must match the whole ending):', [...titleEnds].join(', '));
    if (n !== null) { titleEnds = new Set(n.split(',').map(normEnd).filter(Boolean)); saveEnds(); refilter(); }
  });
  GM_registerMenuCommand('Skip pages already known to be hidden: on/off', () => {
    skipOn = !skipOn; store.set('skipKnownHidden', skipOn);
    alert('Skipping known-hidden pages is now ' + (skipOn ? 'ON' : 'OFF') + '. Reload the page for it to take effect.');
  });
  GM_registerMenuCommand('Toggle hiding photo-only posts', () => {
    hidePhotos = !hidePhotos; store.set('hidePhotos', hidePhotos);
    alert('Photo-only posts are now ' + (hidePhotos ? 'HIDDEN' : 'SHOWN'));
    refilter();
  });
  GM_registerMenuCommand('Toggle hiding already-seen posts', () => {
    hideSeen = !hideSeen; store.set('hideSeen', hideSeen);
    alert('Posts from earlier visits are now ' + (hideSeen ? 'HIDDEN' : 'SHOWN') + ` (${seenStored.size} remembered)`);
    refilter();
  });
  GM_registerMenuCommand('Mark everything loaded so far as seen', () => {
    document.querySelectorAll('article.post').forEach(a => { seenStored.add(a.dataset.id); seenBefore.add(a.dataset.id); });
    saveSeen(); refilter();
  });
  GM_registerMenuCommand('Reset seen history', () => {
    if (confirm(`Forget all ${seenStored.size} seen posts?`)) {
      loosen(); resetting = true; seenStored.clear(); seenBefore.clear(); saveSeen(); location.reload();
    }
  });
  const SETTING_KEYS = ['blockedCreators', 'blockedIdols', 'seenIds', 'hidePhotos', 'hideSeen', 'idolGroups', 'prefetchMode', 'hiddenPosts', 'blockedWords', 'blockedTitleEnds'];
  GM_registerMenuCommand('Export settings (backup)…', () => {
    const data = {};
    for (const k of SETTING_KEYS) data[k] = store.get(k, null);
    prompt('Copy this text (Ctrl+A, Ctrl+C) and keep it somewhere safe:', JSON.stringify(data));
  });
  GM_registerMenuCommand('Import settings (restore backup)…', () => {
    const txt = prompt('Paste your exported settings here:');
    if (!txt) return;
    try {
      const data = JSON.parse(txt);
      for (const k of SETTING_KEYS) if (data[k] != null) store.set(k, data[k]);
      loosen();
      alert('Settings restored. The page will reload.');
      location.reload();
    } catch (e) { alert('That text is not valid exported settings.'); }
  });
  GM_registerMenuCommand('Edit known group tags (advanced)…', () => {
    const n = prompt('Idol tags treated as GROUPS (e.g. itzy, twice), comma separated:', [...groupSet].join(', '));
    if (n !== null) {
      groupSet.clear(); n.split(',').map(norm).filter(Boolean).forEach(g => groupSet.add(g));
      store.set('idolGroups', [...groupSet]); loosen(); refilter();
    }
  });
  for (const [kind, k] of Object.entries(KINDS)) {
    GM_registerMenuCommand(`Hide a ${kind}…`, () => {
      const n = prompt(`Name of the ${kind} to hide (e.g. ${k.example}):`);
      if (n && norm(n)) { k.set.add(norm(n)); saveKind(k); refilter(); }
    });
    GM_registerMenuCommand(`Hidden ${k.plural} list / unhide…`, () => {
      const cur = [...k.set].join(', ') || '(none)';
      const n = prompt(`Hidden ${k.plural}: ${cur}\n\nType a name to UNHIDE (blank = cancel):`);
      if (n && k.set.delete(norm(n))) { saveKind(k); refilter(); }
    });
    GM_registerMenuCommand(`Edit all hidden ${k.plural} (comma separated)…`, () => {
      const n = prompt(`Hidden ${k.plural}, comma separated:`, [...k.set].join(', '));
      if (n !== null) { k.set = new Set(n.split(',').map(norm).filter(Boolean)); saveKind(k); refilter(); }
    });
  }

  // ---- Infinite scroll: append following pages to this one ----
  const PRELOAD_PX = 1500;    // start loading this far before the bottom
  const grid = document.querySelector('main .grid');
  const activeLink = document.querySelector('.pagination .page-item.active .page-link');
  let nextPage = activeLink ? parseInt(activeLink.textContent, 10) + 1 : NaN;
  let lastPage = Math.max(0, ...[...document.querySelectorAll('.pagination .page-link')]
    .map(a => +((a.getAttribute('href') || '').match(/page\/(\d+)/) || [])[1] || 0));
  const hrefTemplate = [...document.querySelectorAll('.pagination .page-link')]
    .map(a => a.getAttribute('href') || '').find(h => /page\/\d+/.test(h));
  const pageUrl = n => hrefTemplate.replace(/page\/\d+/, 'page/' + n);
  let loading = false, done = !grid || !hrefTemplate || isNaN(nextPage);
  let sentinel, failures = 0;

  // Pages are fetched a few ahead in parallel, but always added in order.
  let nextSlot = 0;
  const inflight = new Map();   // page number -> Promise of its .item elements (or null on error)
  // Pages already fetched in this tab are kept for 15 minutes, so Back / refresh don't ask the site again.
  const PCACHE = 'ifhc_pg_', PCACHE_TTL = 15 * 60e3;
  function cacheGet(url) {
    try {
      const rec = JSON.parse(sessionStorage.getItem(PCACHE + url) || 'null');
      if (!rec || Date.now() - rec.t > PCACHE_TTL) return null;
      const d = new DOMParser().parseFromString(`<div class="grid">${rec.h}</div>`, 'text/html');
      const items = [...d.querySelectorAll('.grid > .item')];
      return items.length ? items : null;
    } catch (e) { return null; }
  }
  function cachePut(url, items) {
    const h = items.map(i => i.outerHTML).join('');
    try { sessionStorage.setItem(PCACHE + url, JSON.stringify({ t: Date.now(), h })); }
    catch (e) {   // storage full: drop the old pages and try once more
      try { for (const k of Object.keys(sessionStorage)) if (k.startsWith(PCACHE)) sessionStorage.removeItem(k); sessionStorage.setItem(PCACHE + url, JSON.stringify({ t: Date.now(), h })); } catch (e2) {}
    }
  }
  function fetchPage(n) {
    if (!inflight.has(n)) {
      const cached = cacheGet(pageUrl(n));
      if (cached) { diag.cached = (diag.cached || 0) + 1; diag.cachedPages.add(n); inflight.set(n, Promise.resolve(cached)); return inflight.get(n); }
      const tFetch = performance.now();
      // requests leave at least P().gap ms apart
      const slot = Math.max(performance.now(), nextSlot); nextSlot = slot + P().gap;
      inflight.set(n, new Promise(r => setTimeout(r, Math.max(0, slot - performance.now())))
        .then(() => { if (siteBlocked) return Promise.reject(new Error('blocked')); noteRequest(); return fetch(pageUrl(n), { credentials: 'same-origin' }); })
        .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(t => {
          diag.pages.push(performance.now() - tFetch);
          const items = [...new DOMParser().parseFromString(t, 'text/html').querySelectorAll('main .grid > .item')];
          if (!items.length && /sorry\.?\s*please try later/i.test(t)) {
            siteBlocked = true; done = true; recordBlock('scroll');
            toast('The site is refusing requests right now. Loading is paused. Try again later.', () => {});
          }
          if (items.length) cachePut(pageUrl(n), items);
          return items;
        })
        .catch(e => { console.warn('[IdolFap] load failed', e); return null; }));
    }
    return inflight.get(n);
  }

  async function loadNext() {
    loading = true;
    try {
      const n = nextPage;
      const request = fetchPage(n);
      for (let i = 1; i <= P().ahead; i++) if (!lastPage || n + i <= lastPage) fetchPage(n + i);
      const items = await request;
      inflight.delete(n);
      if (items === null) { if (++failures >= 3) done = true; return 0; }
      failures = 0;
      if (!items.length) { done = true; return 0; }
      const added = [];
      const have = new Set([...grid.querySelectorAll('article.post')].map(a => a.dataset.id));
      for (const it of items) {
        const id = it.querySelector('article.post')?.dataset.id;
        if (have.has(id)) continue;
        const node = document.importNode(it, true);
        grid.appendChild(node);
        added.push(node);
      }
      diag.trace.push(`${n}${diag.cachedPages.has(n) ? 'c' : 'n'}@${Math.round(performance.now() - T_START)}`);
      nextPage++;
      if (lastPage && nextPage > lastPage) done = true;
      apply();   // filter first, so hidden posts never load their thumbnails
      notePage(pageIds(items));
      const visible = added.filter(x => !x.classList.contains('ifhc-hidden'));
      visible.forEach(x => x.querySelectorAll('img.lazy[data-src]').forEach(img => {
        img.src = img.dataset.src; img.classList.remove('lazy');
      }));
      return visible.length;
    } finally { loading = false; }
  }

  // ---- Skip pages already known to be hidden ----
  // Each visit scans past pages where every post is hidden (seen, blocked, photo-only...).
  // Those stretches are remembered by POST NUMBER (not page number, which shifts as new posts
  // arrive): "every post from #hi down to #lo was hidden". Later the loader jumps over such a
  // stretch with a halving search over page numbers (pages are in descending post-number order).
  // The memory is only used while your filters and the epoch are unchanged; anything odd -> normal scanning.
  let skipOn = store.get('skipKnownHidden', true);
  let jumpOk = skipOn && location.pathname === '/' && !location.search && lastPage > 0 && nextPage === 2;
  const hashStr = str => { let h = 5381; for (const c of str) h = ((h << 5) + h + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  const filterSig = () => hashStr(JSON.stringify([[...KINDS.creator.set].sort(), [...KINDS.idol.set].sort(),
    [...titleWords].sort(), [...titleEnds].sort(), hidePhotos, hideSeen, epoch]));
  const RUN_KEY = 'hiddenRuns', MINRUN = 3;
  // hi/lo = post-number range, cnt = how many posts it held (used to guess where it ends)
  let runs = store.get(RUN_KEY, []).map(x => String(x).split(':')).filter(a => a.length >= 3)
    .map(([hi, lo, sig, cnt]) => ({ hi: +hi, lo: +lo, sig, cnt: +cnt || 0 })).filter(r => r.hi >= r.lo && r.lo > 0);
  const saveRuns = () => store.set(RUN_KEY, runs.slice(-30).map(r => `${r.hi}:${r.lo}:${r.sig}:${r.cnt}`));
  const loadedIds = new Set();
  let run = null, lastMin = null;   // run = stretch of consecutive all-hidden pages being measured now
  diag.skipped = 0;
  function finalizeRun() {
    if (run && run.pages >= MINRUN && run.sig === filterSig()) {
      let { hi, lo, cnt } = run; const sig = run.sig, keep = [];
      for (const r of runs) {
        if (r.sig !== sig) continue;
        if (r.lo <= hi && r.hi >= lo) { hi = Math.max(hi, r.hi); lo = Math.min(lo, r.lo); cnt = Math.max(cnt, r.cnt); } else keep.push(r);
      }
      runs = keep; runs.push({ hi, lo, sig, cnt });
      saveRuns();
    }
    run = null;
  }
  // called for every page of posts that has been added and filtered (ids in page order)
  function notePage(ids) {
    ids = ids.filter(n => n > 0);
    if (!ids.length) { finalizeRun(); return; }
    const hi = Math.max(...ids), lo = Math.min(...ids), sig = filterSig();
    ids.forEach(id => loadedIds.add(id));
    const hasVisible = ids.some(id => {
      const el = grid.querySelector(`article.post[data-id="${id}"]`);
      return el && !(el.closest('.item') || el).classList.contains('ifhc-hidden');
    });
    lastMin = lastMin == null ? lo : Math.min(lastMin, lo);
    if (run && run.sig !== sig) run = null;
    if (!hasVisible) {
      if (run) { run.lo = Math.min(run.lo, lo); run.hi = Math.max(run.hi, hi); run.pages++; run.cnt += ids.length; } else run = { hi, lo, sig, pages: 1, cnt: ids.length };
    } else finalizeRun();
  }
  const pageIds = items => items.map(i => +(i.querySelector('article.post')?.dataset.id)).filter(n => n > 0);
  const strictlyDesc = ids => ids.every((v, i) => i === 0 || ids[i - 1] > v);
  async function tryJump() {
    if (!jumpOk || lastMin == null) return;
    const sig = filterSig();
    const R = runs.find(r => r.sig === sig && r.lo <= lastMin && lastMin <= r.hi);
    if (!R) return;
    const bound = Math.min(R.lo, run && run.sig === sig ? run.lo : R.lo);
    // Which is the first page that reaches below the stretch? (pages are in descending post-number order.)
    // Guess from the stretch's size, then close in: step outwards, then halve.
    let broken = false;
    const below = async n => {   // is page n already below the stretch?
      const items = await fetchPage(n);
      if (!items || !items.length) { broken = true; return null; }
      const ids = pageIds(items);
      if (!ids.length || !strictlyDesc(ids)) { jumpOk = false; broken = true; return null; }
      return Math.min(...ids) < bound;
    };
    const start = nextPage;
    let inRange = 0; for (const id of loadedIds) if (id >= R.lo && id <= R.hi) inRange++;
    let H = lastPage + 1, L = start - 1;                 // H: first page known to be below; L: last known not below
    let q = R.cnt ? start + Math.floor(Math.max(0, R.cnt - inRange) / 15) : start + 1;
    q = Math.min(Math.max(q, L + 1), H - 1);
    let step = 1, dir = 0, halving = false, guard = 0;
    while (H - L > 1 && guard++ < 40) {
      const v = await below(q);
      if (broken) return;
      if (v) H = q; else L = q;
      if (H - L <= 1) break;
      const d = v ? -1 : 1;
      if (!halving && dir && d !== dir) halving = true;
      dir = d;
      q = halving ? (H + L) >> 1 : (v ? H - step : L + step);
      if (!halving) step *= 2;
      q = Math.min(Math.max(q, L + 1), H - 1);
    }
    if (H - L <= 1 && H > start) {
      // pages start..H-1 hold only posts already known to be hidden
      if (run && run.sig === sig) { run.hi = Math.max(run.hi, R.hi); run.lo = Math.min(run.lo, bound); run.pages = Math.max(run.pages, MINRUN); run.cnt = Math.max(run.cnt, R.cnt); }
      else run = { hi: R.hi, lo: bound, sig, pages: MINRUN, cnt: R.cnt };
      diag.skipped += H - start;
      diag.trace.push(`JUMP${start}>${H}@${Math.round(performance.now() - T_START)}`);
      nextPage = H;
      if (nextPage > lastPage) { done = true; finalizeRun(); }
    }
  }
  addEventListener('pagehide', finalizeRun);
  document.addEventListener('visibilitychange', () => { if (document.hidden) finalizeRun(); });

  // Keep loading until there is PRELOAD_PX of content below the screen. Only one loop
  // runs at a time. Pages made up only of hidden posts don't count toward the burst
  // limit, so it can chew through already-seen pages (capped for safety).
  const near = () => sentinel.getBoundingClientRect().top <= innerHeight + PRELOAD_PX;
  let running = false;
  async function maybeLoad() {
    if (running || done) return;
    running = true;
    let shown = 0, tries = 0;
    const note = t => { if (sentinel) sentinel.textContent = t; };
    try {
      while (!done && near() && shown < P().burst && tries++ < P().skip) {
        if (jumpOk && lastMin != null && runs.length) { note('Skipping pages you have already been through…'); await tryJump(); if (done) break; }
        note(`Loading more posts… (page ${nextPage})`);
        const visible = await loadNext();
        if (visible) { shown++; await new Promise(r => requestAnimationFrame(r)); }
      }
    } finally { running = false; }
    // Burst finished but the bottom is still close (the page is still short, e.g. because the
    // pages just loaded were all hidden/already seen): carry on after a pause. Without this,
    // nothing would restart loading and the page would stay blank.
    if (!done && near() && (shown >= P().burst || tries >= P().skip)) {
      note(`Looking for posts you haven't seen… (page ${nextPage})`);
      setTimeout(maybeLoad, P().pause);
    } else note(done ? '' : '');
  }

  if (!done) {
    sentinel = document.createElement('div');
    sentinel.style.cssText = 'text-align:center;padding:14px 8px;font:14px sans-serif;opacity:.7;min-height:1px';
    grid.after(sentinel);
    // the numbered pagination is no longer needed
    document.querySelector('.page-pagination')?.style.setProperty('display', 'none');
    addEventListener('scroll', maybeLoad, { passive: true });
    addEventListener('resize', maybeLoad);
  }

  // Going Back reloads the list from page 1. Remember how far you had scrolled and how many
  // pages were loaded, and put you back there.
  const POS_KEY = 'ifhc_pos_' + location.pathname + location.search;
  let restoreRec = null;
  if (!done) {
    try {
      const nt = performance.getEntriesByType('navigation')[0];
      const rec = JSON.parse(sessionStorage.getItem(POS_KEY) || 'null');
      if (nt && nt.type === 'back_forward' && rec && rec.next > nextPage) restoreRec = rec;
    } catch (e) {}
    const savePos = () => { try { sessionStorage.setItem(POS_KEY, JSON.stringify({ next: nextPage, y: Math.round(scrollY) })); } catch (e) {} };
    addEventListener('pagehide', savePos);
    document.addEventListener('visibilitychange', () => { if (document.hidden) savePos(); });
  }
  async function restorePlace(rec) {
    running = true;
    try { for (let g = 0; !done && nextPage < rec.next && g < P().restore; g++) await loadNext(); }
    finally { running = false; }
    try { history.scrollRestoration = 'manual'; } catch (e) {}
    for (let i = 0; i < 12; i++) {
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 80)));
      scrollTo(0, rec.y);
      if (Math.abs(scrollY - rec.y) < 4) break;
    }
  }

  apply();
  if (!done) notePage([...grid.querySelectorAll('article.post')].map(a => +a.dataset.id));
  if (restoreRec) restorePlace(restoreRec).then(maybeLoad); else maybeLoad();
  startupMs = performance.now() - T_START;
  // Re-apply filters when posts are added to the page
  let t;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(apply, 100); })
    .observe(document.body, { childList: true, subtree: true });
})();
