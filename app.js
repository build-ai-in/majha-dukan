(() => {
  'use strict';

  const ADMIN_KEY = 'tushar';
  const HOUR = 3600000;
  // Correct the phone's clock only when it is clearly wrong. Smaller gaps can
  // simply be a cached Date header.
  const MAX_CLOCK_SKEW = 15 * 60000;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const isAdmin = params.get('admin') === ADMIN_KEY;
  // Built without the query string, so shared links never carry ?admin=.
  const siteUrl = location.origin + location.pathname.replace(/index\.html$/, '');

  const dateFormat = new Intl.DateTimeFormat('mr-IN-u-nu-latn', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long'
  });

  let clockOffset = 0;
  let unlockConfig;
  let cards = []; // { data, at, el, haystack, locked, timeEl }
  let filter = 'all';

  const now = () => Date.now() + clockOffset;

  /* ---------- Helpers ---------- */

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function safeUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function youtubeId(value) {
    const text = String(value || '').trim();
    if (/^[\w-]{11}$/.test(text)) return text;
    const match = text.match(/(?:shorts\/|embed\/|live\/|youtu\.be\/|[?&]v=)([\w-]{11})/);
    return match ? match[1] : '';
  }

  function countdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const pad = (n) => String(n).padStart(2, '0');
    const days = Math.floor(total / 86400);
    const h = Math.floor(total / 3600) % 24;
    const m = Math.floor(total / 60) % 60;
    return `${days ? days + 'd ' : ''}${pad(h)}h ${pad(m)}m ${pad(total % 60)}s`;
  }

  function normalize(text) {
    return String(text)
      .normalize('NFC')
      .toLowerCase()
      .replace(/[\u200c\u200d]/g, '')
      .replace(/अॅ/g, 'ॲ')
      .replace(/[०-९]/g, (d) => d.charCodeAt(0) - 0x966);
  }

  let toastTimer;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  async function copy(text) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Fallback for in-app browsers (Instagram, Facebook) that block the API.
      const box = make('textarea');
      box.value = text;
      box.readOnly = true;
      box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.append(box);
      const previous = document.activeElement;
      box.focus({ preventScroll: true });
      box.setSelectionRange(0, text.length);
      try { ok = document.execCommand('copy'); } catch { /* handled below */ }
      box.remove();
      if (previous) previous.focus({ preventScroll: true });
    }
    toast(ok ? 'लिंक कॉपी झाली ✓' : `लिंक: ${text}`);
  }

  /* ---------- Unlock schedule ---------- */

  function unlockAt(day) {
    const { anchorDay, anchorMs, intervalMs } = unlockConfig;
    return day < anchorDay ? -Infinity : anchorMs + (day - anchorDay) * intervalMs;
  }

  /* ---------- Cards ---------- */

  function buildMedia(id, title) {
    const box = make('div', 'media');
    const img = make('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const button = make('button', 'play');
    button.type = 'button';
    button.setAttribute('aria-label', `व्हिडिओ सुरू करा: ${title}`);
    button.append(make('span', '', '▶'));
    // The YouTube player is loaded only after a tap.
    button.addEventListener('click', () => {
      const frame = make('iframe');
      frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`;
      frame.title = title;
      frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      box.classList.add('is-playing');
      box.replaceChildren(frame);
      frame.focus();
    });
    box.append(img, button);
    return box;
  }

  function buildLinks(data) {
    const links = make('div', 'links');
    const options = [
      ['youtube', 'YouTube', safeUrl(data.youtube) || (youtubeId(data.youtube) && `https://www.youtube.com/shorts/${youtubeId(data.youtube)}`)],
      ['instagram', 'Reel', safeUrl(data.instagram)],
      ['facebook', 'Facebook', safeUrl(data.facebook)]
    ];
    for (const [name, label, url] of options) {
      if (!url) continue;
      const a = make('a', 'btn');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.innerHTML = `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
      a.append(label);
      links.append(a);
    }
    return links.childElementCount ? links : make('p', 'soon', 'व्हिडिओ लिंक लवकरच');
  }

  function buildBody(card) {
    const { data, locked, at } = card;
    const body = make('div', 'card-body');
    const content = make('div', 'content');
    const tags = make('ul', 'tags');
    for (const tag of data.tags || []) tags.append(make('li', '', tag));
    content.append(make('h2', '', data.title), make('p', 'desc', data.description), tags);
    body.append(content);

    card.timeEl = null;
    if (locked) {
      content.setAttribute('aria-hidden', 'true');
      const lock = make('div', 'lock');
      const text = make('p', 'lock-text', `🔒 Day ${data.day} संध्याकाळी 6:00 वाजता अनलॉक होईल — `);
      card.timeEl = make('span', 'lock-time', `${countdown(at - now())} बाकी`);
      text.append(card.timeEl);
      lock.append(text, make('p', 'lock-date', dateFormat.format(at)));
      body.append(lock);
    } else {
      const id = youtubeId(data.youtube);
      if (id) content.prepend(buildMedia(id, data.title));
      content.append(buildLinks(data));
    }
    return body;
  }

  function buildCard(card) {
    const { day } = card.data;
    const el = make('article', 'card');
    el.id = `day-${day}`;
    el.tabIndex = -1;
    el.setAttribute('aria-label', `Day ${day}`);
    el.classList.toggle('is-locked', card.locked);
    const head = make('div', 'card-head');
    const copyButton = make('button', 'copy', '🔗 लिंक कॉपी करा');
    copyButton.type = 'button';
    copyButton.setAttribute('aria-label', `Day ${day} लिंक कॉपी करा`);
    copyButton.addEventListener('click', () => copy(`${siteUrl}?day=${day}`));
    head.append(make('span', 'day', `Day ${day}`), copyButton);
    el.append(head, buildBody(card));
    card.el = el;
    return el;
  }

  /* ---------- Search and filters ---------- */

  function matchesFilter(data) {
    const [type, value] = filter.split(':');
    if (type === 'series') return data.series === value;
    if (type === 'range') {
      const [from, to] = value.split('-').map(Number);
      return data.day >= from && data.day <= to;
    }
    return true;
  }

  function matchesToken(card, token) {
    // "9" means Day 9, not Day 19 or 29. Numbers beyond the roadmap ("58", "80")
    // fall through to a text match such as "58mm".
    if (/^\d+$/.test(token) && cards.some((c) => c.data.day === Number(token))) {
      return card.data.day === Number(token);
    }
    return card.haystack.includes(token);
  }

  function applyFilters() {
    const tokens = normalize($('search').value)
      .replace(/(^|[\s,])(?:day|दिवस)[\s-]*(?=\d)/g, '$1')
      .split(/[\s,]+/)
      .filter(Boolean);
    let shown = 0;
    for (const card of cards) {
      const visible = matchesFilter(card.data) && tokens.every((t) => matchesToken(card, t));
      card.el.hidden = !visible;
      if (visible) shown++;
    }
    $('result-count').textContent = shown ? `${shown} दिवस` : '';
    $('empty').hidden = shown > 0;
  }

  function setFilter(value) {
    filter = value;
    for (const pill of $('pills').children) {
      pill.setAttribute('aria-pressed', String(pill.dataset.filter === value));
    }
    applyFilters();
  }

  function resetFilters() {
    $('search').value = '';
    setFilter('all');
  }

  function goToDay(day) {
    const card = cards.find((c) => c.data.day === day);
    if (!card) return;
    if (card.el.hidden) resetFilters();
    document.querySelector('.is-target')?.classList.remove('is-target');
    card.el.classList.add('is-target');
    card.el.focus({ preventScroll: true });
    card.el.scrollIntoView({ block: 'start' });
  }

  /* ---------- Live clock ---------- */

  function updateNext(time) {
    const open = cards.filter((c) => c.at <= time);
    const next = cards.find((c) => c.at > time);
    const latest = open[open.length - 1];
    $('next-label').textContent = next ? `Day ${next.data.day} अनलॉक होण्यासाठी बाकी` : 'सर्व दिवस अनलॉक झाले!';
    $('next-time').textContent = next ? countdown(next.at - time) : '🎉';
    $('jump-latest').hidden = !latest;
    if (latest) {
      $('jump-latest').textContent = `Day ${latest.data.day} बघा`;
      $('jump-latest').dataset.day = latest.data.day;
    }
    $('progress-bar').style.width = `${(open.length / cards.length) * 100}%`;
    $('progress-text').textContent = `${cards.length} पैकी ${open.length} दिवस अनलॉक`;
    $('next').hidden = false;
  }

  function tick() {
    if (document.hidden) return;
    const time = now();
    for (const card of cards) {
      if (!card.locked) continue;
      if (card.at <= time) {
        // Only this card is rebuilt, so a video playing elsewhere is not interrupted.
        card.locked = false;
        card.el.classList.remove('is-locked');
        card.el.querySelector('.card-body').replaceWith(buildBody(card));
        toast(`🎉 Day ${card.data.day} अनलॉक झाला!`);
      } else {
        card.timeEl.textContent = `${countdown(card.at - time)} बाकी`;
      }
    }
    updateNext(time);
  }

  /* ---------- Start ---------- */

  function measureToolbar() {
    const height = document.querySelector('.toolbar').offsetHeight;
    document.documentElement.style.setProperty('--toolbar-h', `${height}px`);
  }

  function initShell() {
    if (isAdmin) {
      document.body.classList.add('admin');
      $('admin-banner').hidden = false;
    }
    $('copy-bio').addEventListener('click', () => copy(siteUrl));
    if (navigator.share) {
      $('share-site').hidden = false;
      $('share-site').addEventListener('click', () => {
        navigator.share({ title: document.title, url: siteUrl }).catch((error) => {
          if (error.name !== 'AbortError') copy(siteUrl);
        });
      });
    }
    $('search').addEventListener('input', applyFilters);
    $('pills').addEventListener('click', (event) => {
      const pill = event.target.closest('.pill');
      if (pill) setFilter(pill.dataset.filter);
    });
    $('reset').addEventListener('click', resetFilters);
    $('retry').addEventListener('click', () => location.reload());
    $('jump-latest').addEventListener('click', (event) => goToDay(Number(event.currentTarget.dataset.day)));
    addEventListener('resize', measureToolbar);
    measureToolbar();
  }

  async function init() {
    initShell();
    let json;
    try {
      // "no-cache" revalidates, so a freshly pushed days.json appears right away.
      const response = await fetch('days.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`days.json: HTTP ${response.status}`);
      const skew = Date.parse(response.headers.get('date')) - Date.now();
      if (Math.abs(skew) > MAX_CLOCK_SKEW) clockOffset = skew;
      json = await response.json();

      const { unlock, socials } = json.config;
      unlockConfig = {
        anchorDay: unlock.anchorDay,
        anchorMs: Date.parse(unlock.anchorTime),
        intervalMs: unlock.intervalHours * HOUR
      };
      if (Number.isNaN(unlockConfig.anchorMs)) throw new Error('days.json: invalid anchorTime');

      for (const a of document.querySelectorAll('[data-social]')) {
        const url = safeUrl(socials?.[a.dataset.social]);
        if (url) a.href = url;
      }

      const time = now();
      cards = [...json.days].sort((a, b) => a.day - b.day).map((data) => {
        const at = unlockAt(data.day);
        const series = json.config.series?.[data.series] || '';
        return {
          data,
          at,
          locked: !isAdmin && at > time,
          haystack: normalize([`day ${data.day}`, data.title, data.description, series, ...(data.tags || [])].join(' '))
        };
      });
      $('grid').replaceChildren(...cards.map(buildCard));
    } catch (error) {
      console.error(error);
      cards = [];
      $('grid').replaceChildren();
      $('error').hidden = false;
      return;
    }

    applyFilters();
    tick();
    setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);

    if (params.has('day')) goToDay(Number(params.get('day')));
  }

  init();
})();
