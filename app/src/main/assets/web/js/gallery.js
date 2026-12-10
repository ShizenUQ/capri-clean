// SPDX-License-Identifier: GPL-3.0-only
// Avatar gallery: poses, expressions and animations, laid out like the source's
// gallery. Animations are played from the pack's own frames.
import { registeredCelFrame, registeredCelClip, cellSize, columns } from './hanging-cels.js';

const clipTitles = {
  blink: 'Blink',
  speech: 'Lip sync',
  wink: 'Wink',
  laugh: 'Laugh',
  excited: 'Excited',
  gaze: 'Look around',
  surprise: 'Surprise',
  sleepy: 'Sleepy',
};
const celTitles = {
  'hang-pullup': 'Hang and pull up',
  'hang-catch': 'Hang and catch the chip',
  'hang-wrist-scan': 'Hang and scan with her wrist',
  'ledge-keytar': 'Sit on a ledge with a keytar',
  'ledge-peek-below': 'Peek below the ledge',
};
const celSheets = { 'ledge-peek-below': 'hang-pullup' };
const isPose = ({ kind }) => ['reviewed_pose', 'reviewed_music'].includes(kind);
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const THUMBS = '/default/capri-thumbs/';

export function galleryEntries(catalog) {
  const byId = new Map(catalog.frames.map((frame) => [frame.id, frame]));
  const { defaultId } = catalog;
  const title = (frame) => {
    if (frame.id === defaultId) return 'Standing';
    if (frame.id === 'music-window') return 'Music at a window';
    if (frame.id === 'music-floor') return 'Music on the floor';
    return capitalise(frame.label.replace(/^Standing · /, ''));
  };
  const still = (frame, detail) => ({
    id: frame.id,
    title: title(frame),
    frameId: frame.id,
    thumb: `${THUMBS}${frame.id}${detail ? '.face' : ''}.webp`,
  });
  const poses = catalog.frames.filter((frame) => frame.id === defaultId || isPose(frame)).map((f) => still(f, false));
  const expressions = catalog.frames.filter((frame) => frame.id !== defaultId && !isPose(frame)).map((f) => still(f, true));

  const animations = [];
  for (const clip of catalog.clips) {
    if (!clip.frames.every(({ id }) => byId.has(id))) continue;
    const cover = clip.id === 'blink' ? defaultId : clip.frames.reduce((a, b) => (b.ms > a.ms ? b : a)).id;
    // A one-drawing clip (sleepy) eases in from her relaxed pose so the change is visible.
    const sequence =
      clip.frames.length === 1 && byId.has('idle-blink_half')
        ? [{ id: defaultId, ms: 700 }, { id: 'idle-blink_half', ms: 160 }, ...clip.frames]
        : clip.frames;
    animations.push({
      id: clip.id,
      title: clipTitles[clip.id] ?? capitalise(clip.id),
      kind: 'frames',
      frameId: cover,
      sequence,
      thumb: `${THUMBS}${cover}.face.webp`,
    });
  }
  if (catalog.waveUrl) animations.push({ id: 'wave', title: 'Wave hello', kind: 'wave', frameId: defaultId, thumb: `${THUMBS}wave.webp` });
  if (catalog.intro)
    animations.push({ id: 'startup-intro', title: 'Startup animation', kind: 'intro', frameId: defaultId, thumb: `${THUMBS}startup-intro.webp` });
  if (catalog.music)
    for (const id of ['music-window', 'music-floor'])
      if (byId.has(id))
        animations.push({ id: `dance-${id}`, title: `${title(byId.get(id))} (playing)`, kind: 'music', frameId: id, thumb: `${THUMBS}${id}.webp` });

  const overlay = [];
  for (const action of Object.keys(celTitles)) {
    const clip = registeredCelClip(action);
    if (clip && byId.has(clip.frameId))
      overlay.push({ id: action, title: celTitles[action], kind: 'cels', frameId: clip.frameId, thumb: `${THUMBS}${celSheets[action] ?? action}.webp` });
  }
  return { animations, expressions, poses, overlay };
}

const loadImage = (url) => {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image);
};

export class Gallery {
  constructor(root, catalog, bank) {
    this.root = root;
    this.catalog = catalog;
    this.bank = bank;
    this.entries = galleryEntries(catalog);
    this.category = 'poses';
    this.entry = null;
    this.loop = false;
    this.run = null;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.sheets = new Map();
    this.build();
    this.browse('poses');
  }

