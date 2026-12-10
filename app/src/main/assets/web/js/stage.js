// SPDX-License-Identifier: GPL-3.0-only
// Draws Capri on a canvas from the pack's frames. The source overlays vector
// eyelids and mouths on her sprite; here the same moments are drawn from the
// pack's own blink and mouth drawings, cut out as small patches (see
// default/capri-face/) and placed on whichever expression she is showing.
import { AnimationDirector } from './animation-director.js';
import { layeredBlinkPose } from './avatar-layered-blink.js';
import { AvatarVisemes } from './visemes.js';

export const STAGE_SIZE = 960;

/** Decoded frames at stage size, with a small least-recently-used cache. */
export class FrameBank {
  constructor(frames, { size = STAGE_SIZE, limit = 14, keep = ['neutral'] } = {}) {
    this.frames = new Map(frames.map((frame) => [frame.id, frame]));
    this.size = size;
    this.limit = limit;
    this.keep = new Set(keep);
    this.cache = new Map();
    this.pending = new Map();
  }
  has(id) {
    return this.frames.has(id);
  }
  frame(id) {
    return this.frames.get(id);
  }
  /** The decoded frame if it is ready; otherwise starts loading it. */
  get(id) {
    const hit = this.cache.get(id);
    if (hit) {
      this.cache.delete(id);
      this.cache.set(id, hit);
      return hit;
    }
    this.load(id).catch(() => {});
    return null;
  }
  load(id) {
    const cached = this.cache.get(id);
    if (cached) return Promise.resolve(cached);
    if (this.pending.has(id)) return this.pending.get(id);
    const frame = this.frames.get(id);
    if (!frame) return Promise.reject(new Error(`Unknown frame ${id}`));
    const job = fetch(frame.url)
      .then((response) => {
        if (!response.ok) throw new Error(`${frame.url}: ${response.status}`);
        return response.blob();
      })
      .then((blob) =>
        createImageBitmap(blob, { resizeWidth: this.size, resizeHeight: this.size, resizeQuality: 'high' }),
      )
      .then((bitmap) => {
        this.cache.set(id, bitmap);
        this.trim();
        return bitmap;
      })
      .finally(() => this.pending.delete(id));
    this.pending.set(id, job);
    return job;
  }
  trim() {
    for (const [id, bitmap] of this.cache) {
      if (this.cache.size <= this.limit) break;
      if (this.keep.has(id)) continue;
      // Dropped, not closed: a gallery preview may still be drawing it. The garbage collector frees it.
      this.cache.delete(id);
    }
  }
}

async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** Mouth and eyelid cut-outs registered to the 1254 px sprite canvas. */
export async function loadFacePatches(base) {
  try {
    const meta = await (await fetch(`${base}patches.json`)).json();
    const load = async (group, name, file) => [group, name, await loadImage(`${base}${file}.png`)];
    const parts = await Promise.all([
      ...Object.keys(meta.mouth).map((name) => load('mouth', name, `mouth_${name}`)),
      ...Object.keys(meta.eyes).map((name) => load('eyes', name, `blink_${name}`)),
    ]);
    const patches = { canvas: meta.canvas, mouth: {}, eyes: {}, blinkable: new Set(meta.blinkable) };
    for (const [group, name, image] of parts) patches[group][name] = { image, rect: meta[group][name] };
    return patches;
  } catch {
    return null;
  }
}

const moodTags = {
  happy: 'happy',
  excited: 'idle-excited',
  laughing: 'idle-laughing',
  smirk: 'smirk',
  flirty: 'flirty',
  surprised: 'surprised',
  sad: 'sad',
  concerned: 'concerned',
  annoyed: 'annoyed',
  embarrassed: 'embarrassed',
  skeptical: 'skeptical',
  thinking: 'thinking',
  attentive: 'attentive',
  focused: 'focused',
  sleepy: 'sleepy',
  relaxed: 'neutral',
  neutral: 'neutral',
};
export const MOOD_TAGS = Object.keys(moodTags).filter((tag) => tag !== 'neutral');

