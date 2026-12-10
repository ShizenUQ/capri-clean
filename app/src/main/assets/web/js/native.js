// Thin wrapper over the Android bridge (window.CapriNative). Keys are only ever
// written to native code; nothing here can read one back.
const bridge = window.CapriNative;
const listeners = new Set();
let counter = 0;

window.__capriNative = (event) => {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error(error);
    }
  }
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

export const hasNative = () => typeof bridge?.chat === 'function';
export const hasKey = (id) => Boolean(bridge?.hasKey?.(id));
export const saveKey = (id, value) => Boolean(bridge?.saveKey?.(id, value));
export const clearKey = (id) => bridge?.clearKey?.(id);

/** Streams a chat reply. Returns { cancel }. */
export function streamChat(request, { onDelta, onDone, onError }) {
  const id = newId('c');
  let closed = false;
  const off = subscribe((event) => {
    if (event.t !== 'chat' || event.id !== id) return;
    if (event.e === 'delta') onDelta(event.text);
    else if (event.e === 'done') {
      finish();
      onDone();
    } else if (event.e === 'error') {
      finish();
      onError(event.message);
    }
  });
  function finish() {
    closed = true;
    off();
  }
  bridge.chat(id, JSON.stringify(request));
  return {
    cancel() {
      if (closed) return;
      finish();
      bridge.cancelChat(id);
    },
  };
}

export function listModels(request) {
  return new Promise((resolve, reject) => {
    const id = newId('m');
    const off = subscribe((event) => {
      if (event.t !== 'models' || event.id !== id) return;
      off();
      if (event.e === 'list') resolve(event.ids);
      else reject(new Error(event.message));
    });
    bridge.listModels(id, JSON.stringify(request));
  });
}

export const speak = (text, config) => bridge?.speak?.(text, JSON.stringify(config));
const stopHooks = new Set();
/** Lets the page's own audio player stop together with native speech. */
export const onStopSpeaking = (hook) => stopHooks.add(hook);
export const stopSpeaking = () => {
  bridge?.stopSpeaking?.();
  for (const hook of stopHooks) hook();
};
export const onTts = (listener) =>
  subscribe((event) => {
    if (event.t === 'tts') listener(event);
  });
