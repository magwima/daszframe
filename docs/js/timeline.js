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
    format: 1, name: 'Untitled video', w: 1920, h: 1080, sized: false, fps: 30, magnet: true,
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
  const sourceTime = (p, c, frame) => c.in + (frame - c.start) / p.fps * c.speed;
  const setClips = (p, clips) => ({ ...p, clips });
  const patch = (p, id, upd) => setClips(p, p.clips.map(c => c.id === id ? { ...c, ...upd } : c));

  // Longest a clip may run from its current in-point.
  function maxDur(p, c) {
    const m = p.media[c.mediaId];
    if (!m || m.kind === 'image') return Infinity;
    return Math.max(1, Math.floor((m.duration - c.in) / c.speed * p.fps + 1e-6));
  }

  function trackName(p, id) {
    const t = trackOf(p, id), same = p.tracks.filter(x => x.kind === t.kind), i = same.indexOf(t);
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

  function addTrack(p, kind) {
    const t = { id: uid(), kind };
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
    const isImage = (p.media[c.mediaId] || {}).kind === 'image';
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
      upd = { start: c.start + d, dur: c.dur - d, in: isImage ? 0 : Math.max(0, c.in + d / p.fps * c.speed) };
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
      const right = { ...c, id: uid(), start: frame, dur: end(c) - frame, in: sourceTime(p, c, frame) };
      if ((p.media[c.mediaId] || {}).kind === 'image') right.in = 0;
      made.push(right.id);
      return [{ ...c, dur: frame - c.start }, right];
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
    copies = copies.filter(c => p.media[c.mediaId]);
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
    return setClips(p, [...p.clips, { ...c, id: uid(), trackId: tid }]);
  }

  // Move one clip to the neighbouring track of its kind, adding a track at the outer edge.
  function shiftTrack(p, id, dir) {
    const c = p.clips.find(x => x.id === id), kind = trackOf(p, c.trackId).kind;
    const same = p.tracks.filter(t => t.kind === kind), i = same.findIndex(t => t.id === c.trackId) + dir;
    if (same[i]) return move(p, [id], 0, same[i].id);
    const outer = kind === 'video' ? i < 0 : i >= same.length;
    return outer && clipsOn(p, c.trackId).length > (c.trackId === mainTrack(p).id ? 0 : 1) ? move(p, [id], 0, 'new') : p;
  }

  // Best snap for any of `edges` (frames). Returns {shift, at} or null.
  function snap(p, edges, skipIds, extra, tolerance) {
    const points = [0, ...extra];
    p.clips.forEach(c => { if (!skipIds.includes(c.id)) points.push(c.start, end(c)); });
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

  global.DZTimeline = { create, end, clipsOn, duration, trackOf, mainTrack, isMagnetic, isLocked, sourceTime, patch, maxDur,
    trackName, tidy, move, addMedia, trim, split, remove, copy, paste, setSpeed, detachAudio, shiftTrack, snap, setTrack,
    removeMedia, timecode, uid };
})(typeof window !== 'undefined' ? window : globalThis);
