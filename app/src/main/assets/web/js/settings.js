import { VOICE_EFFECT_PRESETS } from './voice-effects-settings.js';
import { PROVIDERS, loadSettings, saveSettings, providerConfig, chatRequest } from './providers.js';
import { hasKey, saveKey, clearKey, streamChat, listModels, speak, stopSpeaking, onTts, hasNative } from './native.js';

const h = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'class') node.className = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, '');
    else if (value !== false && value != null) node.setAttribute(name, value);
  }
  node.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return node;
};

const state = { view: 'home', provider: null, models: [] };
let settings = loadSettings();
let body;
let title;
let back;
let onChange = () => {};
let openGallery = () => {};

export const getSettings = () => settings;

function commit(next) {
  settings = next;
  saveSettings(settings);
  onChange(settings);
}

function status() {
  const node = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  node.set = (text, tone = '') => {
    node.textContent = text;
    node.dataset.tone = tone;
  };
  return node;
}

function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

const input = (props) =>
  h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...props });

function menuItem(label, detail, view) {
  return h(
    'button',
    { type: 'button', class: 'menu-item', disabled: !view, onclick: () => go(view) },
    h('span', {}, label),
    h('small', {}, detail),
  );
}

function homeView() {
  const active = providerConfig(settings, settings.active);
  const voice = settings.voice;
  return [
    menuItem('API providers', `${active.label} · ${hasKey(active.id) ? 'key saved' : 'no key'}`, 'providers'),
    menuItem('Voice (Fish Audio)', `${voice.enabled ? 'on' : 'off'} · ${hasKey('fish') ? 'key saved' : 'no key'}`, 'voice'),
    menuItem('Personality', 'next build', null),
    h('button', { type: 'button', class: 'menu-item', onclick: () => openGallery() }, h('span', {}, 'Avatar gallery'), h('small', {}, 'poses · expressions · animations')),
  ];
}

function providersView() {
  const id = state.provider ?? settings.active;
  const preset = PROVIDERS.find((provider) => provider.id === id);
  const config = providerConfig(settings, id);
  const note = status();
  const base = input({ type: 'url', inputmode: 'url', value: config.baseUrl, placeholder: 'https://…' });
  const model = input({ value: config.model, placeholder: 'Model name', list: 'model-options' });
  const key = input({
    type: 'password',
    placeholder: hasKey(id) ? 'Encrypted key saved — type to replace' : 'Paste your API key',
  });
  const options = h('datalist', { id: 'model-options' }, state.models.map((name) => h('option', { value: name })));

  const persist = () => {
    const next = { ...settings, providers: { ...settings.providers } };
    next.providers[id] = { baseUrl: base.value.trim(), model: model.value.trim() };
    commit(next);
    const typed = key.value.trim();
    if (typed) {
      if (!saveKey(id, typed)) {
        note.set(hasNative() ? 'The key could not be saved.' : 'Saving keys works inside the Android app.', 'error');
        return false;
      }
      key.value = '';
      key.placeholder = 'Encrypted key saved — type to replace';
    }
    return true;
  };
  const current = () => ({ ...providerConfig(settings, id) });

  const save = () => {
    if (!persist()) return;
    if (hasKey(id)) {
      commit({ ...settings, active: id });
      note.set(`Saved. Capri will use ${preset.label}.`, 'ok');
    } else {
      note.set('Settings saved. Add an API key to use this provider.', '');
    }
    renderChips();
  };
  const fetchModels = async () => {
    if (!persist()) return;
    if (!hasKey(id)) return note.set('Save an API key first.', 'error');
    note.set('Fetching models…');
    try {
      const request = chatRequest(current(), '', []);
      state.models = await listModels({ kind: request.kind, baseUrl: request.baseUrl, keyId: id });
      options.replaceChildren(...state.models.map((name) => h('option', { value: name })));
      note.set(`${state.models.length} models found. Tap the Model field to choose one.`, 'ok');
    } catch (error) {
      note.set(error.message, 'error');
    }
  };
  const test = () => {
    if (!persist()) return;
    if (!hasKey(id)) return note.set('Save an API key first.', 'error');
    if (!model.value.trim()) return note.set('Enter a model name first.', 'error');
    note.set('Testing…');
    let text = '';
    streamChat(chatRequest(current(), '', [{ role: 'user', content: 'Reply with the single word OK.' }], { maxTokens: 32 }), {
      onDelta: (delta) => (text += delta),
      onDone: () => note.set(text.trim() ? `Connected ✓ Reply: ${text.trim().slice(0, 60)}` : 'Connected ✓ (empty reply)', 'ok'),
      onError: (message) => note.set(message, 'error'),
    });
  };
  const remove = () => {
    clearKey(id);
    key.placeholder = 'Paste your API key';
    note.set('Key removed.', '');
    renderChips();
  };

  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Provider' });
  const renderChips = () =>
    chips.replaceChildren(
      ...PROVIDERS.map((provider) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip',
            'aria-pressed': String(provider.id === id),
            onclick: () => {
              state.provider = provider.id;
              state.models = [];
              render();
            },
          },
          `${provider.label}${hasKey(provider.id) ? ' ✓' : ''}${provider.id === settings.active ? ' ●' : ''}`,
        ),
      ),
    );
  renderChips();

  return [
    chips,
    field('Base URL', base),
    field('Model', model),
    options,
    field('API key', key),
    h(
      'div',
      { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn', onclick: save }, 'Save & use'),
      h('button', { type: 'button', class: 'btn secondary', onclick: fetchModels }, 'Fetch models'),
      h('button', { type: 'button', class: 'btn secondary', onclick: test }, 'Test'),
      h('button', { type: 'button', class: 'btn danger', onclick: remove }, 'Remove key'),
    ),
    note,
    h('p', { class: 'hint' }, '● = in use · ✓ = key saved. Keys are encrypted on this phone and never shown again.'),
  ];
}

