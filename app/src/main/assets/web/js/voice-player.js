// SPDX-License-Identifier: GPL-3.0-only
// Plays the speech PCM that native code streams in, through the source's voice
// effects chain (the glitch, filters, echo) and an analyser that drives her mouth.
import { VoiceEffects } from './voice-effects.js';
import { VOICE_EFFECT_PRESETS } from './voice-effects-settings.js';

const RATE = 44100;
const LEAD = 0.12; // seconds of head start before the first words play

export class VoicePlayer {
  constructor({ onStart = () => {}, onEnd = () => {} } = {}) {
    this.onStart = onStart;
    this.onEnd = onEnd;
    this.context = null;
    this.sources = new Set();
    this.nextTime = 0;
    this.active = false;
    this.idleTimer = 0;
    this.preset = 'cybernetic';
  }

  ensure() {
    if (this.context) return this.context;
    const Context = window.AudioContext ?? window.webkitAudioContext;
    const context = new Context({ sampleRate: RATE, latencyHint: 'interactive' });
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;
    analyser.connect(context.destination);
    this.context = context;
    this.analyser = analyser;
    this.meter = new Float32Array(analyser.fftSize);
    this.effects = new VoiceEffects(context, analyser);
    this.effects.configure(VOICE_EFFECT_PRESETS[this.preset] ?? VOICE_EFFECT_PRESETS.clean);
    return context;
  }

  setPreset(id) {
    this.preset = VOICE_EFFECT_PRESETS[id] ? id : 'clean';
    this.effects?.configure(VOICE_EFFECT_PRESETS[this.preset]);
  }

  /** Current loudness (0–1) of what is playing, as the source measures it. */
  get level() {
    if (!this.active || !this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.meter);
    let sum = 0;
    for (const sample of this.meter) sum += sample * sample;
    return Math.sqrt(sum / this.meter.length);
  }

  feed(base64) {
    const context = this.ensure();
    if (context.state === 'suspended') context.resume().catch(() => {});
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const samples = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    if (!samples.length) return;
    const buffer = context.createBuffer(1, samples.length, RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.effects.input);
    const now = context.currentTime;
    clearTimeout(this.idleTimer);
    this.draining = false;
    if (!this.active) {
      this.active = true;
      this.nextTime = now + LEAD;
      this.effects.speaking(true);
      // The source fires one strong glitch as each reply starts to speak.
      this.effects.burst(true);
      this.onStart();
    } else if (this.nextTime < now + 0.02) {
      this.nextTime = now + 0.05; // the network fell behind: resume cleanly
    }
    source.start(this.nextTime);
    this.nextTime += buffer.duration;
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
  }

  /** Native code has no more speech queued: finish once what we hold has played. */
  idle() {
    if (!this.active || !this.context) return;
    this.draining = true;
    const wait = Math.max(0, this.nextTime - this.context.currentTime) + (this.effects?.tailSeconds ?? 0);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.draining && this.finish(), wait * 1000 + 80);
  }

  stop() {
    for (const source of this.sources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        /* already finished */
      }
    }
    this.sources.clear();
    this.nextTime = 0;
    clearTimeout(this.idleTimer);
    if (this.active) this.finish();
  }

  finish() {
    this.active = false;
    this.draining = false;
    this.effects?.speaking(false);
    this.onEnd();
  }
}