  build() {
    const h = (tag, className, props = {}) => Object.assign(Object.assign(document.createElement(tag), { className }), props);
    this.stage = h('div', 'avatar-gallery-stage');
    this.art = h('div', 'avatar-gallery-art');
    this.canvas = h('canvas', 'avatar-gallery-canvas');
    this.canvas.width = this.canvas.height = 720;
    this.wave = h('img', 'avatar-gallery-wave', { hidden: true, alt: '', draggable: false });
    this.art.append(this.canvas, this.wave);
    this.stage.append(this.art);
    this.heading = h('h3', '');
    const button = (text, label, onclick) => h('button', '', { type: 'button', textContent: text, ariaLabel: label, title: label, onclick });
    const caption = h('div', 'avatar-gallery-caption');
    caption.append(this.heading, button('−', 'Zoom out', () => this.setZoom(this.zoom / 1.2)), button('+', 'Zoom in', () => this.setZoom(this.zoom * 1.2)), button('↺', 'Reset position and zoom', () => this.resetView()));
    this.playButton = button('Play animation', 'Play animation', () => (this.run ? this.stop() : this.play()));
    this.playButton.id = 'avatar-gallery-play';
    this.loopButton = button('Loop animation', 'Loop animation', () => {
      this.loop = !this.loop;
      this.refresh();
      if (this.loop && !this.run && this.entry?.kind) this.play();
    });
    const playback = h('div', 'avatar-gallery-playback');
    playback.append(this.playButton, this.loopButton);
    this.status = h('p', 'avatar-gallery-status', { hidden: true, role: 'status' });
    const preview = h('div', '');
    preview.append(this.stage, caption, playback, this.status);

    this.tabs = h('div', 'avatar-gallery-categories', { role: 'group' });
    for (const [id, text] of [['animations', 'Animations'], ['expressions', 'Expressions'], ['poses', 'Poses'], ['overlay', 'Overlay']]) {
      const tab = h('button', '', { type: 'button', textContent: text, onclick: () => this.browse(id) });
      tab.dataset.galleryCategory = id;
      this.tabs.append(tab);
    }
    this.items = h('div', 'avatar-gallery-items');
    this.note = h('p', 'avatar-gallery-note', { hidden: true });
    const library = h('div', '');
    library.append(this.tabs, this.note, this.items);
    this.root.replaceChildren(preview, library);

    let drag = null;
    this.stage.addEventListener('pointerdown', (event) => {
      drag = { x: event.clientX - this.pan.x, y: event.clientY - this.pan.y };
      this.stage.setPointerCapture(event.pointerId);
    });
    this.stage.addEventListener('pointermove', (event) => {
      if (!drag) return;
      this.pan = { x: event.clientX - drag.x, y: event.clientY - drag.y };
      this.applyView();
    });
    const release = () => (drag = null);
    this.stage.addEventListener('pointerup', release);
    this.stage.addEventListener('pointercancel', release);
  }