function voiceView() {
  const voice = settings.voice;
  const note = status();
  const enabled = h('input', { type: 'checkbox', checked: voice.enabled });
  const key = input({
    type: 'password',
    placeholder: hasKey('fish') ? 'Encrypted key saved — type to replace' : 'Fish Audio API key',
  });
  const reference = input({ value: voice.referenceId, placeholder: 'Capri voice model ID' });
  const model = input({ value: voice.model, placeholder: 's2.1-pro-free' });
  const effect = h(
    'select',
    {},
    Object.keys(VOICE_EFFECT_PRESETS).map((name) =>
      h('option', { value: name, selected: name === (voice.effect ?? 'cybernetic') }, name === 'clean' ? 'clean (no effect)' : name),
    ),
  );
  const latency = h(
    'select',
    {},
    ['balanced', 'normal'].map((name) => h('option', { value: name, selected: name === voice.latency }, name)),
  );

  const persist = () => {
    commit({
      ...settings,
      voice: {
        enabled: enabled.checked,
        referenceId: reference.value.trim(),
        model: model.value.trim() || 's2.1-pro-free',
        latency: latency.value,
        effect: effect.value,
      },
    });
    const typed = key.value.trim();
    if (typed) {
      if (!saveKey('fish', typed)) {
        note.set(hasNative() ? 'The key could not be saved.' : 'Saving keys works inside the Android app.', 'error');
        return false;
      }
      key.value = '';
      key.placeholder = 'Encrypted key saved — type to replace';
    }
    return true;
  };
  const testVoice = () => {
    if (!persist()) return;
    if (!hasKey('fish')) return note.set('Save a Fish Audio key first.', 'error');
    note.set('Asking Fish Audio…');
    const off = onTts((event) => {
      if (event.e === 'chunk') {
        off();
        note.set('Playing ✓', 'ok');
      } else if (event.e === 'error') {
        off();
        note.set(event.message, 'error');
      }
    });
    speak('Hey. I am here, and my voice is working.', settings.voice);
  };

  return [
    h('label', { class: 'toggle-row' }, h('span', {}, 'Voice replies'), enabled),
    field('Fish Audio API key', key),
    field('Voice model ID', reference),
    field('Model', model),
    field('Voice effect', effect),
    field('Latency', latency),
    h(
      'div',
      { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn', onclick: () => persist() && note.set('Saved.', 'ok') }, 'Save'),
      h('button', { type: 'button', class: 'btn secondary', onclick: testVoice }, 'Test voice'),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => stopSpeaking() }, 'Stop'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn danger',
          onclick: () => {
            clearKey('fish');
            key.placeholder = 'Fish Audio API key';
            note.set('Key removed.');
          },
        },
        'Remove key',
      ),
    ),
    note,
    h('p', { class: 'hint' }, '“balanced” starts speaking sooner. Capri talks sentence by sentence while the reply is still being written. The effect adds the glitch you hear on PC; choose clean for none.'),
  ];
}

const VIEWS = {
  home: ['Settings', homeView],
  providers: ['API providers', providersView],
  voice: ['Voice (Fish Audio)', voiceView],
};

function render() {
  const [name, build] = VIEWS[state.view];
  title.textContent = name;
  back.hidden = state.view === 'home';
  body.replaceChildren(...build());
}

function go(view) {
  state.view = view;
  if (view === 'providers') state.provider = settings.active;
  render();
}

/** Sets up the settings sheet. onSettings fires whenever settings change. */
export function setupSettings(onSettings, onGallery = () => {}) {
  openGallery = onGallery;
  body = document.getElementById('settings-body');
  title = document.getElementById('settings-title');
  back = document.getElementById('settings-back');
  onChange = onSettings;
  back.addEventListener('click', () => go('home'));
  render();
}

/** Called when the sheet opens so the key/status marks are current. */
export function resetSettingsView() {
  go('home');
}

/** Returns true if it stepped back from a sub-screen. */
export function settingsBack() {
  if (state.view === 'home') return false;
  go('home');
  return true;
}

/** Turns voice replies on or off (the toolbar speaker button). */
export function setVoiceEnabled(value) {
  commit({ ...settings, voice: { ...settings.voice, enabled: value } });
  if (state.view === 'voice') render();
}