export class CapriStage {
  constructor(canvas, catalog, patches) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.catalog = catalog;
    this.patches = patches;
    this.size = STAGE_SIZE;
    canvas.width = canvas.height = this.size;
    this.bank = new FrameBank(catalog.frames);
    this.director = catalog.animated
      ? new AnimationDirector({
          choices: catalog.choices,
          frames: catalog.frames,
          clips: catalog.clips,
          settings: catalog.settings,
        })
      : null;
    this.visemes = new AvatarVisemes();
    this.revision = 0;
    this.level = 0;
    this.shown = '';
    this.label = '';
    this.state = { typing: false, active: false, speaking: false };
    this.moodTimer = 0;
    this.onLabel = () => {};
    this.levelSource = null;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  }

  async start() {
    const first = this.catalog.defaultId;
    await this.bank.load(first);
    this.director?.select(first, ++this.revision, performance.now());
    this.draw(first, null, null);
    // Warm the frames she uses most so a change of mood never waits on the disk.
    for (const id of ['attentive', 'thinking', 'smirk', 'happy']) this.bank.load(id).catch(() => {});
    const frame = (now) => {
      this.tick(now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** Hold an expression (a mood tag from a reply, or an expression id). */
  setMood(tag, holdMs = 0) {
    const id = moodTags[tag] ?? (this.bank.has(tag) ? tag : null);
    if (!id || !this.director) return;
    clearTimeout(this.moodTimer);
    this.director.select(id, ++this.revision, performance.now());
    if (holdMs) this.moodTimer = setTimeout(() => this.setMood('neutral'), holdMs);
  }

  tick(now) {
    if (!this.director) return;
    const result = this.director.tick(now, {
      expanded: !document.hidden,
      active: this.state.active,
      typing: this.state.typing,
      speaking: this.state.speaking,
      reduced: this.reduced.matches,
    });
    if (!result) return;
    this.level = this.levelSource?.() ?? 0;
    const base = this.director.base.frameId;
    let frameId = result.frameId;
    if (frameId === base && result.expression && this.bank.has(result.expression)) frameId = result.expression;

    let eyes = null;
    const clip = result.clip && result.activity === result.clip.id ? result.clip : null;
    if (clip) {
      const age = now - clip.start;
      if (clip.id === 'blink') {
        const closure = layeredBlinkPose(age).closure;
        eyes = closure > 0.7 ? 'closed' : closure > 0.25 ? 'half' : null;
      } else {
        const pack = this.catalog.clips.find((candidate) => candidate.id === clip.id);
        let remaining = age;
        for (const step of pack?.frames ?? []) {
          if (remaining < step.ms) {
            frameId = step.id;
            break;
          }
          remaining -= step.ms;
        }
      }
    }
    const standing = this.bank.frame(frameId)?.pose === 'idle';
    if (!standing || !this.patches?.blinkable.has(frameId)) eyes = null;
    const shape = standing && this.state.speaking ? this.visemes.sample(now, true, this.level) : (this.visemes.sample(now, false, 0), null);
    this.draw(frameId, eyes, shape && shape !== 'closed' ? shape : null);
  }

  draw(frameId, eyes, mouth) {
    const key = `${frameId}|${eyes ?? ''}|${mouth ?? ''}`;
    if (key === this.shown) return;
    const bitmap = this.bank.get(frameId);
    if (!bitmap) return; // still loading: keep the previous drawing
    const { context, size } = this;
    context.clearRect(0, 0, size, size);
    context.drawImage(bitmap, 0, 0, size, size);
    const scale = size / (this.patches?.canvas ?? 1254);
    for (const patch of [eyes && this.patches?.eyes[eyes], mouth && this.patches?.mouth[mouth]]) {
      if (!patch) continue;
      const [x, y, w, h] = patch.rect;
      context.drawImage(patch.image, x * scale, y * scale, w * scale, h * scale);
    }
    this.shown = key;
    const label = this.bank.frame(frameId)?.label ?? '';
    if (label !== this.label) {
      this.label = label;
      this.onLabel(label.replace(/^Standing · /, ''));
    }
  }
}
