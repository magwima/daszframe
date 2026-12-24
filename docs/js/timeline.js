/* DASZFRAME — video timeline model (timeline.js)
   Pure functions: each takes a project and returns a new one, so undo is just
   keeping the old object. No DOM in here.

   Clip `start` and `dur` are whole project frames, which keeps cuts exact.
   Clip `in` is the source position in seconds.
   Tracks are listed top to bottom: video tracks first, then audio tracks. The
   lowest video track is the main track. With the magnet on, the main track
   closes its own gaps and dropped clips slot in between their neighbours.
   Attaches window.DZTimeline. */
(function (global) {
  'use strict';

  const uid = () => Math.random().toString(36).slice(2, 10);
  const IMAGE_SECONDS = 3;

  const create = () => ({
    format: 1, id: uid() + uid(), name: 'Untitled video', w: 1920, h: 1080, sized: false, fps: 30, magnet: true,
    media: {}, clips: [],
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
  });

  const end = (c) => c.start + c.dur;
  const byStart = (a, b) => a.start - b.start;
  const clipsOn = (p, tid) => p.clips.filter(c => c.trackId === tid).sort(byStart);
  const duration = (p) => p.clips.reduce((m, c) => Math.max(m, end(c)), 0);
  const trackOf = (p, id) => p.tracks.find(t => t.id === id);
  const mainTrack = (p) => p.tracks.filter(t => t.kind === 'video').pop();
  const isMagnetic = (p, tid) => p.magnet && mainTrack(p).id === tid;
  const isLocked = (p, c) => !!(trackOf(p, c.trackId) || {}).locked;
  // ── Speed ramps ────────────────────────────────────────────────────────────
  // A ramp speeds up and slows down inside a clip while using the same footage
  // over the same length, so trimming and everything else works as usual.
  const RAMPS = { build: [.45, .55, .8, 1.3, 2], settle: [2, 1.3, .8, .55, .45], hero: [2.2, 2, .6, .32, .32, .6, 2, 2.2], burst: [.5, .55, 1.6, 2.4, 1.6, .55, .5], pulse: [1.8, .4, 1.8, .4, 1.8, .4, 1.8] };
  const rampTables = {};
  function rampTable(id) { // running share of the footage used, at 256 even steps
    if (!rampTables[id]) {
      const r = RAMPS[id], at = (u) => { const x = u * (r.length - 1), k = Math.min(r.length - 2, Math.floor(x)), v = x - k, e = v * v * (3 - 2 * v); return r[k] + (r[k + 1] - r[k]) * e; };
      const t = new Float64Array(257);
      for (let i = 1; i <= 256; i++) t[i] = t[i - 1] + at((i - .5) / 256);
      const all = t[256];
      rampTables[id] = t.map(v => v / all);
    }
    return rampTables[id];
  }
  // Share of the clip's footage used after a share `u` of its length.
  function rampShare(c, u) {
    if (!c.ramp || !RAMPS[c.ramp] || u <= 0 || u >= 1) return u;
    const t = rampTable(c.ramp), x = u * 256, k = Math.floor(x);
    return t[k] + (t[k + 1] - t[k]) * (x - k);
  }
  const speedAt = (c, frame) => { const u = (frame - c.start) / c.dur; return c.ramp && u >= 0 && u < 1 ? c.speed * (rampShare(c, Math.min(1, u + .004)) - rampShare(c, Math.max(0, u - .004))) / (Math.min(1, u + .004) - Math.max(0, u - .004)) : c.speed; };
  const sourceTime = (p, c, frame) => c.in + rampShare(c, (frame - c.start) / c.dur) * c.dur / p.fps * c.speed;
  // The other way round: the frame at which a moment of the file is shown.
  function frameOf(p, c, t) {
    const v = (t - c.in) / (c.dur / p.fps * c.speed);
    if (!c.ramp || v <= 0 || v >= 1) return c.start + v * c.dur;
    let a = 0, b = 1;
    for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (rampShare(c, m) < v) a = m; else b = m; }
    return c.start + a * c.dur;
  }
  const setClips = (p, clips) => ({ ...p, clips });
  // Text clips have no file behind them.
  const TEXT = { kind: 'text', name: 'Text' };
  const mediaOf = (p, c) => c.text ? TEXT : p.media[c.mediaId];
  const isStill = (p, c) => { const m = mediaOf(p, c); return !m || m.kind === 'image' || m.kind === 'text'; };
  const patch = (p, id, upd) => setClips(p, p.clips.map(c => c.id === id ? { ...c, ...upd } : c));

  // Longest a clip may run from its current in-point.
  function maxDur(p, c) {
    if (isStill(p, c)) return Infinity;
    const m = p.media[c.mediaId];
    return Math.max(1, Math.floor((m.duration - c.in) / c.speed * p.fps + 1e-6));
  }

  function trackName(p, id) {
    const t = trackOf(p, id), same = p.tracks.filter(x => x.kind === t.kind), i = same.indexOf(t);
    if (t.role === 'captions') return 'Captions';
    if (t.kind === 'audio') return 'Audio ' + (i + 1);
    return i === same.length - 1 ? 'Main' : 'Overlay ' + (same.length - 1 - i);
  }

  // Close gaps on the main track and drop tracks that are no longer used.
  function tidy(p) {
    const main = mainTrack(p);
    if (p.magnet && !main.locked) {
      const at = new Map();
      let x = 0;
      clipsOn(p, main.id).forEach(c => { at.set(c.id, x); x += c.dur; });
      p = setClips(p, p.clips.map(c => at.has(c.id) && at.get(c.id) !== c.start ? { ...c, start: at.get(c.id) } : c));
    }
    const used = new Set(p.clips.map(c => c.trackId));
    const firstAudio = p.tracks.find(t => t.kind === 'audio');
    let tracks = p.tracks.filter(t => used.has(t.id) || t === main);
    if (!tracks.some(t => t.kind === 'audio')) tracks = [...tracks, firstAudio];
    return tracks.length === p.tracks.length ? p : { ...p, tracks };
  }

  function addTrack(p, kind, role) {
    const t = role ? { id: uid(), kind, role } : { id: uid(), kind };
    return [{ ...p, tracks: kind === 'video' ? [t, ...p.tracks] : [...p.tracks, t] }, t.id];
  }

  // The shift nearest to `want` that puts every clip in free space.
  function nearestShift(p, moving, want) {
    if (!moving.length) return want;
    const first = Math.min(...moving.map(c => c.start));
    const pairs = [];
    moving.forEach(m => p.clips.forEach(s => { if (s.trackId === m.trackId) pairs.push([m, s]); }));
    const fits = (d) => first + d >= 0 && pairs.every(([m, s]) => m.start + d >= end(s) || end(m) + d <= s.start);
    const options = [Math.max(want, -first), -first];
    pairs.forEach(([m, s]) => options.push(end(s) - m.start, s.start - end(m)));
    options.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
    const hit = options.find(fits);
    return hit === undefined ? Math.max(0, duration(p) - first) : hit;
  }

  // Put clips that are not yet in `p` onto their tracks. On a magnetic main
  // track `goesAfter(clip)` says which neighbours come before the dropped clips.
  function place(p, clips, shift, goesAfter) {
    const block = clips.filter(c => isMagnetic(p, c.trackId)).sort(byStart);
    const rest = clips.filter(c => !block.includes(c));
    const d = nearestShift(p, rest, shift);
    let out = [...p.clips, ...rest.map(c => ({ ...c, start: c.start + d }))];
    if (block.length) {
      const order = clipsOn(p, block[0].trackId);
      let i = order.findIndex(c => !goesAfter(c));
      if (i < 0) i = order.length;
      order.splice(i, 0, ...block);
      const at = new Map();
      let x = 0;
      order.forEach(c => { at.set(c.id, x); x += c.dur; });
      out = [...out, ...block].map(c => at.has(c.id) ? { ...c, start: at.get(c.id) } : c);
    }
    return setClips(p, out);
  }

  // target: a track id, 'new' (a new track of the clip's kind) or null (keep tracks).
  // Only a single clip can change track.
  function move(p, ids, shift, target) {
    let moving = p.clips.filter(c => ids.includes(c.id) && !isLocked(p, c));
    if (!moving.length) return p;
    let base = setClips(p, p.clips.filter(c => !moving.includes(c)));
    const lead = moving[0];
    if (moving.length === 1 && target) {
      const kind = trackOf(p, lead.trackId).kind;
      let tid = target;
      if (target === 'new') [base, tid] = addTrack(base, kind);
      const t = trackOf(base, tid);
      if (t && t.kind === kind && !t.locked) moving = [{ ...lead, trackId: tid }];
    }
    // Reordering inside the main track: swap once the leading edge passes a
    // neighbour's middle. Coming from another track: go by the clip's middle.
    const mid = (c) => c.start + c.dur / 2;
    const inMain = p.clips.filter(c => moving.some(m => m.id === c.id) && isMagnetic(p, c.trackId));
    const from = Math.min(...inMain.map(c => c.start)), to = Math.max(...inMain.map(end));
    const goesAfter = inMain.length
      ? (o) => o.start >= from ? to + shift > mid(o) : from + shift >= mid(o)
      : (o) => mid(lead) + shift >= mid(o);
    return tidy(place(base, moving, shift, goesAfter));
  }

  function clipFor(p, media, trackId, start) {
    const dur = media.kind === 'image' ? IMAGE_SECONDS * p.fps : Math.max(1, Math.floor(media.duration * p.fps + 1e-6));
    return { id: uid(), trackId, mediaId: media.id, start, dur, in: 0, speed: 1, volume: 1, muted: false, fit: 'fit' };
  }

  // ── Placement and movement over time ───────────────────────────────────────
  // x and y are the centre's offset as a share of the frame, so a project can
  // change shape or export size freely. `keys` hold the same values at frames
  // counted from the clip's start.
  const PLACE = { x: 0, y: 0, scale: 1, rot: 0, opacity: 1 };
  const placeOf = (c) => { const o = {}; for (const k in PLACE) o[k] = c[k] === undefined ? PLACE[k] : c[k]; return o; };
  function placeAt(c, frame) {
    const keys = c.keys, f = frame - c.start;
    if (!keys || !keys.length) return placeOf(c);
    if (f <= keys[0].f) return placeOf(keys[0]);
    for (let i = 1; i < keys.length; i++) {
      if (f > keys[i].f) continue;
      const a = placeOf(keys[i - 1]), b = placeOf(keys[i]), u = (f - keys[i - 1].f) / (keys[i].f - keys[i - 1].f), e = u * u * (3 - 2 * u);
      for (const k in a) a[k] += (b[k] - a[k]) * e;
      return a;
    }
    return placeOf(keys[keys.length - 1]);
  }
  // Change placement. With keyframes on, the change is stored at this frame.
  function setPlace(p, id, frame, upd) {
    const c = p.clips.find(o => o.id === id);
    if (!c || isLocked(p, c)) return p;
    if (!c.keys || !c.keys.length) return patch(p, id, upd);
    const f = Math.max(0, Math.min(c.dur - 1, Math.floor(frame) - c.start));
    const key = { ...placeAt(c, c.start + f), ...upd, f };
    return patch(p, id, { keys: [...c.keys.filter(k => k.f !== f), key].sort((a, b) => a.f - b.f) });
  }
  function toggleKey(p, id, frame) {
    const c = p.clips.find(o => o.id === id), f = Math.max(0, Math.min(c.dur - 1, Math.floor(frame) - c.start)), keys = c.keys || [];
    if (keys.some(k => k.f === f)) {
      const left = keys.filter(k => k.f !== f);
      return patch(p, id, left.length ? { keys: left } : { ...placeOf(keys[0]), keys: null });
    }
    return patch(p, id, { keys: [...keys, { ...placeAt(c, c.start + f), f }].sort((a, b) => a.f - b.f) });
  }
  // Keyframes and spoken-word times both count from the clip's start.
  const shiftKeys = (c, d) => ({
    ...(c.keys ? { keys: c.keys.map(k => ({ ...k, f: k.f - d })) } : {}),
    ...(c.text && c.text.words ? { text: { ...c.text, words: c.text.words.map(f => f - d) } } : {}),
  });

  // ── Transitions ────────────────────────────────────────────────────────────
  // `trans` sits on the incoming clip. While it plays, the clip before stays
  // on screen past its end, so nothing on the timeline has to move.
  function before(p, c) { return p.clips.find(o => o.trackId === c.trackId && end(o) === c.start); }
  const transFrames = (c) => c.trans ? Math.min(c.trans.dur, c.dur) : 0;
  const links = new WeakMap();
  function outgoing(p) { // clip id → {next, dur} for clips shown past their end
    if (!links.has(p)) {
      const m = new Map();
      p.clips.forEach(c => { const o = c.trans && before(p, c); if (o) m.set(o.id, { next: c, dur: transFrames(c) }); });
      links.set(p, m);
    }
    return links.get(p);
  }
  const shownUntil = (p, c) => { const l = outgoing(p).get(c.id); return end(c) + (l ? l.dur : 0); };

  // Loudness of a clip at a frame, with its fades.
  function gainAt(p, c, frame) {
    const f = frame - c.start, a = (c.fadeIn || 0) * p.fps, b = (c.fadeOut || 0) * p.fps;
    let g = c.volume;
    if (a > 0) g *= Math.max(0, Math.min(1, f / a));
    if (b > 0) g *= Math.max(0, Math.min(1, (c.dur - f) / b));
    return g;
  }

  // ── Text and captions ──────────────────────────────────────────────────────
  const textClip = (trackId, start, dur, text, extra) => ({ id: uid(), trackId, mediaId: null, start, dur, in: 0, speed: 1, volume: 1, muted: true, fit: 'fit', text, ...extra });
  function freeTrack(p, kind, start, dur) {
    const main = mainTrack(p).id;
    return p.tracks.filter(t => t.kind === kind && !t.locked && !t.role && t.id !== main).reverse()
      .find(t => clipsOn(p, t.id).every(o => o.start >= start + dur || end(o) <= start));
  }
  function addText(p, frame, text, extra) {
    const dur = 3 * p.fps, t = freeTrack(p, 'video', frame, dur);
    let tid = t && t.id;
    if (!tid) [p, tid] = addTrack(p, 'video');
    const c = textClip(tid, frame, dur, text, extra);
    return [setClips(p, [...p.clips, c]), c.id];
  }
  const wordsOf = (value) => value.trim().split(/\s+/).filter(Boolean);
  // The frame, from the clip's start, at which each word is spoken. Without
  // recorded times (or after a rewrite) the time is shared out by word length.
  function wordFrames(c) {
    const list = wordsOf(c.text.value), w = c.text.words;
    if (w && w.length === list.length) return w;
    const all = list.reduce((s, x) => s + x.length + 2, 0);
    let at = 0;
    return list.map(x => { const f = Math.round(at / all * c.dur); at += x.length + 2; return f; });
  }
  // Replace all captions with new lines: [{from, to, text, words?}] in seconds.
  function setCaptions(p, lines, style, extra) {
    const old = p.tracks.find(t => t.role === 'captions');
    if (old) p = { ...p, tracks: p.tracks.filter(t => t !== old), clips: p.clips.filter(c => c.trackId !== old.id) };
    let tid, at = 0;
    [p, tid] = addTrack(p, 'video', 'captions');
    const made = [];
    [...lines].sort((a, b) => a.from - b.from).forEach(l => {
      const s = Math.max(at, Math.round(l.from * p.fps)), e = Math.round(l.to * p.fps);
      if (!l.text.trim() || e <= s) return;
      const words = l.words && l.words.length === wordsOf(l.text).length ? l.words.map(w => Math.max(0, Math.round(w * p.fps) - s)) : undefined;
      made.push(textClip(tid, s, e - s, { ...style, value: l.text.trim(), words }, extra)); at = e;
    });
    return made.length ? setClips(p, [...p.clips, ...made]) : tidy(p);
  }
  function captionLines(p) {
    const t = p.tracks.find(x => x.role === 'captions');
    return t ? clipsOn(p, t.id).map(c => ({ from: c.start / p.fps, to: end(c) / p.fps, text: c.text.value, words: c.text.words && c.text.words.map(f => (c.start + f) / p.fps) })) : [];
  }

  // Shorten or lengthen main-track clips so every cut lands on a beat.
  // beats: frames, ascending. Clips never run past their footage.
  function cutToBeats(p, beats) {
    const main = mainTrack(p);
    if (main.locked || !beats.length) return p;
    const least = Math.round(p.fps * .3), upd = new Map();
    let x = 0;
    clipsOn(p, main.id).forEach(c => {
      const start = p.magnet ? x : c.start, longest = maxDur(p, c), fits = beats.filter(b => b - start >= least && b - start <= longest);
      const aim = start + c.dur, best = fits.reduce((a, b) => a === null || Math.abs(b - aim) < Math.abs(a - aim) ? b : a, null);
      const dur = best === null ? c.dur : best - start;
      upd.set(c.id, { ...c, start, dur }); x = start + dur;
    });
    if (!p.magnet) { const list = [...upd.values()]; if (list.some((c, i) => i && c.start < end(list[i - 1]))) return p; }
    return tidy(setClips(p, p.clips.map(c => upd.get(c.id) || c)));
  }

  // Cut the clip at a frame and hold that moment as a still picture.
  function freeze(p, id, frame, mediaId, seconds) {
    const c = p.clips.find(o => o.id === id), dur = Math.round(seconds * p.fps);
    let made;
    [p, made] = split(p, frame, [id]);
    if (!made.length) return p;
    const { keys, trans, animIn, animOut, ...rest } = c;
    const still = { ...rest, ...placeAt(c, frame), id: uid(), mediaId, start: frame, dur, in: 0, speed: 1, muted: true };
    return tidy(setClips(p, [...p.clips.map(o => o.trackId === c.trackId && o.start >= frame ? { ...o, start: o.start + dur } : o), still]));
  }

  // A sticker: a small picture over the video for three seconds.
  function addSticker(p, mediaId, frame, extra) {
    const dur = IMAGE_SECONDS * p.fps, t = freeTrack(p, 'video', frame, dur);
    let tid = t && t.id;
    if (!tid) [p, tid] = addTrack(p, 'video');
    const c = { ...clipFor(p, p.media[mediaId], tid, frame), scale: .3, ...extra };
    return [setClips(p, [...p.clips, c]), c.id];
  }

  // Use another file for every clip made from one, for example a cleaned copy.
  function swapMedia(p, from, to) {
    return setClips(p, p.clips.map(c => {
      const n = c.mediaId === from && !isLocked(p, c) ? { ...c, mediaId: to } : c;
      return n.pin && n.pin.media === from ? { ...n, pin: { ...n.pin, media: to } } : n;
    }));
  }

  // Add media at a frame. Without a track, pictures go on the main track and
  // sound goes on the first audio track that has room.
  function addMedia(p, mediaId, frame, trackId) {
    const m = p.media[mediaId], kind = m.kind === 'audio' ? 'audio' : 'video';
    let t = trackId && trackId !== 'new' ? trackOf(p, trackId) : null;
    if (t && (t.kind !== kind || t.locked)) t = null;
    if (!t && trackId !== 'new') {
      const c = clipFor(p, m, '', frame);
      t = kind === 'video' ? (mainTrack(p).locked ? null : mainTrack(p))
        : p.tracks.find(x => x.kind === 'audio' && !x.locked && clipsOn(p, x.id).every(o => o.start >= end(c) || end(o) <= c.start));
    }
    let tid = t && t.id;
    if (!tid) [p, tid] = addTrack(p, kind);
    const clip = clipFor(p, m, tid, frame);
    return [tidy(place(p, [clip], 0, o => frame >= o.start + o.dur / 2)), clip.id];
  }

  // Drag one edge of a clip to a frame. `settle` false leaves the main track
  // unpacked, so the edge follows the pointer until the drag ends.
  function trim(p, id, side, frame, settle = true) {
    const c = p.clips.find(x => x.id === id);
    if (!c || isLocked(p, c)) return p;
    const free = isMagnetic(p, c.trackId);
    const others = clipsOn(p, c.trackId).filter(x => x.id !== id);
    const isImage = isStill(p, c);
    let upd;
    if (side === 'end') {
      const next = others.find(x => x.start >= end(c));
      const cap = Math.min(maxDur(p, c), free || !next ? Infinity : next.start - c.start);
      upd = { dur: Math.max(1, Math.min(cap, frame - c.start)) };
    } else {
      const prev = others.filter(x => end(x) <= c.start).pop();
      const low = Math.max(isImage ? -Infinity : -Math.floor(c.in * p.fps / c.speed + 1e-6),
        free ? -Infinity : (prev ? end(prev) : 0) - c.start);
      const d = Math.max(low, Math.min(c.dur - 1, frame - c.start));
      upd = { start: c.start + d, dur: c.dur - d, in: isImage ? 0 : Math.max(0, c.in + d / p.fps * c.speed), ...shiftKeys(c, d) };
    }
    const out = patch(p, id, upd);
    return settle ? tidy(out) : out;
  }

  // Cut at a frame: the given clips, or every unlocked clip there if none given.
  function split(p, frame, ids) {
    const hit = (c) => frame > c.start && frame < end(c) && !isLocked(p, c) && (!ids || !ids.length || ids.includes(c.id));
    const made = [];
    const clips = p.clips.flatMap(c => {
      if (!hit(c)) return [c];
      const right = { ...c, id: uid(), start: frame, dur: end(c) - frame, in: sourceTime(p, c, frame), ...shiftKeys(c, frame - c.start) };
      if (isStill(p, c)) right.in = 0;
      const left = { ...c, dur: frame - c.start };
      if (c.ramp) { // each half keeps the average speed it had
        const s = rampShare(c, (frame - c.start) / c.dur);
        left.speed = c.speed * s * c.dur / left.dur; right.speed = c.speed * (1 - s) * c.dur / right.dur;
        delete left.ramp; delete right.ramp;
      }
      // What belongs to the clip's first or last moments stays at that end.
      ['trans', 'animIn', 'fadeIn'].forEach(k => delete right[k]);
      ['animOut', 'fadeOut'].forEach(k => delete left[k]);
      // A caption cut in two shares its words out between the halves.
      if (c.text && (trackOf(p, c.trackId) || {}).role === 'captions') {
        const list = wordsOf(c.text.value), times = wordFrames(c), n = times.filter(f => f < frame - c.start).length;
        if (n && n < list.length) {
          left.text = { ...c.text, value: list.slice(0, n).join(' '), words: times.slice(0, n) };
          right.text = { ...c.text, value: list.slice(n).join(' '), words: times.slice(n).map(f => f - (frame - c.start)) };
        }
      }
      made.push(right.id);
      return [left, right];
    });
    return [made.length ? setClips(p, clips) : p, made];
  }

  function remove(p, ids, closeGap) {
    const gone = p.clips.filter(c => ids.includes(c.id) && !isLocked(p, c));
    if (!gone.length) return p;
    let clips = p.clips.filter(c => !gone.includes(c));
    if (closeGap) clips = clips.map(c => {
      const back = gone.filter(g => g.trackId === c.trackId && g.start < c.start).reduce((s, g) => s + g.dur, 0);
      return back ? { ...c, start: c.start - back } : c;
    });
    return tidy(setClips(p, clips));
  }

  // Paste copies so the earliest one starts at `frame`.
  function paste(p, copies, frame) {
    copies = copies.filter(c => mediaOf(p, c));
    if (!copies.length) return [p, []];
    const first = Math.min(...copies.map(c => c.start));
    const made = copies.map(c => {
      let t = trackOf(p, c.trackId);
      if (!t || t.locked) t = p.tracks.find(x => x.kind === c.kind && !x.locked);
      let tid = t && t.id;
      if (!tid) [p, tid] = addTrack(p, c.kind);
      const { kind, ...clip } = c;
      return { ...clip, id: uid(), trackId: tid, start: c.start - first + frame };
    });
    return [tidy(place(p, made, 0, o => frame >= o.start + o.dur / 2)), made.map(c => c.id)];
  }
  const copy = (p, ids) => p.clips.filter(c => ids.includes(c.id)).map(c => ({ ...c, kind: trackOf(p, c.trackId).kind }));

  // Speed keeps the same footage, so the clip gets shorter or longer. Later
  // clips on the track are pushed along if it would run into them.
  function setSpeed(p, id, speed) {
    const c = p.clips.find(x => x.id === id);
    if (!c || isLocked(p, c)) return p;
    const next = { ...c, speed, dur: Math.max(1, Math.round(c.dur * c.speed / speed)) };
    next.dur = Math.min(next.dur, maxDur(p, next));
    if (c.keys) next.keys = c.keys.map(k => ({ ...k, f: Math.round(k.f * c.speed / speed) })).filter((k, i, a) => !i || k.f !== a[i - 1].f);
    let edge = end(next);
    const at = new Map();
    clipsOn(p, c.trackId).forEach(o => {
      if (o.id === id || o.start < c.start) return;
      const s = Math.max(o.start, edge);
      at.set(o.id, s); edge = s + o.dur;
    });
    return tidy(setClips(p, p.clips.map(o => o.id === id ? next : at.has(o.id) ? { ...o, start: at.get(o.id) } : o)));
  }

  // Give a video clip's sound its own clip on an audio track.
  function detachAudio(p, id) {
    const c = p.clips.find(x => x.id === id);
    if (!c || c.muted || isLocked(p, c)) return p;
    const t = p.tracks.find(x => x.kind === 'audio' && !x.locked && clipsOn(p, x.id).every(o => o.start >= end(c) || end(o) <= c.start));
    let tid = t && t.id;
    if (!tid) [p, tid] = addTrack(p, 'audio');
    p = patch(p, id, { muted: true });
    const { keys, trans, animIn, animOut, ...sound } = c;
    return setClips(p, [...p.clips, { ...sound, id: uid(), trackId: tid }]);
  }

  // Move one clip to the neighbouring track of its kind, adding a track at the outer edge.
  function shiftTrack(p, id, dir) {
    const c = p.clips.find(x => x.id === id), kind = trackOf(p, c.trackId).kind;
    const same = p.tracks.filter(t => t.kind === kind), i = same.findIndex(t => t.id === c.trackId) + dir;
    if (same[i]) return move(p, [id], 0, same[i].id);
    const outer = kind === 'video' ? i < 0 : i >= same.length;
    return outer && clipsOn(p, c.trackId).length > (c.trackId === mainTrack(p).id ? 0 : 1) ? move(p, [id], 0, 'new') : p;
  }

  // Beats found in a clip's music, as timeline frames.
  function clipBeats(p, c) {
    const m = c.mediaId && p.media[c.mediaId];
    if (!m || !m.beats || c.muted) return [];
    return m.beats.map(t => Math.round(frameOf(p, c, t))).filter(f => f >= c.start && f < end(c));
  }

  // Best snap for any of `edges` (frames). Returns {shift, at} or null.
  function snap(p, edges, skipIds, extra, tolerance) {
    const points = [0, ...extra];
    p.clips.forEach(c => {
      if (skipIds.includes(c.id)) return;
      points.push(c.start, end(c));
      clipBeats(p, c).forEach(b => points.push(b));
    });
    let best = null;
    edges.forEach(e => points.forEach(at => {
      const shift = at - e;
      if (Math.abs(shift) <= tolerance && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, at };
    }));
    return best;
  }

  const setTrack = (p, id, upd) => ({ ...p, tracks: p.tracks.map(t => t.id === id ? { ...t, ...upd } : t) });

  function removeMedia(p, id) {
    const media = { ...p.media };
    delete media[id];
    return tidy({ ...p, media, clips: p.clips.filter(c => c.mediaId !== id) });
  }

  function timecode(p, frame) {
    const f = Math.max(0, Math.round(frame)), s = Math.floor(f / p.fps), pad = (n) => String(n).padStart(2, '0');
    const hrs = Math.floor(s / 3600);
    return (hrs ? hrs + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60) + ':' + pad(f % p.fps);
  }

  global.DZTimeline = { create, end, clipsOn, duration, trackOf, mainTrack, isMagnetic, isLocked, sourceTime, speedAt, frameOf, rampShare, RAMPS, patch, maxDur,
    trackName, tidy, move, addMedia, trim, split, remove, copy, paste, setSpeed, detachAudio, shiftTrack, snap, setTrack,
    removeMedia, timecode, uid, mediaOf, isStill, placeAt, setPlace, toggleKey, PLACE, before, transFrames, outgoing, shownUntil,
    gainAt, addText, setCaptions, captionLines, wordFrames, cutToBeats, freeze, clipBeats, addSticker, swapMedia };
})(typeof window !== 'undefined' ? window : globalThis);
