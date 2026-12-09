import { AnimationDirector, SpriteImages } from './js/animation-director.js';
import { loadCatalog } from './js/catalog.js';

const $ = (id) => document.getElementById(id);
const sprite = $('sprite');
const message = $('message');
const send = $('send');
const history = [];
const state = { typing: false, speaking: false, active: false };

function nativeInfo() {
  try {
    return JSON.parse(window.CapriNative?.info?.() ?? 'null') ?? {};
  } catch {
    return {};
  }
}

function setSignal(label, phase) {
  document.body.dataset.signal = label.toLowerCase();
  document.body.dataset.phase = phase;
  for (const node of document.querySelectorAll('[data-signal-label]')) node.textContent = label;
}

function toggleSheet(sheet, button, open) {
  sheet.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
}

function setupSheets() {
  const pairs = [
    [$('history-panel'), $('history-toggle'), $('history-close')],
    [$('settings-sheet'), $('settings-open'), $('settings-close')],
  ];
  for (const [sheet, open, close] of pairs) {
    open.addEventListener('click', () => {
      for (const [other, otherOpen] of pairs) if (other !== sheet) toggleSheet(other, otherOpen, false);
      toggleSheet(sheet, open, sheet.hidden);
    });
    close.addEventListener('click', () => toggleSheet(sheet, open, false));
  }
  // The Android back button closes an open sheet before leaving the app.
  window.capriBack = () => {
    for (const [sheet, open] of pairs)
      if (!sheet.hidden) {
        toggleSheet(sheet, open, false);
        return true;
      }
    return false;
  };
}

function addHistory(role, text) {
  history.push({ role, text });
  $('history-empty').hidden = true;
  const row = document.createElement('p');
  row.className = `history-item history-${role}`;
  const who = document.createElement('strong');
  who.textContent = role === 'you' ? 'YOU' : 'CAPRI';
  row.append(who, document.createTextNode(` ${text}`));
  $('history-list').append(row);
}

function setupComposer() {
  const fit = () => {
    message.style.height = 'auto';
    message.style.height = `${Math.min(message.scrollHeight, 120)}px`;
    send.disabled = !message.value.trim();
    state.typing = document.activeElement === message && Boolean(message.value);
  };
  message.addEventListener('input', fit);
  message.addEventListener('focus', fit);
  message.addEventListener('blur', fit);
  const submit = () => {
    const text = message.value.trim();
    if (!text) return;
    message.value = '';
    fit();
    $('last-input').textContent = text;
    $('welcome').hidden = true;
    addHistory('you', text);
    // Chat needs an API provider; those arrive in the next build.
    const reply = 'No AI connection yet. API providers arrive in the next build.';
    $('subtitle-text').textContent = reply;
    addHistory('capri', reply);
  };
  send.addEventListener('click', submit);
  message.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
}

function startAvatar(catalog) {
  const images = new SpriteImages(catalog.frames);
  let current = catalog.defaultId;
  let revision = 0;
  const show = async (frameId) => {
    if (frameId === current) return;
    current = frameId;
    try {
      const image = await images.get(frameId);
      if (current === frameId) sprite.src = image.src;
    } catch {
      /* keep the previous drawing */
    }
  };
  $('avatar-expression').textContent = catalog.frames.find((f) => f.id === catalog.defaultId)?.label ?? 'Neutral';
  images.get(catalog.defaultId).then((image) => (sprite.src = image.src)).catch(() => {});
  if (!catalog.animated) return;
  const director = new AnimationDirector({
    choices: catalog.choices,
    frames: catalog.frames,
    clips: catalog.clips,
    settings: catalog.settings,
  });
  director.select(catalog.defaultId, ++revision, performance.now());
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const frame = (now) => {
    const result = director.tick(now, {
      expanded: !document.hidden,
      active: state.active,
      typing: state.typing,
      speaking: state.speaking,
      reduced: reduced.matches,
    });
    if (result) show(result.frameId);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function boot() {
  const info = nativeInfo();
  $('capri-header-version').textContent = `v${info.versionName ?? 'dev'}`;
  setupSheets();
  setupComposer();
  try {
    const catalog = await loadCatalog();
    document.body.dataset.art = catalog.source;
    startAvatar(catalog);
    setSignal('ONLINE', 'ready');
  } catch (error) {
    console.error(error);
    setSignal('OFFLINE', 'offline');
  }
}

boot();
