/* DASZFRAME — video media and playback (media.js)
   DZMedia: imports video, audio and picture files, makes film-strip frames and
   waveforms for the timeline, and keeps the project and its files in IndexedDB.
   DZPlayer: draws the timeline to a canvas and plays its sound. It keeps media
   elements only for clips near the playhead, and lines up the next clip early
   so cuts play without a gap. Files never leave the device. */
(function (global) {
  'use strict';
  const T = global.DZTimeline;

  const files = new Map();   // media id → File/Blob
  const urls = new Map();    // media id → object URL
  const images = new Map();  // media id → HTMLImageElement
  const art = new Map();     // media id → {thumbs:[{t,img}], peaks, sound:'yes'|'no'|'unknown'}
  const PEAKS_PER_SECOND = 50, THUMB_H = 54;
  const WAVE_MAX_BYTES = 300e6, WAVE_MAX_SECONDS = 1200;

  function url(id) {
    if (!urls.has(id) && files.has(id)) urls.set(id, URL.createObjectURL(files.get(id)));
    return urls.get(id);
  }
  function release(id) {
    if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
    [files, urls, images, art].forEach(m => m.delete(id));
  }

  const once = (el, ok, ms = 15000) => new Promise((res, rej) => {
    const done = (fn, v) => { clearTimeout(timer); el.removeEventListener(ok, yes); el.removeEventListener('error', no); fn(v); };
    const yes = () => done(res), no = () => done(rej, new Error('unreadable'));
    const timer = setTimeout(() => done(rej, new Error('timed out')), ms);
    el.addEventListener(ok, yes); el.addEventListener('error', no);
  });

  function loadImage(id) {
    const img = new Image();
    img.src = url(id);
    images.set(id, img);
    return img.decode().then(() => img);
  }

  // Read a file's kind, size and length. Rejects if the browser can't play it.
  async function importFile(file) {
    const id = T.uid();
    files.set(id, file);
    try {
      if (file.type.startsWith('image/')) {
        const img = await loadImage(id);
        return { id, name: file.name, kind: 'image', w: img.naturalWidth, h: img.naturalHeight };
      }
      const v = document.createElement('video');
      v.preload = 'metadata'; v.muted = true;
      const ready = once(v, 'loadedmetadata');
      v.src = url(id);
      await ready;
      if (!isFinite(v.duration)) { // screen recordings often have no stored length
        const got = once(v, 'seeked');
        v.currentTime = 1e7;
        await got;
      }
      const duration = isFinite(v.duration) ? v.duration : v.currentTime;
      const out = { id, name: file.name, kind: v.videoWidth ? 'video' : 'audio', w: v.videoWidth, h: v.videoHeight, duration };
      v.removeAttribute('src'); v.load();
      if (!(duration > 0)) throw new Error('empty');
      return out;
    } catch (err) { release(id); throw err; }
  }

  // ── Film strips and waveforms, one file at a time in the background ────────
  let queue = Promise.resolve();
  function prepare(m, onChange) {
    if (art.has(m.id)) return;
    const a = { thumbs: [], peaks: null, sound: m.kind === 'image' ? 'no' : 'unknown' };
    art.set(m.id, a);
    queue = queue.then(async () => {
      if (!files.has(m.id)) return;
      try {
        if (m.kind === 'image') {
          const img = images.get(m.id) || await loadImage(m.id);
          a.thumbs.push({ t: 0, img: shrink(img, img.naturalWidth, img.naturalHeight) });
        } else {
          if (m.kind === 'video') await filmStrip(m, a, onChange);
          await waveform(m, a);
        }
      } catch (err) { console.warn('Could not draw ' + m.name + ' on the timeline:', err); }
      onChange();
    });
  }

  function shrink(src, w, h) {
    const c = document.createElement('canvas');
    c.height = THUMB_H; c.width = Math.max(1, Math.round(THUMB_H * w / h));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  async function filmStrip(m, a, onChange) {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    const ready = once(v, 'loadeddata');
    v.src = url(m.id);
    await ready;
    const n = Math.min(60, Math.max(3, Math.ceil(m.duration)));
    for (let i = 0; i < n && files.has(m.id); i++) {
      const t = (i + .5) / n * m.duration, got = once(v, 'seeked');
      v.currentTime = t;
      await got;
      a.thumbs.push({ t, img: shrink(v, v.videoWidth, v.videoHeight) });
      if (i % 6 === 0) onChange();
    }
    v.removeAttribute('src'); v.load();
  }

  async function waveform(m, a) {
    const f = files.get(m.id);
    if (!f || f.size > WAVE_MAX_BYTES || m.duration > WAVE_MAX_SECONDS) return;
    let buf;
    try {
      // A low sample rate is plenty for drawing and keeps memory down.
      buf = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await f.arrayBuffer());
    } catch (_) { a.sound = m.kind === 'audio' ? 'yes' : 'no'; return; }
    a.sound = 'yes';
    const d = buf.getChannelData(0), step = buf.sampleRate / PEAKS_PER_SECOND;
    const peaks = new Uint8Array(Math.ceil(d.length / step));
    for (let i = 0; i < peaks.length; i++) {
      let mx = 0;
      for (let j = Math.floor(i * step), e = Math.min(d.length, (i + 1) * step); j < e; j++) mx = Math.max(mx, Math.abs(d[j]));
      peaks[i] = Math.min(255, mx * 255);
    }
    a.peaks = peaks;
  }

  // ── Autosave ───────────────────────────────────────────────────────────────
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('daszframe-video', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('project'); r.result.createObjectStore('files'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), r = fn(t.objectStore(store));
      t.oncomplete = () => res(r && r.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  }
  const saveFile = (id) => tx('files', 'readwrite', s => s.put(files.get(id), id));

  // Projects are kept by id. 'open' holds the id of the one last open. Older
  // versions kept a single project under 'current'; it moves over on first use.
  const saveProject = async (p) => { await tx('project', 'readwrite', s => { s.put({ ...p, edited: Date.now() }, p.id); s.put(p.id, 'open'); }); };
  async function allProjects() {
    const old = await tx('project', 'readonly', s => s.get('current'));
    if (old) {
      const id = old.id || T.uid() + T.uid();
      await tx('project', 'readwrite', s => { s.put({ ...old, id, edited: old.edited || Date.now() }, id); s.put(id, 'open'); s.delete('current'); });
    }
    return (await tx('project', 'readonly', s => s.getAll())).filter(p => p && p.media && p.id);
  }
  // Remove stored files that no project uses.
  async function prune(all) {
    const used = new Set(all.flatMap(p => Object.keys(p.media)));
    for (const k of await tx('files', 'readonly', s => s.getAllKeys())) if (!used.has(k)) await tx('files', 'readwrite', s => s.delete(k));
  }
  async function loadProject(id) {
    const all = await allProjects(), want = id || await tx('project', 'readonly', s => s.get('open'));
    if (!id) await prune(all);
    let p = all.find(o => o.id === want);
    if (!p) return null;
    // Stickers no longer on the timeline are not listed anywhere, so let them go.
    const media = Object.fromEntries(Object.entries(p.media).filter(([k, m]) => !m.sticker || p.clips.some(c => c.mediaId === k)));
    p = { ...p, media };
    for (const k of Object.keys(media)) { const f = await tx('files', 'readonly', s => s.get(k)); if (f) files.set(k, f); }
    await Promise.all(Object.values(media).filter(m => m.kind === 'image' && files.has(m.id)).map(m => loadImage(m.id).catch(() => {})));
    await tx('project', 'readwrite', s => s.put(p.id, 'open'));
    return p;
  }
  async function listProjects() {
    const all = await allProjects(), sizes = new Map();
    for (const p of all) for (const k of Object.keys(p.media)) if (!sizes.has(k)) { const f = await tx('files', 'readonly', s => s.get(k)); sizes.set(k, f ? f.size : 0); }
    return all.sort((a, b) => (b.edited || 0) - (a.edited || 0))
      .map(p => ({ id: p.id, name: p.name, edited: p.edited, length: T.timecode(p, T.duration(p)).slice(0, -3), bytes: Object.keys(p.media).reduce((n, k) => n + sizes.get(k), 0) }));
  }
  async function deleteProject(id) {
    await tx('project', 'readwrite', s => s.delete(id));
    await prune(await allProjects());
  }
  const closeProject = async () => { [...files.keys()].forEach(release); await tx('project', 'readwrite', s => s.delete('open')); };

  // A project file: a first line, the length of the plan, the plan as JSON,
  // then every media file one after the other.
  const MAGIC = 'DASZFRAME PROJECT 1\n';
  function packProject(p) {
    const list = Object.keys(p.media).filter(k => files.has(k)), luts = [];
    const missing = Object.keys(p.media).length - list.length;
    const clips = p.clips.map(c => { // clips often share one colour file, so write it once
      if (!c.grade || !c.grade.lutData) return c;
      let i = luts.indexOf(c.grade.lutData);
      if (i < 0) i = luts.push(c.grade.lutData) - 1;
      return { ...c, grade: { ...c.grade, lutData: i } };
    });
    const plan = new TextEncoder().encode(JSON.stringify({ project: { ...p, clips }, luts, files: list.map(k => ({ id: k, name: files.get(k).name || p.media[k].name, type: files.get(k).type, size: files.get(k).size })) }));
    const n = new DataView(new ArrayBuffer(4));
    n.setUint32(0, plan.length, true);
    return { blob: new Blob([MAGIC, n, plan, ...list.map(k => files.get(k))], { type: 'application/octet-stream' }), missing };
  }
  // Reads a project file and stores it as a new project. Returns its id.
  async function unpackProject(file, tick) {
    const odd = () => new Error('This is not a DASZFRAME video project, or it is damaged.'), start = MAGIC.length + 4;
    const head = await file.slice(0, start).arrayBuffer();
    if (head.byteLength < start || new TextDecoder().decode(head.slice(0, MAGIC.length)) !== MAGIC) throw odd();
    const len = new DataView(head).getUint32(MAGIC.length, true);
    let plan;
    try { plan = JSON.parse(await file.slice(start, start + len).text()); } catch (_) { throw odd(); }
    const q = plan.project, ok = (l) => Array.isArray(l);
    if (!q || !ok(q.clips) || !ok(q.tracks) || !ok(plan.files) || typeof q.media !== 'object' || !q.tracks.some(t => t.kind === 'video')) throw odd();
    if (plan.files.reduce((n, f) => n + f.size, start + len) !== file.size) throw new Error('Part of this project file is missing. Copy it over again.');
    // Fresh ids, so opening the same file twice never touches the first copy.
    const ids = new Map(Object.keys(q.media).map(k => [k, T.uid() + T.uid()])), id = T.uid() + T.uid(), media = {}, turn = (k) => ids.get(k) || k;
    for (const [k, m] of Object.entries(q.media)) media[turn(k)] = { ...m, id: turn(k), ...(m.from && { from: turn(m.from) }), ...(m.back && { back: { ...m.back, media: turn(m.back.media) } }) };
    const clips = q.clips.map(c => ({ ...c, mediaId: c.mediaId && turn(c.mediaId), ...(c.pin && { pin: { ...c.pin, media: turn(c.pin.media) } }), ...(c.grade && typeof c.grade.lutData === 'number' && { grade: { ...c.grade, lutData: (plan.luts || [])[c.grade.lutData] } }) }));
    const kept = clips.filter(c => (c.text || media[c.mediaId]) && q.tracks.some(t => t.id === c.trackId) && Number.isFinite(c.start) && c.dur > 0);
    let at = start + len;
    try {
      for (const [i, f] of plan.files.entries()) {
        tick(i, plan.files.length);
        if (ids.has(f.id)) await tx('files', 'readwrite', s => s.put(new File([file.slice(at, at + f.size)], String(f.name), { type: String(f.type || '') }), turn(f.id)));
        at += f.size;
      }
      await tx('project', 'readwrite', s => s.put({ ...q, id, media, clips: kept, edited: Date.now() }, id));
    } catch (err) {
      await tx('files', 'readwrite', s => { ids.forEach(k => s.delete(k)); }).catch(() => {});
      throw err.name === 'QuotaExceededError' ? new Error('There is not enough browser storage for this project.') : err;
    }
    return id;
  }

  global.DZMedia = { files, art, url, importFile, images, prepare, release, forMask, once, saveProject, saveFile, loadProject, listProjects, deleteProject, closeProject, packProject, unpackProject, PEAKS_PER_SECOND };

  // ══ Player ═════════════════════════════════════════════════════════════════
  const LOOK_AHEAD = 2.5;   // seconds before a clip starts that it is lined up
  const DRIFT = 0.18;       // seconds a clip may run off before it is corrected
  const MAX_STALL = 1500;   // ms to wait for a slow file before carrying on

  // Shrink a frame for the subject finder, which works at a low size anyway.
  function forMask(src, m, pad) {
    const k = 384 / Math.max(m.w, m.h), c = pad || document.createElement('canvas');
    c.width = Math.round(m.w * k); c.height = Math.round(m.h * k);
    const x = c.getContext('2d');
    if (src.toVideoFrame) src.draw(x, 0, 0, c.width, c.height); else x.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  // Lets clips play louder than the original. Made on first use.
  let audio = null;
  function booster(el) {
    if (!audio) { audio = new AudioContext(); }
    const g = audio.createGain();
    audio.createMediaElementSource(el).connect(g); g.connect(audio.destination);
    return g;
  }

  class Player {
    constructor() {
      this.project = T.create();
      this.frame = 0; this.playing = false;
      this.els = new Map();
      this.masks = new Map();
      this.composer = new global.DZCompose.Composer();
      this.canvas = null;
      this.onFrame = () => {}; this.onState = () => {};
      this.loop = this.loop.bind(this);
    }

    setCanvas(c) { this.canvas = c; this.sync(); }
    setProject(p) { this.project = p; this.sync(); }

    element(c) {
      let e = this.els.get(c.id);
      if (e && e.media !== c.mediaId) { this.drop(c.id); this.masks.delete(c.id); e = null; } // now uses another file
      if (!e) {
        const isVideo = (T.trackOf(this.project, c.trackId) || {}).kind === 'video';
        const el = document.createElement(isVideo ? 'video' : 'audio');
        el.preload = 'auto'; el.playsInline = true;
        e = { el, want: null, media: c.mediaId };
        el.addEventListener('seeked', () => {
          if (e.want !== null) { const t = e.want; e.want = null; el.currentTime = t; } else if (!this.playing) this.draw();
        });
        el.addEventListener('loadeddata', () => { if (!this.playing) this.draw(); });
        // The new picture can arrive just after `seeked`, so draw again when it does.
        if (isVideo && el.requestVideoFrameCallback) { const fresh = () => { if (!this.playing) this.draw(); el.requestVideoFrameCallback(fresh); }; el.requestVideoFrameCallback(fresh); }
        el.src = global.DZMedia.url(c.mediaId);
        this.els.set(c.id, e);
      }
      return e;
    }
    // While scrubbing, only the latest position matters.
    seek(e, t) {
      if (Math.abs((e.want === null ? e.el.currentTime : e.want) - t) < .004) return;
      if (e.el.seeking) e.want = t; else e.el.currentTime = t;
    }
    drop(id) {
      const { el } = this.els.get(id);
      el.pause(); el.removeAttribute('src'); el.load();
      this.els.delete(id);
    }

    sync() {
      const p = this.project, f = this.frame, ahead = LOOK_AHEAD * p.fps;
      const keep = new Set();
      p.clips.forEach(c => {
        const m = p.media[c.mediaId], tr = T.trackOf(p, c.trackId);
        if (!m || !tr || m.kind === 'image' || !files.has(m.id)) return;
        // `live` covers a clip still on screen while the next one comes in.
        const live = f >= c.start && f < T.shownUntil(p, c), sounding = f < T.end(c);
        if (!live && !(c.start > f && c.start - f < ahead)) return;
        keep.add(c.id);
        const e = this.element(c), el = e.el;
        const gain = Math.max(0, T.gainAt(p, c, f));
        el.muted = !!(c.muted || tr.muted || (live && !sounding));
        if (c.volume > 1 && !e.gain) e.gain = booster(el);
        if (e.gain) { e.gain.gain.value = gain; el.volume = 1; if (this.playing && audio.state === 'suspended') audio.resume(); }
        else el.volume = Math.min(1, gain);
        const rate = Math.max(.0625, Math.min(16, T.speedAt(c, live ? f : c.start)));
        if (Math.abs(el.playbackRate / rate - 1) > .02 || (!c.ramp && el.playbackRate !== rate)) el.playbackRate = rate;
        const t = Math.min(m.duration - .001, T.sourceTime(p, c, live ? f : c.start));
        if (live && this.playing) {
          if (Math.abs(el.currentTime - t) > DRIFT && !el.seeking && t < m.duration - .1) el.currentTime = t;
          if (el.paused && !el.ended) el.play().catch(() => {});
        } else {
          if (!el.paused) el.pause();
          // The middle of the frame avoids landing on the one before it.
          // Right at the end, Chrome can show black instead of the last picture.
          this.seek(e, Math.max(0, Math.min(m.duration - .02, t + .5 / p.fps * c.speed)));
        }
      });
      [...this.els.keys()].forEach(id => { if (!keep.has(id)) this.drop(id); });
      this.masks.forEach((_, id) => { if (!p.clips.some(c => c.id === id && c.cut)) this.masks.delete(id); });
      this.draw();
    }

    waiting() {
      const p = this.project;
      return p.clips.some(c => {
        const e = this.els.get(c.id);
        return e && this.frame >= c.start && this.frame < T.shownUntil(p, c) && !e.el.error && !e.el.ended && e.el.readyState < 3;
      });
    }

    draw() {
      const cv = this.canvas, p = this.project;
      if (!cv) return;
      const f = this.frame, el = (c) => (this.els.get(c.id) || {}).el;
      // Keep the last picture on screen while a video is still finding its place.
      if (p.clips.some(c => {
        const t = T.trackOf(p, c.trackId), e = el(c);
        return e && t.kind === 'video' && !t.hidden && f >= c.start && f < T.shownUntil(p, c) && e.readyState < 2 && !e.error;
      })) return;
      const picture = (c, m) => m.kind === 'image' ? images.get(m.id) : el(c);
      this.composer.compose(cv.getContext('2d'), cv.width, cv.height, p, f, { picture, mask: c => this.mask(c, T.mediaOf(p, c), picture) });
    }

    // The current moment at full project size, for the Photo editor.
    snapshot() {
      const c = document.createElement('canvas'), p = this.project;
      c.width = p.w; c.height = p.h;
      const keep = this.canvas;
      this.canvas = c; this.draw(); this.canvas = keep; this.draw();
      return c;
    }

    // Newest subject mask for a clip. Asks for a fresh one when the picture has
    // moved on; while playing, the mask can trail by a frame or two.
    mask(c, m, picture) {
      const src = picture(c, m), at = m.kind === 'image' ? 0 : src.currentTime;
      let k = this.masks.get(c.id);
      if (!k) this.masks.set(c.id, k = { at: null, busy: false, canvas: null });
      if (k.at !== at && !k.busy && !k.failed) {
        k.busy = true;
        global.DZSeg.frame(forMask(src, m)).then(cv => { k.canvas = cv; k.at = at; k.busy = false; if (!this.playing) this.draw(); })
          .catch(err => { console.warn('Subject finder unavailable:', err); k.busy = false; k.failed = true; });
      }
      return k.canvas;
    }

    seekTo(frame) {
      this.frame = Math.max(0, Math.round(frame));
      this.last = performance.now();
      this.sync(); this.onFrame(this.frame);
    }
    play() {
      const total = T.duration(this.project);
      if (this.playing || !total) return;
      if (this.frame >= total - 1) this.frame = 0;
      this.playing = true; this.last = performance.now(); this.stalled = 0;
      this.sync(); this.onState(true);
      requestAnimationFrame(this.loop);
    }
    pause() {
      if (!this.playing) return;
      this.playing = false;
      this.frame = Math.floor(this.frame);
      this.sync(); this.onState(false); this.onFrame(this.frame);
    }
    toggle() { this.playing ? this.pause() : this.play(); }

    loop(now) {
      if (!this.playing) return;
      const dt = Math.max(0, now - this.last);
      this.last = now;
      if (this.waiting() && this.stalled < MAX_STALL) this.stalled += dt;
      else { if (!this.waiting()) this.stalled = 0; this.frame += dt / 1000 * this.project.fps; }
      const total = T.duration(this.project);
      if (this.frame >= total) { this.frame = Math.max(0, total - 1); this.pause(); return; }
      this.sync(); this.onFrame(this.frame);
      requestAnimationFrame(this.loop);
    }
  }
  global.DZPlayer = Player;
})(window);
