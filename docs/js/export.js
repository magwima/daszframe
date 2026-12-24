/* DASZFRAME — video export (export.js)
   Renders the timeline to an MP4 on this device. Every frame is read from the
   original files and drawn with the same function as the preview, so a slow
   computer takes longer but never drops frames. Reading, encoding and MP4
   writing use WebCodecs through Mediabunny (loaded only when exporting).
   Attaches window.DZExport. */
(function (global) {
  'use strict';
  const T = global.DZTimeline, M = global.DZMedia;
  const RATE = 48000;

  let lib = null;
  function load() {
    if (!lib) lib = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/mediabunny/mediabunny.min.js';
      s.onload = () => res(global.Mediabunny);
      s.onerror = () => { lib = null; s.remove(); rej(new Error('The export tools could not be loaded. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
    return lib;
  }

  // ── Output size ────────────────────────────────────────────────────────────
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  function sizes(p) {
    const at = (short) => { const k = short / Math.min(p.w, p.h); return { w: even(p.w * k), h: even(p.h * k) }; };
    const list = [{ id: '1080', name: '1080p', ...at(1080) }, { id: '720', name: '720p', ...at(720) }];
    // Original: big enough to show the first clip at its own resolution.
    const c = T.clipsOn(p, T.mainTrack(p).id)[0] || p.clips.find(o => (p.media[o.mediaId] || {}).w);
    const m = c && p.media[c.mediaId];
    if (m && m.w) {
      const k = (c.fit === 'fill' ? Math.min : Math.max)(m.w / p.w, m.h / p.h), s = Math.min(1, 4096 / (Math.max(p.w, p.h) * k));
      const o = { w: even(p.w * k * s), h: even(p.h * k * s) };
      if (!list.some(x => x.w === o.w && x.h === o.h)) list.unshift({ id: 'original', name: 'Original', ...o });
    }
    return list;
  }
  const videoBits = (w, h, fps) => Math.round(Math.max(1.5e6, w * h * 30 * .14 * (fps > 30 ? 1.5 : 1)));
  const estimate = (p, size, fps) => T.duration(p) / p.fps * (videoBits(size.w, size.h, fps) + 192e3) / 8;

  // ── Sound ──────────────────────────────────────────────────────────────────
  // Sinc table for changing sample rate (44.1 kHz music to 48 kHz) cleanly.
  const TAPS = 32, PHASES = 512;
  function sincTable(cut) {
    const t = new Float32Array(TAPS * (PHASES + 1));
    for (let ph = 0; ph <= PHASES; ph++) {
      let sum = 0;
      for (let i = 0; i < TAPS; i++) {
        const x = i - TAPS / 2 + 1 - ph / PHASES, a = Math.PI * x * cut;
        const win = .5 + .5 * Math.cos(Math.PI * Math.max(-1, Math.min(1, x / (TAPS / 2))));
        sum += t[ph * TAPS + i] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(a) / a) * win;
      }
      for (let i = 0; i < TAPS; i++) t[ph * TAPS + i] /= sum;
    }
    return t;
  }

  // One clip's sound, read forwards. take(n) gives the next n stereo samples.
  class Voice {
    constructor(sink, clip, seconds) {
      this.from = clip.in; this.speed = clip.speed; this.clip = clip;
      const whole = Math.max(1, seconds * RATE);
      this.map = clip.ramp ? n => T.rampShare(clip, n / whole) * whole * clip.speed : n => n * clip.speed; // output → source samples
      this.buffers = sink.buffers(Math.max(0, clip.in - .05), clip.in + seconds * clip.speed + .25);
      this.raw = [new Float32Array(1 << 17), new Float32Array(1 << 17)];
      this.base = 0; this.len = 0; this.sr = 0; this.done = false;
      this.at = 0;                                      // samples given so far
      this.hop = 0; this.last = 0; this.tail = null; this.ready = []; // time-stretch state
    }
    async fill(until) { // until: raw sample index
      while (!this.done && (!this.sr || this.base + this.len < until)) {
        const { value, done } = await this.buffers.next();
        if (done) { this.done = true; break; }
        const b = value.buffer;
        if (!this.sr) {
          this.sr = b.sampleRate; this.t0 = value.timestamp;
          this.table = this.sr === RATE ? null : sincTable(Math.min(1, RATE / this.sr) * .97);
          until = this.rawIndex(until);
        }
        if (this.len + b.length > this.raw[0].length) this.raw = this.raw.map(a => { const n = new Float32Array((this.len + b.length) * 2); n.set(a.subarray(0, this.len)); return n; });
        this.raw[0].set(b.getChannelData(0), this.len);
        this.raw[1].set(b.getChannelData(b.numberOfChannels > 1 ? 1 : 0), this.len);
        this.len += b.length;
      }
    }
    // Position of the n-th 48 kHz sample after the clip's in-point.
    rawIndex(n) { const x = (this.from - this.t0) * this.sr; return (this.table ? x : Math.round(x)) + n * this.sr / RATE; }
    async read(start, n, keepFrom = start) {
      if (!this.sr) await this.fill(0);
      const out = [new Float32Array(n), new Float32Array(n)];
      if (!this.sr) return out;
      await this.fill(this.rawIndex(start + n) + TAPS);
      const drop = Math.min(this.len, Math.floor(this.rawIndex(keepFrom)) - TAPS - this.base);
      if (drop > 65536) { this.raw.forEach(a => a.copyWithin(0, drop, this.len)); this.base += drop; this.len -= drop; }
      const step = this.sr / RATE, x0 = this.rawIndex(start) - this.base;
      for (let ch = 0; ch < 2; ch++) {
        const a = this.raw[ch], o = out[ch], len = this.len;
        for (let i = 0; i < n; i++) {
          if (!this.table) { const j = x0 + i; o[i] = j >= 0 && j < len ? a[j] : 0; continue; }
          const x = x0 + i * step, k = Math.floor(x), ph = Math.round((x - k) * PHASES) * TAPS;
          if (k < -TAPS || k > len + TAPS) continue;
          let s = 0;
          for (let j = 0; j < TAPS; j++) { const q = k + j - TAPS / 2 + 1; if (q >= 0 && q < len) s += a[q] * this.table[ph + j]; }
          o[i] = s;
        }
      }
      return out;
    }
    async take(n) {
      if (this.speed === 1 && !this.clip.ramp) { const o = await this.read(this.at, n); this.at += n; return o; }
      const out = [new Float32Array(n), new Float32Array(n)];
      for (let got = 0; got < n;) {
        if (!this.ready.length) this.ready = [await this.stretch()];
        const r = this.ready[0], left = r[0].length - this.at, m = Math.min(left, n - got);
        for (let ch = 0; ch < 2; ch++) out[ch].set(r[ch].subarray(this.at, this.at + m), got);
        got += m; this.at += m;
        if (this.at === r[0].length) { this.ready = []; this.at = 0; }
      }
      return out;
    }
    // Change speed but keep the pitch, like the preview does: overlap short
    // pieces, each lined up with where the last one would have continued.
    async stretch() {
      const H = 1024, SEEK = 512, want = Math.round(this.map(this.hop * H));
      let pos = want;
      if (this.hop) {
        const lo = Math.max(0, want - SEEK), seg = await this.read(lo, SEEK * 2 + H, Math.min(lo, this.last + H));
        const score = (off, st) => {
          let xy = 0, yy = 1e-9;
          for (let i = 0; i < H; i += st) { const y = seg[0][off + i] + seg[1][off + i]; xy += y * (this.tail[0][i] + this.tail[1][i]); yy += y * y; }
          return xy / Math.sqrt(yy);
        };
        let best = 0, top = -Infinity;
        for (let o = 0; o <= SEEK * 2; o += 4) { const s = score(o, 4); if (s > top) { top = s; best = o; } }
        const mid = best;
        for (let o = Math.max(0, mid - 3); o <= Math.min(SEEK * 2, mid + 3); o++) { const s = score(o, 2); if (s > top) { top = s; best = o; } }
        pos = lo + best;
      }
      const next = Math.round(this.map((this.hop + 1) * H)) - SEEK;
      const cur = await this.read(pos, H * 2, Math.max(0, Math.min(pos + H, next)));
      const out = [0, 1].map(ch => {
        const o = cur[ch].slice(0, H);
        if (this.tail) for (let i = 0; i < H; i++) { const w = .5 - .5 * Math.cos(Math.PI * (i + .5) / H); o[i] = o[i] * w + this.tail[ch][i] * (1 - w); }
        return o;
      });
      this.tail = cur.map(a => a.slice(H));
      this.last = pos; this.hop++;
      return out;
    }
    close() { this.buffers.return && this.buffers.return(); }
  }

  // Round off peaks when several loud clips add up, instead of clipping hard.
  const soft = (v) => { const a = Math.abs(v); return a <= .9 ? v : Math.sign(v) * (.9 + .1 * Math.tanh((a - .9) / .1)); };

  /* Mix the chosen clips to one 16 kHz mono track, for the speech model. Volume and
     fades are ignored so quiet voices are still heard. → Float32Array */
  async function mixDown(p, clips, { onProgress, signal }) {
    const B = await load(), SR = 16000, out = new Float32Array(Math.ceil(T.duration(p) / p.fps * SR)), inputs = new Map();
    // Low-pass before keeping every third sample, or high sounds fold into speech.
    const taps = Float32Array.from({ length: 49 }, (_, i) => { const n = i - 24, a = Math.PI * n * .3; return (n ? Math.sin(a) / a : 1) * .3 * (.54 + .46 * Math.cos(Math.PI * n / 24)); });
    const whole = clips.reduce((s, c) => s + c.dur, 0);
    let done = 0;
    try {
      for (const c of clips) {
        const m = p.media[c.mediaId];
        if (!M.files.has(m.id)) throw new Error(`"${m.name}" is missing. Import it again first.`);
        if (!inputs.has(m.id)) {
          const input = new B.Input({ source: new B.BlobSource(M.files.get(m.id)), formats: B.ALL_FORMATS });
          inputs.set(m.id, { input });
          const track = await input.getPrimaryAudioTrack();
          if (track && !await track.canDecode()) throw new Error(`The sound in "${m.name}" can't be read. Convert it to MP4 and import it again.`);
          inputs.get(m.id).track = track;
        }
        const { track } = inputs.get(m.id);
        if (!track) { done += c.dur; continue; }
        const v = new Voice(new B.AudioBufferSink(track), c, c.dur / p.fps), at = Math.round(c.start / p.fps * SR), n = Math.round(c.dur / p.fps * SR);
        let tail = new Float32Array(48), k = 0;
        try {
          while (k < n) {
            if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            const [l, r] = await v.take(RATE), x = new Float32Array(48 + RATE);
            x.set(tail); for (let i = 0; i < RATE; i++) x[48 + i] = (l[i] + r[i]) / 2;
            tail = x.slice(RATE);
            // The filter looks back 48 samples; the 8-sample delay is far below a word's length.
            for (let i = 0; i < SR && k < n; i++, k++) { let s = 0; for (let j = 0; j < 49; j++) s += x[i * 3 + j] * taps[j]; if (at + k < out.length) out[at + k] += s; }
            onProgress(Math.min(1, (done + c.dur * k / n) / whole)); await breathe();
          }
        } finally { v.close(); }
        done += c.dur;
      }
    } finally { inputs.forEach(e => e.input.dispose()); }
    return out;
  }

  // All the sound in a file as 48 kHz samples: one channel, or two if they differ.
  async function readSound(m, { onProgress, signal }) {
    const B = await load(), input = new B.Input({ source: new B.BlobSource(M.files.get(m.id)), formats: B.ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error('This file has no sound.');
      if (!await track.canDecode()) throw new Error('The sound in this file can\'t be read. Convert it to MP4 and import it again.');
      const n = Math.round(m.duration * RATE), out = [new Float32Array(n), new Float32Array(n)], v = new Voice(new B.AudioBufferSink(track), { in: 0, speed: 1 }, m.duration);
      let same = true;
      for (let at = 0; at < n; at += RATE) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const [l, r] = await v.take(Math.min(RATE, n - at));
        out[0].set(l, at); out[1].set(r, at);
        if (same) for (let i = 0; i < l.length; i += 7) if (Math.abs(l[i] - r[i]) > 1e-4) { same = false; break; }
        onProgress(at / n); await breathe();
      }
      v.close();
      return same ? [out[0]] : out;
    } finally { input.dispose(); }
  }

  // Lets the page repaint. Unlike a timer, it is not slowed in a hidden tab.
  const breathe = () => new Promise(res => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); res(); }; c.port2.postMessage(0); });

  /* render(project, {size, fps, writable, onProgress, signal})
     → {blob|null, video, audio}. With `writable` the file streams to disk. */
  async function render(p, { size, fps, writable, onProgress, signal }) {
    const stop = () => { if (signal.aborted) throw new DOMException('Cancelled', 'AbortError'); };
    if (!global.VideoEncoder || !global.VideoDecoder) throw new Error('This browser can’t export video. Use a recent version of Chrome or Edge.');
    const B = await load();
    const W = size.w, H = size.h, bitrate = videoBits(W, H, fps);
    const total = T.duration(p) / p.fps, frames = Math.ceil(total * fps - 1e-6);
    const visible = (c) => { const t = T.trackOf(p, c.trackId); return t.kind === 'video' && !t.hidden; };
    const heard = (c) => !c.muted && c.volume > 0 && !T.trackOf(p, c.trackId).muted && !T.isStill(p, c);

    // Check every file first, so problems show up before any waiting.
    const inputs = new Map(), voices = new Map(), pictures = new Map();
    let output = null;
    try {
      for (const c of p.clips) {
        if (c.text) continue;
        const m = p.media[c.mediaId];
        if (!M.files.has(m.id)) throw new Error(`"${m.name}" is missing. Import it again or remove its clips.`);
        if (m.kind === 'image' || inputs.has(m.id)) continue;
        const input = new B.Input({ source: new B.BlobSource(M.files.get(m.id)), formats: B.ALL_FORMATS });
        const e = { input, video: null, audio: null };
        inputs.set(m.id, e);
        const used = p.clips.filter(o => o.mediaId === m.id);
        try {
          if (used.some(visible)) { e.video = await input.getPrimaryVideoTrack(); if (!e.video || !await e.video.canDecode()) throw 0; e.first = await e.video.getFirstTimestamp(); }
          if (used.some(heard)) { e.audio = await input.getPrimaryAudioTrack(); if (e.audio && !await e.audio.canDecode()) throw 0; }
        } catch (_) { throw new Error(`"${m.name}" plays here but can't be read for export. Convert it to MP4 (H.264) and import it again.`); }
        stop();
      }
      const bare = p.clips.find(c => visible(c) && c.hideFaces && !global.DZTools.facesCover(p, c));
      const slip = p.clips.find(c => visible(c) && c.hideTrack && !global.DZMotion.trackCovers(p, c, (p.media[c.mediaId].tracks || []).find(o => o.id === c.hideTrack)));
      if (slip) throw new Error(`The blurred object is only tracked for part of "${p.media[slip.mediaId].name}". Select the clip and track it again, so it never shows.`);
      if (bare) throw new Error(`Faces are only tracked for part of "${p.media[bare.mediaId].name}". Select the clip and press Find faces again, so none show.`);
      const video = await B.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width: W, height: H, bitrate });
      if (!video) throw new Error('This computer can’t encode video at that size. Try a smaller one.');
      const sound = p.clips.some(c => heard(c) && inputs.get(c.mediaId).audio);
      const audio = sound ? await B.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: RATE, bitrate: 192000 }) : null;
      if (sound && !audio) throw new Error('This browser can’t encode sound. Use a recent version of Chrome or Edge.');

      const texts = p.clips.filter(c => c.text && visible(c));
      await global.DZCompose.loadFonts(texts.map(c => c.text.font));
      const composer = new global.DZCompose.Composer(), masks = new Map();
      const canvas = new OffscreenCanvas(W, H), x = canvas.getContext('2d', { alpha: false });
      x.imageSmoothingQuality = 'high';
      const target = writable ? new B.StreamTarget(writable, { chunked: true }) : new B.BufferTarget();
      output = new B.Output({ format: new B.Mp4OutputFormat({ fastStart: writable ? false : 'in-memory' }), target });
      const vs = new B.CanvasSource(canvas, { codec: video, bitrate, keyFrameInterval: 2 });
      output.addVideoTrack(vs, { frameRate: fps });
      const as = audio && new B.AudioBufferSource({ codec: audio, bitrate: 192000 });
      if (as) output.addAudioTrack(as);
      await output.start();

      const samples = Math.round(total * RATE);
      let mixed = 0;
      async function mixTo(end) {
        while (mixed < end) {
          const n = Math.min(RATE / 2, end - mixed), L = new Float32Array(n), R = new Float32Array(n);
          for (const c of p.clips) {
            const a = heard(c) && inputs.get(c.mediaId).audio;
            const s = Math.round(c.start / p.fps * RATE), e = Math.round(T.end(c) / p.fps * RATE);
            const from = Math.max(s, mixed), to = Math.min(e, mixed + n);
            if (!a || from >= to) continue;
            let v = voices.get(c.id);
            if (!v) voices.set(c.id, v = new Voice(new B.AudioBufferSink(a), c, c.dur / p.fps));
            const [l, r] = await v.take(to - from), o = from - mixed;
            for (let i = 0; i < l.length; i++) {
              const g = c.fadeIn || c.fadeOut ? T.gainAt(p, c, (from + i) / RATE * p.fps) : c.volume;
              L[o + i] += l[i] * g; R[o + i] += r[i] * g;
            }
            if (to === e) { v.close(); voices.delete(c.id); }
          }
          for (let i = 0; i < n; i++) { L[i] = soft(L[i]); R[i] = soft(R[i]); }
          const buf = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: RATE });
          buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
          await as.add(buf);
          mixed += n;
          stop();
        }
      }

      // Each clip gets a reader that steps forward through just the frames needed.
      function reader(c, i0) {
        const e = inputs.get(c.mediaId), m = p.media[c.mediaId];
        const times = [];
        for (let i = i0; i < frames && i / fps * p.fps < T.shownUntil(p, c) - 1e-6; i++)
          times.push(Math.max(e.first, Math.min(m.duration - .001, T.sourceTime(p, c, i / fps * p.fps) + .25 / fps * c.speed)));
        return { it: new B.VideoSampleSink(e.video).samplesAtTimestamps(times), sample: null };
      }
      let paint = performance.now();
      for (let i = 0; i < frames; i++) {
        stop();
        const f = i / fps * p.fps + 1e-6;
        const now = p.clips.filter(c => visible(c) && f >= c.start && f < T.shownUntil(p, c));
        // Clips fully covered by one above still step forward, to stay in time.
        for (const c of now) {
          if (T.isStill(p, c)) continue;
          let r = pictures.get(c.id);
          if (!r) pictures.set(c.id, r = reader(c, i));
          const { value } = await r.it.next();
          if (value) { if (r.sample) r.sample.close(); r.sample = value; }
        }
        for (const [id, r] of pictures) if (!now.some(c => c.id === id)) { if (r.sample) r.sample.close(); r.it.return(); pictures.delete(id); }
        const picture = (c, m) => m.kind === 'image' ? M.images.get(m.id) : (pictures.get(c.id) || {}).sample;
        for (const c of now) {
          if (!c.cut) continue;
          const m = p.media[c.mediaId], src = picture(c, m);
          if (!src || (m.kind === 'image' && masks.has(c.id))) continue;
          try { masks.set(c.id, await global.DZSeg.frame(M.forMask(src, m))); }
          catch (_) { throw new Error('The background remover could not start. Check your connection and try again.'); }
        }
        composer.compose(x, W, H, p, f, { picture, mask: c => masks.get(c.id) });
        if (as) await mixTo(Math.min(samples, Math.round((i + 1) / fps * RATE)));
        await vs.add(i / fps, 1 / fps);
        if (performance.now() - paint > 60) { onProgress((i + 1) / frames); await breathe(); paint = performance.now(); }
      }
      if (as) await mixTo(samples);
      stop();
      onProgress(1);
      await output.finalize();
      return { blob: writable ? null : new Blob([target.buffer], { type: 'video/mp4' }), video, audio };
    } catch (err) {
      if (output && !['finalized', 'canceled'].includes(output.state)) await output.cancel().catch(() => {});
      throw err;
    } finally {
      pictures.forEach(r => { if (r.sample) r.sample.close(); r.it.return(); });
      voices.forEach(v => v.close());
      inputs.forEach(e => e.input.dispose());
    }
  }

  global.DZExport = { render, mixDown, readSound, videoBits, sizes, estimate, load, Voice };
})(window);
