// Loads Capri's sprite catalogue the way apps/desktop/avatar-catalog.mjs does
// (schema 1 fallback symbol, schema 2 animated pack), but over fetch() instead
// of Node's fs. The pack is served at /pack/ (APK assets) or /files-pack/
// (app storage); without it the source's fallback symbol is shown.
const PACK_MANIFEST = 'assets/capri/sprites/v1/runtime-sprite-set.json';
const PACK_ROOTS = ['/pack/', '/files-pack/'];
const FALLBACK = '/default/sprite-set.json';
const NAME = /^[a-z][a-z0-9_-]{0,63}$/;
const defaultSettings = { enabled: false, startExpanded: true, firstActivityMs: 30000, activityGapMs: 30000 };

async function getJson(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return JSON.parse((await response.text()).replace(/^\uFEFF/, ''));
}

function build(manifest, base, source) {
  const animated = manifest.schemaVersion === 2;
  if (![1, 2].includes(manifest.schemaVersion) || !Array.isArray(manifest.sprites) || !manifest.sprites.length)
    throw new Error('Invalid sprite manifest');
  const ids = new Set();
  const frames = manifest.sprites.map((item) => {
    if (!item || typeof item.id !== 'string' || ids.has(item.id) || !/^[a-zA-Z0-9_-]+\.png$/.test(item.file ?? ''))
      throw new Error('Invalid or duplicate sprite entry');
    ids.add(item.id);
    return Object.freeze({
      id: item.id,
      frameId: item.id,
      pose: item.pose,
      expression: item.expression,
      label: item.label ?? String(item.expression ?? item.id).replaceAll('_', ' '),
      kind: item.kind,
      canPersist: item.canPersist,
      anchor: item.anchor,
      visibleBounds: item.visibleBounds,
      url: base + item.file,
    });
  });
  const byId = new Map(frames.map((frame) => [frame.id, frame]));
  const clips = animated
    ? (manifest.clips ?? []).filter(
        (clip) => clip && NAME.test(clip.id) && Array.isArray(clip.frames) && clip.frames.every(({ id }) => byId.has(id)),
      )
    : [];
  const choices = frames.filter((frame) => frame.canPersist !== false);
  const clipIds = new Set(clips.map((clip) => clip.id));
  for (const action of animated ? (manifest.actions ?? []) : []) {
    const frame = byId.get(action.frame);
    if (frame && clipIds.has(action.animation) && byId.has(action.returnTo) && !ids.has(action.id))
      choices.push({ ...frame, id: action.id, frameId: frame.id, animation: action.animation, returnTo: action.returnTo, canPersist: false, label: action.label });
  }
  const defaultId = manifest.defaultSprite ?? 'neutral';
  if (!choices.some((choice) => choice.id === defaultId)) throw new Error('Default sprite is missing');
  return {
    source,
    animated,
    canvas: manifest.canvas,
    defaultId,
    frames,
    choices,
    clips,
    settings: animated && manifest.autonomy ? manifest.autonomy : defaultSettings,
  };
}

const POSES = 'assets/capri/sprites/poses-v2/runtime-poses.json';
const MUSIC = 'assets/default/capri-music-v1/runtime-music.json';
const INTRO = 'assets/capri/intro-v1/runtime-intro.json';
const dirOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);

async function optional(url) {
  try {
    return await getJson(url);
  } catch {
    return null;
  }
}

/** Poses, music frames, the startup animation and the hanging cels that ship with the pack. */
async function loadExtras(root, catalog) {
  const [poses, music, intro] = await Promise.all([
    optional(root + POSES),
    optional(root + MUSIC),
    optional(root + INTRO),
  ]);
  const frame = (item, base, kind) =>
    Object.freeze({
      id: item.id,
      frameId: item.id,
      pose: item.pose,
      label: item.label ?? item.id,
      kind,
      anchor: item.anchor,
      visibleBounds: item.visibleBounds,
      mouth: item.mouth,
      url: base + item.file,
    });
  const known = new Set(catalog.frames.map((f) => f.id));
  for (const item of poses?.sprites ?? [])
    if (!known.has(item.id) && /^[a-zA-Z0-9_-]+\.png$/.test(item.file))
      catalog.frames.push(frame(item, `${root}${dirOf(POSES)}PNG/`, 'reviewed_pose'));
  for (const item of music?.frames ?? [])
    if (!known.has(item.id) && /^[a-zA-Z0-9_-]+\.png$/.test(item.file))
      catalog.frames.push(frame(item, root + dirOf(MUSIC), 'reviewed_music'));
  catalog.intro = intro?.frames?.length
    ? {
        fps: intro.fps,
        frames: intro.frames.map((item) => ({
          id: item.id,
          ms: item.ms,
          url: `${root}${dirOf(INTRO)}${item.file}`,
        })),
      }
    : null;
  catalog.music = music
    ? {
        notes: (music.notes ?? []).map((note) => ({ id: note.id, url: root + dirOf(MUSIC) + note.file })),
        emitters: Object.fromEntries((music.frames ?? []).map((item) => [item.id, item.emitters ?? []])),
      }
    : null;
  catalog.waveUrl = `${root}assets/default/capri-wave.webp`;
  catalog.celBase = `${root}assets/default/hanging-cels/`;
  catalog.faceBase = '/default/capri-face/';
  return catalog;
}

export async function loadCatalog() {
  for (const root of PACK_ROOTS) {
    try {
      const base = `${root}${PACK_MANIFEST.slice(0, PACK_MANIFEST.lastIndexOf('/') + 1)}`;
      const catalog = build(await getJson(root + PACK_MANIFEST), base, 'capri-pack');
      return await loadExtras(root, catalog);
    } catch {
      /* try the next location, then the fallback symbol */
    }
  }
  return build(await getJson(FALLBACK), '/default/', 'fallback');
}
