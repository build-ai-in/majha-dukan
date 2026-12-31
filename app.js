(() => {
  'use strict';

  const ADMIN_KEY = 'tushar';
  const HOUR = 3600000;
  const IST_OFFSET = 5.5 * HOUR;
  const MAX_DAY = 365;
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
  let data; // The days.json content on screen: { config, days }
  let unlockConfig;
  let cards = []; // { data, at, el, haystack, locked, timeEl }
  let filter = 'all';
  let defaults; // Header texts and links written in index.html

  const now = () => Date.now() + clockOffset;

  /* ---------- Helpers ---------- */

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function makeButton(className, text, onClick) {
    const el = make('button', className, text);
    el.type = 'button';
    el.addEventListener('click', onClick);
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

  // "संध्याकाळी 6:00", always in Indian time.
  function clockLabel(ms) {
    const ist = new Date(ms + IST_OFFSET);
    const h = ist.getUTCHours();
    const part = h >= 4 && h < 12 ? 'सकाळी' : h >= 12 && h < 16 ? 'दुपारी' : h >= 16 && h < 20 ? 'संध्याकाळी' : 'रात्री';
    return `${part} ${h % 12 || 12}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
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
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function copy(text, done = 'Copied! लिंक कॉपी झाली ✓', failed = `लिंक: ${text}`) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Fallback for in-app browsers (Instagram, Facebook) that block the API.
      const previous = document.activeElement;
      const box = make('textarea');
      box.value = text;
      box.readOnly = true;
      box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.append(box);
      box.focus({ preventScroll: true });
      box.setSelectionRange(0, text.length);
      try { ok = document.execCommand('copy'); } catch { /* handled below */ }
      box.remove();
      if (previous) previous.focus({ preventScroll: true });
    }
    toast(ok ? done : failed);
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
    // The YouTube player is loaded only after a tap.
    const button = makeButton('play', undefined, () => {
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
    button.setAttribute('aria-label', `व्हिडिओ सुरू करा: ${title}`);
    button.append(make('span', '', '▶'));
    box.append(img, button);
    return box;
  }

  function buildLinks(day) {
    const links = make('div', 'links');
    const options = [
      ['youtube', 'YouTube', safeUrl(day.youtube) || (youtubeId(day.youtube) && `https://www.youtube.com/shorts/${youtubeId(day.youtube)}`)],
      ['instagram', 'Reel', safeUrl(day.instagram)],
      ['facebook', 'Facebook', safeUrl(day.facebook)]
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
    const { data: day, locked, at } = card;
    const body = make('div', 'card-body');
    const content = make('div', 'content');
    const tags = make('ul', 'tags');
    for (const tag of day.tags || []) tags.append(make('li', '', tag));
    content.append(make('h2', '', day.title), make('p', 'desc', day.description), tags);
    body.append(content);

    card.timeEl = null;
    if (locked) {
      content.setAttribute('aria-hidden', 'true');
      const lock = make('div', 'lock');
      const text = make('p', 'lock-text', `🔒 Day ${day.day} ${clockLabel(at)} वाजता अनलॉक होईल — `);
      card.timeEl = make('span', 'lock-time', `${countdown(at - now())} बाकी`);
      text.append(card.timeEl);
      lock.append(text, make('p', 'lock-date', dateFormat.format(at)));
      body.append(lock);
    } else {
      const id = youtubeId(day.youtube);
      if (id) content.prepend(buildMedia(id, day.title));
      content.append(buildLinks(day));
      const apk = safeUrl(day.apkUrl);
      if (apk) {
        const a = make('a', 'btn btn-warm', '📲 Download APK');
        a.href = apk;
        a.target = '_blank';
        a.rel = 'noopener';
        content.append(a);
      }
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
    const copyButton = makeButton('copy', '🔗 लिंक कॉपी करा', () => copy(`${siteUrl}?day=${day}`));
    copyButton.setAttribute('aria-label', `Day ${day} लिंक कॉपी करा`);
    head.append(make('span', 'day', `Day ${day}`), copyButton);
    el.append(head, buildBody(card));
    if (isAdmin) el.append(buildCardTools(day));
    card.el = el;
    return el;
  }

  /* ---------- Search and filters ---------- */

  function matchesFilter(day) {
    const [type, value] = filter.split(':');
    if (type === 'series') return day.series === value;
    if (type === 'range') {
      const [from, to] = value.split('-').map(Number);
      return day.day >= from && day.day <= to;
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

  // Pills follow the data: a new series, or days after 50, get their own pill.
  function renderPills() {
    const { days, config } = data;
    const options = [['all', 'सर्व दिवस']];
    for (const [key, name] of Object.entries(config.series || {})) {
      if (days.some((d) => d.series === key)) options.push([`series:${key}`, name]);
    }
    const ranges = [[1, 10], [11, 25], [26, 50]];
    for (let from = 51; from <= MAX_DAY; from += 25) ranges.push([from, Math.min(from + 24, MAX_DAY)]);
    for (const [from, to] of ranges) {
      if (days.some((d) => d.day >= from && d.day <= to)) options.push([`range:${from}-${to}`, `Day ${from}-${to}`]);
    }
    if (!options.some(([value]) => value === filter)) filter = 'all';
    $('pills').replaceChildren(...options.map(([value, label]) => {
      const pill = make('button', 'pill', label);
      pill.type = 'button';
      pill.dataset.filter = value;
      pill.setAttribute('aria-pressed', String(value === filter));
      return pill;
    }));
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
    $('next').hidden = !cards.length;
    if (!cards.length) return;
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

  /* ---------- Page rendering ---------- */

  function renderHero() {
    const { config } = data;

    // The part after the first comma is shown in orange.
    const title = config.siteTitle || defaults.title;
    const cut = title.indexOf(',') + 1;
    const heading = document.querySelector('.hero h1');
    heading.replaceChildren(cut ? title.slice(0, cut) + ' ' : title);
    if (cut) heading.append(make('span', '', title.slice(cut).trim()));

    // The first series name found in the subtitle is shown in bold.
    const subtitle = config.siteSubtitle || defaults.subtitle;
    const name = Object.values(config.series || {}).find((s) => s && subtitle.includes(s));
    const intro = document.querySelector('.hero .intro');
    intro.replaceChildren(subtitle);
    if (name) {
      const at = subtitle.indexOf(name);
      intro.replaceChildren(subtitle.slice(0, at), make('strong', '', name), subtitle.slice(at + name.length));
    }

    for (const a of document.querySelectorAll('[data-social]')) {
      const value = config.socials?.[a.dataset.social];
      a.hidden = value === '';
      a.href = safeUrl(value) || defaults.socials[a.dataset.social];
    }

    const cta = $('cta');
    if (!cta) return;
    const items = [];
    const apk = safeUrl(config.apkUrl);
    if (apk) {
      const a = make('a', 'btn btn-warm btn-apk', '📲 Download APK');
      a.href = apk;
      if (config.apkVersion) a.append(make('span', 'badge', config.apkVersion));
      items.push(a);
    }
    const video = safeUrl(config.fullVideoUrl);
    if (video) {
      const a = make('a', 'btn');
      a.href = video;
      a.innerHTML = '<svg aria-hidden="true"><use href="#i-youtube"/></svg>';
      a.append('पूर्ण सिरीज व्हिडिओ बघा');
      items.push(a);
    }
    for (const a of items) {
      a.target = '_blank';
      a.rel = 'noopener';
    }
    cta.replaceChildren(...items);
    cta.hidden = !items.length;
  }

  function render() {
    const { unlock, series } = data.config;
    unlockConfig = {
      anchorDay: unlock.anchorDay,
      anchorMs: Date.parse(unlock.anchorTime),
      intervalMs: unlock.intervalHours * HOUR
    };
    renderHero();
    renderPills();

    const time = now();
    cards = [...data.days].sort((a, b) => a.day - b.day).map((day) => {
      const at = unlockAt(day.day);
      return {
        data: day,
        at,
        locked: !isAdmin && at > time,
        haystack: normalize([`day ${day.day}`, day.title, day.description, series?.[day.series] || '', ...(day.tags || [])].join(' '))
      };
    });
    $('grid').replaceChildren(...cards.map(buildCard));
    applyFilters();
    if (isAdmin) updateAdminBar();
    measureBars();
    tick();
  }

  function measureBars() {
    const root = document.documentElement.style;
    const toolbar = document.querySelector('.toolbar');
    const sticky = getComputedStyle(toolbar).position === 'sticky';
    root.setProperty('--admin-h', `${$('admin-banner').offsetHeight}px`);
    root.setProperty('--toolbar-h', `${sticky ? toolbar.offsetHeight : 0}px`);
  }

  function assertValid(json) {
    if (!Array.isArray(json?.days)) throw new Error('days.json: "days" list missing');
    if (Number.isNaN(Date.parse(json.config?.unlock?.anchorTime))) throw new Error('days.json: invalid anchorTime');
  }

  /* ---------- Admin: local draft ----------
     Edits live only in this browser's localStorage. The public site changes
     only when the exported days.json is committed to GitHub. */

  const DRAFT_KEY = `build-ai-draft:${siteUrl}`;
  let serverText = ''; // The published days.json, in export format
  let draft = null; // { base, exported, data }; null when there are no local edits
  const admin = {}; // Admin bar elements

  const clone = (value) => JSON.parse(JSON.stringify(value));

  // Same layout as the hand-written file: readable config, one line per day.
  function serialize(json) {
    const inline = (value) => {
      if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
      if (value && typeof value === 'object') {
        const pairs = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
        return pairs.length ? `{ ${pairs.join(', ')} }` : '{}';
      }
      return JSON.stringify(value);
    };
    const { days, ...rest } = json;
    const head = JSON.stringify(rest, null, 2).slice(0, -2);
    return `${head},\n  "days": [\n${days.map((d) => `    ${inline(d)}`).join(',\n')}\n  ]\n}\n`;
  }

  function storeDraft() {
    try {
      if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      else localStorage.removeItem(DRAFT_KEY);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  function loadDraft() {
    draft = null;
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(DRAFT_KEY));
      if (!saved) return;
      assertValid(saved.data);
    } catch (error) {
      console.error('Local draft ignored', error);
      return;
    }
    // The draft has been published, so it is no longer needed.
    if (serialize(saved.data) === serverText) {
      storeDraft();
      return;
    }
    draft = saved;
    // The last export was published and more edits were made after it.
    if (draft.exported === serverText && draft.base !== serverText) {
      draft.base = serverText;
      storeDraft();
    }
  }

  function commit(next, message) {
    next.days.sort((a, b) => a.day - b.day);
    data = next;
    draft = serialize(next) === serverText
      ? null
      : { base: draft?.base ?? serverText, exported: draft?.exported, data: next };
    const stored = storeDraft();
    render();
    toast(stored ? message : '⚠️ ब्राउझरमध्ये सेव्ह झालं नाही. आत्ताच days.json डाउनलोड करा.');
  }

  function exportText() {
    const text = serialize(data);
    if (draft) {
      draft.exported = text;
      storeDraft();
    }
    return text;
  }

  function downloadJson() {
    const url = URL.createObjectURL(new Blob([exportText()], { type: 'application/json' }));
    const a = make('a');
    a.href = url;
    a.download = 'days.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('days.json downloaded! ✓');
  }

  async function resetDraft() {
    const ok = await ask('सर्व Local Edits काढायचे?', 'या ब्राउझरमधले सर्व बदल कायमचे जातील आणि GitHub वरचं days.json पुन्हा दिसेल.', 'Reset करा');
    if (!ok) return;
    commit(JSON.parse(serverText), 'Local edits reset ✓');
  }

  /* ---------- Admin: bar and card buttons ---------- */

  function initAdmin() {
    document.body.classList.add('admin');
    admin.status = make('span', 'admin-status');
    admin.reset = makeButton('', '↺ Reset Local Edits', resetDraft);
    const title = make('p', 'admin-title', '🔑 Admin Edit Mode Active');
    title.append(admin.status);
    const tools = make('div', 'admin-tools');
    tools.append(
      makeButton('', '⚙️ Global Settings', editSettings),
      makeButton('', '+ Add New Day', () => editDay(null)),
      makeButton('', '📋 Copy days.json', () => copy(exportText(), 'Copied! days.json ✓', 'कॉपी झालं नाही. "Download days.json" वापरा.')),
      makeButton('', '⬇️ Download days.json', downloadJson),
      admin.reset
    );
    $('admin-banner').replaceChildren(title, tools);
    $('admin-banner').hidden = false;

    // Keep two open admin tabs in step instead of overwriting each other.
    addEventListener('storage', (event) => {
      if (event.key !== DRAFT_KEY || !serverText) return;
      loadDraft();
      data = draft ? draft.data : JSON.parse(serverText);
      render();
    });
  }

  function updateAdminBar() {
    admin.reset.disabled = !draft;
    admin.status.textContent = !draft
      ? ''
      : draft.base === serverText
        ? 'Local edits: GitHub वर टाकायचे बाकी'
        : '⚠️ GitHub वरचं days.json वेगळं झालं आहे';
  }

  function buildCardTools(day) {
    const row = make('div', 'card-tools');
    const edit = makeButton('btn', '✏️ Edit', () => editDay(day));
    const remove = makeButton('btn', '🗑️ Delete', () => deleteDay(day));
    edit.setAttribute('aria-label', `Day ${day} Edit`);
    remove.setAttribute('aria-label', `Day ${day} Delete`);
    row.append(edit, remove);
    return row;
  }

  /* ---------- Admin: dialogs ---------- */

  function openDialog(className) {
    const dialog = make('dialog', `modal ${className}`);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    return dialog;
  }

  function ask(title, message, confirmLabel) {
    return new Promise((resolve) => {
      const dialog = openDialog('modal-ask');
      const actions = make('div', 'modal-actions');
      actions.append(
        makeButton('btn', 'रद्द करा', () => dialog.close()),
        makeButton('btn btn-danger', confirmLabel, () => dialog.close('yes'))
      );
      const body = make('div', 'modal-body');
      body.append(make('h2', '', title), make('p', 'hint', message));
      dialog.append(body, actions);
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'));
      dialog.showModal();
    });
  }

  // Accepts "youtu.be/..." without https://. Returns null for an unusable link.
  function cleanUrl(value, allowId) {
    if (!value || (allowId && /^[\w-]{11}$/.test(value))) return value;
    const url = /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(value) ? `https://${value}` : value;
    return safeUrl(url) ? url : null;
  }

  // onSave(values, fail) returns the finished document, or undefined after fail().
  function openForm(title, fields, onSave, message, afterSave) {
    const dialog = openDialog('modal-form');
    const form = make('form');
    const body = make('div', 'modal-body');
    const inputs = {};
    body.append(make('h2', '', title));

    for (const field of fields) {
      const label = make('label', 'field');
      const input = make(field.type === 'textarea' ? 'textarea' : 'input');
      if (field.type === 'textarea') input.rows = 3;
      else input.type = field.type || 'text';
      input.name = field.name;
      input.autocomplete = 'off';
      if (field.url) {
        input.inputMode = 'url';
        input.autocapitalize = 'none';
        input.spellcheck = false;
        input.placeholder = 'https://';
      }
      Object.assign(input, field.props);
      input.value = field.value ?? '';
      input.addEventListener('input', () => input.setCustomValidity(''));
      label.append(make('span', '', field.label), input);
      if (field.options) {
        const list = make('datalist');
        list.id = `list-${field.name}`;
        for (const option of field.options) list.append(new Option(option, option));
        input.setAttribute('list', list.id);
        label.append(list);
      }
      if (field.hint) label.append(make('small', 'hint', field.hint));
      inputs[field.name] = input;
      body.append(label);
    }

    const snapshot = () => JSON.stringify(fields.map((f) => inputs[f.name].value));
    const initial = snapshot();
    const isDirty = () => snapshot() !== initial;
    const warnUnload = (event) => { if (isDirty()) event.preventDefault(); };
    const tryClose = async () => {
      if (!isDirty() || await ask('बदल सेव्ह केले नाहीत', 'या फॉर्ममधले बदल सोडून द्यायचे?', 'सोडून द्या')) dialog.close();
    };
    const fail = (name, text) => {
      inputs[name].setCustomValidity(text);
      inputs[name].reportValidity();
    };

    const actions = make('div', 'modal-actions');
    const save = make('button', 'btn btn-primary', 'Save');
    save.type = 'submit';
    actions.append(makeButton('btn', 'रद्द करा', tryClose), save);
    form.append(body, actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = {};
      for (const field of fields) {
        let value = inputs[field.name].value.trim();
        if (field.props?.required && !value) return fail(field.name, 'हे भरणं आवश्यक आहे');
        if (field.url) {
          value = cleanUrl(value, field.allowId);
          if (value === null) return fail(field.name, 'https:// ने सुरू होणारी पूर्ण लिंक टाका');
        }
        values[field.name] = value;
      }
      const next = onSave(values, fail);
      if (!next) return;
      dialog.close();
      commit(next, message);
      afterSave?.(values);
    });

    dialog.append(form);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      tryClose();
    });
    dialog.addEventListener('close', () => removeEventListener('beforeunload', warnUnload));
    addEventListener('beforeunload', warnUnload);
    dialog.showModal();
  }

  /* ---------- Admin: editors ---------- */

  // Adds an optional key only when it has a value, so exports stay clean.
  function setOptional(target, key, value) {
    if (value || key in target) target[key] = value;
  }

  function editSettings() {
    const { config } = data;
    const socials = config.socials || {};
    const anchor = new Date(Date.parse(config.unlock.anchorTime) + IST_OFFSET).toISOString().slice(0, 16);
    openForm('⚙️ Global Settings', [
      { name: 'siteTitle', label: 'Site Title', value: config.siteTitle || defaults.title, hint: 'कॉमा (,) नंतरचा भाग orange रंगात दिसतो.' },
      { name: 'siteSubtitle', label: 'Subtitle', type: 'textarea', value: config.siteSubtitle || defaults.subtitle },
      { name: 'anchor', label: `Day ${config.unlock.anchorDay} Unlock Date/Time (IST)`, type: 'datetime-local', value: anchor, props: { required: true }, hint: `पुढचा प्रत्येक दिवस यानंतर ${config.unlock.intervalHours} तासांनी अनलॉक होतो.` },
      { name: 'instagram', label: 'Instagram URL', url: true, value: socials.instagram },
      { name: 'youtube', label: 'YouTube URL', url: true, value: socials.youtube },
      { name: 'facebook', label: 'Facebook URL', url: true, value: socials.facebook },
      { name: 'apkUrl', label: 'APK URL', url: true, value: config.apkUrl, hint: 'रिकामं ठेवल्यास Download APK बटण दिसणार नाही.' },
      { name: 'apkVersion', label: 'APK Version', value: config.apkVersion, props: { placeholder: 'v1.0' } },
      { name: 'fullVideoUrl', label: 'Full Series YouTube Tutorial URL', url: true, value: config.fullVideoUrl }
    ], (values) => {
      const next = clone(data);
      const target = next.config;
      for (const [key, standard] of [['siteTitle', defaults.title], ['siteSubtitle', defaults.subtitle]]) {
        setOptional(target, key, values[key] === standard && !(key in target) ? '' : values[key]);
      }
      if (values.anchor !== anchor) target.unlock.anchorTime = `${values.anchor.slice(0, 16)}:00+05:30`;
      target.socials = target.socials || {};
      for (const key of ['instagram', 'youtube', 'facebook']) setOptional(target.socials, key, values[key]);
      for (const key of ['apkUrl', 'apkVersion', 'fullVideoUrl']) setOptional(target, key, values[key]);
      return next;
    }, 'Saved locally! ✓');
  }

  // Finds the key for a series name, creating one for a new name.
  function seriesKey(config, name) {
    config.series = config.series || {};
    const found = Object.keys(config.series).find((key) => config.series[key] === name);
    if (found) return found;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'series';
    let key = slug;
    for (let n = 2; key in config.series; n++) key = `${slug}-${n}`;
    config.series[key] = name;
    return key;
  }

  function editDay(dayNumber) {
    const isNew = dayNumber === null;
    const last = data.days[data.days.length - 1];
    const day = isNew
      ? { day: Math.min((last?.day || 0) + 1, MAX_DAY), series: last?.series }
      : data.days.find((d) => d.day === dayNumber);
    if (!day) return;
    const names = data.config.series || {};
    openForm(isNew ? '+ Add New Day' : `✏️ Day ${dayNumber} Edit`, [
      { name: 'day', label: 'Day Number', type: 'number', value: day.day, props: { required: true, min: 1, max: MAX_DAY, step: 1, inputMode: 'numeric' } },
      { name: 'series', label: 'Series Name', value: names[day.series] || day.series, options: Object.values(names), props: { required: true }, hint: 'नवीन नाव टाकल्यास नवीन सिरीज तयार होते.' },
      { name: 'title', label: 'Title', value: day.title, props: { required: true } },
      { name: 'description', label: 'Marathi Description', type: 'textarea', value: day.description },
      { name: 'tags', label: 'Tags', value: (day.tags || []).join(', '), hint: 'कॉमाने वेगळे करा. Search मध्ये वापरले जातात.' },
      { name: 'youtube', label: 'YouTube URL', url: true, allowId: true, value: day.youtube },
      { name: 'instagram', label: 'Instagram URL', url: true, value: day.instagram },
      { name: 'facebook', label: 'Facebook URL', url: true, value: day.facebook },
      { name: 'apkUrl', label: 'APK URL (optional)', url: true, value: day.apkUrl }
    ], (values, fail) => {
      const number = Number(values.day);
      const next = clone(data);
      if (number !== dayNumber && next.days.some((d) => d.day === number)) {
        return fail('day', `Day ${number} आधीच आहे. दुसरा नंबर टाका.`);
      }
      const index = next.days.findIndex((d) => d.day === dayNumber);
      const old = index < 0 ? {} : next.days[index];
      const { apkUrl, ...rest } = old;
      const updated = {
        ...rest,
        day: number,
        series: names[old.series] === values.series ? old.series : seriesKey(next.config, values.series),
        title: values.title,
        description: values.description,
        tags: values.tags.split(',').map((t) => t.trim()).filter(Boolean),
        youtube: values.youtube,
        instagram: values.instagram,
        facebook: values.facebook
      };
      if (values.apkUrl) updated.apkUrl = values.apkUrl;
      if (index < 0) next.days.push(updated);
      else next.days[index] = updated;
      // Drop a renamed series that no day uses any more.
      if (old.series && !next.days.some((d) => d.series === old.series)) delete next.config.series?.[old.series];
      return next;
    }, 'Saved locally! ✓', (values) => {
      const number = Number(values.day);
      if (number !== dayNumber) goToDay(number);
      else $(`day-${number}`)?.querySelector('.card-tools button').focus({ preventScroll: true });
    });
  }

  async function deleteDay(dayNumber) {
    const day = data.days.find((d) => d.day === dayNumber);
    if (!day || !await ask(`Day ${dayNumber} Delete करायचा?`, day.title, '🗑️ Delete')) return;
    const next = clone(data);
    next.days = next.days.filter((d) => d.day !== dayNumber);
    commit(next, `Day ${dayNumber} deleted. Saved locally! ✓`);
  }

  /* ---------- Start ---------- */

  function initShell() {
    defaults = {
      title: document.querySelector('.hero h1').textContent,
      subtitle: document.querySelector('.hero .intro').textContent,
      socials: {}
    };
    for (const a of document.querySelectorAll('[data-social]')) defaults.socials[a.dataset.social] = a.href;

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
      if (pill && data) setFilter(pill.dataset.filter);
    });
    $('reset').addEventListener('click', resetFilters);
    $('retry').addEventListener('click', () => location.reload());
    $('jump-latest').addEventListener('click', (event) => goToDay(Number(event.currentTarget.dataset.day)));
    addEventListener('resize', measureBars);
    measureBars();
  }

  async function init() {
    initShell();
    try {
      // "no-cache" revalidates, so a freshly pushed days.json appears right away.
      const response = await fetch('days.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`days.json: HTTP ${response.status}`);
      const skew = Date.parse(response.headers.get('date')) - Date.now();
      if (Math.abs(skew) > MAX_CLOCK_SKEW) clockOffset = skew;
      const json = await response.json();
      assertValid(json);
      data = json;
      if (isAdmin) {
        serverText = serialize(json);
        loadDraft();
        if (draft) data = draft.data;
        initAdmin();
      }
      render();
    } catch (error) {
      console.error(error);
      cards = [];
      $('grid').replaceChildren();
      $('error').hidden = false;
      return;
    }

    setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);

    if (params.has('day')) goToDay(Number(params.get('day')));
  }

  init();
})();
