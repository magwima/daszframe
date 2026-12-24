/* DASZFRAME — movement in the picture (motion.js)
   Measures camera shake and flicker, follows a chosen object, and makes reversed
   copies of clips. Works on small grey copies of the frames, on the device.
   Results are stored with the file; js/compose.js applies them. Attaches DZMotion. */
(function (global) {
  'use strict';

  // ── Shake: how the whole picture moved between two frames ──────────────────
  function half(a) {
    const w = a.w >> 1, h = a.h >> 1, d = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * 2 * a.w + x * 2; d[y * w + x] = (a.d[i] + a.d[i + 1] + a.d[i + a.w] + a.d[i + a.w + 1] + 2) >> 2; }
    return { d, w, h };
  }
  const pyramid = (a) => { const b = half(a), c = half(b); return [a, b, c]; };
  function sample(a, x, y) {
    x = Math.max(0, Math.min(a.w - 1.001, x)); y = Math.max(0, Math.min(a.h - 1.001, y));
    const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * a.w + i;
    return (a.d[k] * (1 - u) + a.d[k + 1] * u) * (1 - v) + (a.d[k + a.w] * (1 - u) + a.d[k + a.w + 1] * u) * v;
  }
  const R = 6, SIDE = 2 * R + 1;
  // Follow one small patch from frame A to frame B (Lucas–Kanade, coarse to fine).
  function followPatch(A, B, px, py, guess) {
    let dx = guess[0] / 4, dy = guess[1] / 4;
    const I = new Float32Array(SIDE * SIDE), gx = new Float32Array(SIDE * SIDE), gy = new Float32Array(SIDE * SIDE);
    for (let l = 2; l >= 0; l--) {
      const a = A[l], b = B[l], x = px / (1 << l), y = py / (1 << l);
      let xx = 0, xy = 0, yy = 0, n = 0;
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++, n++) {
        I[n] = sample(a, x + i, y + j); gx[n] = (sample(a, x + i + 1, y + j) - sample(a, x + i - 1, y + j)) / 2; gy[n] = (sample(a, x + i, y + j + 1) - sample(a, x + i, y + j - 1)) / 2;
        xx += gx[n] * gx[n]; xy += gx[n] * gy[n]; yy += gy[n] * gy[n];
      }
      const det = xx * yy - xy * xy;
      if (l === 0 && (det < 1e4 || Math.min(xx, yy) < 150)) return null; // too plain to follow
      if (det > 100) for (let it = 0; it < 8; it++) {
        let ex = 0, ey = 0; n = 0;
        for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++, n++) { const e = I[n] - sample(b, x + i + dx, y + j + dy); ex += e * gx[n]; ey += e * gy[n]; }
        const ux = (yy * ex - xy * ey) / det, uy = (xx * ey - xy * ex) / det;
        dx += ux; dy += uy;
        if (Math.hypot(ux, uy) < .02) break;
      }
      if (l) { dx *= 2; dy *= 2; }
    }
    return Math.hypot(dx, dy) < A[0].w / 4 ? [dx, dy] : null;
  }
  // Rough shift of the whole picture, by laying one small copy over the other.
  function roughShift(a, b) {
    const RX = Math.round(a.w * .13), RY = Math.round(a.h * .16);
    let best = Infinity, out = [0, 0];
    for (let dy = -RY; dy <= RY; dy++) for (let dx = -RX; dx <= RX; dx++) {
      let e = 0, n = 0;
      for (let y = Math.max(0, -dy); y < Math.min(a.h, a.h - dy); y += 2) for (let x = Math.max(0, -dx) + (y >> 1 & 1); x < Math.min(a.w, a.w - dx); x += 2, n++) e += Math.abs(a.d[y * a.w + x] - b.d[(y + dy) * a.w + x + dx]);
      e = e / n + (Math.abs(dx) + Math.abs(dy)) * .01;
      if (e < best) { best = e; out = [dx * 4, dy * 4]; }
    }
    return out;
  }
  const median = (l) => { const s = [...l].sort((a, b) => a - b); return s[s.length >> 1]; };
  // → {x, y, r} in pixels and radians about the centre, or null at a cut.
  function shakeBetween(A, B) {
    const w = A[0].w, h = A[0].h, pts = [], guess = roughShift(A[2], B[2]);
    for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) {
      const x = w * (i + .8) / 9.6, y = h * (j + .8) / 6.6, d = followPatch(A, B, x, y, guess);
      if (d) pts.push([x - w / 2, y - h / 2, d[0], d[1]]);
    }
    if (pts.length < 5) return pts.length ? null : { x: 0, y: 0, r: 0 };
    let tx = median(pts.map(p => p[2])), ty = median(pts.map(p => p[3])), r = 0, s = 0, good = 0;
    // Ignore patches that move differently, such as people walking through.
    for (let it = 0; it < 6; it++) {
      const wide = it < 2 ? 4 : 1.6;
      let W = 0, X = 0, Y = 0, U = 0, V = 0;
      const k = pts.map(p => { const e = Math.hypot(p[2] - (tx + s * p[0] - r * p[1]), p[3] - (ty + r * p[0] + s * p[1])) / wide; return e < 1 ? (1 - e * e) ** 2 : 0; });
      good = k.filter(v => v > .1).length;
      if (good < 5) break;
      pts.forEach((p, i) => { W += k[i]; X += k[i] * p[0]; Y += k[i] * p[1]; U += k[i] * p[2]; V += k[i] * p[3]; });
      X /= W; Y /= W; U /= W; V /= W;
      let q = 0, a = 0, b = 0;
      pts.forEach((p, i) => { const x = p[0] - X, y = p[1] - Y, u = p[2] - U, v = p[3] - V; q += k[i] * (x * x + y * y); a += k[i] * (x * u + y * v); b += k[i] * (x * v - y * u); });
      s = a / q; r = b / q; tx = U - s * X + r * Y; ty = V - r * X - s * Y;
    }
    return good >= Math.max(5, pts.length * .35) ? { x: tx, y: ty, r } : null;
  }

  // Path of the camera → the shift that turns it into a calm path.
  function steadyPath(moves, ts, w, h) {
    const n = ts.length, P = [], group = [];
    let x = 0, y = 0, r = 0, g = 0;
    for (let i = 0; i < n; i++) { const m = i ? moves[i] : { x: 0, y: 0, r: 0 }; if (!m) { g++; x = y = r = 0; } else { x += m.x; y += m.y; r += m.r; } P.push([x, y, r]); group.push(g); }
    const SIG = .75, out = { x: [], y: [], r: [] }, need = [];
    for (let i = 0; i < n; i++) {
      // Fit a straight line through the nearby path, so slow pans stay pans at the ends too.
      let W = 0, T1 = 0, T2 = 0; const S = [0, 0, 0], ST = [0, 0, 0];
      const add = (j) => { const t = ts[j] - ts[i], k = Math.exp(-t * t / (2 * SIG * SIG)); W += k; T1 += k * t; T2 += k * t * t; for (let a = 0; a < 3; a++) { S[a] += k * P[j][a]; ST[a] += k * t * P[j][a]; } };
      for (let j = i; j >= 0 && ts[i] - ts[j] < SIG * 3 && group[j] === group[i]; j--) add(j);
      for (let j = i + 1; j < n && ts[j] - ts[i] < SIG * 3 && group[j] === group[i]; j++) add(j);
      const det = W * T2 - T1 * T1, c = [0, 1, 2].map(a => (det > 1e-9 ? (T2 * S[a] - T1 * ST[a]) / det : S[a] / W) - P[i][a]);
      out.x.push(c[0] / w); out.y.push(c[1] / h); out.r.push(c[2]);
      need.push(1 + 2 * Math.max(Math.abs(c[0] / w), Math.abs(c[1] / h)) + Math.abs(Math.sin(c[2])) * w / h);
    }
    const sorted = [...need].sort((a, b) => a - b);
    return { ...out, zoom: Math.min(1.3, Math.max(1.01, sorted[Math.floor(n * .98)] || 1)) };
  }
  function evenLight(lum, cuts) {
    return lum.map((v, i) => {
      const near = [];
      for (let j = i; j >= Math.max(0, i - 12); j--) { near.push(lum[j]); if (cuts[j]) break; }
      for (let j = i + 1; j < Math.min(lum.length, i + 13) && !cuts[j]; j++) near.push(lum[j]);
      const m = near.reduce((a, b) => a + b, 0) / near.length;
      return Math.max(.6, Math.min(1.7, (m + 2) / (v + 2)));
    });
  }

  // ── Following an object ────────────────────────────────────────────────────
  const GRID = 18;
  function patch(a, cx, cy, w, h, out) {
    let m = 0, n = 0;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++, n++) { const v = sample(a, cx + ((i + .5) / GRID - .5) * w, cy + ((j + .5) / GRID - .5) * h); out[n] = v; m += v; }
    m /= n;
    let e = 1e-6;
    for (let i = 0; i < n; i++) { out[i] -= m; e += out[i] * out[i]; }
    e = Math.sqrt(e);
    for (let i = 0; i < n; i++) out[i] /= e;
    return out;
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  /* frames: grey pictures; box: {x, y, w, h} with x, y the centre, in 0..1.
     Works outwards from frame `at` in both directions. */
  function followObject(frames, at, box) {
    const W = frames[0].w, H = frames[0].h, list = Array(frames.length), size = GRID * GRID;
    const first = patch(frames[at], box.x * W, box.y * H, box.w * W, box.h * H, new Float32Array(size));
    list[at] = { ...box, ok: true };
    [1, -1].forEach(dir => {
      let cx = box.x * W, cy = box.y * H, s = 1, vx = 0, vy = 0, lost = 0;
      const now = Float32Array.from(first), tmp = new Float32Array(size), w0 = box.w * W, h0 = box.h * H;
      for (let f = at + dir; f >= 0 && f < frames.length; f += dir) {
        const a = frames[f], score = (x, y, k) => { patch(a, x, y, w0 * k, h0 * k, tmp); return dot(tmp, first) * .45 + dot(tmp, now) * .55; };
        const px = cx + vx, py = cy + vy, reach = Math.min(Math.max(W, H), Math.max(8, Math.max(w0, h0) * s * .55) * (1 + lost * .5)), step = Math.max(1, Math.min(w0, h0) * s / 9);
        let bx = px, by = py, bs = s, top = -1;
        for (let y = -reach; y <= reach; y += step) for (let x = -reach; x <= reach; x += step) {
          const X = px + x, Y = py + y;
          if (X < 0 || Y < 0 || X > W || Y > H) continue;
          const v = score(X, Y, s) - (x * x + y * y) / (reach * reach) * .06;
          if (v > top) { top = v; bx = X; by = Y; }
        }
        for (let q = step / 2; q > .2; q /= 2) { let mx = bx, my = by; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = score(mx + i * q, my + j * q, s); if (v > top) { top = v; bx = mx + i * q; by = my + j * q; } } }
        top = score(bx, by, s);
        [.96, 1.04].forEach(k => { const z = Math.max(.3, Math.min(4, s * k)), v = score(bx, by, z); if (v > top + .004) { top = v; bs = z; } });
        const ok = top > .5;
        if (ok) {
          vx = (bx - cx) * .6; vy = (by - cy) * .6; cx = bx; cy = by; s = bs; lost = 0;
          if (top > .72) { patch(a, cx, cy, w0 * s, h0 * s, tmp); for (let i = 0; i < size; i++) now[i] = now[i] * .88 + tmp[i] * .12; const e = Math.sqrt(dot(now, now)); for (let i = 0; i < size; i++) now[i] /= e; }
        } else { lost++; vx = vy = 0; }
        list[f] = { x: cx / W, y: cy / H, w: box.w * s, h: box.h * s, ok };
      }
    });
    // Take out the last pixel of jitter.
    return list.map((p, i) => { const a = list[i - 1] || p, b = list[i + 1] || p, m = (k) => (a[k] + 2 * p[k] + b[k]) / 4; return { x: m('x'), y: m('y'), w: m('w'), h: m('h'), ok: p.ok }; });
  }

  // ── Reading frames from files ──────────────────────────────────────────────
  const T = global.DZTimeline, M = global.DZMedia;
  const stopped = (signal) => { if (signal.aborted) throw new DOMException('Cancelled', 'AbortError'); };
  const rest = () => new Promise(res => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); res(); }; c.port2.postMessage(0); });
  function spanOf(p, c) { return [c.in, Math.min(p.media[c.mediaId].duration, T.sourceTime(p, c, T.end(c)) + (T.shownUntil(p, c) - T.end(c)) / p.fps * c.speed)]; }
  async function openVideo(m) {
    const B = await global.DZExport.load(), input = new B.Input({ source: new B.BlobSource(M.files.get(m.id)), formats: B.ALL_FORMATS }), track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) { input.dispose(); throw new Error('This video can\'t be read. Convert it to MP4 (H.264) and import it again.'); }
    return { B, input, sink: new B.VideoSampleSink(track), first: await track.getFirstTimestamp() };
  }
  function greyPad(m, long) {
    const k = Math.min(1, long / Math.max(m.w, m.h)), c = document.createElement('canvas');
    c.width = Math.max(16, Math.round(m.w * k)); c.height = Math.max(16, Math.round(m.h * k));
    const x = c.getContext('2d', { willReadFrequently: true });
    return (s) => { s.draw(x, 0, 0, c.width, c.height); const q = x.getImageData(0, 0, c.width, c.height).data, d = new Uint8Array(c.width * c.height); for (let i = 0; i < d.length; i++) d[i] = (q[i * 4] * 77 + q[i * 4 + 1] * 150 + q[i * 4 + 2] * 29) >> 8; return { d, w: c.width, h: c.height }; };
  }
  const short = (l) => l.map(v => Math.round(v * 1e5) / 1e5);

  // Shake and flicker in one pass over the part a clip uses.
  async function measure(p, c, onProgress, signal, same = [c]) {
    const spans = same.map(o => spanOf(p, o)), m = p.media[c.mediaId], a = Math.min(...spans.map(s => s[0])), b = Math.max(...spans.map(s => s[1])), { input, sink } = await openVideo(m), grey = greyPad(m, 320);
    const ts = [], moves = [], lum = [], cuts = [];
    try {
      let last = null, n = 0;
      for await (const s of sink.samples(Math.max(0, a - .1), b + .1)) {
        const g = grey(s), t = s.timestamp;
        s.close();
        const pyr = pyramid(g), mv = last ? shakeBetween(last, pyr) : null;
        ts.push(t); moves.push(mv); cuts.push(!!last && !mv);
        let l = 0; for (let i = 0; i < g.d.length; i += 3) l += g.d[i];
        lum.push(l / (g.d.length / 3)); last = pyr;
        if (++n % 4 === 0) { stopped(signal); onProgress((t - a) / Math.max(.01, b - a)); await rest(); }
      }
      stopped(signal);
      if (ts.length < 3) throw new Error('This clip is too short.');
      const k = last[0], q = steadyPath(moves, ts, k.w, k.h);
      return { ts: short(ts), x: short(q.x), y: short(q.y), r: short(q.r), zoom: q.zoom, light: short(evenLight(lum, cuts)) };
    } finally { input.dispose(); }
  }
  const covers = (p, c) => { const s = p.media[c.mediaId].shake; if (!s) return false; const [a, b] = spanOf(p, c); return s.ts[0] <= a + .12 && s.ts[s.ts.length - 1] >= b - .12; };

  const TRACK_STEP = 1 / 12, TRACK_MAX = 180;
  async function track(p, c, atTime, box, onProgress, signal) {
    const m = p.media[c.mediaId], [a, b] = spanOf(p, c);
    if (b - a > TRACK_MAX) throw new Error('That clip is long. Split it to under 3 minutes first.');
    const { input, sink, first } = await openVideo(m), grey = greyPad(m, 320), times = [], frames = [];
    try {
      const from = Math.floor(a / TRACK_STEP) * TRACK_STEP;
      for (let t = from; t < b + TRACK_STEP; t += TRACK_STEP) times.push(Math.max(first, Math.min(m.duration - .001, t)));
      for await (const s of sink.samplesAtTimestamps(times)) {
        if (s) { frames.push(grey(s)); s.close(); } else if (frames.length) frames.push(frames[frames.length - 1]);
        if (frames.length % 6 === 0) { stopped(signal); onProgress(frames.length / times.length * .8); await rest(); }
      }
      stopped(signal);
      if (frames.length < 2) throw new Error('This clip is too short.');
      const at = Math.max(0, Math.min(frames.length - 1, Math.round((atTime - from) / TRACK_STEP))), list = followObject(frames, at, box);
      onProgress(1);
      return { from, step: TRACK_STEP, list: list.map(q => ({ x: +q.x.toFixed(4), y: +q.y.toFixed(4), w: +q.w.toFixed(4), h: +q.h.toFixed(4), ok: q.ok })), lost: list.filter(q => !q.ok).length / list.length };
    } finally { input.dispose(); }
  }
  function trackCovers(p, c, tr) { const [a, b] = spanOf(p, c); return !!tr && tr.from <= a + .1 && tr.from + (tr.list.length - 1) * tr.step >= b - .15; }

  // ── Reverse: a new file that plays the clip's footage backwards ────────────
  async function reverse(p, c, onProgress, signal) {
    const m = p.media[c.mediaId], a = c.in, b = Math.min(m.duration, c.in + c.dur / p.fps * c.speed), span = b - a, X = global.DZExport;
    if (span > 300) throw new Error('That clip is long. Split it to under 5 minutes first.');
    const { B, input, sink } = await openVideo(m), k = Math.min(1, 2560 / Math.max(m.w, m.h)), even = (n) => Math.max(2, Math.round(n * k / 2) * 2), w = even(m.w), h = even(m.h);
    let output = null;
    const shots = [];
    try {
      const bitrate = Math.round(X.videoBits(w, h, 30) * 1.6), codec = await B.getFirstEncodableVideoCodec(['avc', 'vp9'], { width: w, height: h, bitrate });
      if (!codec) throw new Error('This computer can\'t encode video at that size.');
      let sound = null;
      const own = global.DZMedia.art.get(m.id);
      if (!(own && own.sound === 'no')) { try { sound = await X.readSound(m, { onProgress: () => {}, signal }); } catch (err) { if (err.name === 'AbortError') throw err; } }
      const ac = sound && await B.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 });
      const pad = new OffscreenCanvas(w, h), x = pad.getContext('2d', { alpha: false }), target = new B.BufferTarget();
      output = new B.Output({ format: new B.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
      const vs = new B.CanvasSource(pad, { codec, bitrate, keyFrameInterval: 1 });
      output.addVideoTrack(vs);
      const as = ac && new B.AudioBufferSource({ codec: ac, bitrate: 192000 });
      if (as) output.addAudioTrack(as);
      await output.start();
      const n = Math.round(span * 48000), part = Math.max(.15, Math.min(1, 300e6 / (w * h * 4) / 60)); // keep a piece under about 300 MB
      let done = 0;
      for (let end = b, until = b; end > a + 1e-6; end -= part) {
        const from = Math.max(a, end - part);
        for await (const s of sink.samples(from, end)) {
          const t = s.timestamp;
          if (t < end - 1e-6 && (t >= from - 1e-6 || from === a)) { s.draw(x, 0, 0, w, h); shots.push([t, await createImageBitmap(pad)]); }
          s.close();
        }
        stopped(signal);
        while (shots.length) {
          const [t, pic] = shots.pop(), stop = until;
          x.drawImage(pic, 0, 0); pic.close(); until = Math.max(a, t);
          if (stop - until > 1e-4) await vs.add(b - stop, stop - until);
        }
        if (as) for (const goal = Math.min(n, Math.round((b - from) * 48000)); done < goal;) {
          const len = Math.min(24000, goal - done), buf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: 48000 }), last = Math.round(b * 48000) - 1 - done;
          for (let ch = 0; ch < 2; ch++) { const src = sound[Math.min(ch, sound.length - 1)], o = new Float32Array(len); for (let i = 0; i < len; i++) o[i] = src[last - i] || 0; buf.copyToChannel(o, ch); }
          await as.add(buf); done += len;
        }
        onProgress((b - from) / span); await rest();
      }
      await output.finalize();
      return new File([target.buffer], `${m.name.replace(/\.[^.]+$/, '')} backwards.mp4`, { type: 'video/mp4' });
    } catch (err) { if (output && !['finalized', 'canceled'].includes(output.state)) await output.cancel().catch(() => {}); throw err; }
    finally { shots.forEach(s => s[1].close()); input.dispose(); }
  }

  global.DZMotion = { measure, covers, track, trackCovers, reverse, pyramid, shakeBetween, steadyPath, evenLight, followObject };
})(typeof window !== 'undefined' ? window : globalThis);