  applyView() {
    this.art.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px) scale(${this.zoom})`;
  }
  setZoom(value) {
    this.zoom = Math.max(0.6, Math.min(4, value));
    this.applyView();
  }
  resetView() {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.applyView();
  }

  browse(category) {
    this.category = category;
    for (const tab of this.tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.galleryCategory === category));
    this.note.hidden = category !== 'overlay';
    this.note.textContent = 'Overlay animations are for the floating-overlay build; you can preview them here.';
    this.items.replaceChildren(
      ...this.entries[category].map((entry) => {
        const card = Object.assign(document.createElement('button'), { type: 'button', className: 'avatar-gallery-card' });
        card.setAttribute('aria-pressed', String(entry === this.entry));
        const thumb = Object.assign(document.createElement('span'), { className: 'avatar-gallery-thumbnail' });
        thumb.append(Object.assign(document.createElement('img'), { src: entry.thumb, alt: '', loading: 'lazy', draggable: false }));
        card.append(thumb, Object.assign(document.createElement('span'), { textContent: entry.title }));
        card.onclick = () => this.select(entry);
        entry.card = card;
        return card;
      }),
    );
    if (!this.entry || !this.entries[category].includes(this.entry)) this.select(this.entries[category][0]);
  }

  select(entry) {
    if (!entry) return;
    this.stop();
    this.entry = entry;
    for (const card of this.items.children) card.setAttribute('aria-pressed', String(card === entry.card));
    this.heading.textContent = entry.title;
    this.status.hidden = true;
    this.refresh();
    this.drawStill(entry.frameId);
  }

  refresh() {
    const animated = Boolean(this.entry?.kind);
    this.playButton.hidden = this.loopButton.hidden = !animated;
    this.playButton.textContent = this.run ? 'Stop animation' : 'Play animation';
    this.loopButton.setAttribute('aria-pressed', String(this.loop));
  }

  unavailable() {
    this.status.textContent = 'This preview is unavailable.';
    this.status.hidden = false;
  }

  async drawStill(frameId) {
    const token = (this.drawing = {});
    try {
      const bitmap = await this.bank.load(frameId);
      if (this.drawing !== token || this.run) return;
      this.paint((ctx, size) => ctx.drawImage(bitmap, 0, 0, size, size));
    } catch {
      if (this.drawing === token) this.unavailable();
    }
  }

  paint(draw) {
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    draw(ctx, this.canvas.width);
  }

  stop() {
    const run = this.run;
    this.run = null;
    if (run) {
      cancelAnimationFrame(run.raf);
      clearTimeout(run.timer);
    }
    this.wave.hidden = true;
    this.wave.removeAttribute('src');
    this.canvas.hidden = false;
    this.refresh();
    if (run && this.entry) this.drawStill(this.entry.frameId);
  }

  async play() {
    const entry = this.entry;
    if (!entry?.kind || this.run) return;
    const run = (this.run = {});
    this.status.hidden = true;
    this.refresh();
    try {
      if (entry.kind === 'wave') return await this.playWave(run);
      const timeline = await this.timeline(entry);
      if (this.run !== run) return;
      this.animate(run, timeline);
    } catch (error) {
      if (this.run !== run) return;
      this.stop();
      this.unavailable();
      console.warn('Gallery preview failed:', error);
    }
  }

  async playWave(run) {
    const duration = 80 * 42 + 150;
    const cycle = () => {
      if (this.run !== run) return;
      this.canvas.hidden = true;
      this.wave.hidden = false;
      this.wave.src = `${this.catalog.waveUrl}?play=${performance.now() | 0}`;
      run.timer = setTimeout(() => (this.loop ? cycle() : this.stop()), duration);
    };
    cycle();
  }

  async timeline(entry) {
    const bank = this.bank;
    if (entry.kind === 'frames' || entry.kind === 'intro') {
      const steps = entry.kind === 'frames' ? entry.sequence : this.catalog.intro.frames;
      const images = await Promise.all(
        steps.map((step) => (entry.kind === 'frames' ? bank.load(step.id) : loadImage(step.url))),
      );
      const total = steps.reduce((sum, step) => sum + step.ms, 0);
      return {
        duration: total,
        paint: (ctx, size, time) => {
          let remaining = time;
          let index = steps.length - 1;
          for (let i = 0; i < steps.length; i++) {
            if (remaining < steps[i].ms) {
              index = i;
              break;
            }
            remaining -= steps[i].ms;
          }
          ctx.drawImage(images[index], 0, 0, size, size);
        },
      };
    }
    if (entry.kind === 'music') {
      const base = await bank.load(entry.frameId);
      const notes = await Promise.all((this.catalog.music?.notes ?? []).map((note) => loadImage(note.url)));
      const emitters = this.catalog.music?.emitters[entry.frameId] ?? [];
      const scale = this.canvas.width / 1254;
      return {
        duration: 4000,
        paint: (ctx, size, time, elapsed) => {
          ctx.drawImage(base, 0, Math.sin(elapsed / 230) * 2.5, size, size);
          emitters.forEach(([x, y], emitter) => {
            for (let slot = 0; slot < 4; slot++) {
              const age = (elapsed + slot * 650 + emitter * 320) % 2600;
              const rise = age / 2600;
              const note = notes[(slot + emitter) % Math.max(1, notes.length)];
              if (!note) continue;
              ctx.globalAlpha = Math.sin(Math.PI * rise) * 0.95;
              const half = 34 * scale;
              ctx.drawImage(note, (x + Math.sin(age / 340 + slot) * 18) * scale - half, (y - rise * 230) * scale - half, half * 2, half * 2);
            }
          });
          ctx.globalAlpha = 1;
        },
      };
    }
    if (entry.kind === 'cels') {
      const action = entry.id;
      const clip = registeredCelClip(action);
      const master = await bank.load(clip.frameId);
      const names = new Set();
      for (let t = 0; t < clip.durationMs; t += 20) {
        const cel = registeredCelFrame(action, t);
        if (cel) names.add(cel.asset);
      }
      const sheets = new Map(
        await Promise.all([...names].map(async (asset) => [asset, await this.sheet(asset)])),
      );
      return {
        duration: clip.durationMs,
        paint: (ctx, size, time) => {
          const cel = registeredCelFrame(action, time);
          if (!cel) return ctx.drawImage(master, 0, 0, size, size);
          const x = (cel.cell % columns) * cellSize;
          const y = Math.floor(cel.cell / columns) * cellSize;
          ctx.drawImage(sheets.get(cel.asset), x, y, cellSize, cellSize, 0, 0, size, size);
        },
      };
    }
    throw new Error(`Unknown animation ${entry.kind}`);
  }

  async sheet(asset) {
    if (!this.sheets.has(asset)) this.sheets.set(asset, loadImage(`${this.catalog.celBase}${asset}.webp`));
    return this.sheets.get(asset);
  }

  animate(run, { duration, paint }) {
    const start = performance.now();
    let cycle = 0;
    const tick = () => {
      if (this.run !== run) return;
      // requestAnimationFrame's own timestamp can predate `start`, so read the clock directly.
      const elapsed = Math.max(0, performance.now() - start);
      const next = Math.floor(elapsed / duration);
      if (!this.loop && next !== cycle) return this.stop();
      cycle = next;
      this.paint((ctx, size) => paint(ctx, size, elapsed % duration, elapsed));
      run.raf = requestAnimationFrame(tick);
    };
    tick();
  }
}
