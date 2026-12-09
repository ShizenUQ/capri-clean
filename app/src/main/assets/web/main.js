import { AnimationDirector, SpriteImages } from './js/animation-director.js';
import { loadCatalog } from './js/catalog.js';
import { Chat } from './js/chat.js';
import { onTts, stopSpeaking } from './js/native.js';
import { getSettings, resetSettingsView, setVoiceEnabled, setupSettings, settingsBack } from './js/settings.js';

const $ = (id) => document.getElementById(id);
const sprite = $('sprite');
const message = $('message');
const send = $('send');
const stop = $('stop');
const state = { typing: false, speaking: false, active: false, busy: false };
let chat;
let noticeTimer = 0;

function nativeInfo() {
  try {
    return JSON.parse(window.CapriNative?.info?.() ?? 'null') ?? {};
  } catch {
    return {};
  }
}

function setSignal(label, phase = document.body.dataset.phase ?? 'ready') {
  document.body.dataset.signal = label.toLowerCase();
  document.body.dataset.phase = phase;
  for (const node of document.querySelectorAll('[data-signal-label]')) node.textContent = label;
}
const idleSignal = () => setSignal(state.speaking ? 'SPEAKING' : 'ONLINE');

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
      if (sheet.hidden && sheet.id === 'settings-sheet') resetSettingsView();
      toggleSheet(sheet, open, sheet.hidden);
    });
    close.addEventListener('click', () => toggleSheet(sheet, open, false));
  }
  // The Android back button steps back, then closes a sheet, then leaves the app.
  window.capriBack = () => {
    if (!$('settings-sheet').hidden && settingsBack()) return true;
    for (const [sheet, open] of pairs)
      if (!sheet.hidden) {
        toggleSheet(sheet, open, false);
        return true;
      }
    return false;
  };
}

function addHistory(role, text) {
  $('history-empty').hidden = true;
  const row = document.createElement('p');
  row.className = `history-item history-${role}`;
  const who = document.createElement('strong');
  who.textContent = role === 'user' ? 'YOU' : 'CAPRI';
  row.append(who, document.createTextNode(` ${text}`));
  $('history-list').append(row);
  $('history-list').lastElementChild.scrollIntoView?.({ block: 'end' });
}

const ui = {
  userMessage(text) {
    $('last-input').textContent = text;
    $('welcome').hidden = true;
    $('subtitle-text').textContent = '';
    $('subtitle-text').dataset.tone = '';
    addHistory('user', text);
    setSignal('THINKING');
  },
  reply(text) {
    $('subtitle-text').textContent = text;
    $('subtitle-text').dataset.tone = '';
    $('subtitle-scroll').scrollTop = $('subtitle-scroll').scrollHeight;
    if (!state.speaking) setSignal('RESPONDING');
  },
  done(text) {
    if (text.trim()) addHistory('assistant', text);
    idleSignal();
  },
  error(text) {
    $('welcome').hidden = true;
    $('subtitle-text').textContent = text;
    $('subtitle-text').dataset.tone = 'error';
    idleSignal();
  },
  notice(text) {
    const node = $('notice');
    node.textContent = text;
    node.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (node.hidden = true), 6000);
  },
  busy(value) {
    state.busy = value;
    state.active = value;
    stop.hidden = !value;
    send.hidden = value;
  },
};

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
    if (!text || state.busy) return;
    message.value = '';
    fit();
    chat.send(text);
  };
  send.addEventListener('click', submit);
  stop.addEventListener('click', () => chat.stop());
  message.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
}

function syncVoiceButton(settings = getSettings()) {
  const button = $('voice-toggle');
  const on = settings.voice.enabled;
  button.setAttribute('aria-pressed', String(on));
  button.title = button.ariaLabel = on ? 'Mute Capri' : 'Unmute Capri';
}

function setupVoice() {
  const button = $('voice-toggle');
  button.addEventListener('click', () => {
    const next = !getSettings().voice.enabled;
    setVoiceEnabled(next);
    if (!next) stopSpeaking();
  });
  onTts((event) => {
    if (event.e === 'start') state.speaking = true;
    else if (event.e === 'end') state.speaking = false;
    else if (event.e === 'error') ui.notice(`Voice: ${event.message}`);
    if (event.e !== 'error') idleSignal();
  });
  syncVoiceButton();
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
  setupSettings((settings) => syncVoiceButton(settings));
  chat = new Chat(ui, getSettings);
  for (const item of chat.messages) addHistory(item.role, item.content);
  setupComposer();
  setupVoice();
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
