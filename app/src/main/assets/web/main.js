import { loadCatalog } from './js/catalog.js';
import { Chat } from './js/chat.js';
import { Gallery } from './js/gallery.js';
import { onStopSpeaking, onTts, stopSpeaking } from './js/native.js';
import { CapriStage, loadFacePatches } from './js/stage.js';
import { VoicePlayer } from './js/voice-player.js';
import { getSettings, resetSettingsView, setVoiceEnabled, setupSettings, settingsBack } from './js/settings.js';

const $ = (id) => document.getElementById(id);
const sprite = $('sprite');
const message = $('message');
const send = $('send');
const stop = $('stop');
const state = { typing: false, speaking: false, active: false, busy: false };
let chat;
let stage = null;
let gallery = null;
let catalogRef = null;
let noticeTimer = 0;
let gotMood = false;
const voice = new VoicePlayer({
  onStart: () => {
    state.speaking = true;
    idleSignal();
  },
  onEnd: () => {
    state.speaking = false;
    idleSignal();
  },
});
onStopSpeaking(() => voice.stop());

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
    if (!$('gallery-sheet').hidden) {
      closeGallery(true);
      return true;
    }
    if (!$('settings-sheet').hidden && settingsBack()) return true;
    for (const [sheet, open] of pairs)
      if (!sheet.hidden) {
        toggleSheet(sheet, open, false);
        return true;
      }
    return false;
  };
}

function openGallery() {
  const sheet = $('gallery-sheet');
  if (!gallery) {
    const root = $('gallery-body');
    if (stage && catalogRef) gallery = new Gallery(root, catalogRef, stage.bank);
    else root.textContent = 'Add the Capri art pack to use the gallery.';
  }
  toggleSheet($('settings-sheet'), $('settings-open'), false);
  sheet.hidden = false;
}
function closeGallery(toSettings) {
  gallery?.stop();
  $('gallery-sheet').hidden = true;
  if (toSettings) toggleSheet($('settings-sheet'), $('settings-open'), true);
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
  mood(tag) {
    if (tag !== 'thinking') gotMood = true;
    stage?.setMood(tag);
  },
  silence() {
    stopSpeaking();
  },
  userMessage(text) {
    gotMood = false;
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
    // Hold the mood a while after she finishes, then let her settle.
    if (stage) {
      clearTimeout(stage.moodTimer);
      stage.moodTimer = setTimeout(() => stage.setMood('neutral'), gotMood ? 14000 : 1500);
    }
  },
  error(text) {
    $('welcome').hidden = true;
    $('subtitle-text').textContent = text;
    $('subtitle-text').dataset.tone = 'error';
    idleSignal();
    stage?.setMood('concerned', 6000);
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
    if (event.e === 'chunk') voice.feed(event.d);
    else if (event.e === 'idle') voice.idle();
    else if (event.e === 'error') ui.notice(`Voice: ${event.message}`);
  });
  voice.setPreset(getSettings().voice.effect);
  syncVoiceButton();
}

async function paintFallback(catalog) {
  const image = new Image();
  image.src = catalog.frames[0].url;
  await image.decode();
  const ctx = sprite.getContext('2d');
  const size = sprite.width;
  const scale = Math.min(size / image.width, size / image.height);
  ctx.drawImage(image, (size - image.width * scale) / 2, (size - image.height * scale) / 2, image.width * scale, image.height * scale);
  $('avatar-expression').textContent = 'Neutral';
}

async function startAvatar(catalog) {
  if (catalog.source !== 'capri-pack') return paintFallback(catalog);
  const patches = await loadFacePatches(catalog.faceBase);
  stage = new CapriStage(sprite, catalog, patches);
  stage.state = state;
  stage.levelSource = () => voice.level;
  stage.onLabel = (text) => ($('avatar-expression').textContent = text);
  await stage.start();
}

async function boot() {
  const info = nativeInfo();
  $('capri-header-version').textContent = `v${info.versionName ?? 'dev'}`;
  setupSheets();
  setupSettings((settings) => {
    syncVoiceButton(settings);
    voice.setPreset(settings.voice.effect);
  }, openGallery);
  $('gallery-back').addEventListener('click', () => closeGallery(true));
  $('gallery-close').addEventListener('click', () => closeGallery(false));
  chat = new Chat(ui, getSettings);
  for (const item of chat.messages) addHistory(item.role, item.content);
  setupComposer();
  setupVoice();
  try {
    const catalog = await loadCatalog();
    document.body.dataset.art = catalog.source;
    catalogRef = catalog;
    await startAvatar(catalog);
    setSignal('ONLINE', 'ready');
  } catch (error) {
    console.error(error);
    setSignal('OFFLINE', 'offline');
  }
}

// Handy for diagnosing in a remote debugger.
window.__capri = { voice, get stage() { return stage; }, get gallery() { return gallery; } };
boot();
