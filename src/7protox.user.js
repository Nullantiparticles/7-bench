// ==UserScript==
// @name         7Protox
// @namespace    null.protox.7tv
// @icon         https://7protox.7protox.workers.dev/favicon.png?v=4
// @version      3.9.1
// @description  7TV emotes, personal emotes, paints and badges in protox.io
// @match        https://protox.io/*
// @match        https://*.protox.io/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @grant        GM_info
// @connect      7tv.io
// @connect      7protox.7protox.workers.dev
// @updateURL    https://7protox.7protox.workers.dev/7protox.meta.js
// @downloadURL  https://7protox.7protox.workers.dev/7protox.user.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const CONFIG = {
    chatSelector: GM_getValue('chatSelector', ''),
    usernameSelector: GM_getValue('usernameSelector', ''),
    registryUrl: GM_getValue('registryUrl', 'https://7protox.7protox.workers.dev').replace(/\/+$/, ''),
    twitchUserIds: GM_getValue('twitchUserIds', []),
    emoteSetIds: GM_getValue('emoteSetIds', []),
    nameMap: GM_getValue('nameMap', {}),
    chatInputSelector: GM_getValue('chatInputSelector', ''),
    includeGlobal: true,
    size: '2x',
    emoteHeight: 28,
    badgeHeight: 18,
  };

  // Chat & display settings (7PROTOX menu → Chat & display).
  const PREFS = {
    emoteHeight: Math.max(18, Math.min(40, Number(GM_getValue('emoteHeight', 28)) || 28)),
    stillEmotes: GM_getValue('stillEmotes', false) === true,
    showPaints: GM_getValue('showPaints', true) !== false,
    tabComplete: GM_getValue('tabComplete', true) !== false,
    overlays: GM_getValue('overlays', true) !== false,
    mentions: GM_getValue('mentions', true) !== false,
    mentionPing: GM_getValue('mentionPing', false) === true,
    bigEmotes: GM_getValue('bigEmotes', true) !== false,
  };
  let hiddenPlayers = new Set(GM_getValue('hiddenPlayers', []).map((n) => String(n).toLowerCase()));
  function myNames() {
    const out = Object.keys(CONFIG.nameMap).map((n) => n.toLowerCase());
    const free = GM_getValue('freeName', null);
    if (free) out.push(String(free).toLowerCase());
    return out;
  }
  const isHidden = (lower) => hiddenPlayers.has(lower) && !myNames().includes(lower);

  const API = 'https://7tv.io/v3';
  const net = { list: 'unknown', tv: 'unknown' };
  const NAME_DONE = 'data-7tv-name';
  const TILE_ATTR = 'data-7tv-tile';
  const FLAG_PERSONAL = 4;
  const SKIP_TAGS = new Set(['INPUT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'CANVAS', 'NOSCRIPT', 'IMG', 'SVG']);

  const globalEmotes = new Map();
  const links = new Map();
  const userPromises = new Map();
  const userData = new Map();
  let registryCount = 0;
  const setsByName = new Map();
  const overrides = new Map();
  const choices = new Map();
  // Protox class and weapon names (from the server, editable by admins). That text appears all
  // over the game (kill feed, loadouts), so a player with one of these names is only painted
  // where it's certainly their name: the chat sender, and the spots below that only ever hold
  // a player's name (scoreboard rows, the health bar, the profile card).
  const NAME_SPOTS = '.scoreboardProfile > span, #healthPlayerName, .navProfileName > span';
  const reserved = new Set(['melee', 'null', 'undefined']);
  const clans = new Map(); // tag (lower case) -> { tag, paint, owners }
  const hasRecord = (lower) => links.has(lower) || overrides.has(lower) || choices.has(lower);
  const isKnown = (lower) => !reserved.has(lower) && hasRecord(lower);
  let globalSetIds = [];
  const loadedGlobalSets = new Set();

  function request(method, url, body, headers) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url,
        anonymous: true,
        headers: Object.assign(body ? { 'Content-Type': 'application/json' } : {}, headers || {}),
        data: body ? JSON.stringify(body) : undefined,
        responseType: 'json',
        onload: (r) => {
          let data = r.response;
          if (data == null && r.responseText) { try { data = JSON.parse(r.responseText); } catch (e) { data = null; } }
          if (r.status >= 200 && r.status < 300) resolve(data);
          else { const err = new Error((data && data.error) || (url + ' -> ' + r.status)); err.status = r.status; reject(err); }
        },
        onerror: () => reject(new Error('network error: ' + url)),
      });
    });
  }
  const getJSON = (url) => request('GET', url);

  function rgba(c) {
    if (c == null) return null;
    const u = c >>> 0;
    return `rgba(${(u >>> 24) & 255},${(u >>> 16) & 255},${(u >>> 8) & 255},${((u & 255) / 255).toFixed(3)})`;
  }

  function paintToCss(p) {
    const stops = (p.stops || []).map((s) => `${rgba(s.color)} ${(s.at * 100).toFixed(2)}%`).join(', ');
    const rep = p.repeat ? 'repeating-' : '';
    let bg = '';
    if (p.function === 'LINEAR_GRADIENT' && stops) bg = `${rep}linear-gradient(${p.angle || 0}deg, ${stops})`;
    else if (p.function === 'RADIAL_GRADIENT' && stops) bg = `${rep}radial-gradient(${(p.shape || 'circle').toLowerCase()}, ${stops})`;
    else if (p.function === 'URL' && p.image_url) bg = `url("${p.image_url}")`;
    const filter = (p.shadows || []).map((s) => `drop-shadow(${s.x_offset}px ${s.y_offset}px ${s.radius}px ${rgba(s.color)})`).join(' ');
    return { bg, filter };
  }

  function emoteInfo(e, from) {
    const host = e.data && e.data.host;
    if (!host) return null;
    const base = 'https:' + host.url;
    const f = (host.files || []).find((x) => x && x.width && x.height);
    return {
      ratio: f ? Math.round((f.width / f.height) * 1000) / 1000 : 0,
      url: base + '/' + CONFIG.size + '.webp',
      still: base + '/' + CONFIG.size + '_static.webp',
      big: base + '/4x.webp',
      animated: !!(e.data && e.data.animated),
      zw: !!((e.flags & 1) || (e.data && e.data.flags & 256)),
      from: from || '',
    };
  }

  function addSet(set, target, from) {
    for (const e of (set && set.emotes) || []) {
      const info = emoteInfo(e, from || (set && set.name) || '');
      if (info) target.set(e.name, info);
    }
  }

  const pickerSets = [];

  function addPickerSet(title, set, order) {
    const list = [];
    for (const e of (set && set.emotes) || []) {
      const info = emoteInfo(e, title);
      if (info) list.push(Object.assign({ name: e.name }, info));
    }
    if (list.length) pickerSets.push({ title, order, emotes: list });
  }

  // Saved copy of the shared emotes, so chat emotes work the moment you join. Refreshed
  // from 7TV every load and saved again between matches.
  let emotesFromCache = false;
  (function useSavedEmotes() {
    const saved = GM_getValue('emoteCache', null);
    if (!saved || !Array.isArray(saved.global) || Date.now() - (saved.at || 0) > 14 * 24 * 3600 * 1000) return;
    for (const [name, info] of saved.global) globalEmotes.set(name, info);
    for (const g of saved.picker || []) pickerSets.push(g);
    emotesFromCache = true;
  })();
  let lastEmoteSig = '';
  function saveEmotes() {
    const global = [...globalEmotes];
    const sig = global.length + ':' + global.map((x) => x[0]).join(',').length + ':' + pickerSets.length;
    if (sig === lastEmoteSig) return;
    lastEmoteSig = sig;
    GM_setValue('emoteCache', { at: Date.now(), global, picker: pickerSets });
  }

  async function loadEmotes() {
    const jobs = [];
    if (emotesFromCache) pickerSets.length = 0; // rebuilt from 7TV below
    if (CONFIG.includeGlobal) jobs.push(getJSON(API + '/emote-sets/global').then((s) => { addSet(s, globalEmotes, '7TV Global'); addPickerSet('7TV Global', s, 9); net.tv = 'ok'; }).catch((e) => { net.tv = 'fail'; throw e; }));
    for (const id of CONFIG.emoteSetIds) jobs.push(getJSON(API + '/emote-sets/' + id).then((s) => { addSet(s, globalEmotes); addPickerSet(s.name || 'Emote set', s, 5); }));
    for (const id of CONFIG.twitchUserIds) jobs.push(getJSON(API + '/users/twitch/' + id).then((u) => { addSet(u.emote_set, globalEmotes); addPickerSet((u.emote_set && u.emote_set.name) || 'Channel', u.emote_set, 5); }));
    (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected').forEach((r) => console.warn('[7TV]', r.reason));
    console.log('[7TV] loaded', globalEmotes.size, 'shared emotes');
  }

  function cleanName(t) {
    return (t || '').trim().replace(/:$/, '').trim().toLowerCase();
  }

  const changedNames = new Set();
  const styledEls = new Map();

  function invalidate(k) {
    userPromises.delete(k);
    userData.delete(k);
    changedNames.add(k);
  }

  // Apply the shared list (from the server, or the copy saved from last time).
  function applyRegistryData(r, fromCache) {
    const fresh = new Map();
    for (const [name, id] of Object.entries((r && r.links) || {})) fresh.set(name.toLowerCase(), { name, id });
    registryCount = fresh.size;
    const newSets = new Map(Object.entries((r && r.sets) || {}).map(([n, ids]) => [n.toLowerCase(), ids]));
    for (const k of new Set([...setsByName.keys(), ...newSets.keys()])) {
      if (JSON.stringify(setsByName.get(k) || []) !== JSON.stringify(newSets.get(k) || [])) invalidate(k);
    }
    setsByName.clear();
    for (const [k, v] of newSets) setsByName.set(k, v);
    const newOv = new Map(Object.entries((r && r.overrides) || {}).map(([n, o]) => [n.toLowerCase(), o]));
    for (const k of new Set([...overrides.keys(), ...newOv.keys()])) {
      if (JSON.stringify(overrides.get(k) || null) !== JSON.stringify(newOv.get(k) || null)) invalidate(k);
    }
    overrides.clear();
    for (const [k, v] of newOv) overrides.set(k, v);
    const newCh = new Map(Object.entries((r && r.choices) || {}).map(([n, o]) => [n.toLowerCase(), o]));
    for (const k of new Set([...choices.keys(), ...newCh.keys()])) {
      if (JSON.stringify(choices.get(k) || null) !== JSON.stringify(newCh.get(k) || null)) invalidate(k);
    }
    choices.clear();
    for (const [k, v] of newCh) choices.set(k, v);
    if (r && Array.isArray(r.reserved)) {
      const nr = new Set(r.reserved.map((x) => String(x).toLowerCase()));
      for (const k of new Set([...reserved, ...nr])) if (reserved.has(k) !== nr.has(k)) invalidate(k);
      reserved.clear();
      for (const k of nr) reserved.add(k);
    }
    if (r && r.clans && typeof r.clans === 'object') {
      clans.clear();
      for (const [tag, c] of Object.entries(r.clans)) clans.set(tag.toLowerCase(), { tag, paint: (c && c.paint) || null, owners: (c && c.owners) || [] });
      loadClanPaints();
    }
    if (!fromCache && r && r.version) noteLatestVersion(r.version);
    globalSetIds = Array.isArray(r && r.global) ? r.global : [];
    if (!fromCache) {
      for (const id of globalSetIds) {
        if (loadedGlobalSets.has(id)) continue;
        loadedGlobalSets.add(id);
        getJSON(API + '/emote-sets/' + id).then((set) => { addSet(set, globalEmotes, (set.name || 'Emote set') + ' (everyone)'); addPickerSet((set.name || 'Emote set') + ' · everyone', set, 2); }).catch((e) => console.warn('[7TV]', e));
      }
    }
    for (const [name, id] of Object.entries(CONFIG.nameMap)) fresh.set(name.toLowerCase(), { name, id });
    for (const k of [...links.keys()]) if (!fresh.has(k)) { links.delete(k); invalidate(k); }
    for (const [k, v] of fresh) {
      const old = links.get(k);
      if (old && old.id !== v.id) invalidate(k);
      links.set(k, v);
    }
  }

  let lastRegistrySig = '';
  async function loadRegistry() {
    if (CONFIG.registryUrl) {
      try {
        const r = await request('GET', CONFIG.registryUrl + '/links?t=' + Date.now(), null, { 'Cache-Control': 'no-cache', Pragma: 'no-cache' });
        applyRegistryData(r, false);
        net.list = 'ok';
        noteFreePaints(r.free || []);
        noteNewCosmetics(r);
        const keep = { links: r.links || {}, sets: r.sets || {}, overrides: r.overrides || {}, choices: r.choices || {}, global: r.global || [], reserved: r.reserved || null, clans: r.clans || {} };
        const sig = JSON.stringify(keep);
        if (sig !== lastRegistrySig) { lastRegistrySig = sig; GM_setValue('registryCache', { at: Date.now(), r: keep }); }
      } catch (e) {
        console.warn('[7TV] shared list unavailable', e);
        net.list = 'fail';
        for (const [name, id] of Object.entries(CONFIG.nameMap)) links.set(name.toLowerCase(), { name, id });
      }
    } else {
      for (const [name, id] of Object.entries(CONFIG.nameMap)) links.set(name.toLowerCase(), { name, id });
    }
    console.log('[7TV] linked players:', links.size);
  }

  // Saved copy of each player's paint and badge, so names are styled the moment they
  // appear instead of after 7TV answers. Refreshed in the background every load.
  let cosCache = GM_getValue('cosCache', {}) || {};
  let cosSaveTimer = null;
  function rememberCos(lower, cos) {
    const keep = { paint: cos.paint, color: cos.color, badge: cos.badge, paintName: cos.paintName || null, badgeName: cos.badgeName || null, username: cos.username || null };
    if (JSON.stringify(cosCache[lower]) === JSON.stringify(keep)) return;
    cosCache[lower] = keep;
    const keys = Object.keys(cosCache);
    if (keys.length > 400) keys.slice(0, keys.length - 400).forEach((k) => delete cosCache[k]);
    clearTimeout(cosSaveTimer);
    cosSaveTimer = setTimeout(() => GM_setValue('cosCache', cosCache), 1500);
  }
  function forgetCos(lower) {
    if (!(lower in cosCache)) return;
    delete cosCache[lower];
    clearTimeout(cosSaveTimer);
    cosSaveTimer = setTimeout(() => GM_setValue('cosCache', cosCache), 1500);
  }

  (function useSavedRegistry() {
    const saved = GM_getValue('registryCache', null);
    if (saved && saved.r && Date.now() - (saved.at || 0) < 14 * 24 * 3600 * 1000) applyRegistryData(saved.r, true);
    changedNames.clear();
  })();

  function ensureUser(lower) {
    const link = links.get(lower);
    const ov = overrides.get(lower) || null;
    if (!link && !ov && !choices.has(lower)) return Promise.resolve(null);
    if (userPromises.has(lower)) return userPromises.get(lower);
    const p = (async () => {
      const u = link ? await getJSON(API + '/users/' + link.id) : { style: {}, emote_sets: [] };
      const st = Object.assign({}, u.style || {});
      const ch = choices.get(lower) || null;
      let paintSrc = '7tv';
      let badgeSrc = '7tv';
      const pick = (src, field, key, label) => {
        if (!src || !src[key]) return false;
        st[field] = src[key] === 'none' ? null : src[key];
        if (key === 'paint' && src[key] === 'none') st.color = null;
        return label;
      };
      paintSrc = pick(ov, 'paint_id', 'paint', 'admin') || pick(ch, 'paint_id', 'paint', 'you') || paintSrc;
      badgeSrc = pick(ov, 'badge_id', 'badge', 'admin') || pick(ch, 'badge_id', 'badge', 'you') || badgeSrc;
      const personal = new Map();
      const sets = (u.emote_sets || []).filter((s) => (s.flags & FLAG_PERSONAL) === FLAG_PERSONAL);
      const ownSets = [];
      for (const s of sets) {
        try { const full = await getJSON(API + '/emote-sets/' + s.id); addSet(full, personal, 'Personal emote of ' + (u.display_name || u.username || lower)); ownSets.push({ title: 'Personal: ' + (full.name || 'emotes'), set: full }); } catch (e) { console.warn('[7TV]', e); }
      }
      for (const sid of setsByName.get(lower) || []) {
        try { const full = await getJSON(API + '/emote-sets/' + sid); addSet(full, personal, (full.name || 'Emote set') + ' (' + (u.display_name || u.username || lower) + ')'); ownSets.push({ title: full.name || 'My set', set: full }); } catch (e) { console.warn('[7TV]', e); }
      }
      let paint = null;
      let badge = null;
      let lookupFailed = false;
      const wanted = [st.paint_id, st.badge_id].filter(Boolean);
      if (wanted.length) {
        try {
          const q = 'query GetCosmetics($list:[ObjectID!]){cosmetics(list:$list){' +
            'paints{id name function color angle shape image_url repeat stops{at color} shadows{x_offset y_offset radius color}}' +
            'badges{id name tooltip host{url}}}}';
          const res = await request('POST', API + '/gql', { query: q, variables: { list: wanted } });
          const c = res && res.data && res.data.cosmetics;
          paint = ((c && c.paints) || []).find((x) => x.id === st.paint_id) || null;
          badge = ((c && c.badges) || []).find((x) => x.id === st.badge_id) || null;
        } catch (e) {
          console.warn('[7TV] cosmetics lookup failed', e);
          lookupFailed = true;
        }
      }
      const data = {
        username: u.display_name || u.username,
        personal,
        ownSets,
        cos: {
          paint: paint ? paintToCss(paint) : null,
          paintName: paint ? paint.name : (st.paint_id ? '(lookup failed)' : null),
          color: st.color ? rgba(st.color) : null,
          badge: badge ? { base: 'https:' + badge.host.url, tooltip: badge.tooltip || badge.name } : null,
          badgeName: badge ? badge.name : (st.badge_id ? '(lookup failed)' : null),
          username: u.display_name || u.username || null,
          paintSrc,
          badgeSrc,
          lookupFailed,
        },
      };
      userData.set(lower, data);
      if (!lookupFailed) rememberCos(lower, data.cos);
      return data;
    })().catch((e) => { console.warn('[7TV] user load failed for', lower, e); return null; });
    userPromises.set(lower, p);
    return p;
  }

  function shadowsToFilter(textShadow) {
    if (!textShadow || textShadow === 'none') return '';
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const ch of textShadow) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts.map((sh) => {
      const color = (sh.match(/(rgba?\([^)]*\)|hsla?\([^)]*\)|#[0-9a-f]{3,8}\b|\b[a-z]+\b(?![-\w]*\())/i) || [''])[0];
      const lens = sh.replace(color, '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
      while (lens.length < 3) lens.push('0px');
      return 'drop-shadow(' + lens.join(' ') + (color ? ' ' + color : '') + ')';
    }).join(' ');
  }

  function clearStyle(el) {
    ['backgroundImage', 'backgroundSize', 'webkitBackgroundClip', 'backgroundClip', 'webkitTextFillColor', 'color', 'filter', 'textShadow'].forEach((k) => { el.style[k] = ''; });
    if (el._sevenBadge) { el._sevenBadge.remove(); el._sevenBadge = null; }
  }

  function restyleChanged() {
    const names = [...changedNames];
    changedNames.clear();
    for (const lower of names) {
      const els = styledEls.get(lower);
      if (!els) continue;
      for (const el of [...els]) {
        if (!el.isConnected) { els.delete(el); continue; }
        ensureUser(lower).then((u) => {
          if (!stillShows(el, lower)) return;
          if (u && u.cos.lookupFailed && cosCache[lower]) return;
          clearStyle(el);
          if (u) applyStyle(el, u.cos);
        });
      }
    }
  }

  function applyStyle(el, cos) {
    clearStyle(el);
    if (!PREFS.showPaints) return;
    if (cos.paint && cos.paint.bg) {
      el.style.backgroundImage = cos.paint.bg;
      el.style.backgroundSize = '100% 100%';
      el.style.webkitBackgroundClip = 'text';
      el.style.backgroundClip = 'text';
      el.style.webkitTextFillColor = 'transparent';
      el.style.color = 'transparent';
      const gameShadow = shadowsToFilter(getComputedStyle(el).textShadow);
      el.style.textShadow = 'none';
      const filters = [gameShadow, cos.paint.filter].filter(Boolean).join(' ');
      if (filters) el.style.filter = filters;
    } else if (cos.color) {
      el.style.color = cos.color;
    }
    if (cos.badge && el.parentNode) {
      const img = document.createElement('img');
      const sizes = ['4x', '3x', '2x', '1x'];
      let si = 0;
      img.src = cos.badge.base + '/' + sizes[si] + '.webp';
      img.onerror = () => { if (++si < sizes.length) img.src = cos.badge.base + '/' + sizes[si] + '.webp'; };
      img.alt = img.title = cos.badge.tooltip;
      img.setAttribute(NAME_DONE, '1');
      img.style.cssText = 'height:max(1.1em, ' + CONFIG.badgeHeight + 'px);vertical-align:middle;margin:calc((1em - max(1.1em, ' + CONFIG.badgeHeight + 'px)) / 2) 0.2em calc((1em - max(1.1em, ' + CONFIG.badgeHeight + 'px)) / 2) 0;display:inline-block;image-rendering:auto;';
      el.parentNode.insertBefore(img, el);
      el._sevenBadge = img;
    }
  }

  // ---- Clan paints: the "[TAG]" after a name in a scoreboard row gets the clan's paint.
  // Only scoreboard rows, so a tag someone types in chat is never painted.
  const CLAN_SPOTS = '.scoreboardProfile';
  const CLAN_ATTR = 'data-tv7-clan';
  const clanCss = new Map(Object.entries(GM_getValue('clanCss', {}) || {})); // paint id -> { bg, filter }
  const clanStyled = new Set();
  const clanApplied = new WeakMap(); // element -> the paint it shows
  const CLAN_RE = /\[([^\]\s]{1,12})\]/g;
  const clanPaintFor = (tag) => { const c = clans.get(String(tag).toLowerCase()); return c && c.paint ? clanCss.get(c.paint) || null : null; };
  const anyClanPaint = () => { for (const c of clans.values()) if (c.paint && clanCss.has(c.paint)) return true; return false; };
  async function loadClanPaints() {
    // The saved copy of the list is applied while 7Protox is still starting up; wait until
    // everything is set up before doing anything.
    await Promise.resolve();
    const ids = [...new Set([...clans.values()].map((c) => c.paint).filter((id) => id && !clanCss.has(id)))];
    if (ids.length) {
      try {
        const q = 'query GetCosmetics($list:[ObjectID!]){cosmetics(list:$list){paints{id name function color angle shape image_url repeat stops{at color} shadows{x_offset y_offset radius color}}}}';
        const res = await request('POST', API + '/gql', { query: q, variables: { list: ids } });
        for (const p of (res && res.data && res.data.cosmetics && res.data.cosmetics.paints) || []) clanCss.set(p.id, paintToCss(p));
        const keep = {};
        for (const c of clans.values()) if (c.paint && clanCss.has(c.paint)) keep[c.paint] = clanCss.get(c.paint);
        GM_setValue('clanCss', keep);
      } catch (e) { console.warn('[7TV] clan paints', e); }
    }
    whenCalm(() => { sweepClans(); applyClans(document.body); });
  }
  function paintClanEl(el, css, tag) {
    el.style.backgroundImage = css.bg;
    el.style.backgroundSize = '100% 100%';
    el.style.webkitBackgroundClip = 'text';
    el.style.backgroundClip = 'text';
    el.style.webkitTextFillColor = 'transparent';
    el.style.color = 'transparent';
    el.style.filter = css.filter || '';
    el.setAttribute(CLAN_ATTR, tag);
    clanStyled.add(el);
    clanApplied.set(el, css);
  }
  function clearClanEl(el) {
    if (el.tagName === 'SPAN' && el.hasAttribute(NAME_DONE) && el.parentNode) { el.replaceWith(document.createTextNode(el.textContent)); }
    else { for (const k of ['backgroundImage', 'backgroundSize', 'webkitBackgroundClip', 'backgroundClip', 'webkitTextFillColor', 'color', 'filter']) el.style[k] = ''; el.removeAttribute(CLAN_ATTR); }
    clanStyled.delete(el);
  }
  // Take clan paint off tags that changed (reused scoreboard rows) or whose clan lost its paint.
  function sweepClans() {
    for (const el of [...clanStyled]) {
      if (!el.isConnected) { clanStyled.delete(el); continue; }
      const tag = el.getAttribute(CLAN_ATTR) || '';
      const css = clanPaintFor(tag);
      if (el.textContent.trim() !== '[' + tag + ']' || !PREFS.showPaints || !css) clearClanEl(el);
      else if (clanApplied.get(el) !== css) paintClanEl(el, css, tag);
    }
  }
  function applyClans(root) {
    if (!root || !PREFS.showPaints || !anyClanPaint()) return;
    const scope = root.nodeType === 3 ? root.parentElement : root;
    if (!scope) return;
    const spots = scope.querySelectorAll ? [...scope.querySelectorAll(CLAN_SPOTS)] : [];
    const up = scope.closest && scope.closest(CLAN_SPOTS);
    if (up) spots.push(up);
    for (const spot of spots) paintClansIn(spot);
  }
  function paintClansIn(spot) {
    const w = document.createTreeWalker(spot, NodeFilter.SHOW_TEXT, {
      acceptNode(t) {
        const v = t.nodeValue;
        if (!v || v.indexOf('[') < 0 || v.indexOf(']') < 0) return NodeFilter.FILTER_REJECT;
        const p = t.parentElement;
        if (!p || p.closest('[data-tv7ui],[' + CLAN_ATTR + '],input,textarea,script,style') || (p !== spot && p.closest('[' + NAME_DONE + ']'))) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const hits = [];
    for (let t = w.nextNode(); t; t = w.nextNode()) hits.push(t);
    for (const t of hits) {
      const v = t.nodeValue;
      const p = t.parentElement;
      CLAN_RE.lastIndex = 0;
      const found = [];
      let m;
      while ((m = CLAN_RE.exec(v))) { const css = clanPaintFor(m[1]); if (css) found.push({ at: m.index, text: m[0], tag: clans.get(m[1].toLowerCase()).tag, css }); }
      if (!found.length) continue;
      // The tag is its own element: paint that element.
      if (found.length === 1 && p.childNodes.length === 1 && v.trim() === found[0].text) { paintClanEl(p, found[0].css, found[0].tag); continue; }
      // The tag is part of longer text: put just "[TAG]" in a painted span.
      const frag = document.createDocumentFragment();
      let last = 0;
      for (const f of found) {
        if (f.at > last) frag.appendChild(document.createTextNode(v.slice(last, f.at)));
        const sp = document.createElement('span');
        sp.setAttribute(NAME_DONE, '1');
        sp.textContent = f.text;
        paintClanEl(sp, f.css, f.tag);
        frag.appendChild(sp);
        last = f.at + f.text.length;
      }
      if (last < v.length) frag.appendChild(document.createTextNode(v.slice(last)));
      t.replaceWith(frag);
    }
  }

  // The game reuses some elements (profile cards, scoreboard rows) and just swaps the
  // name inside. When an element we styled no longer shows the name we styled it for,
  // take our paint and badge off and let it be styled again for whoever it shows now.
  function sweepStale() {
    const released = [];
    for (const [lower, els] of styledEls) {
      for (const el of [...els]) {
        if (!el.isConnected) { els.delete(el); continue; }
        if (cleanName(el.textContent) === lower) continue;
        clearStyle(el);
        el.removeAttribute(NAME_DONE);
        el._sevenName = null;
        els.delete(el);
        released.push(el);
      }
      if (!els.size) styledEls.delete(lower);
    }
    return released;
  }
  // Take our styling off every name (used when paints are turned off or a player is hidden).
  function releaseAll(test) {
    for (const [lower, els] of styledEls) {
      if (test && !test(lower)) continue;
      for (const el of els) { clearStyle(el); el.removeAttribute(NAME_DONE); el._sevenName = null; }
      styledEls.delete(lower);
    }
  }
  function restyleAll() {
    releaseAll();
    applyNamesEverywhere();
  }
  const stillShows = (el, lower) => el.isConnected && el._sevenName === lower && cleanName(el.textContent) === lower;

  // Paint one element that shows a player's name.
  function paintNameEl(el, lower) {
    el.setAttribute(NAME_DONE, '1');
    el._sevenName = lower;
    if (!styledEls.has(lower)) styledEls.set(lower, new Set());
    styledEls.get(lower).add(el);
    // Already looked up this session: use that straight away, nothing to wait for.
    const known = userData.get(lower);
    if (known && known.cos && !known.cos.lookupFailed) { applyStyle(el, known.cos); return; }
    const saved = cosCache[lower];
    if (saved) applyStyle(el, saved);
    ensureUser(lower).then((u) => {
      if (!stillShows(el, lower)) return;
      if (u && u.cos.lookupFailed && saved) return;
      if (u) {
        const now = { paint: u.cos.paint, color: u.cos.color, badge: u.cos.badge };
        if (!saved || JSON.stringify(now) !== JSON.stringify(saved)) applyStyle(el, u.cos);
      } else if (saved && !hasRecord(lower)) {
        clearStyle(el);
        forgetCos(lower);
      }
    });
  }

  // Players named like a class or weapon, in the spots that only ever hold a name.
  function applyReservedSpots(root) {
    if (!reserved.size) return;
    const scope = root && root.nodeType === 1 ? root : document;
    const els = [...scope.querySelectorAll(NAME_SPOTS)];
    if (scope.nodeType === 1 && scope.matches(NAME_SPOTS)) els.push(scope);
    for (const el of els) {
      if (el.hasAttribute(NAME_DONE) || el.childElementCount) continue;
      const k = cleanName(el.textContent || '');
      if (k && reserved.has(k) && hasRecord(k) && !isHidden(k)) paintNameEl(el, k);
    }
  }

  function applyNamesEverywhere(root) {
    if (!root) sweepStale();
    applyReservedSpots(root && root.nodeType === 3 ? root.parentElement : root);
    if (!links.size && !overrides.size && !choices.size) return;
    if (root && root.nodeType === 3) root = root.parentElement;
    if (root && (!root.isConnected || (root.closest && root.closest('[' + NAME_DONE + '],[' + TILE_ATTR + ']')))) return;
    const walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName.toUpperCase()) || p.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (p.closest('[' + NAME_DONE + '],[' + TILE_ATTR + ']')) return NodeFilter.FILTER_REJECT;
        const k = cleanName(n.nodeValue);
        return isKnown(k) && !isHidden(k) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const hits = [];
    while (walker.nextNode()) hits.push(walker.currentNode);
    for (const n of hits) {
      const lower = cleanName(n.nodeValue);
      const p = n.parentElement;
      let el = p;
      if (p.childNodes.length !== 1) {
        el = document.createElement('span');
        el.textContent = n.nodeValue;
        n.replaceWith(el);
      }
      paintNameEl(el, lower);
    }
  }

  const senderCache = new WeakMap();

  function findSender(node) {
    let el = node.parentElement;
    for (let d = 0; el && d < 5; d++, el = el.parentElement) {
      if (senderCache.has(el)) return senderCache.get(el);
      let cands = [];
      if (CONFIG.usernameSelector) {
        try {
          cands = [...el.querySelectorAll(CONFIG.usernameSelector)];
          if (el.matches(CONFIG.usernameSelector)) cands.push(el);
        } catch (e) { cands = []; }
      } else {
        cands = [...el.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && /^[^\s:]{1,32}:$/.test((e.textContent || '').trim()));
      }
      if (cands.length > 1) return null;
      if (cands.length === 1) {
        const res = { lower: cleanName(cands[0].textContent), el };
        senderCache.set(el, res);
        return res;
      }
    }
    return null;
  }

  // One stylesheet sizes every chat emote, so the size setting applies straight away.
  // Emotes take their real space (no overlap on wrapped lines); keepChatAtBottom() below
  // scrolls the chat back down so the taller line doesn't push the bottom out of view.
  function applyEmoteCss() {
    let st = document.getElementById('tv7-emote-css');
    if (!st) {
      st = document.createElement('style');
      st.id = 'tv7-emote-css';
      (document.head || document.documentElement).appendChild(st);
    }
    const h = PREFS.emoteHeight + 'px';
    st.textContent = 'img[data-7tv-emote]{height:' + h + ' !important;width:auto !important;max-height:none !important;vertical-align:middle !important;display:inline-block !important;margin:0 1px !important;position:relative;}' +
      '.tv7-stack{display:inline-grid !important;vertical-align:middle;margin:0 1px}' +
      '.tv7-stack>img[data-7tv-emote]{grid-area:1/1;justify-self:center;align-self:center;margin:0 !important}' +
      '.tv7-big img[data-7tv-emote]{height:' + Math.min(64, Math.round(PREFS.emoteHeight * 1.8)) + 'px !important}' +
      '.tv7-nick{cursor:pointer}' +
      '.tv7-mention{background:linear-gradient(90deg,rgba(41,182,246,.24),rgba(41,182,246,.05)) !important;box-shadow:inset 3px 0 0 #29b6f6 !important;border-radius:3px}';
  }
  applyEmoteCss();

  // ---- Look: 7Protox windows match the Protox menus, in the colors from your Protox settings.
  // Read-only: looks at Protox's own CSS variables, saved settings and fonts; changes nothing of theirs.
  // Protox keeps its UI colors as live CSS variables ("r, g, b") on the page, set from your Protox settings.
  // 7Protox points its own colors at them, so they follow your settings straight away. Fallbacks are Protox's defaults.
  const PX = (name, fb) => 'rgb(var(' + name + ', ' + fb + '))';
  const PXA = (name, fb, a) => 'rgba(var(' + name + ', ' + fb + '), ' + a + ')';
  function protoxVar(name, fb) {
    try {
      const v = (getComputedStyle(document.body || document.documentElement).getPropertyValue(name) || '').trim();
      const m = v.match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (m) return [+m[1], +m[2], +m[3]];
    } catch (e) {}
    return fb;
  }
  let protoxFontCache = '';
  const inkFor = ([r, g, b]) => ((0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#000000' : '#ffffff');
  function protoxFont() {
    if (protoxFontCache) return protoxFontCache;
    const generic = /^(serif|sans-serif|system-ui|-apple-system|times new roman|times|arial|helvetica)$/i;
    const pick = (el) => {
      if (!el || el.closest('[data-tv7ui]')) return '';
      const f = getComputedStyle(el).fontFamily || '';
      const first = f.split(',')[0].replace(/["']/g, '').trim();
      return first && !generic.test(first) ? f : '';
    };
    let f = '';
    try {
      for (const el of document.querySelectorAll('button, h1, h2, [class*="menu" i], [class*="button" i]')) { f = pick(el); if (f) break; }
      if (!f) f = pick(document.body);
    } catch (e) {}
    if (f) protoxFontCache = f + ', system-ui, sans-serif';
    return protoxFontCache || 'Prompt, system-ui, sans-serif';
  }
  function applyTheme() {
    const text = protoxVar('--text-color', [255, 255, 255]);
    const textHex = '#' + text.map((n) => n.toString(16).padStart(2, '0')).join('');
    const chevron = 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M3 6l5 5 5-5" fill="none" stroke="' + textHex + '" stroke-width="2"/></svg>') + '")';
    const vars = {
      '--tv7-primary': PX('--bg-darker-color', '32,41,54'),
      '--tv7-on': PX('--highlight-color', '255,195,0'),
      '--tv7-on-ink': inkFor(protoxVar('--highlight-color', [255, 195, 0])),
      '--tv7-field': PX('--bg-lighter-color', '77,92,124'),
      '--tv7-field-ink': PX('--text-color', '255,255,255'),
      '--tv7-row': PX('--background-color', '44,52,69'),
      '--tv7-btn': PX('--background-color', '44,52,69'),
      '--tv7-hover': PXA('--bg-darker-color', '32,41,54', '.7'),
      '--tv7-sel': PX('--bg-darker-color', '32,41,54'),
      '--tv7-panel': PXA('--darker-color', '11,12,16', '.82'),
      '--tv7-line': 'rgba(255,255,255,.1)',
      '--tv7-text': PX('--text-color', '255,255,255'),
      '--tv7-dim': PXA('--text-color', '255,255,255', '.62'),
      '--tv7-backdrop': 'rgba(0,0,0,.5)',
      '--tv7-r': 'var(--corner-rounding, 0px)',
      '--tv7-blur': 'var(--backdrop-blur-amount, 5px)',
      '--tv7-font': protoxFont(),
    };
    const sig = JSON.stringify(vars);
    const U = '[data-tv7ui]';
    let st = document.getElementById('tv7-theme');
    if (st && st.dataset.sig === sig) return;
    if (!st) { st = document.createElement('style'); st.id = 'tv7-theme'; (document.head || document.documentElement).appendChild(st); }
    st.dataset.sig = sig;
    st.textContent = ':root,body,' + U + '{' + Object.entries(vars).map(([k, v]) => k + ':' + v).join(';') + '}' +
      U + '{font-family:var(--tv7-font) !important}' +
      U + ' .tv7-title{font-weight:800;text-transform:uppercase;letter-spacing:.01em}' +
      U + ' .tv7-up{text-transform:uppercase;font-weight:600;letter-spacing:.01em}' +
      U + ' button{font-family:inherit;font-weight:700;text-transform:uppercase;letter-spacing:.02em;background:var(--tv7-btn) !important;color:var(--tv7-text) !important;border:0 !important;border-bottom:3px solid var(--tv7-primary) !important;border-radius:var(--tv7-r) !important;cursor:pointer}' +
      U + ' button:hover{background:var(--tv7-hover) !important}' +
      U + ' button.tv7-primary{background:#fff !important;color:#000 !important}' +
      U + ' button.tv7-primary:hover{background:#e6e6e6 !important}' +
      U + ' input[type=checkbox]{-webkit-appearance:none;appearance:none;width:44px !important;height:24px !important;margin:0;flex:0 0 auto;border-radius:999px;background:var(--tv7-primary);position:relative;cursor:pointer;transition:background .15s}' +
      U + ' input[type=checkbox]::before{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s}' +
      U + ' input[type=checkbox]:checked{background:var(--tv7-on)}' +
      U + ' input[type=checkbox]:checked::before{transform:translateX(20px)}' +
      U + ' input[type=range]{-webkit-appearance:none;appearance:none;height:8px;border-radius:999px;outline:none;background:linear-gradient(90deg,var(--tv7-on) var(--p,50%),var(--tv7-field) var(--p,50%))}' +
      U + ' input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:8px;height:22px;border-radius:3px;background:#fff;cursor:pointer}' +
      U + ' input[type=range]::-moz-range-thumb{width:8px;height:22px;border:0;border-radius:3px;background:#fff}' +
      U + ' select{-webkit-appearance:none;appearance:none;background:var(--tv7-field) ' + chevron + ' no-repeat right 8px center/14px !important;color:var(--tv7-field-ink) !important;border:0 !important;border-radius:var(--tv7-r) !important;padding:6px 30px 6px 10px !important;font-family:inherit;font-weight:600;cursor:pointer}' +
      U + ' select option{background:#000;color:#fff}' +
      U + ' input:not([type]),' + U + ' input[type=text],' + U + ' input[type=search],' + U + ' input[type=password],' + U + ' textarea{background:var(--tv7-field) !important;color:var(--tv7-field-ink) !important;border:0 !important;border-bottom:2px solid transparent !important;border-radius:var(--tv7-r) !important;outline:none;font-family:inherit}' +
      U + ' input:focus,' + U + ' textarea:focus{border-bottom-color:var(--tv7-on) !important}' +
      U + ' ::placeholder{color:var(--tv7-field-ink);opacity:.7}' +
      U + ' *{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.25) transparent}' +
      U + ' a{color:var(--tv7-text)}';
  }
  applyTheme();

  function makeImg(name, info) {
    const img = document.createElement('img');
    img.src = PREFS.stillEmotes && info.animated ? info.still : info.url;
    img.alt = name;
    img.setAttribute('data-7tv-emote', '1');
    img.dataset.anim = info.url;
    img.dataset.still = info.still;
    img.dataset.big = info.big;
    img.dataset.from = info.from || '';
    if (info.animated) img.dataset.animated = '1';
    // The emote's shape is known before it loads, so the line gets its final width straight
    // away and the browser doesn't have to lay the chat out again when the image arrives.
    if (info.ratio) { img.width = Math.round(info.ratio * 100); img.height = 100; }
    return img;
  }

  function setStillEmotes(on) {
    PREFS.stillEmotes = on;
    GM_setValue('stillEmotes', on);
    document.querySelectorAll('img[data-7tv-emote][data-animated]').forEach((img) => { img.src = on ? img.dataset.still : img.dataset.anim; });
  }

  // Bigger preview when you hover an emote in chat.
  const emoteCard = document.createElement('div');
  emoteCard.setAttribute(NAME_DONE, '1');
  emoteCard.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:none;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 8px 24px rgba(0,0,0,.6);padding:10px 12px 8px;font:12px var(--tv7-font);text-align:center;max-width:220px';
  const cardImg = document.createElement('img');
  cardImg.style.cssText = 'display:block;height:84px;max-width:196px;margin:0 auto 6px;object-fit:contain';
  const cardName = document.createElement('div');
  cardName.style.cssText = 'font-weight:700;font-size:13px;word-break:break-all';
  const cardFrom = document.createElement('div');
  cardFrom.style.cssText = 'color:var(--tv7-dim);margin-top:2px';
  emoteCard.append(cardImg, cardName, cardFrom);
  document.addEventListener('mouseover', (e) => {
    const t = e.target;
    if (!t || t.tagName !== 'IMG' || !t.hasAttribute('data-7tv-emote')) return;
    cardImg.src = PREFS.stillEmotes && t.dataset.animated ? t.dataset.still : (t.dataset.big || t.src);
    cardName.textContent = t.alt;
    cardFrom.textContent = t.dataset.from || '7TV emote';
    if (!emoteCard.isConnected) document.body.appendChild(emoteCard);
    emoteCard.style.display = 'block';
    const r = t.getBoundingClientRect();
    const w = emoteCard.offsetWidth, h = emoteCard.offsetHeight;
    const left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2));
    const top = r.top - h - 8 >= 6 ? r.top - h - 8 : r.bottom + 8;
    emoteCard.style.left = left + 'px';
    emoteCard.style.top = top + 'px';
  }, true);
  document.addEventListener('mouseout', (e) => {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-7tv-emote')) emoteCard.style.display = 'none';
  }, true);
  window.addEventListener('blur', () => { emoteCard.style.display = 'none'; });

  // The game scrolls its chat box to the bottom when a message arrives. Swapping words for
  // taller emotes afterwards makes the message taller, which would push the newest line
  // and the chat input out of view. Note which boxes around the message were at the
  // bottom, and keep them there after the swap and as each emote image loads.
  // Work that needs the page's layout (keeping chat scrolled down) runs just before the
  // browser draws its next frame, where the layout is being worked out anyway, instead of
  // forcing an extra layout in the middle of the game's frame.
  const RAF = typeof requestAnimationFrame === 'function' ? (f) => requestAnimationFrame(f) : (f) => setTimeout(f, 0);
  const paintJobs = [];
  let paintFrame = 0;
  function beforePaint(fn) {
    paintJobs.push(fn);
    if (!paintFrame) paintFrame = RAF(runPaintJobs);
  }
  function runPaintJobs() {
    paintFrame = 0;
    for (let i = 0; i < paintJobs.length && i < 5000; i++) {
      try { paintJobs[i](); } catch (e) { console.warn('[7TV]', e); }
    }
    paintJobs.length = 0;
  }

  // Done in the browser's own frame update (requestAnimationFrame), where the layout is
  // being worked out anyway, so it never forces an extra layout in the middle of a frame.
  // The boxes that scroll around a chat line are found once and remembered.
  // Whether each element scrolls is checked once and remembered, so a new chat line only
  // checks itself and its new parent; the chat box above it is already known.
  const scrollsCache = new WeakMap();
  function scrollBoxesFor(el) {
    const boxes = [];
    for (let e = el, i = 0; e && e !== document.body && e !== document.documentElement && i < 10; e = e.parentElement, i++) {
      let sc = scrollsCache.get(e);
      if (sc === undefined) { sc = getComputedStyle(e).overflowY !== 'visible'; scrollsCache.set(e, sc); }
      if (sc) boxes.push(e);
    }
    return boxes;
  }
  const stickQueue = new Set();
  let stickFrame = 0;
  function runStick() {
    stickFrame = 0;
    const done = new Set();
    for (const el of stickQueue) {
      if (!el.isConnected) continue;
      for (const b of scrollBoxesFor(el)) {
        if (done.has(b) || !b.isConnected) continue;
        done.add(b);
        if (b.scrollHeight > b.clientHeight && b.scrollHeight - b.scrollTop - b.clientHeight <= 160) b.scrollTop = b.scrollHeight;
      }
    }
    stickQueue.clear();
  }
  function keepChatAtBottom(el, imgs) {
    if (!el) return;
    stickQueue.add(el);
    if (!stickFrame) { stickFrame = 1; beforePaint(runStick); }
    for (const img of imgs) {
      if (img.complete || img.hasAttribute('width')) continue;
      img.addEventListener('load', () => { stickQueue.add(img); if (!stickFrame) { stickFrame = 1; beforePaint(runStick); } }, { once: true });
    }
  }

  function replaceTextNode(node, personal) {
    const text = node.nodeValue;
    if (!text || !text.trim()) return;
    const find = (w) => (personal && personal.get(w)) || globalEmotes.get(w);
    const parts = text.split(/(\s+)/);
    if (!parts.some((p) => find(p))) return;
    const frag = document.createDocumentFragment();
    let buf = '';
    for (const p of parts) {
      const info = find(p);
      if (info) {
        const last = frag.lastChild;
        const base = last && last.nodeType === 1 && (last.hasAttribute('data-7tv-emote') || last.classList.contains('tv7-stack')) ? last : null;
        if (info.zw && PREFS.overlays && base && !buf.trim()) {
          // 7TV overlay emote (hats, rain…): draw it on top of the emote before it.
          buf = '';
          let stack = base;
          if (!base.classList.contains('tv7-stack')) {
            stack = document.createElement('span');
            stack.className = 'tv7-stack';
            frag.replaceChild(stack, base);
            stack.appendChild(base);
          }
          const over = makeImg(p, info);
          over.classList.add('tv7-over');
          stack.appendChild(over);
          continue;
        }
        if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; }
        frag.appendChild(makeImg(p, info));
      } else {
        buf += p;
      }
    }
    if (buf) frag.appendChild(document.createTextNode(buf));
    const imgs = [...frag.querySelectorAll('img')];
    const parent = node.parentNode;
    parent.replaceChild(frag, node);
    keepChatAtBottom(parent, imgs);
  }

  function textNodesIn(root) {
    if (root.nodeType === 3) {
      const p = root.parentElement;
      if (!p || SKIP_TAGS.has(p.tagName.toUpperCase()) || p.closest('[' + NAME_DONE + '],[' + TILE_ATTR + '],[contenteditable="true"]')) return [];
      return [root];
    }
    if (root.nodeType !== 1) return [];
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName.toUpperCase()) || p.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (p.closest('[' + NAME_DONE + '],[' + TILE_ATTR + '],[contenteditable="true"]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  }

  // Cheap test: does this text contain any emote name at all? Most page text (the FPS
  // counter, ping, timer, menus) doesn't, so it's skipped before any other work.
  function mayHaveEmote(text) {
    const words = text.split(/\s+/);
    for (const w of words) {
      if (!w) continue;
      if (globalEmotes.has(w)) return true;
      for (const u of userData.values()) if (u && u.personal && u.personal.has(w)) return true;
    }
    return false;
  }

  // Emotes go only into chat: Protox's chat box, or a chat line (one "name:" in it) on clients
  // that lay chat out differently. Everything else stays as it is, so a timer showing "4:24"
  // keeps its 4 even though there's an emote called 4. Each element is checked once.
  const CHAT_SPOTS = '#chatContainer, #chatMessagesElement';
  const chatSpot = new WeakMap();
  function inChat(el) {
    if (!el) return false;
    let ok = chatSpot.get(el);
    if (ok !== undefined) return ok;
    ok = !!el.closest(CHAT_SPOTS);
    if (!ok && CONFIG.chatSelector) { try { ok = !!el.closest(CONFIG.chatSelector); } catch (e) {} }
    for (let e = el, i = 0; !ok && e && e !== document.body && i < 5; e = e.parentElement, i++) if (chatLine(e)) ok = true;
    chatSpot.set(el, ok);
    return ok;
  }

  function scan(root) {
    if (!root) return;
    if (root.nodeType === 3 && !mayHaveEmote(root.nodeValue || '')) return;
    for (const node of textNodesIn(root)) {
      if (!node.parentNode || !node.nodeValue || !node.nodeValue.trim()) continue;
      if (!mayHaveEmote(node.nodeValue) || !inChat(node.parentElement)) continue;
      let personal = null;
      if (links.size) {
        const s = findSender(node);
        if (s && links.has(s.lower) && !isHidden(s.lower)) {
          const u = userData.get(s.lower);
          if (u) personal = u.personal;
          else ensureUser(s.lower).then((loaded) => { if (loaded && loaded.personal.size) scan(s.el); });
        }
      }
      replaceTextNode(node, personal);
    }
  }

  // ---- Chat lines: when they arrived, and whether they mention you ----
  const msgTimes = new WeakMap();
  let lastPing = 0;
  function chatLine(n) {
    // A chat line is small and has exactly one "name:" in it.
    if (n.nodeType !== 1 || n.childElementCount > 24 || (n.textContent || '').length > 700) return null;
    let leaves;
    if (CONFIG.usernameSelector) {
      try { leaves = [...n.querySelectorAll(CONFIG.usernameSelector)]; if (n.matches(CONFIG.usernameSelector)) leaves.push(n); } catch (e) { return null; }
    } else {
      leaves = [...n.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && /^[^\s:]{1,32}:$/.test((e.textContent || '').trim()));
    }
    return leaves.length === 1 ? { el: n, nameEl: leaves[0], sender: cleanName(leaves[0].textContent) } : null;
  }
  const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function handleChatLines(lines) {
    // Lots of lines at once means the game rebuilt its chat (new match): no times, no pings.
    const fresh = lines.length <= 3;
    const mine = myNames();
    const re = mine.length ? new RegExp('(^|[^A-Za-z0-9_])(' + mine.map(escRe).join('|') + ')($|[^A-Za-z0-9_])', 'i') : null;
    for (const line of lines) {
      if (fresh) msgTimes.set(line.el, Date.now());
      const shown = (line.nameEl.textContent || '').trim().replace(/:$/, '');
      // A player named like a class or weapon is painted only here, as the sender of the line.
      const sender = cleanName(line.nameEl.textContent || '');
      if (sender && reserved.has(sender) && hasRecord(sender) && !isHidden(sender) && !line.nameEl.hasAttribute(NAME_DONE) && !line.nameEl.closest('[' + NAME_DONE + ']')) paintNameEl(line.nameEl, sender);
      if (shown && !mine.includes(shown.toLowerCase())) { line.nameEl.classList.add('tv7-nick'); line.nameEl.dataset.tv7nick = shown; }
      if (PREFS.bigEmotes) {
        const n = line.el.querySelectorAll('img[data-7tv-emote]').length;
        if (n && n <= 6) {
          const all = line.el.textContent || '', nm = line.nameEl.textContent || '';
          const i = nm ? all.indexOf(nm) : -1;
          if (i >= 0 && !all.slice(i + nm.length).trim()) line.el.classList.add('tv7-big');
        }
      }
      if (!PREFS.mentions || !re || mine.includes(line.sender)) continue;
      const text = (line.el.textContent || '').replace(line.nameEl.textContent || '', ' ');
      if (!re.test(text)) continue;
      line.el.classList.add('tv7-mention');
      if (fresh && PREFS.mentionPing && Date.now() - lastPing > 3000) { lastPing = Date.now(); playPing(); }
    }
  }
  let pingCtx = null;
  function playPing() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      pingCtx = pingCtx || new AC();
      const t = pingCtx.currentTime;
      [880, 1318.5].forEach((hz, i) => {
        const o = pingCtx.createOscillator();
        const g = pingCtx.createGain();
        o.type = 'sine';
        o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.09 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.25);
        o.connect(g).connect(pingCtx.destination);
        o.start(t + i * 0.09);
        o.stop(t + i * 0.09 + 0.3);
      });
    } catch (e) {}
  }

  function observe(target) {
    scan(target);
    let queued = [];
    const work = () => {
      const muts = queued;
      queued = [];
      const lines = [];
      for (const m of muts) {
        if (m.type === 'characterData') { if (m.target.isConnected) scan(m.target); continue; }
        m.addedNodes.forEach((n) => {
          if (!n.isConnected) return;
          if (n.nodeType === 1 && (n.hasAttribute(NAME_DONE) || n.hasAttribute(TILE_ATTR))) return;
          scan(n);
          const line = chatLine(n);
          if (line) lines.push(line);
        });
      }
      if (lines.length) handleChatLines(lines);
    };
    // Runs right away (mutation callbacks run before the browser draws), so a line never shows
    // without its emotes, even if the game adds it during its own animation frame.
    new MutationObserver((muts) => {
      for (const m of muts) queued.push(m);
      work();
    }).observe(target, { childList: true, subtree: true, characterData: true });
  }

  function waitForChat() {
    if (!CONFIG.chatSelector) return observe(document.body);
    const found = document.querySelector(CONFIG.chatSelector);
    if (found) return observe(found);
    const mo = new MutationObserver(() => {
      const el = document.querySelector(CONFIG.chatSelector);
      if (el) { mo.disconnect(); observe(el); }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  function parseSetId(input) {
    const s = (input || '').trim();
    const m = s.match(/emote-sets\/([0-9A-Za-z]{20,})/);
    if (m) return m[1];
    return /^[0-9A-Za-z]{20,32}$/.test(s) ? s : null;
  }

  const setNameCache = new Map();
  function setName(id) {
    if (!setNameCache.has(id)) setNameCache.set(id, getJSON(API + '/emote-sets/' + id).then((x) => (x && x.name) || id).catch(() => id));
    return setNameCache.get(id);
  }

  function parse7tvId(input) {
    const s = (input || '').trim();
    const m = s.match(/users\/([0-9A-Za-z]{20,})/);
    if (m) return m[1];
    return /^[0-9A-Za-z]{20,}$/.test(s) ? s : null;
  }

  function cssEscape(s) {
    return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, '\\$&');
  }

  function selectorFor(el) {
    const cls = [...el.classList].filter((c) => !/^\d/.test(c));
    if (cls.length) return el.tagName.toLowerCase() + '.' + cls.map(cssEscape).join('.');
    const parent = el.parentElement;
    const pcls = parent ? [...parent.classList].filter((c) => !/^\d/.test(c)) : [];
    if (pcls.length) return parent.tagName.toLowerCase() + '.' + pcls.map(cssEscape).join('.') + ' > ' + el.tagName.toLowerCase();
    return '';
  }

  function getTokens() { return GM_getValue('registryTokens', {}); }
  function setToken(lower, token) { const t = getTokens(); if (token) t[lower] = token; else delete t[lower]; GM_setValue('registryTokens', t); }

  const KEY_PRESETS = [
    { label: 'Ctrl + E', ctrl: true, code: 'KeyE' },
    { label: 'Ctrl + Space', ctrl: true, code: 'Space' },
    { label: 'Ctrl + .', ctrl: true, code: 'Period' },
    { label: 'Ctrl + Shift + E', ctrl: true, shift: true, code: 'KeyE' },
    { label: 'F2', code: 'F2' },
  ];

  function codeLabel(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    const names = { Space: 'Space', Period: '.', Comma: ',', Semicolon: ';', Slash: '/', Backquote: '`', BracketLeft: '[', BracketRight: ']', Quote: "'", Minus: '-', Equal: '=', Backslash: '\\' };
    return names[code] || code;
  }

  function comboLabel(k) {
    if (!k) return 'Off';
    return [k.ctrl && 'Ctrl', k.alt && (navigator.platform.includes('Mac') ? 'Option' : 'Alt'), k.shift && 'Shift', k.meta && (navigator.platform.includes('Mac') ? 'Cmd' : 'Win'), codeLabel(k.code)].filter(Boolean).join(' + ');
  }

  function comboMatches(k, e) {
    return !!k && e.code === k.code && !!k.ctrl === e.ctrlKey && !!k.alt === e.altKey && !!k.shift === e.shiftKey && !!k.meta === e.metaKey;
  }

  function getPickerKey() {
    const k = GM_getValue('pickerKey', 'default');
    return k === 'default' ? KEY_PRESETS[0] : k;
  }

  let pickerApi = null;
  let recordingKey = false;
  const mouseLocked = () => !!document.pointerLockElement;

  function protoxApi() {
    try {
      const pw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      return pw.protox || null;
    } catch (e) { return null; }
  }

  function shieldFromGame(el) {
    el.setAttribute('data-tv7ui', '1');
    ['mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown', 'pointerup', 'contextmenu', 'wheel'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat || !pickerApi || recordingKey) return;
    const k = getPickerKey();
    if (!comboMatches(k, e)) return;
    e.preventDefault();
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !a.closest('[' + NAME_DONE + ']') ? a : null;
    pickerApi.isOpen() ? pickerApi.close() : pickerApi.open(typing);
  }, true);

  function makeKeySelect(onStatus) {
    const keySel = document.createElement('select');
    keySel.style.cssText = 'padding:4px 6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);font:inherit;max-width:150px';
    const fill = () => {
      const cur = getPickerKey();
      keySel.textContent = '';
      const add = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; keySel.appendChild(o); };
      KEY_PRESETS.forEach((k, i) => add('p' + i, k.label));
      const presetIdx = KEY_PRESETS.findIndex((k) => cur && comboLabel(k) === comboLabel(cur));
      if (cur && presetIdx === -1) add('current', comboLabel(cur));
      add('record', 'Record my own…');
      add('off', 'Off');
      keySel.value = !cur ? 'off' : presetIdx >= 0 ? 'p' + presetIdx : 'current';
    };
    fill();
    keySel.addEventListener('change', () => {
      const v = keySel.value;
      if (v === 'off') { GM_setValue('pickerKey', null); onStatus('Keybind off'); return fill(); }
      if (v === 'current') return;
      if (v.startsWith('p')) {
        const i = +v.slice(1);
        const k = KEY_PRESETS[i];
        GM_setValue('pickerKey', i === 0 ? 'default' : { ctrl: !!k.ctrl, alt: !!k.alt, shift: !!k.shift, meta: !!k.meta, code: k.code });
        onStatus('Keybind: ' + k.label);
        return fill();
      }
      onStatus('Press your key combo… (Esc cancels)');
      keySel.disabled = true;
      recordingKey = true;
      keySel.blur();
      const rec = (e) => {
        if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
        e.preventDefault();
        window.removeEventListener('keydown', rec, true);
        keySel.disabled = false;
        recordingKey = false;
        if (e.code === 'Escape') { onStatus('Cancelled'); return fill(); }
        if (!(e.ctrlKey || e.altKey || e.metaKey) && !/^F\d{1,2}$/.test(e.code)) { onStatus('Use Ctrl/Alt/Cmd + a key, or an F-key'); return fill(); }
        const k = { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, code: e.code };
        GM_setValue('pickerKey', k);
        onStatus('Keybind: ' + comboLabel(k));
        fill();
      };
      window.addEventListener('keydown', rec, true);
    });
    return { el: keySel, refresh: fill };
  }

  const MY_VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '0';
  let latestVersion = null;
  const updateListeners = [];

  function isNewer(a, b) {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  }

  function noteLatestVersion(v) {
    if (!v || !isNewer(v, MY_VERSION) || v === latestVersion) return;
    latestVersion = v;
    console.log('[7TV] update available:', MY_VERSION, '->', v);
    updateListeners.forEach((fn) => { try { fn(); } catch (e) {} });
    announceUpdate(v);
  }

  let announced = null;
  function announceUpdate(v) {
    if (announced === v) return;
    let tries = 0;
    const attempt = () => {
      if (announced === v) return;
      const api = protoxApi();
      let ok = false;
      try {
        ok = !!(api && api.chat && api.chat.add('7Protox v' + v + ' is out (you have v' + MY_VERSION + '). Click the red dot on the 7PROTOX tile to update.', { name: '7Protox', tag: 'UPDATE', tagColor: '#ef4444', color: '#fca5a5' }));
      } catch (e) { ok = false; }
      if (ok) { announced = v; return; }
      if (++tries < 60) setTimeout(attempt, 10000);
    };
    attempt();
  }

  async function checkForUpdate() {
    if (!CONFIG.registryUrl) return;
    try {
      const r = await request('GET', CONFIG.registryUrl + '/version?t=' + Date.now(), null, { 'Cache-Control': 'no-cache' });
      if (r && r.version) noteLatestVersion(r.version);
    } catch (e) {}
  }

  // A notice when this month's free paints change (not the first time you install).
  let openPaintPicker = null;
  function noteFreePaints(ids) {
    if (!Array.isArray(ids)) return;
    const seen = GM_getValue('seenFree', null);
    GM_setValue('seenFree', ids);
    if (!Array.isArray(seen)) return;
    const fresh = ids.filter((id) => !seen.includes(id));
    if (!fresh.length) return;
    const show = () => {
      const n = cornerNotice(fresh.length === 1 ? 'A new free paint is out. Anyone with 7Protox can wear it this month.' : fresh.length + ' new free paints are out. Anyone with 7Protox can wear them this month.', 'Try it on', () => { n.close(); if (openPaintPicker) openPaintPicker(); });
      setTimeout(() => n.close(), 20000);
    };
    setTimeout(() => whenCalm(show), 4000);
  }

  // A notice when you get new paints or badges: new ones on your 7TV account, or an admin
  // unlocking everything for you. Nothing shows the first time (that only records what you have).
  // Your 7TV items are checked at most every 30 minutes, and only outside matches.
  const OWNED_CHECK_MS = 30 * 60 * 1000;
  let lastOwnedCheck = 0;
  let ownedChecking = false;
  function cosNotice(text) {
    setTimeout(() => whenCalm(() => {
      const n = cornerNotice(text, 'Try it on', () => { n.close(); if (openPaintPicker) openPaintPicker(); });
      setTimeout(() => n.close(), 20000);
    }), 4000);
  }
  function countText(p, b) {
    const parts = [];
    if (p) parts.push(p === 1 ? 'a new paint' : p + ' new paints');
    if (b) parts.push(b === 1 ? 'a new badge' : b + ' new badges');
    return parts.join(' and ');
  }
  function noteNewCosmetics(r) {
    if (!CONFIG.registryUrl) return;
    const linkedName = Object.keys(CONFIG.nameMap)[0] || '';
    const name = linkedName || GM_getValue('freeName', '') || '';
    if (!name) return;
    const lower = name.toLowerCase();
    const prev = GM_getValue('seenCos', null);
    const same = !!(prev && prev.name === lower);
    const unlockedNow = Array.isArray(r.unlocked) && r.unlocked.some((n) => String(n).toLowerCase() === lower);
    if (unlockedNow) {
      if (same && !prev.unlocked) cosNotice('An admin unlocked every 7TV paint and badge for you. Pick any of them in 7PROTOX → Paint & badge.');
      if (!same || !prev.unlocked) GM_setValue('seenCos', { name: lower, unlocked: true, paints: [], badges: [] });
      return;
    }
    // Back from "all unlocked", or a new name: start a fresh baseline without a notice.
    const baseline = !same || prev.unlocked;
    if (ownedChecking || (!baseline && Date.now() - lastOwnedCheck < OWNED_CHECK_MS)) return;
    ownedChecking = true;
    whenCalm(async () => {
      try {
        const owned = await request('GET', CONFIG.registryUrl + '/owned?name=' + encodeURIComponent(name) + '&t=' + Date.now());
        lastOwnedCheck = Date.now();
        // 7TV sometimes only shares what you have on; that list changes whenever you swap,
        // so it can't tell what's new.
        if (!owned || (owned.source !== 'owned' && owned.source !== 'free')) return;
        const free = new Set(owned.free || []);
        const paints = (owned.paints || []).filter((x) => !free.has(x.id));
        const badges = owned.badges || [];
        const cur = GM_getValue('seenCos', null);
        if (!baseline && cur && cur.name === lower && !cur.unlocked) {
          const oldP = new Set(cur.paints || []);
          const oldB = new Set(cur.badges || []);
          const newP = paints.filter((x) => !oldP.has(x.id));
          const newB = badges.filter((x) => !oldB.has(x.id));
          if (newP.length || newB.length) {
            const one = newP.length + newB.length === 1 ? (newP[0] || newB[0]) : null;
            cosNotice(one && one.name ? 'You got a new ' + (newP.length ? 'paint' : 'badge') + ': ' + one.name + '.' : 'You got ' + countText(newP.length, newB.length) + '.');
          }
        }
        GM_setValue('seenCos', { name: lower, unlocked: false, paints: paints.map((x) => x.id), badges: badges.map((x) => x.id) });
      } catch (e) {
        lastOwnedCheck = Date.now();
      } finally {
        ownedChecking = false;
      }
    });
  }

  // A small notice in the corner of the page, with an optional button.
  function cornerNotice(text, btnLabel, onBtn) {
    const old = document.getElementById('tv7-notice');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'tv7-notice';
    box.setAttribute(NAME_DONE, '1');
    box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;display:flex;align-items:center;gap:12px;max-width:min(420px,90vw);background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 10px 30px rgba(0,0,0,.55);padding:12px 14px;font:13px/1.4 var(--tv7-font)';
    const logo = logoImg('22px');
    const msg = document.createElement('span');
    msg.textContent = text;
    msg.style.flex = '1';
    box.append(logo, msg);
    if (btnLabel) {
      const b = document.createElement('button');
      b.textContent = btnLabel;
      b.style.cssText = 'flex:0 0 auto;padding:6px 12px;background:var(--tv7-btn);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);cursor:pointer;font:inherit;font-weight:600';
      b.onclick = (e) => { e.stopPropagation(); onBtn && onBtn(); };
      box.appendChild(b);
    }
    shieldFromGame(box);
    document.body.appendChild(box);
    return { el: box, setText: (t) => { msg.textContent = t; }, close: () => box.remove() };
  }

  // After you click Update, Tampermonkey opens its install page in a new tab. When you
  // come back to this tab, reload it so the new version starts (with a few seconds to
  // cancel). Never in the middle of a match.
  let waitingForInstall = false;
  let leftForInstall = false;
  function openUpdate() {
    GM_setValue('pendingUpdate', { from: MY_VERSION, to: latestVersion || null, at: Date.now() });
    waitingForInstall = true;
    leftForInstall = false;
    window.open(CONFIG.registryUrl + '/7protox.user.js', '_blank', 'noopener');
  }
  function reloadAfterInstall() {
    if (!waitingForInstall) return;
    // Only once you've actually been to the Tampermonkey tab and come back.
    if (document.visibilityState === 'hidden') { leftForInstall = true; return; }
    if (!leftForInstall) return;
    waitingForInstall = false;
    let left = 3;
    let cancelled = false;
    const n = cornerNotice('', 'Not now', () => {
      cancelled = true;
      GM_setValue('pendingUpdate', null);
      n.setText('OK. Reload the page later to finish updating.');
      const btn = n.el.querySelector('button');
      if (btn) btn.remove();
      setTimeout(n.close, 4000);
    });
    const tick = () => {
      if (cancelled) return;
      if (mouseLocked()) { n.setText('Finishing the update after this match…'); setTimeout(tick, 2000); return; }
      if (left <= 0) { n.setText('Reloading…'); location.reload(); return; }
      n.setText('Reloading in ' + left + 's to finish updating 7Protox…');
      left--;
      setTimeout(tick, 1000);
    };
    tick();
  }
  document.addEventListener('visibilitychange', reloadAfterInstall);
  window.addEventListener('focus', reloadAfterInstall);

  // After that reload: say whether the update went in.
  function checkPendingUpdate() {
    const p = GM_getValue('pendingUpdate', null);
    if (!p) return;
    GM_setValue('pendingUpdate', null);
    if (Date.now() - (p.at || 0) > 30 * 60 * 1000) return;
    if (isNewer(MY_VERSION, p.from)) return; // updated: the what's-new window shows the changes
    const n = cornerNotice('The update wasn\'t installed. Click Update again, then click Update (or Reinstall) on the Tampermonkey page.', 'Update', () => { n.close(); openUpdate(); });
    setTimeout(() => { if (n.el.isConnected) n.close(); }, 15000);
  }

  function updateDot(host, size) {
    if (!latestVersion || !host || host.querySelector(':scope > [data-7tv-dot]')) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const dot = document.createElement('span');
    dot.setAttribute('data-7tv-dot', '1');
    dot.setAttribute(NAME_DONE, '1');
    dot.title = 'Update available: ' + latestVersion;
    dot.style.cssText = 'position:absolute;top:' + (size > 12 ? -4 : -3) + 'px;right:' + (size > 12 ? -4 : -3) + 'px;width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:#ef4444;box-shadow:0 0 0 2px rgba(0,0,0,.35),0 0 8px rgba(239,68,68,.8);pointer-events:none;z-index:5;';
    host.appendChild(dot);
  }

  // ---- Recent and favourite emotes ----------------------------------------
  const MAX_RECENT = 24;
  function getRecent() { return GM_getValue('recentEmotes', []) || []; }
  function getFavs() { return GM_getValue('favEmotes', []) || []; }
  function recordRecent(name) {
    if (!name) return;
    const r = getRecent().filter((n) => n !== name);
    r.unshift(name);
    GM_setValue('recentEmotes', r.slice(0, MAX_RECENT));
  }
  function toggleFav(name) {
    const f = getFavs();
    const i = f.indexOf(name);
    if (i >= 0) f.splice(i, 1); else f.unshift(name);
    GM_setValue('favEmotes', f.slice(0, 60));
    return i < 0;
  }

  // Every emote you can use in your own messages: shared ones plus your personal sets.
  function myEmotes() {
    const all = new Map(globalEmotes);
    for (const n of myNames()) {
      const u = userData.get(n);
      if (u) for (const [k, v] of u.personal) all.set(k, v);
    }
    return all;
  }

  // ---- Tab to complete emote names in chat ---------------------------------
  function setupTabComplete() {
    let st = null; // { input, start, matches, idx, value, caret }
    const hint = document.createElement('div');
    hint.setAttribute(NAME_DONE, '1');
    hint.style.cssText = 'position:fixed;z-index:2147483647;display:none;align-items:center;gap:8px;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 6px 18px rgba(0,0,0,.5);padding:5px 9px;font:12px var(--tv7-font);pointer-events:none;white-space:nowrap';
    const hintImg = document.createElement('img');
    hintImg.style.cssText = 'height:22px;max-width:44px;object-fit:contain';
    const hintText = document.createElement('span');
    hint.append(hintImg, hintText);
    let hintTimer = null;
    const hideHint = () => { hint.style.display = 'none'; };
    const finish = () => {
      if (st && st.idx >= 0) recordRecent(st.matches[st.idx].name);
      st = null;
      hideHint();
    };
    const rank = (prefix) => {
      const p = prefix.toLowerCase();
      const favs = getFavs(), rec = getRecent();
      const out = [];
      for (const [name, info] of myEmotes()) if (name.toLowerCase().startsWith(p)) out.push({ name, info });
      const score = (x) => {
        const f = favs.indexOf(x.name), r = rec.indexOf(x.name);
        return (f >= 0 ? 0 : r >= 0 ? 1000 : 2000) + (f >= 0 ? f : r >= 0 ? r : 0) + (x.name.startsWith(prefix) ? 0 : 500);
      };
      out.sort((a, b) => score(a) - score(b) || a.name.length - b.name.length || a.name.localeCompare(b.name));
      return out.slice(0, 50);
    };
    const setValue = (input, v, caret) => {
      const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, v);
      try { input.setSelectionRange(caret, caret); } catch (e) {}
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) {
        if (st && e.key !== 'Shift') finish();
        return;
      }
      if (!PREFS.tabComplete) return;
      const input = e.target;
      if (!input || !chatInputMatches(input)) return;
      if (pickerApi && pickerApi.isOpen()) return;
      const val = input.value || '';
      const caret = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
      if (!(st && st.input === input && st.value === val && st.caret === caret)) {
        const m = /(\S+)$/.exec(val.slice(0, caret));
        if (!m) return;
        const matches = rank(m[1]);
        if (!matches.length) return;
        st = { input, start: caret - m[1].length, matches, idx: -1, value: val, caret, prev: m[1].length };
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const n = st.matches.length;
      st.idx = ((st.idx + (e.shiftKey ? -1 : 1)) % n + n) % n;
      const pick = st.matches[st.idx];
      const before = val.slice(0, st.start);
      let after = val.slice(st.start + st.prev);
      const ins = pick.name + (/^\s/.test(after) ? '' : ' ');
      if (input.maxLength > 0 && (before + ins + after).length > input.maxLength) return;
      const next = before + ins + after;
      const pos = (before + ins).length;
      setValue(input, next, pos);
      st.prev = ins.length;
      st.value = next;
      st.caret = pos;
      hintImg.src = PREFS.stillEmotes && pick.info.animated ? pick.info.still : pick.info.url;
      hintText.textContent = pick.name + (n > 1 ? '  ' + (st.idx + 1) + '/' + n + ' · Tab for next' : '');
      if (!hint.isConnected) document.body.appendChild(hint);
      hint.style.display = 'flex';
      const r = input.getBoundingClientRect();
      hint.style.left = Math.max(6, r.left) + 'px';
      hint.style.top = Math.max(6, r.top - hint.offsetHeight - 6) + 'px';
      clearTimeout(hintTimer);
      hintTimer = setTimeout(hideHint, 2500);
    }, true);
    document.addEventListener('focusout', (e) => { if (st && e.target === st.input) finish(); }, true);
  }

  // ---- Chat extras ------------------------------------------------------------
  // All of these only run when you press a key in the chat box or move/click the mouse,
  // so none of them can cost frames mid-match.
  function setupChatExtras() {
    // Up/Down in the chat box brings back what you sent this session.
    const sent = [];
    let pos = -1;
    let draft = '';
    const setVal = (input, v) => {
      const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, v);
      try { input.setSelectionRange(v.length, v.length); } catch (e) {}
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    document.addEventListener('keydown', (e) => {
      const input = e.target;
      if (!input || !chatInputMatches(input) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Enter') {
        const v = (input.value || '').trim();
        if (v && sent[0] !== v) { sent.unshift(v); sent.length = Math.min(sent.length, 30); }
        pos = -1;
        return;
      }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') { if (e.key.length === 1 || e.key === 'Backspace') pos = -1; return; }
      if (pickerApi && pickerApi.isOpen()) return;
      if (!sent.length) return;
      if (e.key === 'ArrowUp') {
        if (pos === -1) draft = input.value || '';
        if (pos >= sent.length - 1) return;
        pos++;
      } else {
        if (pos === -1) return;
        pos--;
      }
      e.preventDefault();
      e.stopPropagation();
      setVal(input, pos === -1 ? draft : sent[pos]);
    }, true);

    // Click a name in chat to mention them in your message.
    document.addEventListener('click', (e) => {
      const t = e.target;
      const n = t && t.closest && t.closest('.tv7-nick');
      if (!n || !n.dataset.tv7nick) return;
      const inp = currentChatInput();
      if (!inp) return;
      if ((inp.value || '').includes('@' + n.dataset.tv7nick + ' ')) { inp.focus(); return; }
      insertIntoInput(inp, '@' + n.dataset.tv7nick);
    }, true);

    // How many characters you've typed, and the limit if the chat box has one.
    const counter = document.createElement('div');
    counter.setAttribute(NAME_DONE, '1');
    counter.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:none;padding:1px 6px;background:rgba(0,0,0,.6);border-radius:var(--tv7-r);font:600 11px var(--tv7-font);font-variant-numeric:tabular-nums';
    const updCounter = (input) => {
      const n = (input.value || '').length;
      if (!n || document.activeElement !== input) { counter.style.display = 'none'; return; }
      const max = input.maxLength > 0 ? input.maxLength : 0;
      counter.textContent = max ? n + ' / ' + max : String(n);
      counter.style.color = max && n >= max ? '#ef4444' : max && n >= max * 0.9 ? 'var(--tv7-on)' : 'rgba(255,255,255,.8)';
      if (!counter.isConnected) document.body.appendChild(counter);
      counter.style.display = 'block';
      const r = input.getBoundingClientRect();
      counter.style.left = Math.max(4, r.right - counter.offsetWidth - 4) + 'px';
      counter.style.top = Math.max(4, r.top - counter.offsetHeight - 3) + 'px';
    };
    document.addEventListener('input', (e) => { if (chatInputMatches(e.target)) updCounter(e.target); }, true);
    document.addEventListener('keyup', (e) => { if (chatInputMatches(e.target)) updCounter(e.target); }, true);
    document.addEventListener('focusin', (e) => { if (chatInputMatches(e.target)) updCounter(e.target); }, true);
    document.addEventListener('focusout', (e) => { if (chatInputMatches(e.target)) counter.style.display = 'none'; }, true);

    // Small floating tip (message times).
    const tip = document.createElement('div');
    tip.setAttribute(NAME_DONE, '1');
    tip.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:none;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);padding:3px 8px;font:12px var(--tv7-font);white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.5)';
    let tipFor = null;
    const timeOf = (t) => {
      for (let e = t, i = 0; e && i < 6; e = e.parentElement, i++) if (msgTimes.has(e)) return { el: e, ts: msgTimes.get(e) };
      return null;
    };

    // Name card when hovering a painted name.
    const card = document.createElement('div');
    card.setAttribute(NAME_DONE, '1');
    card.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:none;min-width:180px;max-width:260px;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 8px 24px rgba(0,0,0,.6);padding:10px 12px;font:12px/1.5 var(--tv7-font)';
    let cardTimer = null;
    let cardFor = null;
    const showCard = (el) => {
      const lower = el._sevenName;
      const u = userData.get(lower);
      const c = (u && u.cos) || cosCache[lower] || {};
      card.textContent = '';
      const nameRow = document.createElement('div');
      nameRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:6px';
      if (c.badge && PREFS.showPaints) {
        const b = document.createElement('img');
        b.src = c.badge.base + '/2x.webp';
        b.style.cssText = 'height:18px';
        nameRow.appendChild(b);
      }
      const nm = document.createElement('span');
      nm.textContent = (el.textContent || '').trim().replace(/:$/, '');
      nm.style.cssText = 'font-weight:800;font-size:16px';
      if (c.paint && PREFS.showPaints) {
        nm.style.backgroundImage = c.paint.bg;
        nm.style.backgroundSize = '100% 100%';
        nm.style.webkitBackgroundClip = 'text';
        nm.style.backgroundClip = 'text';
        nm.style.color = 'transparent';
        if (c.paint.filter) nm.style.filter = c.paint.filter;
      } else if (c.color) nm.style.color = c.color;
      nameRow.appendChild(nm);
      card.appendChild(nameRow);
      const row = (label, value) => {
        if (!value) return;
        const d = document.createElement('div');
        const l = document.createElement('span');
        l.textContent = label + ' ';
        l.style.color = 'var(--tv7-dim)';
        d.append(l, document.createTextNode(value));
        card.appendChild(d);
      };
      const username = (u && u.username) || c.username;
      const link = links.get(lower);
      row('7TV:', link ? (username || 'linked') : 'not linked');
      row('Paint:', c.paintName || (c.paint ? 'yes' : 'none'));
      row('Badge:', c.badgeName || (c.badge ? c.badge.tooltip : 'none'));
      document.body.appendChild(card);
      card.style.display = 'block';
      const r = el.getBoundingClientRect();
      const w = card.offsetWidth, h = card.offsetHeight;
      card.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left)) + 'px';
      card.style.top = (r.top - h - 8 >= 6 ? r.top - h - 8 : r.bottom + 8) + 'px';
    };

    document.addEventListener('mouseover', (e) => {
      const t = e.target;
      if (!t || t.nodeType !== 1) return;
      const named = t.closest && t.closest('[' + NAME_DONE + ']');
      if (named && named._sevenName) {
        if (cardFor !== named) {
          cardFor = named;
          clearTimeout(cardTimer);
          cardTimer = setTimeout(() => { if (cardFor === named && named.isConnected) showCard(named); }, 250);
        }
      }
      const m = timeOf(t);
      if (m && m.el !== tipFor) {
        tipFor = m.el;
        tip.textContent = 'Sent ' + new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        if (!tip.isConnected) document.body.appendChild(tip);
        tip.style.display = 'block';
        const r = m.el.getBoundingClientRect();
        tip.style.left = Math.max(6, Math.min(window.innerWidth - tip.offsetWidth - 6, r.right - tip.offsetWidth)) + 'px';
        tip.style.top = Math.max(6, r.top - tip.offsetHeight - 4) + 'px';
      }
    }, true);
    document.addEventListener('mouseout', (e) => {
      const to = e.relatedTarget;
      if (cardFor && !(to && cardFor.contains(to))) { cardFor = null; clearTimeout(cardTimer); card.style.display = 'none'; }
      if (tipFor && !(to && tipFor.contains(to))) { tipFor = null; tip.style.display = 'none'; }
    }, true);

    // Click an emote in chat: copy its name, favourite it, or put it in your message.
    const pop = document.createElement('div');
    pop.setAttribute(NAME_DONE, '1');
    pop.style.cssText = 'position:fixed;z-index:2147483647;display:none;width:210px;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 10px 30px rgba(0,0,0,.6);padding:8px;font:13px var(--tv7-font)';
    shieldFromGame(pop);
    let popFor = null;
    const hidePop = () => { pop.style.display = 'none'; popFor = null; };
    const popItem = (label, fn) => {
      const it = document.createElement('div');
      it.textContent = label;
      it.style.cssText = 'padding:7px 8px;border-radius:var(--tv7-r);cursor:pointer';
      it.addEventListener('mouseenter', () => { it.style.background = 'var(--tv7-hover)'; });
      it.addEventListener('mouseleave', () => { it.style.background = ''; });
      it.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return it;
    };
    const openPop = (img) => {
      popFor = img;
      emoteCard.style.display = 'none';
      const name = img.alt;
      pop.textContent = '';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:4px 6px 8px;border-bottom:1px solid var(--tv7-line);margin-bottom:4px';
      const big = document.createElement('img');
      big.src = img.src;
      big.style.cssText = 'height:32px;max-width:64px;object-fit:contain';
      const txt = document.createElement('div');
      txt.style.cssText = 'min-width:0';
      const n1 = document.createElement('div');
      n1.textContent = name;
      n1.style.cssText = 'font-weight:700;word-break:break-all';
      const n2 = document.createElement('div');
      n2.textContent = img.dataset.from || '7TV emote';
      n2.style.cssText = 'color:var(--tv7-dim);font-size:11px';
      txt.append(n1, n2);
      head.append(big, txt);
      pop.appendChild(head);
      const fav = getFavs().includes(name);
      pop.append(
        popItem('Put in my message', () => {
          const inp = currentChatInput();
          if (inp && insertIntoInput(inp, name)) { recordRecent(name); inp.focus(); }
          else if (navigator.clipboard) navigator.clipboard.writeText(name).catch(() => {});
          hidePop();
        }),
        popItem('Copy name', () => { if (navigator.clipboard) navigator.clipboard.writeText(name).catch(() => {}); hidePop(); }),
        popItem(fav ? 'Remove from favourites' : '★ Add to favourites', () => { toggleFav(name); hidePop(); }),
      );
      document.body.appendChild(pop);
      pop.style.display = 'block';
      const r = img.getBoundingClientRect();
      const h = pop.offsetHeight;
      pop.style.left = Math.max(6, Math.min(window.innerWidth - 216, r.left)) + 'px';
      pop.style.top = (r.top - h - 6 >= 6 ? r.top - h - 6 : r.bottom + 6) + 'px';
    };
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-7tv-emote') && !t.closest('[' + NAME_DONE + ']')) {
        e.stopPropagation();
        if (popFor === t) hidePop(); else openPop(t);
        return;
      }
      if (popFor && !pop.contains(t)) hidePop();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && popFor) hidePop(); }, true);
    window.addEventListener('blur', () => { hidePop(); card.style.display = 'none'; tip.style.display = 'none'; });
  }

  // ---- What's new: after an update, show what changed once -----------------
  function whatsNew() {
    const seen = GM_getValue('lastSeenVersion', null);
    if (!seen) { GM_setValue('lastSeenVersion', MY_VERSION); return; }
    if (!isNewer(MY_VERSION, seen) || !CONFIG.registryUrl) return;
    request('GET', CONFIG.registryUrl + '/changelog.json?t=' + Date.now()).then((r) => {
      const entries = ((r && r.changelog) || []).filter((c) => isNewer(c.version, seen) && !isNewer(c.version, MY_VERSION)).slice(0, 6);
      if (!entries.length) { GM_setValue('lastSeenVersion', MY_VERSION); return; }
      const show = () => {
        if (mouseLocked()) { setTimeout(show, 3000); return; }
        const bg = document.createElement('div');
        bg.setAttribute(NAME_DONE, '1');
        bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--tv7-backdrop);display:flex;align-items:center;justify-content:center;font:13px/1.45 var(--tv7-font);color:var(--tv7-text)';
        const box = document.createElement('div');
        box.style.cssText = 'width:min(440px,92vw);max-height:80vh;display:flex;flex-direction:column;background:var(--tv7-panel);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden';
        const head = document.createElement('div');
        head.className = 'tv7-title';
        head.style.cssText = 'display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--tv7-line);font-size:19px';
        head.append(logoImg('22px'), Object.assign(document.createElement('span'), { textContent: '7Protox updated to v' + MY_VERSION }));
        const body = document.createElement('div');
        body.style.cssText = 'overflow-y:auto;padding:6px 16px 10px';
        const TAG = { new: ['New', 'var(--tv7-on)'], fixed: ['Fixed', '#4ade80'], changed: ['Changed', '#fbbf24'] };
        for (const c of entries) {
          const h = document.createElement('div');
          h.style.cssText = 'margin:12px 0 6px;font-weight:700';
          h.textContent = 'v' + c.version + ' · ' + c.title;
          body.appendChild(h);
          for (const [type, text] of c.changes || []) {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;margin:4px 0;color:var(--tv7-text)';
            const t = TAG[type] || [type, 'var(--tv7-dim)'];
            const tag = document.createElement('span');
            tag.textContent = t[0];
            tag.style.cssText = 'flex:0 0 auto;font-size:11px;font-weight:700;color:' + t[1] + ';border:1px solid ' + t[1] + '55;border-radius:var(--tv7-r);padding:0 5px;height:17px;line-height:17px';
            const p = document.createElement('span');
            p.textContent = text;
            row.append(tag, p);
            body.appendChild(row);
          }
        }
        const foot = document.createElement('div');
        foot.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 16px;border-top:1px solid var(--tv7-line)';
        const all = document.createElement('a');
        all.href = CONFIG.registryUrl + '/#changelog';
        all.target = '_blank';
        all.rel = 'noopener';
        all.textContent = 'Full changelog';
        all.style.cssText = 'color:var(--tv7-dim);font-size:12px';
        const ok = document.createElement('button');
        ok.textContent = 'Got it';
        ok.className = 'tv7-primary';
        ok.style.cssText = 'padding:8px 18px;font:inherit;font-weight:700';
        const close = () => { GM_setValue('lastSeenVersion', MY_VERSION); bg.remove(); };
        ok.onclick = close;
        bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
        foot.append(all, ok);
        box.append(head, body, foot);
        bg.appendChild(box);
        shieldFromGame(bg);
        bg.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }, true);
        document.body.appendChild(bg);
        ok.focus();
      };
      show();
    }).catch(() => {});
  }

  // The hidden admin field takes "username:code" (your own admin code) or the master key.
  function adminHeaders(k) {
    const v = String(k || '').trim();
    const i = v.indexOf(':');
    if (i > 0) return { 'X-Admin-User': v.slice(0, i).trim(), 'X-Admin-Code': v.slice(i + 1).trim() };
    return { 'X-Admin-Key': v };
  }

  // Clan owners pick their clan's paint from paints they own on 7TV.
  function myClans() {
    const me = Object.keys(CONFIG.nameMap)[0] || GM_getValue('freeName', null);
    if (!me) return [];
    const lower = String(me).toLowerCase();
    return [...clans.values()].filter((c) => (c.owners || []).some((n) => n.toLowerCase() === lower));
  }
  function buildClanPicker() {
    const bg = document.createElement('div');
    bg.setAttribute(NAME_DONE, '1');
    bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--tv7-backdrop);display:none;align-items:center;justify-content:center;font:13px var(--tv7-font);color:var(--tv7-text)';
    const box = document.createElement('div');
    box.style.cssText = 'width:min(460px,94vw);max-height:86vh;display:flex;flex-direction:column;background:var(--tv7-panel);-webkit-backdrop-filter:blur(var(--tv7-blur));backdrop-filter:blur(var(--tv7-blur));box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden';
    box.innerHTML = '<div id="tv7k-head" class="tv7-title" style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--tv7-line);font-size:22px"><span>Clan paint</span><span style="flex:1"></span><span id="tv7k-x" style="cursor:pointer;font-size:20px;line-height:1;opacity:.7">&times;</span></div>' +
      '<div style="padding:12px 16px 0;display:flex;flex-direction:column;gap:8px"><select id="tv7k-clan" style="width:100%"></select><input id="tv7k-q" type="search" placeholder="Search paints" autocomplete="off" spellcheck="false" style="display:none;width:100%;box-sizing:border-box;padding:7px 9px"></div>' +
      '<div style="padding:16px;text-align:center"><span id="tv7k-prev" style="font-size:26px;font-weight:800"></span><div id="tv7k-desc" style="margin-top:6px;font-size:12px;color:var(--tv7-dim)">Everyone with 7Protox sees this on your clan tag.</div></div>' +
      '<div id="tv7k-list" style="overflow-y:auto;max-height:46vh;padding:0 12px 10px"></div>' +
      '<div style="display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid var(--tv7-line)"><span id="tv7k-status" style="flex:1;font-size:12px;color:var(--tv7-dim)"></span><button id="tv7k-save" class="tv7-primary" style="padding:8px 14px">Save</button></div>';
    bg.appendChild(box);
    box.querySelector('#tv7k-head').prepend(logoImg('20px'));
    ['keydown', 'keyup', 'keypress'].forEach((t) => bg.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'keydown' && e.key === 'Escape') close(); }, true));
    shieldFromGame(bg);
    document.body.appendChild(bg);
    const $k = (id) => box.querySelector('#' + id);
    const status = (t) => { $k('tv7k-status').textContent = t; };
    let owned = [];
    let pick = null;
    let asAdmin = false;
    let adminKeyUsed = '';
    const close = () => { bg.style.display = 'none'; };
    const clan = () => clans.get($k('tv7k-clan').value);
    const preview = () => {
      const c = clan();
      const prev = $k('tv7k-prev');
      prev.textContent = '[' + (c ? c.tag : '') + ']';
      for (const k of ['backgroundImage', 'webkitBackgroundClip', 'backgroundClip', 'webkitTextFillColor', 'filter']) prev.style[k] = '';
      const p = pick ? owned.find((x) => x.id === pick) : null;
      const css = p ? paintToCss(p) : (pick === null && c && c.paint ? clanCss.get(c.paint) : null);
      if (css && css.bg) { prev.style.backgroundImage = css.bg; prev.style.backgroundSize = '100% 100%'; prev.style.webkitBackgroundClip = 'text'; prev.style.backgroundClip = 'text'; prev.style.webkitTextFillColor = 'transparent'; prev.style.filter = css.filter || ''; }
    };
    const render = () => {
      const list = $k('tv7k-list');
      list.textContent = '';
      const c = clan();
      const row = (id, label, css) => {
        const r = document.createElement('div');
        const sel = (pick === null ? (c && c.paint) || '' : pick) === id;
        r.style.cssText = 'display:flex;align-items:center;gap:10px;padding:9px 10px;margin-bottom:4px;cursor:pointer;border-radius:var(--tv7-r);background:' + (sel ? 'var(--tv7-sel);box-shadow:inset 3px 0 0 var(--tv7-on)' : 'var(--tv7-row)');
        const sw = document.createElement('b');
        sw.textContent = label;
        if (css && css.bg) { sw.style.backgroundImage = css.bg; sw.style.backgroundSize = '100% 100%'; sw.style.webkitBackgroundClip = 'text'; sw.style.backgroundClip = 'text'; sw.style.webkitTextFillColor = 'transparent'; sw.style.filter = css.filter || ''; }
        r.appendChild(sw);
        r.onclick = () => { pick = id; render(); preview(); };
        list.appendChild(r);
      };
      row('', 'No clan paint', null);
      const q = asAdmin ? $k('tv7k-q').value.trim().toLowerCase() : '';
      const shown = q ? owned.filter((p) => (p.name || '').toLowerCase().includes(q)) : owned;
      if (asAdmin && !owned.length) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:8px 10px;color:var(--tv7-dim)';
        n.textContent = 'Couldn\'t load the 7TV paint list. The reason is shown below.';
        list.appendChild(n);
      } else if (!owned.length) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:8px 10px;color:var(--tv7-dim)';
        n.textContent = 'No paints found on your 7TV account. Clan paints have to be ones you own on 7TV.';
        list.appendChild(n);
      }
      shown.slice(0, 150).forEach((p) => row(p.id, p.name, paintToCss(p)));
      if (shown.length > 150) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:8px 10px;color:var(--tv7-dim)';
        n.textContent = (shown.length - 150) + ' more. Search to find one.';
        list.appendChild(n);
      }
    };
    $k('tv7k-q').addEventListener('input', render);
    $k('tv7k-x').onclick = close;
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    $k('tv7k-clan').onchange = () => { pick = null; render(); preview(); };
    $k('tv7k-save').onclick = async () => {
      const c = clan();
      const me = Object.keys(CONFIG.nameMap)[0] || GM_getValue('freeName', null);
      const token = me && getTokens()[String(me).toLowerCase()];
      if (!c) return status('Pick a clan first.');
      if (!asAdmin && !token) return status('Link your 7TV first.');
      const paint = pick === null ? c.paint || '' : pick;
      status('Saving…');
      try {
        if (asAdmin) await request('POST', CONFIG.registryUrl + '/admin/clans', { tag: c.tag, paint }, adminHeaders(adminKeyUsed));
        else await request('POST', CONFIG.registryUrl + '/clan/paint', { name: me, token, tag: c.tag, paint });
        const chosen = owned.find((x) => x.id === paint);
        if (chosen) clanCss.set(paint, paintToCss(chosen));
        c.paint = paint || null;
        pick = null;
        sweepClans();
        applyClans(document.body);
        status('Saved. Others see it the next time 7Protox loads for them.');
        loadClanPaints();
        render(); preview();
      } catch (e) { status('Couldn\'t save: ' + e.message); }
    };
    return {
      open: async () => {
        applyTheme();
        // Admins (admin code saved in Link 7TV & settings) can change any clan's paint to any paint.
        adminKeyUsed = GM_getValue('adminKey', '');
        asAdmin = false;
        if (adminKeyUsed) {
          try { await request('GET', CONFIG.registryUrl + '/admin/check', null, adminHeaders(adminKeyUsed)); asAdmin = true; } catch (e) {
            if (e.status === 403) GM_setValue('adminKey', '');
          }
        }
        const mine = asAdmin ? [...clans.values()].sort((a, b) => a.tag.localeCompare(b.tag)) : myClans();
        const sel = $k('tv7k-clan');
        sel.textContent = '';
        mine.forEach((c) => sel.appendChild(Object.assign(document.createElement('option'), { value: c.tag.toLowerCase(), textContent: '[' + c.tag + ']' + (asAdmin && c.paint ? '' : asAdmin ? '  (no paint)' : '') })));
        sel.style.display = mine.length > 1 ? '' : 'none';
        $k('tv7k-q').style.display = asAdmin ? '' : 'none';
        $k('tv7k-q').value = '';
        $k('tv7k-desc').textContent = asAdmin ? 'Admin: you can give any clan any paint.' : 'Everyone with 7Protox sees this on your clan tag.';
        pick = null;
        owned = [];
        bg.style.display = 'flex';
        render(); preview();
        if (!mine.length) return status(asAdmin ? 'No clans yet. Add one on the admin page.' : 'You don\'t own a clan.');
        if (asAdmin) {
          status('Loading paints…');
          const problems = [];
          // 1. The worker's saved copy of the 7TV catalog.
          try { owned = (await request('GET', CONFIG.registryUrl + '/admin/cosmetics', null, adminHeaders(adminKeyUsed))).paints || []; }
          catch (e) { problems.push('7Protox server: ' + e.message); }
          // 2. Straight from 7TV, in this browser (7TV sometimes answers servers with nothing).
          if (!owned.length) {
            try {
              const q = 'query AllCosmetics($list:[ObjectID!]){cosmetics(list:$list){paints{id name function color angle shape image_url repeat stops{at color} shadows{x_offset y_offset radius color}}}}';
              const r = await request('POST', API + '/gql', { query: q, variables: { list: [] } });
              owned = (r && r.data && r.data.cosmetics && r.data.cosmetics.paints) || [];
              if (!owned.length) problems.push('7TV sent an empty paint list');
            } catch (e) { problems.push('7TV: ' + e.message); }
          }
          // 3. At least the paints on your own 7TV account.
          let note = '';
          if (!owned.length && Object.keys(CONFIG.nameMap)[0]) {
            try {
              owned = (await request('GET', CONFIG.registryUrl + '/clan/paints?name=' + encodeURIComponent(Object.keys(CONFIG.nameMap)[0]))).paints || [];
              if (owned.length) note = 'Showing only your own 7TV paints: the full list couldn\'t be loaded.';
            } catch (e) { problems.push('your 7TV paints: ' + e.message); }
          }
          owned.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
          status(owned.length ? note : 'Couldn\'t load paints (' + problems.join('; ') + ').');
          render(); preview();
          return;
        }
        const me = Object.keys(CONFIG.nameMap)[0];
        if (!me) return status('Link your 7TV account to use your paints for the clan.');
        status('Loading your 7TV paints…');
        try {
          owned = (await request('GET', CONFIG.registryUrl + '/clan/paints?name=' + encodeURIComponent(me))).paints || [];
          status('');
        } catch (e) { status('Couldn\'t load your 7TV paints: ' + e.message); }
        render(); preview();
      },
    };
  }

  function buildCosPicker() {
    const bg = document.createElement('div');
    bg.setAttribute(NAME_DONE, '1');
    bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--tv7-backdrop);display:none;align-items:center;justify-content:center;font:13px var(--tv7-font);color:var(--tv7-text)';
    const box = document.createElement('div');
    box.style.cssText = 'width:min(640px,94vw);max-height:86vh;display:flex;flex-direction:column;background:var(--tv7-panel);-webkit-backdrop-filter:blur(var(--tv7-blur));backdrop-filter:blur(var(--tv7-blur));border:0;box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden';
    box.innerHTML = '<div id="tv7c-head" class="tv7-title" style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--tv7-line);font-size:22px"><span id="tv7c-title">Paint &amp; badge</span><span style="flex:1"></span><span id="tv7c-x" style="cursor:pointer;font-size:20px;line-height:1;opacity:.7">&times;</span></div>' +
      '<div style="padding:18px;text-align:center;background:var(--tv7-row);border-bottom:1px solid var(--tv7-line)"><span id="tv7c-prev" style="font-size:26px;font-weight:800"></span><div id="tv7c-desc" style="margin-top:6px;font-size:12px;color:var(--tv7-dim)"></div></div>' +
      '<div id="tv7c-claim" style="display:none;padding:18px 16px 8px"><div style="font-weight:700;margin-bottom:4px">Which Protox name should your paint show on?</div><div style="font-size:12px;color:var(--tv7-dim);margin-bottom:10px">No 7TV account needed for free paints. This saves the name to you, so nobody else can change its paint.</div><div style="display:flex;gap:8px"><input id="tv7c-name" placeholder="Your Protox name" maxlength="32" autocomplete="off" style="flex:1;min-width:0;padding:8px 10px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);font:inherit;outline:none"><button id="tv7c-pick" style="padding:8px 12px;background:var(--tv7-btn);color:var(--tv7-text);border:0;border-radius:var(--tv7-r);cursor:pointer">Pick</button><button id="tv7c-claimgo" class="tv7-primary" style="padding:8px 14px;background:var(--tv7-on);color:var(--tv7-on-ink);font-weight:700;border:0;border-radius:var(--tv7-r);cursor:pointer">Continue</button></div></div>' +
      '<div id="tv7c-main" style="display:contents"><div style="padding:10px 10px 0"><input id="tv7c-q" type="search" placeholder="Search paints and badges" autocomplete="off" style="width:100%;box-sizing:border-box;padding:7px 9px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);font:inherit;outline:none"></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;min-height:0;flex:1">' +
      '<div style="display:flex;flex-direction:column;min-height:0;padding:10px;border-right:1px solid var(--tv7-line)"><div style="font-size:17px;font-weight:800;color:var(--tv7-text);text-transform:uppercase;margin-bottom:6px">Paint</div><div id="tv7c-paints" style="overflow-y:auto;max-height:42vh"></div></div>' +
      '<div style="display:flex;flex-direction:column;min-height:0;padding:10px"><div style="font-size:17px;font-weight:800;color:var(--tv7-text);text-transform:uppercase;margin-bottom:6px">Badge</div><div id="tv7c-badges" style="overflow-y:auto;max-height:42vh"></div></div>' +
      '</div></div>' +
      '<div style="display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid var(--tv7-line)"><span id="tv7c-status" style="flex:1;font-size:12px;color:var(--tv7-dim)"></span><button id="tv7c-save" class="tv7-primary" style="padding:8px 14px;background:var(--tv7-on);color:var(--tv7-on-ink);font-weight:700;border:0;border-radius:var(--tv7-r);cursor:pointer">Save</button></div>';
    bg.appendChild(box);
    box.querySelector('#tv7c-head').prepend(logoImg('20px'));
    ['keydown', 'keyup', 'keypress'].forEach((t) => bg.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'keydown' && e.key === 'Escape') close(); }, true));
    shieldFromGame(bg);
    document.body.appendChild(bg);

    const $c = (id) => box.querySelector('#' + id);
    const status = (t) => { $c('tv7c-status').textContent = t; };
    let state = null;

    const nameOf = (list, id) => ((list.find((x) => x.id === id) || {}).name || '');

    const renderPreview = () => {
      const prev = $c('tv7c-prev');
      const old = prev.parentNode.querySelector('img[data-7tv-name]');
      if (old) old.remove();
      prev.textContent = state.name;
      const paint = state.paint && state.paint !== 'none' ? state.owned.paints.find((x) => x.id === state.paint) : null;
      const badge = state.badge && state.badge !== 'none' ? state.owned.badges.find((x) => x.id === state.badge) : null;
      const cos = {
        paint: paint ? paintToCss(paint) : null,
        badge: badge ? { base: 'https:' + badge.host.url, tooltip: badge.tooltip || badge.name } : null,
      };
      if (!state.paint && !state.admin && state.cur && state.cur.paint) cos.paint = state.cur.paint;
      if (!state.badge && !state.admin && state.cur && state.cur.badge) cos.badge = state.cur.badge;
      applyStyle(prev, cos);
      const label = (v, list, locked) => (locked ? 'set by an admin' : !v ? (state.admin ? 'your own pick / 7TV' : 'your 7TV selection') : v === 'none' ? 'none' : nameOf(list, v));
      $c('tv7c-desc').textContent = 'Paint: ' + label(state.paint, state.owned.paints, state.lock.paint) + ' · Badge: ' + label(state.badge, state.owned.badges, state.lock.badge);
    };

    const renderList = (kind) => {
      const isPaint = kind === 'paint';
      const wrap = $c(isPaint ? 'tv7c-paints' : 'tv7c-badges');
      wrap.textContent = '';
      if (state.lock[kind]) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:10px;color:var(--tv7-dim);line-height:1.4';
        n.textContent = 'An admin has set your ' + kind + '. You can\'t change it here.';
        wrap.appendChild(n);
        return;
      }
      const row = (value, build) => {
        const r = document.createElement('div');
        const sel = state[kind] === value;
        r.style.cssText = 'display:flex;align-items:center;gap:8px;padding:9px 10px;margin-bottom:4px;cursor:pointer;background:' + (sel ? 'var(--tv7-sel);box-shadow:inset 3px 0 0 var(--tv7-on);' : 'var(--tv7-row);');
        r.addEventListener('mouseenter', () => { if (state[kind] !== value) r.style.background = 'var(--tv7-hover)'; });
        r.addEventListener('mouseleave', () => { if (state[kind] !== value) r.style.background = 'var(--tv7-row)'; });
        build(r);
        r.onclick = () => { state[kind] = value; renderList(kind); renderPreview(); };
        wrap.appendChild(r);
      };
      const text = (t) => (r) => { r.textContent = t; };
      row(null, text(state.admin ? 'Clear (use my own pick / 7TV)' : 'My 7TV selection'));
      row('none', text('No ' + kind));
      const q = $c('tv7c-q').value.trim().toLowerCase();
      const all = isPaint ? state.owned.paints : state.owned.badges;
      const matches = all.filter((x) => !q || (x.name || '').toLowerCase().includes(q) || (x.tooltip || '').toLowerCase().includes(q));
      const sel = matches.find((x) => x.id === state[kind]);
      const list = matches.slice(0, 200);
      if (sel && !list.includes(sel)) list.unshift(sel);
      list.forEach((x) => row(x.id, (r) => {
        if (isPaint) {
          const sw = document.createElement('span');
          sw.textContent = state.name;
          sw.style.cssText = 'font-weight:800;font-size:15px';
          const css = paintToCss(x);
          if (css.bg) { sw.style.backgroundImage = css.bg; sw.style.backgroundSize = '100% 100%'; sw.style.webkitBackgroundClip = 'text'; sw.style.backgroundClip = 'text'; sw.style.webkitTextFillColor = 'transparent'; if (css.filter) sw.style.filter = css.filter; }
          const n = document.createElement('small');
          const isFree = (state.owned.free || []).includes(x.id);
          n.textContent = x.name + (isFree ? ' · Free' : '');
          n.style.cssText = 'margin-left:auto;color:' + (isFree ? '#c8ff2e' : '#adadb8');
          r.append(sw, n);
        } else {
          const img = document.createElement('img');
          img.src = 'https:' + x.host.url + '/3x.webp';
          img.style.cssText = 'width:22px;height:22px;object-fit:contain';
          const n = document.createElement('span');
          n.textContent = x.tooltip || x.name;
          r.append(img, n);
        }
      }));
      if (matches.length > list.length) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:8px;color:var(--tv7-dim);font-size:12px';
        n.textContent = (matches.length - list.length) + ' more, search to narrow it down';
        wrap.appendChild(n);
      }
      if (!matches.length) {
        const n = document.createElement('div');
        n.style.cssText = 'padding:8px;color:var(--tv7-dim);font-size:12px';
        n.textContent = q ? 'No matches' : state.owned.source === 'free' ? (isPaint ? 'No free paints right now.' : 'Link your 7TV account to use your badges.') : state.owned.source === 'equipped' ? 'Only your equipped ' + kind + ' could be checked.' : 'You don\'t own any ' + kind + 's on 7TV.';
        wrap.appendChild(n);
      }
    };

    function showClaim(on) {
      $c('tv7c-claim').style.display = on ? 'block' : 'none';
      $c('tv7c-main').style.display = on ? 'none' : 'contents';
      $c('tv7c-save').style.display = on ? 'none' : '';
    }

    $c('tv7c-pick').onclick = () => {
      bg.style.display = 'none';
      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.removeEventListener('click', onClick, true);
        $c('tv7c-name').value = (e.target.textContent || '').trim().replace(/:$/, '').trim().slice(0, 32);
        bg.style.display = 'flex';
        $c('tv7c-name').focus();
      };
      document.addEventListener('click', onClick, true);
    };

    $c('tv7c-claimgo').onclick = async () => {
      const n = $c('tv7c-name').value.trim();
      if (!/^[A-Za-z0-9_.\- ]{1,32}$/.test(n)) return status('Enter your Protox name, or click Pick and then your name in chat.');
      status('Saving your name…');
      try {
        const r = await request('POST', CONFIG.registryUrl + '/claim', { name: n, token: getTokens()[n.toLowerCase()] || '' });
        setToken(n.toLowerCase(), r.token);
        GM_setValue('freeName', n);
        open();
      } catch (e) {
        status(e.status === 409 || /already claimed$/.test(e.message) ? 'That Protox name is already saved. If it\'s yours, on the client where you set it up open 7PROTOX → Link 7TV & settings → Get a sign-in code, then type that code under Other clients here.' : 'Couldn\'t save that name: ' + e.message);
      }
    };
    $c('tv7c-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $c('tv7c-claimgo').click(); });

    async function open() {
      applyTheme();
      const linkedName = Object.keys(CONFIG.nameMap)[0];
      const freeName = GM_getValue('freeName', '');
      const name = linkedName || freeName;
      const token = name && getTokens()[name.toLowerCase()];
      bg.style.display = 'flex';
      $c('tv7c-paints').textContent = '';
      $c('tv7c-badges').textContent = '';
      $c('tv7c-prev').textContent = name || '';
      $c('tv7c-desc').textContent = '';
      if (!CONFIG.registryUrl) { status('The shared list isn\'t set up.'); return; }
      if (!name || !token) { showClaim(true); status(''); $c('tv7c-name').focus(); return; }
      showClaim(false);
      $c('tv7c-save').disabled = false;
      status('Loading your 7TV paints and badges…');
      const lower = name.toLowerCase();
      const ov = overrides.get(lower) || {};
      const ch = choices.get(lower) || {};
      const u = await ensureUser(lower);
      $c('tv7c-q').value = '';
      const adminKey = GM_getValue('adminKey', '');
      let admin = false;
      if (adminKey) {
        try { await request('GET', CONFIG.registryUrl + '/admin/check', null, adminHeaders(adminKey)); admin = true; } catch (e) {
          admin = false;
          // A wrong (old) key counts toward the server's lockout, so stop sending it.
          if (e.status === 403) GM_setValue('adminKey', '');
        }
      }
      let owned;
      try {
        if (admin) {
          const cat = await request('GET', CONFIG.registryUrl + '/admin/cosmetics', null, adminHeaders(adminKey));
          owned = { paints: cat.paints || [], badges: cat.badges || [], source: 'admin' };
        } else {
          owned = await request('GET', CONFIG.registryUrl + '/owned?name=' + encodeURIComponent(name) + '&t=' + Date.now());
        }
      } catch (e) {
        status('Couldn\'t load cosmetics: ' + e.message);
        return;
      }
      state = admin ? {
        name, token, lower, owned, admin, adminKey,
        paint: ov.paint || null,
        badge: ov.badge || null,
        lock: { paint: false, badge: false },
        cur: u ? u.cos : null,
      } : {
        name, token, lower, owned, admin,
        paint: ov.paint ? null : (ch.paint || null),
        badge: ov.badge ? null : (ch.badge || null),
        lock: { paint: !!ov.paint, badge: !!ov.badge },
        cur: u ? u.cos : null,
      };
      $c('tv7c-title').textContent = admin ? 'Paint & badge · Admin' : owned.source === 'unlocked' ? 'Paint & badge · All unlocked' : 'Paint & badge';
      renderList('paint');
      renderList('badge');
      renderPreview();
      status(admin ? 'Admin: all ' + owned.paints.length + ' paints and ' + owned.badges.length + ' badges.' : owned.source === 'unlocked' ? 'An admin unlocked all ' + owned.paints.length + ' paints and ' + owned.badges.length + ' badges for you.' : owned.source === 'free' ? (owned.paints.length ? owned.paints.length + ' free paints. Link 7TV in settings to also use your own paints and badges.' : 'No free paints right now. Link 7TV in settings to use your own.') : owned.source === 'equipped' ? '7TV only shared your equipped items.' : owned.paints.length + ' paints and ' + owned.badges.length + ' badges you own.');
    }

    function close() { bg.style.display = 'none'; }

    $c('tv7c-x').onclick = close;
    $c('tv7c-q').addEventListener('input', () => { if (state) { renderList('paint'); renderList('badge'); } });
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    $c('tv7c-save').onclick = async () => {
      if (!state) return;
      status('Saving…');
      if (state.admin) {
        try {
          await request('POST', CONFIG.registryUrl + '/override', { name: state.name, paint: state.paint, badge: state.badge }, adminHeaders(state.adminKey));
        } catch (e) {
          return status('Couldn\'t save: ' + e.message);
        }
        const ent = {};
        if (state.paint) ent.paint = state.paint;
        if (state.badge) ent.badge = state.badge;
        if (Object.keys(ent).length) overrides.set(state.lower, ent); else overrides.delete(state.lower);
        invalidate(state.lower);
        restyleChanged();
        status('Saved ✔ Everyone with 7Protox will see it within 2 minutes.');
      applyNamesEverywhere();
        applyNamesEverywhere();
        setTimeout(close, 1200);
        return;
      }
      try {
        await request('POST', CONFIG.registryUrl + '/choose', {
          name: state.name,
          token: state.token,
          paint: state.lock.paint ? null : state.paint,
          badge: state.lock.badge ? null : state.badge,
        });
      } catch (e) {
        return status('Couldn\'t save: ' + e.message);
      }
      const entry = {};
      if (!state.lock.paint && state.paint) entry.paint = state.paint;
      if (!state.lock.badge && state.badge) entry.badge = state.badge;
      if (Object.keys(entry).length) choices.set(state.lower, entry); else choices.delete(state.lower);
      invalidate(state.lower);
      restyleChanged();
      // Your name may not have been styled before (for example, right after claiming it).
      applyNamesEverywhere();
      status('Saved ✔ Everyone with 7Protox will see it within 2 minutes.');
      setTimeout(close, 1200);
    };
    return { open };
  }

  // ---- Chat & display settings, with backup --------------------------------
  const BACKUP_KEYS = ['nameMap', 'registryTokens', 'freeName', 'usernameSelector', 'chatInputSelector', 'chatSelector', 'pickerKey',
    'emoteHeight', 'stillEmotes', 'showPaints', 'tabComplete', 'overlays', 'bigEmotes', 'mentions', 'mentionPing', 'hiddenPlayers', 'favEmotes', 'recentEmotes', 'twitchUserIds', 'emoteSetIds', 'registryUrl'];
  function exportSettings() {
    const out = {};
    for (const k of BACKUP_KEYS) { const v = GM_getValue(k, undefined); if (v !== undefined && v !== null) out[k] = v; }
    return '7PROTOX:' + btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, from: MY_VERSION, settings: out }))));
  }
  function importSettings(code) {
    const t = String(code || '').trim();
    if (!t.startsWith('7PROTOX:')) throw new Error('That isn\'t a 7Protox settings code.');
    let data;
    try { data = JSON.parse(decodeURIComponent(escape(atob(t.slice(8))))); } catch (e) { throw new Error('That settings code is damaged. Copy it again.'); }
    if (!data || typeof data.settings !== 'object') throw new Error('That settings code is empty.');
    let n = 0;
    for (const k of BACKUP_KEYS) if (k in data.settings) { GM_setValue(k, data.settings[k]); n++; }
    return n;
  }

  function buildSettings() {
    const bg = document.createElement('div');
    bg.setAttribute(NAME_DONE, '1');
    bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--tv7-backdrop);display:none;align-items:center;justify-content:center;font:13px var(--tv7-font);color:var(--tv7-text)';
    const box = document.createElement('div');
    box.style.cssText = 'width:min(480px,94vw);max-height:88vh;display:flex;flex-direction:column;background:var(--tv7-panel);-webkit-backdrop-filter:blur(var(--tv7-blur));backdrop-filter:blur(var(--tv7-blur));border:0;box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden';
    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--tv7-line)">
        <span id="tv7s-head" class="tv7-title" style="display:flex;align-items:center;gap:10px;font-size:22px">Chat &amp; display</span>
        <span id="tv7s-close" style="cursor:pointer;font-size:20px;line-height:1;opacity:.7">&times;</span>
      </div>
      <div style="overflow-y:auto;padding:4px 14px 14px">
        <div class="tv7s-h">Emotes</div>
        <div class="tv7s-row"><span>Emote size</span><span style="display:flex;align-items:center;gap:8px"><input id="tv7s-size" type="range" min="18" max="40" step="1" style="width:120px"><b id="tv7s-sizev" style="min-width:40px;text-align:center;padding:4px 6px;background:#fff;color:#000"></b></span></div>
        <div id="tv7s-prev" style="height:44px;display:flex;align-items:center;gap:6px;padding:0 2px 4px;color:var(--tv7-dim);font-size:13px"></div>
        <label class="tv7s-row"><span>Still emotes<small>Show animated emotes as a still image</small></span><input id="tv7s-still" type="checkbox"></label>
        <label class="tv7s-row"><span>Tab completes emote names<small>Type the start of an emote in chat and press Tab</small></span><input id="tv7s-tab" type="checkbox"></label>
        <label class="tv7s-row"><span>Overlay emotes<small>7TV emotes like hats and rain sit on top of the emote before them</small></span><input id="tv7s-over" type="checkbox"></label>
        <label class="tv7s-row"><span>Bigger emote-only messages<small>Messages that are only emotes show them larger</small></span><input id="tv7s-big" type="checkbox"></label>
        <div class="tv7s-h">Chat</div>
        <label class="tv7s-row"><span>Highlight mentions<small>Messages with your name in them stand out</small></span><input id="tv7s-ment" type="checkbox"></label>
        <label class="tv7s-row"><span>Ping on mentions<small>A soft sound when someone mentions you</small></span><input id="tv7s-ping" type="checkbox"></label>
        <div class="tv7s-h">Names</div>
        <label class="tv7s-row"><span>Show paints and badges<small>Turn off to see every name in plain text</small></span><input id="tv7s-paints" type="checkbox"></label>
        <div class="tv7s-row" style="display:block"><span>Hidden players<small>Their paint, badge and personal emotes won't show for you</small></span>
          <div style="display:flex;gap:6px;margin-top:6px">
            <input id="tv7s-hname" placeholder="Protox name" style="flex:1;min-width:0">
            <button id="tv7s-hpick" class="tv7s-btn">Pick</button>
            <button id="tv7s-hadd" class="tv7s-btn">Hide</button>
          </div>
          <div id="tv7s-hlist" style="margin-top:6px"></div>
        </div>
        <div class="tv7s-h">Backup</div>
        <div style="color:var(--tv7-dim);font-size:12px;margin:2px 0 8px">Move your link, keybind and these settings to another browser. The code includes your link key, so keep it private.</div>
        <div style="display:flex;gap:6px"><button id="tv7s-exp" class="tv7s-btn" style="flex:1">Copy settings code</button><button id="tv7s-imp" class="tv7s-btn" style="flex:1">Paste a code</button></div>
        <textarea id="tv7s-code" rows="3" style="display:none;width:100%;box-sizing:border-box;margin-top:8px;font:11px ui-monospace,Menlo,monospace" placeholder="Paste a 7PROTOX: code here"></textarea>
        <button id="tv7s-apply" class="tv7s-btn tv7-primary" style="display:none;margin-top:6px;width:100%">Use these settings and reload</button>
        <div id="tv7s-status" style="color:var(--tv7-dim);font-size:12px;min-height:16px;margin-top:8px"></div>
      </div>`;
    const css = document.createElement('style');
    css.textContent = '[data-tv7s] .tv7s-h{margin:18px 0 2px;font-size:17px;font-weight:800;text-transform:uppercase;color:var(--tv7-text)}' +
      '[data-tv7s] .tv7s-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;margin-top:6px;background:var(--tv7-row);border-radius:var(--tv7-r);cursor:default}' +
      '[data-tv7s] .tv7s-row>span:first-child{text-transform:uppercase;font-weight:600;letter-spacing:.01em}' +
      '[data-tv7s] label.tv7s-row{cursor:pointer}' +
      '[data-tv7s] .tv7s-row small{display:block;color:var(--tv7-dim);font-size:12px;font-weight:400;margin-top:2px;text-transform:none;letter-spacing:0}' +
      '[data-tv7s] input:not([type]),[data-tv7s] textarea{padding:7px 9px;font:inherit}' +
      '[data-tv7s] .tv7s-btn{padding:7px 12px;font:inherit;font-weight:700}';
    bg.setAttribute('data-tv7s', '1');
    bg.append(css, box);
    const $ = (id) => box.querySelector('#' + id);
    $('tv7s-head').prepend(logoImg('20px'));
    const status = (t) => { $('tv7s-status').textContent = t; };

    const renderPrev = () => {
      const prev = $('tv7s-prev');
      prev.textContent = '';
      const sample = [...globalEmotes].slice(0, 3);
      if (!sample.length) { prev.textContent = 'Emotes still loading…'; return; }
      prev.append(document.createTextNode('Preview:'));
      for (const [name, info] of sample) {
        const img = document.createElement('img');
        img.src = PREFS.stillEmotes && info.animated ? info.still : info.url;
        img.alt = name;
        img.style.cssText = 'height:' + PREFS.emoteHeight + 'px';
        prev.appendChild(img);
      }
    };
    const renderHidden = () => {
      const list = $('tv7s-hlist');
      list.textContent = '';
      if (!hiddenPlayers.size) { list.innerHTML = '<span style="color:var(--tv7-dim);font-size:12px">Nobody hidden.</span>'; return; }
      for (const n of hiddenPlayers) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:2px 0';
        const l = document.createElement('span');
        l.textContent = n;
        const x = document.createElement('span');
        x.textContent = 'Show again';
        x.style.cssText = 'cursor:pointer;color:var(--tv7-on);font-size:12px';
        x.onclick = () => { hiddenPlayers.delete(n); saveHidden(); status('Showing ' + n + ' again'); };
        row.append(l, x);
        list.appendChild(row);
      }
    };
    const saveHidden = () => {
      GM_setValue('hiddenPlayers', [...hiddenPlayers]);
      restyleAll();
      renderHidden();
    };
    const fill = () => {
      $('tv7s-size').value = PREFS.emoteHeight;
      sizeFill();
      $('tv7s-sizev').textContent = PREFS.emoteHeight + 'px';
      $('tv7s-still').checked = PREFS.stillEmotes;
      $('tv7s-tab').checked = PREFS.tabComplete;
      $('tv7s-over').checked = PREFS.overlays;
      $('tv7s-big').checked = PREFS.bigEmotes;
      $('tv7s-ment').checked = PREFS.mentions;
      $('tv7s-ping').checked = PREFS.mentionPing;
      $('tv7s-paints').checked = PREFS.showPaints;
      renderPrev();
      renderHidden();
      status('');
    };
    const sizeFill = () => { const r = $('tv7s-size'); r.style.setProperty('--p', ((r.value - r.min) / (r.max - r.min) * 100) + '%'); };
    $('tv7s-size').addEventListener('input', sizeFill);
    $('tv7s-size').addEventListener('input', () => {
      PREFS.emoteHeight = Number($('tv7s-size').value);
      $('tv7s-sizev').textContent = PREFS.emoteHeight + 'px';
      applyEmoteCss();
      renderPrev();
    });
    $('tv7s-size').addEventListener('change', () => GM_setValue('emoteHeight', PREFS.emoteHeight));
    $('tv7s-still').addEventListener('change', () => { setStillEmotes($('tv7s-still').checked); renderPrev(); });
    $('tv7s-tab').addEventListener('change', () => { PREFS.tabComplete = $('tv7s-tab').checked; GM_setValue('tabComplete', PREFS.tabComplete); });
    $('tv7s-big').addEventListener('change', () => { PREFS.bigEmotes = $('tv7s-big').checked; GM_setValue('bigEmotes', PREFS.bigEmotes); status('Applies to new messages.'); });
    $('tv7s-over').addEventListener('change', () => { PREFS.overlays = $('tv7s-over').checked; GM_setValue('overlays', PREFS.overlays); status('Applies to new messages.'); });
    $('tv7s-ment').addEventListener('change', () => { PREFS.mentions = $('tv7s-ment').checked; GM_setValue('mentions', PREFS.mentions); });
    $('tv7s-ping').addEventListener('change', () => { PREFS.mentionPing = $('tv7s-ping').checked; GM_setValue('mentionPing', PREFS.mentionPing); if (PREFS.mentionPing) playPing(); });
    $('tv7s-paints').addEventListener('change', () => {
      PREFS.showPaints = $('tv7s-paints').checked;
      GM_setValue('showPaints', PREFS.showPaints);
      restyleAll();
    });
    const hide = (raw) => {
      const n = cleanName(raw);
      if (!n) return status('Type or pick a name first.');
      if (myNames().includes(n)) return status('You can\'t hide yourself.');
      hiddenPlayers.add(n);
      $('tv7s-hname').value = '';
      saveHidden();
      status('Hid ' + n);
    };
    $('tv7s-hadd').onclick = () => hide($('tv7s-hname').value);
    $('tv7s-hname').addEventListener('keydown', (e) => { if (e.key === 'Enter') hide($('tv7s-hname').value); });
    $('tv7s-hpick').onclick = () => {
      bg.style.display = 'none';
      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.removeEventListener('click', onClick, true);
        $('tv7s-hname').value = (e.target.textContent || '').trim().replace(/:$/, '').trim();
        bg.style.display = 'flex';
        status('Picked "' + $('tv7s-hname').value + '". Click Hide to hide them.');
      };
      document.addEventListener('click', onClick, true);
    };
    $('tv7s-exp').onclick = () => {
      const code = exportSettings();
      const ta = $('tv7s-code');
      ta.style.display = 'block';
      $('tv7s-apply').style.display = 'none';
      ta.value = code;
      ta.select();
      const ok = () => status('Settings code copied. Paste it into 7Protox on the other browser.');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(ok, () => status('Copy the code above.'));
      else status('Copy the code above.');
    };
    $('tv7s-imp').onclick = () => {
      const ta = $('tv7s-code');
      ta.style.display = 'block';
      ta.value = '';
      $('tv7s-apply').style.display = 'block';
      ta.focus();
      status('Paste a settings code, then click the button below.');
    };
    $('tv7s-apply').onclick = () => {
      try {
        const n = importSettings($('tv7s-code').value);
        status('Loaded ' + n + ' settings. Reloading…');
        setTimeout(() => location.reload(), 900);
      } catch (e) { status(e.message); }
    };
    const close = () => { bg.style.display = 'none'; };
    $('tv7s-close').onclick = close;
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    ['keydown', 'keyup', 'keypress'].forEach((t) => bg.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'keydown' && e.key === 'Escape') close(); }, true));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && bg.style.display !== 'none') { e.stopPropagation(); close(); }
    }, true);
    shieldFromGame(bg);
    document.body.appendChild(bg);
    return { open: () => { applyTheme(); fill(); bg.style.display = 'flex'; } };
  }

  function buildMenu(panelUi) {
    const menu = document.createElement('div');
    menu.setAttribute(NAME_DONE, '1');
    menu.style.cssText = 'position:fixed;z-index:2147483647;width:300px;display:none;background:var(--tv7-panel);-webkit-backdrop-filter:blur(var(--tv7-blur));backdrop-filter:blur(var(--tv7-blur));color:var(--tv7-text);border:0;border-radius:0;box-shadow:0 10px 36px rgba(0,0,0,.6);font:14px var(--tv7-font);padding:12px;';
    ['keydown', 'keyup', 'keypress'].forEach((t) => menu.addEventListener(t, (e) => {
      if (recordingKey) return;
      e.stopPropagation();
      if (t === 'keydown' && e.key === 'Escape') hide();
    }, true));

    const item = (label, right, onClick) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:22px;padding:11px 12px;margin-top:5px;background:var(--tv7-row);border-radius:var(--tv7-r);cursor:pointer';
      const l = document.createElement('span');
      l.textContent = label;
      l.className = 'tv7-up';
      row.appendChild(l);
      if (right) row.appendChild(right);
      row.addEventListener('mouseenter', () => { row.style.background = 'var(--tv7-hover)'; });
      row.addEventListener('mouseleave', () => { row.style.background = 'var(--tv7-row)'; });
      if (onClick) row.addEventListener('click', onClick);
      return row;
    };
    const kbd = () => {
      const k = document.createElement('span');
      k.style.cssText = 'font-size:12px;font-weight:600;color:var(--tv7-field-ink);background:var(--tv7-field);padding:3px 8px;white-space:nowrap';
      return k;
    };

    const pickKbd = kbd();
    const statusLine = document.createElement('div');
    statusLine.style.cssText = 'font-size:12px;color:var(--tv7-dim);padding:6px 2px 0;min-height:0';
    const setStatus = (t) => { statusLine.textContent = t; pickKbd.textContent = comboLabel(getPickerKey()); };
    const keySel = makeKeySelect(setStatus);

    const keyRow = item('Keybind', keySel.el, null);
    keyRow.style.cursor = 'default';
    keySel.el.addEventListener('click', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:10px;padding:2px 2px 6px;font-weight:800;font-size:22px;letter-spacing:.01em;text-transform:uppercase';
    const verTag = document.createElement('span');
    verTag.textContent = 'v' + MY_VERSION;
    verTag.title = 'Your 7Protox version';
    verTag.style.cssText = 'font-size:12px;font-weight:700;letter-spacing:0;color:#000;background:#fff;padding:2px 7px;margin-left:2px;align-self:center';
    head.append(logoImg('26px'), Object.assign(document.createElement('span'), { textContent: '7PROTOX' }), verTag);
    // You, in your current paint and badge. Click to change them.
    const clanItem = item('Clan paint', null, () => { hide(); clanPicker.open(); });
    const meRow = document.createElement('div');
    meRow.title = 'Your paint and badge. Click to change them.';
    meRow.style.cssText = 'display:none;align-items:center;gap:7px;padding:2px 2px 4px;cursor:pointer;min-width:0';
    const refreshMe = () => {
      const free = GM_getValue('freeName', null);
      const name = Object.keys(CONFIG.nameMap)[0] || free;
      if (!name) { meRow.style.display = 'none'; return; }
      const lower = String(name).toLowerCase();
      const u = userData.get(lower);
      const c = (u && u.cos) || cosCache[lower] || {};
      meRow.textContent = '';
      if (c.badge && PREFS.showPaints) {
        const b = document.createElement('img');
        b.src = c.badge.base + '/2x.webp';
        b.alt = '';
        b.style.cssText = 'height:20px';
        meRow.appendChild(b);
      }
      const nm = document.createElement('span');
      nm.textContent = name;
      nm.style.cssText = 'font-weight:800;font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      if (c.paint && c.paint.bg && PREFS.showPaints) {
        nm.style.backgroundImage = c.paint.bg;
        nm.style.backgroundSize = '100% 100%';
        nm.style.webkitBackgroundClip = 'text';
        nm.style.backgroundClip = 'text';
        nm.style.color = 'transparent';
        if (c.paint.filter) nm.style.filter = c.paint.filter;
      } else if (c.color) nm.style.color = c.color;
      const hint = document.createElement('span');
      hint.textContent = c.paint ? '' : 'No paint yet';
      hint.style.cssText = 'font-size:12px;color:var(--tv7-dim)';
      meRow.append(nm, hint);
      meRow.style.display = 'flex';
    };
    meRow.addEventListener('click', () => { hide(); cosPicker.open(); });
    const cosPicker = buildCosPicker();
    const clanPicker = buildClanPicker();
    openPaintPicker = () => cosPicker.open();
    const settings = buildSettings();
    const updRow = item('Update available', null, () => { hide(); openUpdate(); });
    updRow.style.cssText += ';background:#3a1717';
    updRow.addEventListener('mouseenter', () => { updRow.style.background = '#4a1d1d'; });
    updRow.addEventListener('mouseleave', () => { updRow.style.background = '#3a1717'; });
    updRow.firstChild.style.textTransform = 'none';
    const updBtn = document.createElement('span');
    updBtn.textContent = 'Update';
    updBtn.style.cssText = 'font-size:12px;font-weight:700;text-transform:uppercase;background:#ef4444;color:#fff;padding:4px 10px';
    updRow.appendChild(updBtn);
    const updLabel = updRow.firstChild;
    const refreshUpd = () => {
      updRow.style.display = latestVersion ? 'flex' : 'none';
      if (latestVersion) updLabel.textContent = 'Update: v' + MY_VERSION + ' → v' + latestVersion;
    };
    refreshUpd();
    updateListeners.push(refreshUpd);
    menu.append(
      head,
      meRow,
      updRow,
      Object.assign(document.createElement('div'), { textContent: 'Emotes', className: 'tv7-title', style: 'font-size:17px;padding:8px 2px 1px' }),
      item('Emote picker', pickKbd, () => { hide(); pickerApi && pickerApi.open(null); }),
      keyRow,
      statusLine,
      Object.assign(document.createElement('div'), { textContent: 'Settings', className: 'tv7-title', style: 'font-size:17px;padding:14px 2px 1px' }),
      item('Paint & badge', null, () => { hide(); cosPicker.open(); }),
      clanItem,
      item('Chat & display', null, () => { hide(); settings.open(); }),
      item('Link 7TV & settings', null, () => { hide(); panelUi.toggle(); }),
      item('Report a bug', null, () => {
        hide();
        const me = Object.keys(CONFIG.nameMap)[0] || '';
        const page = (location.host + location.pathname + location.hash).slice(0, 120);
        const screenSize = window.innerWidth + 'x' + window.innerHeight;
        window.open(CONFIG.registryUrl + '/bugs?client=browser&v=' + encodeURIComponent(MY_VERSION) + (me ? '&name=' + encodeURIComponent(me) : '') + '&page=' + encodeURIComponent(page) + '&screen=' + encodeURIComponent(screenSize), '_blank', 'noopener');
      }),
    );

    let anchor = null;
    const place = () => {
      if (!anchor || !anchor.isConnected) return;
      const r = anchor.getBoundingClientRect();
      const h = menu.offsetHeight || 170;
      const left = Math.max(8, Math.min(window.innerWidth - 308, r.left));
      const top = r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
      menu.style.left = left + 'px';
      menu.style.top = Math.max(8, top) + 'px';
    };
    const show = (el) => {
      anchor = el;
      applyTheme();
      refreshMe();
      clanItem.style.display = myClans().length || GM_getValue('adminKey', '') ? 'flex' : 'none';
      statusLine.textContent = net.list === 'fail' && net.tv === 'fail' ? 'Can\'t reach 7Protox or 7TV right now: names, paints and emotes may be missing.'
        : net.list === 'fail' ? 'Can\'t reach the 7Protox shared list right now: names and paints may be out of date.'
        : net.tv === 'fail' ? 'Can\'t reach 7TV right now: emotes may be missing.' : '';
      pickKbd.textContent = comboLabel(getPickerKey());
      keySel.refresh();
      menu.style.display = 'block';
      place();
    };
    function hide() { menu.style.display = 'none'; }
    const isShown = () => menu.style.display !== 'none';
    document.addEventListener('mousedown', (e) => {
      if (isShown() && !menu.contains(e.target) && !(anchor && anchor.contains(e.target))) hide();
    }, true);
    window.addEventListener('resize', place);
    shieldFromGame(menu);
    document.body.appendChild(menu);
    return { toggle: (el) => (isShown() && anchor === el ? hide() : show(el)) };
  }

  function buildPanel() {
    const stop = (e) => e.stopPropagation();

    const btn = document.createElement('div');
    btn.appendChild(logoImg('18px'));
    btn.setAttribute(NAME_DONE, '1');
    btn.title = '7Protox';
    btn.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;background:var(--tv7-panel);border:1px solid var(--tv7-line);padding:7px;border-radius:var(--tv7-r);cursor:pointer;user-select:none;box-shadow:0 4px 14px rgba(0,0,0,.5);';

    const panel = document.createElement('div');
    panel.setAttribute(NAME_DONE, '1');
    panel.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647;width:360px;background:var(--tv7-panel);-webkit-backdrop-filter:blur(var(--tv7-blur));backdrop-filter:blur(var(--tv7-blur));color:var(--tv7-text);font:13px var(--tv7-font);padding:16px;border-radius:0;box-shadow:0 10px 40px rgba(0,0,0,.6);display:none;';
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <span id="tv7-head" class="tv7-title" style="display:flex;align-items:center;gap:10px;font-size:19px">Link your 7TV</span>
        <span id="tv7-close" style="cursor:pointer;font-size:18px;line-height:1;opacity:.7">&times;</span>
      </div>
      <label class="tv7-up" style="font-size:12px;opacity:.8">1. Your 7TV profile link or ID</label>
      <input id="tv7-id" placeholder="https://7tv.app/users/01..." style="width:100%;box-sizing:border-box;margin:4px 0 8px;padding:6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r)">
      <label class="tv7-up" style="font-size:12px;opacity:.8">2. Your protox name</label>
      <div style="display:flex;gap:6px;margin:4px 0 8px">
        <input id="tv7-name" placeholder="Type your Protox name, or press Pick" style="flex:1;min-width:0;padding:6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r)">
        <button id="tv7-pick" style="padding:6px 8px;background:var(--tv7-btn);color:var(--tv7-text);border:0;border-radius:var(--tv7-r);cursor:pointer">Pick</button>
      </div>
      <div style="display:flex;gap:6px">
        <button id="tv7-save" class="tv7-primary" style="flex:1;padding:7px;background:var(--tv7-on);color:var(--tv7-on-ink);font-weight:bold;border:0;border-radius:var(--tv7-r);cursor:pointer">Link &amp; reload</button>
        <button id="tv7-unlink" style="padding:7px 10px;background:var(--tv7-btn);color:var(--tv7-text);border:0;border-radius:var(--tv7-r);cursor:pointer">Unlink</button>
      </div>
      <div id="tv7-status" style="margin-top:8px;font-size:12px;white-space:pre-wrap;opacity:.9"></div>
      <div id="tv7-links" style="margin-top:8px;font-size:12px;white-space:pre-wrap;opacity:.7"></div>
      <div style="border-top:1px solid var(--tv7-line);margin-top:10px;padding-top:8px">
        <div class="tv7-title" style="font-size:15px">Other clients</div>
        <div id="tv7-si-out">
          <div style="font-size:11px;opacity:.7;margin:2px 0 6px">Use your link on another browser or client (P++, NERV). Get a code here and type it there.</div>
          <button id="tv7-si-get" style="width:100%;padding:7px">Get a sign-in code</button>
          <div id="tv7-si-code" style="display:none;margin-top:8px;text-align:center">
            <div id="tv7-si-val" style="font:800 26px ui-monospace,Menlo,monospace;letter-spacing:.18em;padding:8px;background:var(--tv7-row);border-radius:var(--tv7-r);user-select:all"></div>
            <div id="tv7-si-exp" style="font-size:11px;opacity:.7;margin-top:4px"></div>
          </div>
        </div>
        <div id="tv7-si-in" style="margin-top:8px">
          <div style="font-size:11px;opacity:.7;margin:2px 0 6px">Linked on another client? Sign in with a code from there.</div>
          <div style="display:flex;gap:6px">
            <input id="tv7-si-input" maxlength="7" placeholder="ABC123" autocomplete="off" spellcheck="false" style="flex:1;min-width:0;padding:6px;text-transform:uppercase;letter-spacing:.12em">
            <button id="tv7-si-go" class="tv7-primary" style="padding:6px 10px">Sign in</button>
          </div>
        </div>
      </div>
      <div style="border-top:1px solid var(--tv7-line);margin-top:10px;padding-top:8px">
        <div class="tv7-title" style="font-size:15px">Your emote sets</div>
        <div style="font-size:11px;opacity:.7;margin:2px 0 6px">Shown in your messages for everyone using 7Protox (max 5)</div>
        <div style="display:flex;gap:6px">
          <input id="tv7-set" placeholder="https://7tv.app/emote-sets/01..." style="flex:1;min-width:0;padding:6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r)">
          <button id="tv7-set-add" style="padding:6px 8px;background:var(--tv7-btn);color:var(--tv7-text);border:0;border-radius:var(--tv7-r);cursor:pointer">Add</button>
        </div>
        <div id="tv7-sets" style="margin-top:6px;font-size:12px"></div>
        <details id="tv7-adminbox" style="margin-top:8px;display:none">
          <summary style="cursor:pointer;font-size:12px;opacity:.8">Sets for everyone</summary>
          <input id="tv7-admin" type="password" placeholder="username:code" style="width:100%;box-sizing:border-box;margin:6px 0;padding:6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r)">
          <div style="display:flex;gap:6px">
            <input id="tv7-gset" placeholder="https://7tv.app/emote-sets/01..." style="flex:1;min-width:0;padding:6px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r)">
            <button id="tv7-gset-add" style="padding:6px 8px;background:var(--tv7-btn);color:var(--tv7-text);border:0;border-radius:var(--tv7-r);cursor:pointer">Add</button>
          </div>
          <div id="tv7-gsets" style="margin-top:6px;font-size:12px"></div>
        </details>
      </div>`;

    ['keydown', 'keyup', 'keypress'].forEach((t) => panel.addEventListener(t, stop, true));
    panel.querySelector('#tv7-head').prepend(logoImg('20px'));
    // Only shown once a key is saved. Otherwise: click the panel title 5 times quickly.
    const adminBox = panel.querySelector('#tv7-adminbox');
    const showAdminBox = () => { adminBox.style.display = 'block'; };
    if (GM_getValue('adminKey', '')) showAdminBox();
    let titleClicks = [];
    panel.querySelector('#tv7-head').addEventListener('click', () => {
      const now = Date.now();
      titleClicks = titleClicks.filter((t) => now - t < 2000).concat(now);
      if (titleClicks.length >= 5) { titleClicks = []; showAdminBox(); adminBox.open = true; }
    });

    const $ = (id) => panel.querySelector('#' + id);
    const status = (t) => { $('tv7-status').textContent = t; };
    let pickedSelector = null;

    // ---- Sign in on another client
    const myAccount = () => {
      const name = Object.keys(CONFIG.nameMap)[0] || GM_getValue('freeName', null);
      const token = name && getTokens()[String(name).toLowerCase()];
      return token ? { name, token } : null;
    };
    let siTimer = null;
    const refreshSignin = () => {
      const me = myAccount();
      $('tv7-si-out').style.display = me && CONFIG.registryUrl ? 'block' : 'none';
      $('tv7-si-in').style.display = CONFIG.registryUrl && !me ? 'block' : 'none';
    };
    $('tv7-si-get').onclick = async () => {
      const me = myAccount();
      if (!me) return status('Link your 7TV or save your name in Paint & badge first.');
      $('tv7-si-get').disabled = true;
      try {
        const r = await request('POST', CONFIG.registryUrl + '/signin/code', { name: me.name, token: me.token });
        $('tv7-si-val').textContent = r.code;
        $('tv7-si-code').style.display = 'block';
        clearInterval(siTimer);
        const tick = () => {
          const left = Math.max(0, Math.round((r.expires - Date.now()) / 1000));
          $('tv7-si-exp').textContent = left ? 'Type this on your other client within ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + '. Works once.' : 'This code has expired. Get a new one.';
          if (!left) { clearInterval(siTimer); $('tv7-si-val').style.opacity = '.35'; }
        };
        $('tv7-si-val').style.opacity = '1';
        tick();
        siTimer = setInterval(tick, 1000);
      } catch (e) {
        status('Couldn\'t get a code: ' + e.message);
      } finally {
        $('tv7-si-get').disabled = false;
      }
    };
    $('tv7-si-go').onclick = async () => {
      const code = $('tv7-si-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 6) return status('A sign-in code has 6 letters and numbers.');
      status('Signing in…');
      try {
        const r = await request('POST', CONFIG.registryUrl + '/signin', { code });
        setToken(r.name.toLowerCase(), r.token);
        if (r.id) {
          GM_setValue('nameMap', { [r.name]: r.id });
        } else {
          GM_setValue('freeName', r.name);
        }
        status('Signed in as ' + r.name + '. Reloading…');
        setTimeout(() => location.reload(), 1200);
      } catch (e) {
        status('Couldn\'t sign in: ' + e.message);
      }
    };
    panel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.id === 'tv7-si-input') $('tv7-si-go').click(); }, true);

    const refreshList = () => {
      refreshSignin();
      const mine = Object.keys(CONFIG.nameMap).map((n) => {
        const u = userData.get(n.toLowerCase());
        const src = (x) => (x === 'admin' ? ' (set by admin)' : x === 'you' ? ' (your pick)' : '');
        const info = u ? `paint: ${u.cos.paintName || 'none'}${src(u.cos.paintSrc)}, badge: ${u.cos.badgeName || 'none'}${src(u.cos.badgeSrc)}, personal emotes: ${u.personal.size}` : 'loading…';
        return `${n} (${info})`;
      });
      const shared = CONFIG.registryUrl ? `Shared list: ${registryCount} players` : 'Shared list: not set up (Tampermonkey menu → Set shared list URL)';
      $('tv7-links').textContent = (mine.length ? 'You: ' + mine.join('\n') + '\n' : 'Not linked yet.\n') + shared;
    };
    Object.keys(CONFIG.nameMap).forEach((n) => ensureUser(n.toLowerCase()).then(refreshList));

    // Pick: fill in your Protox name. The game shows your own name on your health bar and
    // profile card, so use that when it's there. Otherwise wait for a click on your name in chat.
    const NAME_OK = /^[^\s:]{1,32}$/;
    const ownShownName = () => {
      for (const el of document.querySelectorAll('#healthPlayerName, .navProfileName > span')) {
        if (el.closest('[data-tv7ui]')) continue;
        const t = (el.textContent || '').trim();
        if (NAME_OK.test(t)) return t;
      }
      return null;
    };
    $('tv7-pick').onclick = () => {
      const own = ownShownName();
      if (own) {
        $('tv7-name').value = own;
        pickedSelector = null;
        return status(`Filled in your Protox name: "${own}"`);
      }
      const before = $('tv7-name').value;
      status('Click your name in chat…');
      panel.style.display = 'none';
      const done = () => {
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
        panel.style.display = 'block';
      };
      const onKey = (e) => {
        if (e.key !== 'Escape') return;
        done();
        $('tv7-name').value = before;
        status('Pick cancelled.');
      };
      const onClick = (e) => {
        const el = e.target;
        e.preventDefault();
        e.stopPropagation();
        // Clicking 7Protox itself (to get back to this window) cancels, keeping what was typed.
        if (el.closest && el.closest('[data-tv7ui],[' + TILE_ATTR + ']')) {
          done();
          $('tv7-name').value = before;
          return status('Pick cancelled. You can type your Protox name instead.');
        }
        const name = (el.textContent || '').trim().replace(/:$/, '').trim();
        if (!NAME_OK.test(name)) return status('That isn\'t a name. Click your name in chat, or press Esc.');
        done();
        $('tv7-name').value = name;
        pickedSelector = selectorFor(el);
        status(`Picked "${name}"`);
      };
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKey, true);
    };

    $('tv7-save').onclick = async () => {
      const id = parse7tvId($('tv7-id').value);
      const name = $('tv7-name').value.trim();
      if (!id) return status('That doesn\'t look like a 7TV profile link or ID.');
      if (!name) return status('Pick or type your protox name first.');
      status('Checking 7TV account…');
      let u;
      try { u = await getJSON(API + '/users/' + id); } catch (e) { return status('7TV couldn\'t find that user ID.'); }
      const st = u.style || {};
      let msg = `7TV user "${u.display_name || u.username}"\npaint: ${st.paint_id ? 'yes' : 'none'}, badge: ${st.badge_id ? 'yes' : 'none'}`;
      if (CONFIG.registryUrl) {
        status(msg + '\nAdding you to the shared list…');
        try {
          const lower = name.toLowerCase();
          const r = await request('POST', CONFIG.registryUrl + '/link', { name, id, token: getTokens()[lower] || '' });
          if (r && r.token) setToken(lower, r.token);
          msg += '\nAdded to the shared list ✔';
        } catch (e) {
          // Some clients drop the server's message, so go by the status code too.
          if (e.status === 409 && /7TV account/.test(e.message)) return status(msg + '\nThat 7TV account is already linked to another Protox name. Unlink it there first (7PROTOX → Link 7TV & settings → Unlink), or ask an admin.');
          if (e.status === 409 || /already linked$/.test(e.message)) return status(msg + '\nThat Protox name is already linked, or that 7TV account is linked to another name. If it\'s yours, on the client where you set it up open 7PROTOX → Link 7TV & settings → Get a sign-in code, then type that code under Other clients here.');
          return status(msg + '\nShared list refused: ' + e.message);
        }
      }
      const map = {};
      map[name] = id;
      GM_setValue('nameMap', map);
      if (pickedSelector) GM_setValue('usernameSelector', pickedSelector);
      status(msg + '\nSaved, reloading…');
      setTimeout(() => location.reload(), 1200);
    };

    $('tv7-unlink').onclick = async () => {
      const names = Object.keys(CONFIG.nameMap);
      if (!names.length) return status('Nothing linked.');
      const name = names[0];
      const lower = name.toLowerCase();
      if (CONFIG.registryUrl && getTokens()[lower]) {
        try {
          await request('DELETE', CONFIG.registryUrl + '/link', { name, token: getTokens()[lower] });
        } catch (e) {
          return status('Shared list refused: ' + e.message);
        }
      }
      setToken(lower, null);
      GM_setValue('nameMap', {});
      status('Unlinked, reloading…');
      setTimeout(() => location.reload(), 1000);
    };

    const myName = () => Object.keys(CONFIG.nameMap)[0] || '';

    const renderSetList = (box, ids, onRemove) => {
      box.textContent = '';
      if (!ids.length) { box.textContent = 'None yet.'; box.style.opacity = '.6'; return; }
      box.style.opacity = '1';
      ids.forEach((id) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:3px 0';
        const label = document.createElement('span');
        label.textContent = id.slice(0, 10) + '…';
        setName(id).then((n) => { label.textContent = n; });
        const x = document.createElement('span');
        x.textContent = '×';
        x.style.cssText = 'cursor:pointer;opacity:.7;font-size:16px;padding:0 4px';
        x.onclick = () => onRemove(id);
        row.append(label, x);
        box.appendChild(row);
      });
    };

    const saveMySets = async (ids) => {
      const name = myName();
      const token = getTokens()[name.toLowerCase()];
      if (!CONFIG.registryUrl) return status('Shared list not set up.');
      if (!name || !token) return status('Link your 7TV account first.');
      status('Saving your emote sets…');
      try {
        await request('POST', CONFIG.registryUrl + '/sets', { name, token, sets: ids });
        status('Saved, reloading…');
        setTimeout(() => location.reload(), 900);
      } catch (e) { status('Couldn\'t save: ' + e.message); }
    };

    const saveGlobalSets = async (ids) => {
      const key = $('tv7-admin').value.trim();
      if (!CONFIG.registryUrl) return status('Shared list not set up.');
      if (!key) return status('Enter the key first.');
      GM_setValue('adminKey', key);
      status('Saving sets for everyone…');
      try {
        await request('POST', CONFIG.registryUrl + '/global', { sets: ids }, adminHeaders(key));
        status('Saved, reloading…');
        setTimeout(() => location.reload(), 900);
      } catch (e) { status('Couldn\'t save: ' + e.message); }
    };

    const refreshSets = () => {
      const mine = setsByName.get(myName().toLowerCase()) || [];
      renderSetList($('tv7-sets'), mine, (id) => saveMySets(mine.filter((x) => x !== id)));
      renderSetList($('tv7-gsets'), globalSetIds, (id) => saveGlobalSets(globalSetIds.filter((x) => x !== id)));
    };

    $('tv7-admin').value = GM_getValue('adminKey', '');


    shieldFromGame(panel);
    shieldFromGame(btn);
    const toggle = () => {
      const open = panel.style.display === 'none';
      if (open) applyTheme();
      if (open) refreshSets();
      panel.style.display = open ? 'block' : 'none';
      if (open) refreshList();
    };
    btn.onclick = toggle;
    $('tv7-close').onclick = () => { panel.style.display = 'none'; };
    document.body.appendChild(panel);
    document.body.appendChild(btn);
    refreshList();
    refreshSets();
    return { toggle, btn };
  }


  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  const LOGO_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAAVnUlEQVR42u2de7CVZb3HP2vtxR0NMEJFRBOVJK8YhqaURzNHT2Lqmcoy06bJVKTQLQRs5C4g6KQeps6pY+apU0527HI6npqTaTpleU27p4nKmFreUkD2Wm9/PM/TemEk1n7efVnv7/l+Z/agzN7Aet/n+f4u39+lkmUZgiCkiaoegSCIAARBEAEIgiACEARBBCAIgghAEAQRgCAIIgBBEEQAgiCIAARBEAEIgiACEARBBCAIgghAEAQRgCAIIgBBEEQAgiCIAARBEAEIgiACEARBBCAIgghAEAQRgCAIIgBBEEQAgiCIAARBEAEIgiACEAShEGoD9PdOB0YDdb2CfkcGDAZ+DLwAVPzvCSKAPkWHv/BHAz8AhunxDwga3vP7LnCq/28RsUKAfrE8FWC1v/zdevwD9s67gVOA2f7y1/RY0kQly7L+tP6nA7f4/656QhAGxgvIgC3AkcCvcu9IEAH07t/hvwYBDwAH+sOnBOTAou4v/d3Asf4dNZQPUAjQF39HAzgPmJyLQYWBRYcPBY4GOnOEIMgD6HXrvwvwCLCnrD/tpgg0/OWfBjyoUEAeQF9Y/8uA8bL+7WcA/K+DgS/4MA3lZkQAvXn5xwOX6PK3fSgwFVioUEAE0JvWJQO6gJGeAGRZ2pcE6sB84O2eEEQCygEUOlAN4K3Avf7/KyIAylAg9AhOGtwqVUAeAAUTTMt9XJnp8pemQGiKf28KBeQBFHInjwXu0EGirPUB7wJulyogAoj1Ku7EacwigPKFAhXgD8DhwKacXCgoBGgp9j9Dl7/UZ6IBTML1bdSl3sgD6GnJ70PA/ir6MREKvAe4TaGAPIBWrf/5wAHS/U0UCWXA54FRInMRwM4OS8MflPnK+psKBfYGrhahiwBaOSxzcPX+ihsxVSV4LjBTBULKAezo8mfAXri+8mEq+sGiKvAMcAjwXO73BXkAfyeAhcAIlfyaDQXGAdcqFJAH8HqJvynAfSr5NY1u3Oiws4GvSBUQAeSr/r6NGzAp3R/TswMAnvehwEaayV8hwRAgXP4Z/vI3dPnNy4INYAywPicLyttLOAdQAVZsZyEEzKsC/4wb8datfECaIUDNv/wzgZvl+icXCmTAy8BhwOMKBdIigHzJ74M0q/5EACRXJvx94N3eINTlBaYRAuRLfg/U5U86FDgRuFihQDoeQLD+u+Imx+yhGvHkJwpvxs0T/E2uZkAw6gGo5FfYfqLwCNxE4apqQGwTQL45ZLZcfyEnBR+DG/2uZLBxAsiABWjKr7DtuagDV+AKhJQPMJwDmALcr5JfgdefKHwvbqx4ponC9jyACrAETfkVduwFTPUeokIBgx7AFOAeXLuv1kcJ7EAVyIDpwM/VMGTLA3gM+F9VfQk7kYhrwBeBITIUtgjgVWDldvPiBOH1QoGDgaUKBWwRQId36z6bUwQEYUckMAe3HEZjxIzkAMKl3xWX7X2zqgAF/rEq8FvgCJrLRWQ0SuwBhMKfF3EtwAoDhJ3tGTwAt1xERWPGegGqwP/gmkE0I07gH6gCHcBJwP9JFbDRDhxKgg8DfqYacKGFicIb/Hl5SaFA+duBA6s/ANyUS/oIwo4SghOBdQoF7EwECgnBcbihIG/so2WjAqYGiJwGfEuhQPlnAoa4/2mgS33gQosDRdd7YyH1yMBQ0ODOfRFXH1ATqws78Rj3xNWRKHFsgABC7LAVuAgn+2g6sMBOxoh9AHh/btGIUOKx4CG2+ylwg2I7oUUF6VrcODlNlDKyHBRgLC4hOFYJQaEFo3ErbuOwjEbJl4MGrfdPwGdy8Z6+4r5SCQVOwy0XUcNQyT2A/IutAHcB0/RohZ0YDXDLRQ7FFQqpzbzkBBB6A94EvEUzA6MI9DXgctzqLeuWcfvlIpKSBwC1Ptge+4z/EuLwRCJqSoj9TwQ+BVwdmQ+oKIR4XXLN+psA8i9ECcD4fYuDSa9p6FTgmkjSy3IStDCAHkD+hSirG0ecKe3Xy3Kf+bKIQbPhe4fj2tOH6wj9HdfjenUGhACE3tm4k4KbGuYH3hfh/odGo0uAWTo22+A2EUB5L393Ita/CjwPLIoYLhMShhNwSdOtGkC6jVe1ZSBDACH+5WXA6AQOc+gjWQlsjLD+QTJcghtRp1qCbQmg0p+FQAK9lhE/EjjdeN98aAT6PXBdhPwXntU04MO6/Ax4JaDQe7gKpwJYTgQGK3U5blho7GzJq3TxRQCWrP8ZwAzjFi18ttuBWyJc//D9Z+JGjsv6iwAoe9Ivw61buzKBnYt52S/2WQ0HVmk/pQjAUnvsHGCS8UEZofX3BuL2BoZndTFuJ4WGirRZL4AQPyXnl8BIw9OVg8LxMm7J7EZ61vyTf1YP4zL/mkS94/xKmL0oD6AE7v9Sf6Atu7TB+q8EnorI/IdntQQYJfdfIQBGEn/TgY8YT2YFSfNRmnslY2S/qcA5Gi0uArCEFQm8g2Ct51JM9luLK1xTzCoCMGH9zwTemYjsdwdwcwHZ73TsS6QigITi/hHAGsl+LUukqxX3iwAsyX6zgX2MT8Xt9p/tRuCegrLfJMl+kgGtyH57A7/wXoB12e+vONnvKeJkvz1wst8bJPtJBrTi/q8AdklE9lsFPFlA9luM646U+68QAAuJv6NwW3FSkP0ew435ipX9Dgc+KtlPBGBpAMa6hGS/ecCrOXeeyG4/xagigNJb/waud/3oRGS/O4Gv5ZaA9NT6zwSOl+wnArAS9+8CLEtE9msAnQWe1VB1+4kArMl+C4C9jEtZQfb7MvCTyKKfBm7T9AGS/SQDWpH99sVJWUMSkP1ewcl+T0bIfuC2Sj2Ca/iR7CcZ0IT7fyWums2ySxus9RrcZqMY2S8M+RyjtXIKATAi+x0PnJWA7FcF/ohr2Onp5Q/z/Q9Fsp8IwJArVsPVsKfids7HyX497far5GS/mpJ/IgArst/5uB72FGS/HwNfyX32nnpK7wVOkOwnArAS94/BlbGmEMs2cCO+6eFWY8l+IgCzst88YFyuAhCjsl+Ht/x3F+j2+yQwWbKfZEArst9k3LLLwQnIfpuAg3CZ/xjZbyxO9hstgyQZ0Ir7v8a7tSnIflcBGyJi/2D9rwB2M+4pKQQgLdnvlERkvw2e7KoRFX/dwMHAx+T6iwCsWP6hwNUJJLPC51uAq/yLHfK5Bsl+IgBDst/HgEMS2O7TgUv63VRgyOepwEmS/UQAVrL+Y4GFxmW/LPdrZ4TVD57CECT7iQCMtb8uxjWyWE5mhRLdrwJ3Fej2uwCnHCj2lwxoIvE3Bbjf/7912W+zv7wbImW/3XB7EMfIAEkGtII1wKBEZL91wOMFuv0WAW+U7KcQwIr1fy9wckKy36oCQz7fCnxcrr8IwIrsNxi37dZ6DBU8my7cnP/YIZ+rE/CURAAJZf5n5ZJZ1rv9foIb9RUr+52SgKckAkio3n88TdkvhWd4Wc7tzyI8pSs13lsEYEn2WwDsmsB2nw7g67h+/1jZ7xM+/tekHxEAFhJ/RwDnGbf+gdhexfX697TcN4RJuyVQICUCSAzrvFubwm6/a3Cz/mJlvy4k+4kADFn/s4AZiez2e4I42S90Bx6Eq/qT7CcCMCH7jcBJWal0+3UBL0XIfuHZrEKynwjAULffbGCfRLr97qGY7HcyruNPsp8IoPTPpw7sjeuAS0n2q0fIfnirL9lPBGDK/V9OOrLfN4A7Clj/j9OciyDrLwIofeJvOvDBhGS/zsjlHg1cl98iyX4iACuXokpz3VUKst+1wKORmf8GTvMfq8y/CMBK4u8j3gNIodvvSVxzUxHZ75Ny/UUAVuL+kbix1dZlrEAAi4AXC8h+K7FfICUCSKjbrxOX/bcu+9WAe4EbCyT+TsLNRpDsJwIwcfn3Ay5NKJadg5vVT4Tsl8oWZBFAQu7/QmBYIrLfN4EfRe72q9Mchy7rLwLAgux3DPAh48msorJfyBOMxk1EVrOPCMDMpViXgCULst91wO8jdvsF3X8+bhx6XYk/EYAF2e8cYFrugmA4678RV7Ibq/lPBi6S7CcCsBL3j8nVsFcSKHDqAp6P7PXP/LMaItlPBGDF+ncCuyfS7fcA8CX/Obsj8iQn4pZPKPEnAjDR7TcJuDgh2e/T/uL3xHIHy9+BW4aCLL8IwIr7vxYYnojsdyvww0jZrwGcDxxqPE8iAkhI9jsB+1Vsgdg2Fez2Gw0sUdwvArBi+Qcl4s4Ga3098NsI2a/DP6+5wDh1+9lBLfHY/0LgsES6/Z6m2e0XU/F3IG4bUm9e/iySvNvVyyrdZ6klLvvNT8CahcRdF/AX/867I9z/FcBQ/7O1XnwXls6VPIASWf8u787WE5D9HgL+I8L6hzzJ8cD7ct2DvUVMmyJ+bmgbvq/Xekiq4dkOEQEMTLffFJrDK1Lq9utJ7F/JFQ1d1QchyR+Bo3Pjw1p1oX9IcynrQL+74A0tBT7foncVSPXduMnLAxp+1hLd7Rdm1qdg/b8N/CCy178bJ/sd3gcHtdvnJXqKrW34rF8AnunhzzynEIABkf1Ow62rTkH220xT9iNS9lvaR7JfJeeRVCLmELRbKF3poQcwSATQ/4m/wYnU+4dY/V+BX0ck/oL1vxzYo5cTf9sTVVYgi95OhJtt93la+V7VAfRz7H8hroutYbzbr8O7pCsKyH7705T9VO+vQqDSX/49aa6qriYw12AR8OfIIZ8ZrmZgmKr+RABW3P/FPqZtJFDv/wvg3wvIfjOAM9TtJwLASOJvKvBRf/lriez2646o+Q9FQ2t1NUQAlrAuV89uFd052e+2CNmv5gnyw54wZf1FACas/+nAcQnIflVgCzCvgOw3ClimuF8EYCXuH47r9ktlu8964JHIop8wFWm8ev1FAFYy/5fglnw0Ehjy+RxujXms7Lcfkv1EAIbKfXfHJcOyhGS/5yKHfYQhnyPk/osALHymzFtD67JfsNYP45pRqhGDPurAsUj2EwFgJ/F3JHBuAu5ssPSdxMl+4Zmtk9UXAVjCqogKOEpa9PNd4HsFNvue7QlT1l8EYML6n40bYJFCt99W3Jy+2Lj/DUj2EwFgR/YbiathzxIZ8rnex/8xsX8DlySdINlPBGBJ9ptgXPYL5bp/9tY7ZrNvHdjXPy/JfiIAE5d/X1z/uvVuv6BqLAaeLbjbb6RxlURIgADCgV4G7GLc/Q/k9kvgcwVkv2OAsxJqjhKMEkA40McB708gkx3I7XLcJNpY2W9t5M8KIoC2JIF1CSSxArl9D/hOZLdfHfggcJRkP6HsBNCRO9BTE5H9wpw+Inf77UrfDfkURAD9HvePIi3Z73O4aT893e0XcgWXAhMl+wllJ4BwoOfi2lety35V3FqvxREVjuFZTQQ+JdlPKDsBBOu3H3BxIrJf1bvuz+bc+VjZT+6/UHoPIMMN+hhu/EDXc7Lf+si13nVgOk2VRK6/UFoCCAf6BNyorxQy2RXcmK8tkQs0qmw75FPWXyglAVRyZbArE3g3gdxuA75VUPabLtlPKPtqsFDD/gnst6/mZb/OAlORRra57Nfh/11lL0oKew5bmTzd0U7Gt1ayKT+jgCWJDPnswMl+D0VY/0CWlwL79OFuv6KfcWvkz7UbNvvn3co7Ct/zigigZwxbxxXBjDVu/UNzzl+AKwrIfhOAOW0o+wXiHg/ckiPzrEWvZp82ymWE53oB8E+53QqtfI492sETqJVI9nsLMDuR3X4duMWez0Rs9g0HbKUPAdot8x8u7ghcIrfon9MOn+UQ/1W6z1Er0aVYAQw1LmWFz/Zr4PoCu/3ejkv+tbunVCcuHKy0odeWRVz8qkKA1g70ycDMxGS/zT3U/Su5X9eUJEfSITVN//CdyX5DSGNZZSC37wP/XSDx9wHgHZL9hLITQLB+5/n4PwXZr0687BdWoWnIp1B6AgiZ7DfhNt40Etnt9wXggUjrH7r99k0gUSoYJ4CQyb4CGGd8vVcgt+c92cXKfnt5AtDlF0pNACGWPQg4PxHZr4qT7Z4uMORzOfZnIgoJEEA4vGuBwYkM+fwNcF0B2e8o4EPq9hPKTgDhQM8E3pPQkM95wKaImvjwvatz71LWXyglAYTDPyyhMV8dwP8D34zc7dfA9fkfJ9lPKDsBhAM9C5icwJivSq5hpwhZLlfcL5SdAELia3fcnL9UZL8bgPsLWP9PA29W5l8oOwEE2W8ZruU3BdnvBaCrwG6/8aSxCk0wTgDB+k3DVf2lIvutAjYWkP2WItlPMEAAwfpdmTvc1mW/3wGfLbDb723AOZL9hLITQIhlzwDelZjs92qBUVirc89J1l8oJQGEwz8SV/STiux3O/CNyMRfHfgX4J2S/YSyE0Be9puYgOwXSGBOAbIcihuMorhfKDUBVHFjriaSRiY7zOW7EbivQLffbNxGJGX+hVITQLBey3Ebay1btCwn+y2MlP3CEMl5uvxC2Qkg6NgTfDybJbLbbw3wVMR6r0AYSzxZNuT+C2UmgHDhn8WNvir7UohWLv8fgGsKdPsdCZzr/7yajq1QdgIAN/TyQuDBiCEYZXP/5xIn+4XvXeUvfqYjK1jIAYSk2LM0B35mRmW/O4mT/Wq5GonjJfsJ1mTA4B7/F3CrQS+gkmvYySJ/diiuQlKyn2COAMKl2Opd5JcNeQLd/tneBPy8gOw3C5ikzL9gtRQ4JLXCJpxKmy5/jElyvggsiJT9MiT7CYk0A4WGlmW4kdjVkpNAPSf7PRHZ7RcmIo+S7Cek0A1Ywa1LnpU77FmJK/4eoyn7xXT7HYFrja5L9hNSGAiSz5j/W4m9gLzs90qBGoc1uvhCajMBQ+zcCTxaQhIIJHYXcHOBbr+ZSPYTEiSAkOx6gbjkGW0i+82JlP1Ct99qyX5CqnsBur3V+yrwnQgrOtCJv/8EflpA9rsQ2F+TfoSUNwMF63kBTkprd2kwWOuXCsh+odvvM7lEoiAkSQDhAjyJa59t9wrBfLffhgJDPruAMZL9BG0HbibArgd+1MahQLj8j1NM9juM5iJUZf+FfkOtBLr6RbgpOtU2tI7hws4F/hrR609uyOegXAmxuv6EIuGzCQIIRTAP43YFdrUpgd4NfK2g7Hfidu9DIYBAgUlbFSseQMiGLwVmAAe3UW18+LctKNDtN8L//Ev+94b14kGoA1v6UE4VSRWwvH1cS9Pd8kvMstJ4m4NwI7HaaZNxzbv+rxTQ/ScArwGDgdG9eAg201RRhHSIqAr8qdUzWSYCEASBNFQAQRBEAIIgiAAEQRABCIIgAhAEQQQgCIIIQBAEEYAgCCIAQRBEAIIgiAAEQRABCIIgAhAEQQQgCIIIQBAEEYAgiAAEQRABCIIgAhAEQQQgCIIIQBAEEYAgCCIAQRBEAIIgiAAEQRABCIIgAhAEQQQgCEJZ8DcticgMeK8Q4AAAAABJRU5ErkJggg==';

  function logoImg(w, h) {
    const img = document.createElement('img');
    img.src = LOGO_URL;
    img.alt = '7Protox';
    img.draggable = false;
    img.style.cssText = 'width:' + w + ';height:' + (h || w) + ';object-fit:contain;display:block;flex:0 0 auto;';
    return img;
  }

  function findClientTile() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName.toUpperCase()) || p.closest('[' + NAME_DONE + '],[' + TILE_ATTR + ']')) return NodeFilter.FILTER_REJECT;
        return /client/i.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    while (walker.nextNode()) {
      let el = walker.currentNode.parentElement;
      while (el && el !== document.body && !/^download\s*client$/.test(norm(el.textContent))) {
        if (norm(el.textContent).length > 40) { el = null; break; }
        el = el.parentElement;
      }
      if (!el || el === document.body) continue;
      while (el.parentElement && el.parentElement !== document.body && /^download\s*client$/.test(norm(el.parentElement.textContent))) {
        el = el.parentElement;
      }
      if (el.offsetWidth > 0) return el;
    }
    return null;
  }

  function placeBelow(src, tile) {
    const parent = src.parentElement;
    const pcs = getComputedStyle(parent);
    const disp = pcs.display;
    if (disp.includes('grid')) {
      parent.appendChild(tile);
      tile.style.gridColumn = '-2 / -1';
      return;
    }
    if (disp.includes('flex') && pcs.flexWrap === 'nowrap' && pcs.flexDirection.startsWith('row')) {
      const row = parent.cloneNode(true);
      row.setAttribute(TILE_ATTR, 'row');
      row.setAttribute(NAME_DONE, '1');
      [row, ...row.querySelectorAll('*')].forEach((e) => {
        e.removeAttribute('id');
        e.removeAttribute('href');
        e.removeAttribute('onclick');
      });
      const idx = [...parent.children].indexOf(src);
      [...row.children].forEach((k, i) => {
        if (i === idx) k.replaceWith(tile);
        else { k.style.visibility = 'hidden'; k.style.pointerEvents = 'none'; }
      });
      const prev = parent.previousElementSibling;
      if (prev) {
        const gap = parent.getBoundingClientRect().top - prev.getBoundingClientRect().bottom;
        if (gap > 0 && !parseFloat(getComputedStyle(parent.parentElement).rowGap)) row.style.marginTop = gap + 'px';
      }
      parent.after(row);
      return;
    }
    if (disp.includes('flex')) {
      const spacer = document.createElement('div');
      spacer.setAttribute(TILE_ATTR, 'spacer');
      spacer.setAttribute(NAME_DONE, '1');
      spacer.style.cssText = `width:${src.getBoundingClientRect().width}px;height:0;visibility:hidden;flex:0 0 auto;`;
      spacer.style.margin = getComputedStyle(src).margin;
      parent.appendChild(spacer);
      parent.appendChild(tile);
      return;
    }
    parent.appendChild(tile);
    if (getComputedStyle(src).position === 'absolute') {
      tile.style.position = 'absolute';
      tile.style.left = src.offsetLeft + 'px';
      tile.style.top = (src.offsetTop + src.offsetHeight + 12) + 'px';
    }
  }

  function injectTile(onClick) {
    if (document.querySelector('[' + TILE_ATTR + ']')) return true;
    const src = findClientTile();
    if (!src) return false;

    const tile = src.cloneNode(true);
    tile.setAttribute(TILE_ATTR, '1');
    tile.setAttribute(NAME_DONE, '1');
    [tile, ...tile.querySelectorAll('*')].forEach((e) => {
      e.removeAttribute('id');
      e.removeAttribute('href');
      e.removeAttribute('target');
      e.removeAttribute('onclick');
    });

    const w = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (w.nextNode()) texts.push(w.currentNode);
    texts.forEach((t) => {
      if (/download/i.test(t.nodeValue)) {
        t.nodeValue = '';
        if (t.parentElement && !t.parentElement.textContent.trim()) t.parentElement.style.display = 'none';
      }
      t.nodeValue = t.nodeValue.replace(/client/i, '7PROTOX');
    });

    const oldIcon = tile.querySelector('svg, img');
    const srcIcon = src.querySelector('svg, img');
    if (oldIcon && srcIcon) {
      const r = srcIcon.getBoundingClientRect();
      const iw = (r.width || 40) + 'px';
      const ih = (r.height || 40) + 'px';
      const img = logoImg(iw, ih);
      img.setAttribute('class', oldIcon.getAttribute('class') || '');
      oldIcon.replaceWith(img);
    }

    tile.style.cursor = 'pointer';
    tile.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(tile); }, true);
    placeBelow(src, tile);
    updateDot(tile, 14);
    return true;
  }

  // Runs fn once the player isn't in a match (mouse not locked) and the browser is idle,
  // so heavier work never lands in the middle of gameplay.
  function whenCalm(fn) {
    const go = () => {
      if (mouseLocked() || document.visibilityState === 'hidden') { setTimeout(go, 3000); return; }
      if (window.requestIdleCallback) requestIdleCallback(() => fn(), { timeout: 2000 }); else setTimeout(fn, 50);
    };
    go();
  }

  function keepTile(ui, menu) {
    let pending = false;
    let tileEl = null;
    let checkTile = true;
    let dotFor = null;
    const dirty = new Set();
    const tileHere = () => (tileEl && tileEl.isConnected) || !!(tileEl = document.querySelector('[' + TILE_ATTR + ']'));
    const check = () => {
      pending = false;
      if (checkTile && !tileHere()) {
        let ok = false;
        try { ok = injectTile((el) => menu.toggle(el)); } catch (e) { console.warn('[7TV] tile error', e); }
        const want = ok ? 'none' : 'block';
        if (ui.btn.style.display !== want) ui.btn.style.display = want;
        if (ok) { tileEl = document.querySelector('[' + TILE_ATTR + ']'); dotFor = null; }
      }
      checkTile = false;
      if (latestVersion && dotFor !== latestVersion + (tileEl ? '1' : '0')) {
        dotFor = latestVersion + (tileEl ? '1' : '0');
        if (tileEl) updateDot(tileEl, 14);
        updateDot(ui.btn, 10);
      }
      styleNow();
    };
    // Style new names right away. Mutation callbacks run before the browser draws the next
    // frame, so a name never shows unpainted (for example when chat is rebuilt each match).
    const styleNow = () => {
      if (!dirty.size) return;
      const roots = [...dirty];
      dirty.clear();
      try {
        if (roots.length > 40) applyNamesEverywhere();
        else for (const r of roots) applyNamesEverywhere(r);
        if (clanStyled.size) sweepClans();
        if (roots.length > 40) applyClans(document.body);
        else for (const r of roots) applyClans(r);
      } catch (e) { console.warn('[7TV] name styling error', e); }
    };
    applyNamesEverywhere();
    check();
    const schedule = (ms) => { if (!pending) { pending = true; setTimeout(check, ms); } };
    // 7Protox's own elements, including the emote images it puts in chat, never hold names.
    const ours = (n) => n.nodeType === 1 && (n.hasAttribute(NAME_DONE) || n.hasAttribute(TILE_ATTR) || n.hasAttribute('data-7tv-emote') || (n.classList && n.classList.contains('tv7-stack')));
    new MutationObserver((muts) => {
      let touchedStyled = false;
      let relevant = false;
      for (const m of muts) {
        const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (!el) continue;
        if (m.type === 'characterData') {
          // HUD counters (FPS, ping, timer…) land here. Numbers can't be names, so skip them
          // before anything else; only names we know are worth a look.
          const v = m.target.nodeValue || '';
          if (/^[\s\d.,:%\/-]*$/.test(v) || / (FPS|KB\/s|PKT\/s|ms)$/i.test(v)) continue;
          if (clans.size && (v.indexOf('[') >= 0 || el.closest('[' + CLAN_ATTR + ']'))) { dirty.add(el); relevant = true; }
          if (el.closest('[' + NAME_DONE + ']')) { if (!el.closest('[' + TILE_ATTR + ']')) touchedStyled = true; continue; }
          const k = cleanName(v);
          if (k && (isKnown(k) || (reserved.has(k) && hasRecord(k)))) { dirty.add(el); relevant = true; }
          continue;
        }
        // Text changed inside a name we styled: check whether it still shows that player.
        if (el.closest('[' + NAME_DONE + ']')) {
          if (!el.closest('[' + TILE_ATTR + ']')) touchedStyled = true;
          continue;
        }
        if (m.removedNodes.length && !(tileEl && tileEl.isConnected)) { checkTile = true; relevant = true; }
        for (const n of m.addedNodes) {
          if (ours(n)) continue;
          if (n.nodeType === 3) {
            const k = cleanName(n.nodeValue || '');
            if (k && isKnown(k)) { dirty.add(el); relevant = true; }
          } else if (n.nodeType === 1) {
            dirty.add(n);
            relevant = true;
            if (!(tileEl && tileEl.isConnected)) checkTile = true;
          }
        }
      }
      if (touchedStyled) sweepStale().forEach((e) => dirty.add(e));
      styleNow();
      if (relevant && checkTile) schedule(400);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    // A full look over the page now and then, only outside matches and when the browser is idle.
    setInterval(() => whenCalm(() => applyNamesEverywhere()), 20000);
  }

  function chatInputMatches(el) {
    if (!el || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return false;
    if (el.closest('[' + NAME_DONE + ']')) return false;
    if (el.tagName === 'INPUT' && el.type && !/^(text|search)$/i.test(el.type)) return false;
    if (CONFIG.chatInputSelector) {
      try { return el.matches(CONFIG.chatInputSelector); } catch (e) { return false; }
    }
    if (CONFIG.chatSelector) {
      const c = document.querySelector(CONFIG.chatSelector);
      if (c && (c.contains(el) || (c.parentElement && c.parentElement.contains(el)))) return true;
    }
    const hint = [el.placeholder, el.name, el.id, typeof el.className === 'string' ? el.className : '', el.getAttribute('aria-label')].join(' ');
    return /chat|message|msg|\bsay\b/i.test(hint);
  }

  const isVisible = (el) => { const r = el.getBoundingClientRect(); return r.width > 20 && r.height > 10; };

  let chatInput = null;
  document.addEventListener('focusin', (e) => { if (chatInputMatches(e.target)) chatInput = e.target; }, true);

  function currentChatInput() {
    if (chatInput && chatInput.isConnected && isVisible(chatInput)) return chatInput;
    const found = [...document.querySelectorAll('input, textarea')].find((el) => chatInputMatches(el) && isVisible(el));
    if (found) chatInput = found;
    return found || null;
  }

  function insertIntoInput(input, text) {
    input.focus();
    const val = input.value || '';
    const start = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
    const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
    const before = val.slice(0, start);
    const after = val.slice(end);
    const ins = (before && !/\s$/.test(before) ? ' ' : '') + text + ' ';
    const next = before + ins + after;
    if (input.maxLength > 0 && next.length > input.maxLength) return false;
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, next);
    const pos = (before + ins).length;
    try { input.setSelectionRange(pos, pos); } catch (e) {}
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function pickerGroups() {
    const groups = [];
    const mine = Object.keys(CONFIG.nameMap)[0];
    const me = mine && userData.get(mine.toLowerCase());
    if (me) me.ownSets.forEach((x, i) => {
      const list = [];
      for (const e of (x.set && x.set.emotes) || []) { const info = emoteInfo(e, x.title); if (info) list.push(Object.assign({ name: e.name }, info)); }
      if (list.length) groups.push({ title: x.title, order: 0 + i / 100, emotes: list });
    });
    const all = groups.concat(pickerSets).sort((a, b) => a.order - b.order);
    const byName = new Map();
    for (const g of all) for (const e of g.emotes) if (!byName.has(e.name)) byName.set(e.name, e);
    const pickNames = (names) => names.map((n) => byName.get(n)).filter(Boolean);
    const favs = pickNames(getFavs());
    const recent = pickNames(getRecent());
    const top = [];
    if (favs.length) top.push({ title: 'Favourites', order: -2, emotes: favs, special: true });
    if (recent.length) top.push({ title: 'Recently used', order: -1, emotes: recent, special: true });
    return top.concat(all);
  }

  function buildPicker() {
    const keep = (e) => { if (e.target.id !== 'tv7p-search') e.preventDefault(); };

    const btn = document.createElement('div');
    btn.setAttribute(NAME_DONE, '1');
    btn.title = '7Protox emotes';
    btn.style.cssText = 'position:fixed;z-index:2147483646;width:26px;height:26px;display:none;align-items:center;justify-content:center;border-radius:var(--tv7-r);cursor:pointer;color:#fff;opacity:.85;';
    btn.appendChild(logoImg('18px'));
    btn.addEventListener('mouseenter', () => { btn.style.background = 'rgba(255,255,255,.12)'; btn.style.opacity = '1'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; btn.style.opacity = '.85'; });
    btn.addEventListener('mousedown', keep);

    const pop = document.createElement('div');
    pop.setAttribute(NAME_DONE, '1');
    pop.style.cssText = 'position:fixed;z-index:2147483647;width:340px;height:380px;display:none;flex-direction:column;background:var(--tv7-panel);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);box-shadow:0 8px 30px rgba(0,0,0,.6);font:13px var(--tv7-font);overflow:hidden;';
    pop.innerHTML = '<div id="tv7p-top" style="display:flex;align-items:center;gap:8px;padding:8px;border-bottom:1px solid var(--tv7-line)"><input id="tv7p-search" placeholder="Search emotes" autocomplete="off" style="width:100%;box-sizing:border-box;padding:7px 9px;background:var(--tv7-row);color:var(--tv7-text);border:1px solid var(--tv7-line);border-radius:var(--tv7-r);font:inherit;outline:none"></div><div id="tv7p-list" style="flex:1;overflow-y:auto;padding:0 8px 8px"></div><div id="tv7p-foot" style="padding:6px 10px;border-top:1px solid var(--tv7-line);color:var(--tv7-dim);font-size:12px;min-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Type to search · arrows to move · Enter to insert</div>';
    pop.querySelector('#tv7p-top').prepend(logoImg('22px'));
    pop.addEventListener('mousedown', keep);
    shieldFromGame(pop);
    shieldFromGame(btn);
    ['keydown', 'keyup', 'keypress'].forEach((t) => pop.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t === 'keydown' && e.key === 'Escape') { e.preventDefault(); close(); }
    }));

    const search = pop.querySelector('#tv7p-search');
    const list = pop.querySelector('#tv7p-list');
    const foot = pop.querySelector('#tv7p-foot');
    let target = null;

    let cells = [];
    let sel = -1;

    const setSel = (i) => {
      if (!cells.length) { sel = -1; return; }
      if (sel >= 0 && cells[sel]) { cells[sel].el.style.background = 'transparent'; cells[sel].el.style.outline = ''; }
      sel = Math.max(0, Math.min(cells.length - 1, i));
      const c = cells[sel];
      c.el.style.background = 'var(--tv7-hover)';
      c.el.style.outline = '2px solid var(--tv7-on)';
      c.el.style.outlineOffset = '-2px';
      try { c.el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
      foot.style.color = '';
      foot.textContent = c.name + ' · ' + c.group + (getFavs().includes(c.name) ? ' · ★ right-click to unfavourite' : ' · right-click to ★ favourite');
    };

    const moveVertical = (dir) => {
      if (sel < 0) return setSel(0);
      const cur = cells[sel].el.getBoundingClientRect();
      const cx = cur.left + cur.width / 2;
      let best = -1;
      let bestRowTop = null;
      let bestDx = Infinity;
      cells.forEach((c, i) => {
        const r = c.el.getBoundingClientRect();
        const below = dir > 0 ? r.top > cur.top + 4 : r.top < cur.top - 4;
        if (!below) return;
        if (bestRowTop === null || (dir > 0 ? r.top < bestRowTop - 4 : r.top > bestRowTop + 4)) { bestRowTop = r.top; bestDx = Infinity; best = -1; }
        if (Math.abs(r.top - bestRowTop) <= 4) {
          const dx = Math.abs(r.left + r.width / 2 - cx);
          if (dx < bestDx) { bestDx = dx; best = i; }
        }
      });
      if (best >= 0) setSel(best);
    };

    const choose = (c, keepOpen) => {
      let inp = target && target.isConnected && isVisible(target) ? target : currentChatInput();
      if (!inp) {
        const done = () => { recordRecent(c.name); foot.textContent = 'Copied "' + c.name + '", paste it in chat'; };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c.name).then(done, () => { foot.textContent = 'Open chat first'; });
        else foot.textContent = 'Open chat first';
        return;
      }
      if (!insertIntoInput(inp, c.name)) { foot.textContent = 'Message too long'; return; }
      recordRecent(c.name);
      target = inp;
      if (keepOpen) { search.focus(); return; }
      close();
    };

    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); setSel(sel + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setSel(sel - 1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); moveVertical(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveVertical(-1); }
      else if (e.key === 'Tab') { e.preventDefault(); setSel(sel + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (sel >= 0 && cells[sel]) choose(cells[sel], e.shiftKey);
      }
    });

    const render = () => {
      const q = search.value.trim().toLowerCase();
      list.textContent = '';
      cells = [];
      sel = -1;
      let total = 0;
      for (const g of pickerGroups()) {
        if (q && g.special) continue;
        const items = q ? g.emotes.filter((e) => e.name.toLowerCase().includes(q)) : g.emotes;
        if (!items.length) continue;
        const h = document.createElement('div');
        h.textContent = g.title;
        h.style.cssText = 'position:sticky;top:0;background:var(--tv7-panel);padding:8px 2px 6px;font-weight:600;font-size:12px;color:var(--tv7-dim);text-transform:uppercase;letter-spacing:.03em;z-index:1';
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(40px,1fr));gap:2px';
        for (const e of items) {
          const cell = document.createElement('div');
          cell.title = e.name;
          cell.style.cssText = 'height:40px;display:flex;align-items:center;justify-content:center;border-radius:var(--tv7-r);cursor:pointer';
          const img = document.createElement('img');
          img.src = PREFS.stillEmotes && e.animated ? e.still : e.url;
          img.alt = e.name;
          img.loading = 'lazy';
          img.style.cssText = 'max-width:34px;max-height:32px;pointer-events:none';
          cell.appendChild(img);
          const entry = { el: cell, name: e.name, group: g.title };
          const idx = cells.length;
          cells.push(entry);
          cell.addEventListener('mouseenter', () => setSel(idx));
          cell.addEventListener('click', (ev) => choose(entry, ev.shiftKey));
          cell.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            const on = toggleFav(e.name);
            const keep = list.scrollTop;
            render();
            list.scrollTop = keep;
            foot.textContent = (on ? '★ Added ' : 'Removed ') + e.name + (on ? ' to favourites' : ' from favourites');
          });
          if (getFavs().includes(e.name) && !g.special) {
            cell.style.position = 'relative';
            const star = document.createElement('span');
            star.textContent = '★';
            star.style.cssText = 'position:absolute;top:1px;right:3px;font-size:9px;color:#fbbf24;pointer-events:none';
            cell.appendChild(star);
          }
          grid.appendChild(cell);
          total++;
        }
        list.append(h, grid);
      }
      if (!total) {
        const none = document.createElement('div');
        none.textContent = q ? 'No emotes match "' + search.value + '"' : 'No emotes loaded yet';
        none.style.cssText = 'padding:30px 0;text-align:center;color:var(--tv7-dim)';
        list.appendChild(none);
        foot.textContent = defaultFoot;
      } else {
        setSel(0);
        list.scrollTop = 0;
      }
    };
    search.addEventListener('input', render);
    const defaultFoot = 'Type to search · arrows to move · Enter to insert';
    function showLockHint() {
      if (mouseLocked()) { foot.textContent = 'Type to search · arrows to move · Enter to insert'; foot.style.color = '#fbbf24'; }
    }
    document.addEventListener('pointerlockchange', () => { if (isOpen()) showLockHint(); });

    const place = () => {
      const r = btn.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - 348, r.right - 340));
      let top = r.top - 388;
      if (top < 8) top = Math.min(window.innerHeight - 388, r.bottom + 8);
      pop.style.left = left + 'px';
      pop.style.top = Math.max(8, top) + 'px';
    };

    const placeAt = (el) => {
      const r = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - 348, r.right - 340));
      let top = r.top - 388;
      if (top < 8) top = Math.min(window.innerHeight - 388, r.bottom + 8);
      pop.style.left = left + 'px';
      pop.style.top = Math.max(8, top) + 'px';
    };

    const open = (typingIn) => {
      target = typingIn || currentChatInput();
      search.value = '';
      render();
      showLockHint();
      if (btn.style.display !== 'none') place();
      else if (target && isVisible(target)) placeAt(target);
      else { pop.style.left = Math.max(8, (window.innerWidth - 340) / 2) + 'px'; pop.style.top = Math.max(8, (window.innerHeight - 380) / 2) + 'px'; }
      pop.style.display = 'flex';
      list.scrollTop = 0;
      if (cells.length) setSel(0);
      setTimeout(() => { if (isOpen()) search.focus({ preventScroll: true }); }, 0);
    };
    function close() {
      pop.style.display = 'none';
      if (target && target.isConnected) target.focus();
    }
    const isOpen = () => pop.style.display !== 'none';

    btn.addEventListener('click', () => (isOpen() ? close() : open()));
    pickerApi = { open, close, isOpen };
    document.addEventListener('mousedown', (e) => {
      if (isOpen() && !pop.contains(e.target) && !btn.contains(e.target)) { pop.style.display = 'none'; }
    }, true);

    const setStyle = (k, v) => { if (btn.style[k] !== v) btn.style[k] = v; };
    setInterval(() => {
      // In a match, measuring the page forces the browser to lay it out again mid-frame.
      // Skip it unless you're actually typing in chat or the picker is open.
      const typing = document.activeElement && chatInputMatches(document.activeElement);
      if (mouseLocked() && !typing && !isOpen()) { setStyle('display', 'none'); return; }
      const inp = currentChatInput();
      if (!inp) { setStyle('display', 'none'); return; }
      const r = inp.getBoundingClientRect();
      setStyle('display', 'flex');
      setStyle('left', (r.right - 30) + 'px');
      setStyle('top', (r.top + (r.height - 26) / 2) + 'px');
      if (isOpen()) place();
    }, 250);

    document.body.append(btn, pop);
  }

  function pickChatInput() {
    alert('Click the protox chat box after closing this message. Open chat first if it is hidden.');
    const onClick = (e) => {
      const el = e.target;
      if (!/^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
      document.removeEventListener('click', onClick, true);
      const sel = el.id ? '#' + cssEscape(el.id) : selectorFor(el) || (el.placeholder ? el.tagName.toLowerCase() + '[placeholder="' + el.placeholder.replace(/"/g, '\\"') + '"]' : '');
      if (!sel) return alert('Could not identify that box, auto-detect stays on.');
      GM_setValue('chatInputSelector', sel);
      alert('Chat box saved: ' + sel);
      location.reload();
    };
    document.addEventListener('click', onClick, true);
  }

  const listPrompt = (key, label) => () => {
    const v = prompt(label, GM_getValue(key, []).join(','));
    if (v !== null) { GM_setValue(key, v.split(',').map((s) => s.trim()).filter(Boolean)); location.reload(); }
  };
  const textPrompt = (key, label) => () => {
    const v = prompt(label, GM_getValue(key, ''));
    if (v !== null) { GM_setValue(key, v.trim()); location.reload(); }
  };

  GM_registerMenuCommand('Set shared list URL', () => { const v = prompt('Shared list URL (blank = default):', GM_getValue('registryUrl', 'https://7protox.7protox.workers.dev')); if (v !== null) { GM_setValue('registryUrl', v.trim() || 'https://7protox.7protox.workers.dev'); location.reload(); } });
  GM_registerMenuCommand('Pick chat input (for the emote button)', pickChatInput);
  GM_registerMenuCommand('Set chat selector', textPrompt('chatSelector', 'CSS selector for the chat container (blank = whole page):'));
  GM_registerMenuCommand('Set username selector', textPrompt('usernameSelector', 'CSS selector for usernames in chat (blank = auto-detect):'));
  GM_registerMenuCommand('Set Twitch channel emote sets', listPrompt('twitchUserIds', 'Comma-separated Twitch user IDs whose channel 7TV sets everyone can use:'));
  GM_registerMenuCommand('Set extra 7TV emote set IDs', listPrompt('emoteSetIds', 'Comma-separated 7TV emote set IDs everyone can use:'));

  const ui = buildPanel();
  buildPicker();
  const menu = buildMenu(ui);
  ui.btn.onclick = () => menu.toggle(ui.btn);
  keepTile(ui, menu);
  setupTabComplete();
  setupChatExtras();
  whatsNew();
  checkPendingUpdate();

  Promise.allSettled([loadEmotes(), loadRegistry()]).then(() => {
    restyleChanged();
    applyNamesEverywhere();
    Object.keys(CONFIG.nameMap).forEach((n) => ensureUser(n.toLowerCase()));
    updateListeners.push(() => {
      const t = document.querySelector('[' + TILE_ATTR + '="1"]');
      if (t) updateDot(t, 14);
      updateDot(ui.btn, 10);
    });
    checkForUpdate();
    setInterval(checkForUpdate, 15 * 60 * 1000);
    waitForChat();
    setTimeout(() => whenCalm(saveEmotes), 20000);
    setInterval(() => loadRegistry().then(() => whenCalm(() => { restyleChanged(); applyNamesEverywhere(); })), 2 * 60 * 1000);
  });
})();
