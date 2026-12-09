import { streamChat, speak, stopSpeaking, hasKey, hasNative } from './native.js';
import { providerConfig, chatRequest } from './providers.js';

const MAX_TURNS = 24;
const HISTORY_KEY = 'capri.history.v1';
let personality;

export const loadPersonality = () =>
  (personality ??= fetch('/default/PERSONALITY.md')
    .then((response) => (response.ok ? response.text() : ''))
    .catch(() => ''));

/** Strips markup that sounds wrong when read aloud. */
export function cleanForSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_`#~>|]+/g, '')
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cuts the streaming reply into short phrases and sends each to the voice as
 * soon as it is complete, so Capri starts talking while the rest is written.
 * The first phrase is allowed to end at a comma to shorten the wait.
 */
export class SpeechPipeline {
  constructor(voice) {
    this.voice = voice;
    this.buffer = '';
    this.sent = 0;
  }
  push(text) {
    this.buffer += text;
    for (let cut = this.nextCut(); cut > 0; cut = this.nextCut()) this.emit(cut);
  }
  flush() {
    if (this.buffer.trim()) this.emit(this.buffer.length);
    this.buffer = '';
  }
  emit(length) {
    const phrase = cleanForSpeech(this.buffer.slice(0, length));
    this.buffer = this.buffer.slice(length);
    if (!/[\p{L}\p{N}]/u.test(phrase)) return;
    this.sent += 1;
    speak(phrase, this.voice);
  }
  nextCut() {
    const text = this.buffer;
    const sentence = /(?:[.!?…]+["'”’)\]]*\s|\n+)/g.exec(text);
    if (sentence) return sentence.index + sentence[0].length;
    if (this.sent === 0 && text.length >= 28) {
      const clause = /[,;:—–]\s/g;
      for (let match = clause.exec(text); match; match = clause.exec(text)) {
        if (match.index >= 14) return match.index + match[0].length;
      }
    }
    if (text.length > 240) {
      const space = text.lastIndexOf(' ', 240);
      return space > 40 ? space + 1 : 240;
    }
    return 0;
  }
}

export class Chat {
  constructor(ui, getSettings) {
    this.ui = ui;
    this.getSettings = getSettings;
    this.messages = this.restore();
    this.running = null;
  }

  restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
      return Array.isArray(saved)
        ? saved.filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
        : [];
    } catch {
      return [];
    }
  }

  persist() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.messages.slice(-40)));
    } catch {
      /* history lasts for this session only */
    }
  }

  async send(text) {
    if (this.running) return;
    const settings = this.getSettings();
    const config = providerConfig(settings, settings.active);
    if (!hasNative()) return this.ui.error('Chat works inside the Android app.');
    if (!hasKey(config.id))
      return this.ui.error(`Add your ${config.label} API key in Settings → API providers.`);
    if (!config.model) return this.ui.error('Choose a model in Settings → API providers.');
    if (!config.baseUrl) return this.ui.error('Add a base URL in Settings → API providers.');

    this.messages.push({ role: 'user', content: text });
    this.ui.userMessage(text);
    this.ui.busy(true);

    const turns = this.messages.slice(-MAX_TURNS);
    while (turns.length && turns[0].role !== 'user') turns.shift();
    const system = await loadPersonality();

    const voice = settings.voice;
    let speech = null;
    if (voice.enabled) {
      if (hasKey('fish')) speech = new SpeechPipeline(voice);
      else this.ui.notice('Voice is on but no Fish Audio key is saved.');
    }

    let reply = '';
    const finish = () => {
      this.running = null;
      this.ui.busy(false);
    };
    this.running = {
      speech: Boolean(speech),
      call: streamChat(chatRequest(config, system, turns), {
        onDelta: (delta) => {
          reply += delta;
          this.ui.reply(reply);
          speech?.push(delta);
        },
        onDone: () => {
          speech?.flush();
          if (reply.trim()) this.messages.push({ role: 'assistant', content: reply });
          else this.messages.pop();
          this.persist();
          finish();
          this.ui.done(reply);
        },
        onError: (message) => {
          if (reply.trim()) {
            speech?.flush();
            this.messages.push({ role: 'assistant', content: reply });
          } else {
            this.messages.pop();
          }
          this.persist();
          finish();
          this.ui.error(message);
        },
      }),
    };
  }

  stop() {
    const running = this.running;
    if (!running) return;
    running.call.cancel();
    stopSpeaking();
    this.running = null;
    this.ui.busy(false);
  }
}
