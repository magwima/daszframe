/* DASZFRAME — sound treatment (sound.js)
   Noise reduction, loudness levelling and voice effects on plain 48 kHz samples.
   Pure functions with no page access: they run in js/sound-worker.js so the editor
   stays responsive. Attaches DZSound. */
(function (global) {
  'use strict';
  const RATE = 48000;

  // ── Fourier transform, in place, power-of-two sizes ────────────────────────
  const tables = {};
  function fft(re, im, inverse) {
    const n = re.length;
    let t = tables[n];
    if (!t) {
      const rev = new Uint32Array(n), c = new Float64Array(n / 2), s = new Float64Array(n / 2), bits = Math.log2(n);
      for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
      for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); }
      t = tables[n] = { rev, c, s };
    }
    for (let i = 0; i < n; i++) { const j = t.rev[i]; if (j > i) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
        const wr = t.c[k * step], wi = inverse ? t.s[k * step] : -t.s[k * step], a = i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  const N = 2048, HOP = 512, BINS = N / 2 + 1;
  const hann = Float64Array.from({ length: N }, (_, i) => Math.sqrt(.5 - .5 * Math.cos(2 * Math.PI * i / N)));

  // Run `edit(re, im, frame)` on every short slice of the sound and join the slices again.
  function slices(d, edit, tick) {
    const out = new Float32Array(d.length), frames = Math.ceil(d.length / HOP) + 3, re = new Float64Array(N), im = new Float64Array(N);
    for (let f = 0; f < frames; f++) {
      const at = (f - 3) * HOP;
      for (let i = 0; i < N; i++) { const j = at + i; re[i] = j >= 0 && j < d.length ? d[j] * hann[i] : 0; im[i] = 0; }
      fft(re, im, false);
      if (edit(re, im, f) !== false && out) {
        for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
        fft(re, im, true);
        for (let i = 0; i < N; i++) { const j = at + i; if (j >= 0 && j < d.length) out[j] += re[i] * hann[i] / 2; }
      }
      if (tick && f % 256 === 0) tick(f / frames);
    }
    return out;
  }

  // ── Noise reduction ────────────────────────────────────────────────────────
  // Learn the steady background from the quietest moments, then turn down
  // whatever is no louder than it (Wiener filter, smoothed to avoid "musical" noise).
  function noiseProfile(d) {
    const total = Math.floor((d.length - N) / HOP), step = Math.max(1, Math.floor(total / 1500)), list = [], re = new Float64Array(N), im = new Float64Array(N);
    for (let f = 0; f < total; f += step) {
      let e = 0;
      for (let i = 0; i < N; i++) { re[i] = d[f * HOP + i] * hann[i]; im[i] = 0; e += re[i] * re[i]; }
      if (e / N < 1e-10) continue; // digital silence says nothing about the noise
      fft(re, im, false);
      const p = new Float32Array(BINS);
      for (let k = 0; k < BINS; k++) p[k] = re[k] * re[k] + im[k] * im[k];
      list.push(p);
    }
    const out = new Float64Array(BINS);
    if (list.length < 8) return out;
    const col = new Float32Array(list.length);
    for (let k = 0; k < BINS; k++) {
      for (let i = 0; i < list.length; i++) col[i] = list[i][k];
      col.sort();
      // For steady noise the 20% point of its power sits at 0.22 of the average.
      out[k] = col[Math.floor(list.length * .2)] / .22;
    }
    for (let pass = 0; pass < 2; pass++) for (let k = 1; k < BINS - 1; k++) out[k] = (out[k - 1] + 2 * out[k] + out[k + 1]) / 4;
    return out;
  }
  function denoise(d, amount, tick) {
    const noise = noiseProfile(d), floor = Math.pow(10, -(6 + 24 * amount) / 20), over = 1 + amount * 1.5;
    const old = new Float64Array(BINS).fill(1), prior = new Float64Array(BINS), g = new Float64Array(BINS);
    return slices(d, (re, im) => {
      for (let k = 0; k < BINS; k++) {
        const p = re[k] * re[k] + im[k] * im[k], n = noise[k] * over + 1e-12, post = p / n;
        const snr = .94 * prior[k] + .06 * Math.max(0, post - 1);
        g[k] = Math.max(floor, snr / (1 + snr) * Math.min(1, .4 + post));
        prior[k] = Math.min(1e4, g[k] * g[k] * post);
      }
      for (let k = 0; k < BINS; k++) {
        const a = g[Math.max(0, k - 1)], b = g[Math.min(BINS - 1, k + 1)], s = (a + 2 * g[k] + b) / 4;
        old[k] = s > old[k] ? .3 * old[k] + .7 * s : .75 * old[k] + .25 * s; // open fast, close slowly
        re[k] *= old[k]; im[k] *= old[k];
      }
    }, tick);
  }

  // ── Loudness (ITU-R BS.1770) ───────────────────────────────────────────────
  function biquad(d, b0, b1, b2, a1, a2) {
    const o = new Float32Array(d.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < d.length; i++) { const x = d[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; o[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y; }
    return o;
  }
  const weigh = (d) => biquad(biquad(d, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, .73248077421585), 1, -2, 1, -1.99004745483398, .99007225036621);
  function loudness(chs) {
    const w = chs.map(weigh), size = RATE * .4, hop = RATE * .1, p = [];
    for (let i = 0; i + size <= w[0].length; i += hop) {
      let e = 0;
      w.forEach(c => { let s = 0; for (let j = i; j < i + size; j++) s += c[j] * c[j]; e += s / size; });
      p.push(e * (chs.length === 1 ? 2 : 1)); // one channel plays from both speakers
    }
    const db = (x) => -.691 + 10 * Math.log10(x + 1e-12), mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    const loud = p.filter(x => db(x) > -70);
    if (!loud.length) return -Infinity;
    const gate = db(mean(loud)) - 10;
    return db(mean(loud.filter(x => db(x) > gate)));
  }
  // Bring the sound to a set loudness; peaks are held back smoothly.
  function level(chs, target = -14) {
    const now = loudness(chs);
    if (!isFinite(now)) return chs;
    const gain = Math.min(31.6, Math.pow(10, (target - now) / 20)), top = .89, n = chs[0].length, look = 240, need = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; chs.forEach(c => { m = Math.max(m, Math.abs(c[i]) * gain); }); need[i] = m > top ? top / m : 1; }
    // The lowest value needed in the next 5 ms, then an easy release.
    const q = new Int32Array(n), hold = new Float32Array(n);
    let a = 0, b = 0;
    for (let i = n - 1; i >= 0; i--) { while (b > a && need[q[b - 1]] >= need[i]) b--; q[b++] = i; while (q[a] > i + look) a++; hold[i] = need[q[a]]; }
    let g = 1;
    for (let i = 0; i < n; i++) { g = hold[i] < g ? g + (hold[i] - g) * .03 : g + (hold[i] - g) * .0002; hold[i] = Math.min(g, need[i]); }
    return chs.map(c => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = c[i] * gain * hold[i]; return o; });
  }

  // ── Voice effects ──────────────────────────────────────────────────────────
  // Change length without changing pitch, by overlapping matching pieces.
  function stretch(d, factor) {
    const H = 960, SEEK = 480, n = Math.floor(d.length * factor), out = new Float32Array(n + H * 2);
    let last = 0;
    for (let k = 0; k * H < n; k++) {
      const want = Math.round(k * H / factor);
      let pos = want;
      if (k) {
        let top = -Infinity;
        for (let o = -SEEK; o <= SEEK; o += 6) {
          const p = want + o;
          if (p < 0) continue;
          let xy = 0, yy = 1e-9;
          for (let i = 0; i < H; i += 6) { const y = d[p + i] || 0; xy += y * (d[last + H + i] || 0); yy += y * y; }
          const s = xy / Math.sqrt(yy);
          if (s > top) { top = s; pos = p; }
        }
      }
      for (let i = 0; i < H * 2; i++) { const w = .5 - .5 * Math.cos(Math.PI * (i + .5) / H); out[k * H + i] += (d[pos + i] || 0) * (k || i >= H ? w : 1); }
      last = pos;
    }
    return out.subarray(0, n);
  }
  function pitch(d, ratio) {
    const s = stretch(d, ratio), o = new Float32Array(d.length);
    for (let i = 0; i < o.length; i++) {
      const x = i * ratio, k = Math.floor(x), u = x - k, a = s[k - 1] || 0, b = s[k] || 0, c = s[k + 1] || 0, e = s[k + 2] || 0;
      o[i] = b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - e + u * (3 * (b - c) + e - a)));
    }
    return o;
  }
  const highpass = (d, f) => { const w = 2 * Math.PI * f / RATE, a = Math.sin(w) * .7071, c = Math.cos(w), z = 1 + a; return biquad(d, (1 + c) / 2 / z, -(1 + c) / z, (1 + c) / 2 / z, -2 * c / z, (1 - a) / z); };
  const lowpass = (d, f) => { const w = 2 * Math.PI * f / RATE, a = Math.sin(w) * .7071, c = Math.cos(w), z = 1 + a; return biquad(d, (1 - c) / 2 / z, (1 - c) / z, (1 - c) / 2 / z, -2 * c / z, (1 - a) / z); };
  function echo(d, secs, back, wet) {
    const o = Float32Array.from(d), t = Math.round(secs * RATE), line = new Float32Array(t);
    for (let i = 0; i < d.length; i++) { const e = line[i % t]; line[i % t] = d[i] + e * back; o[i] += e * wet; }
    return o;
  }
  function hall(d) {
    const wet = new Float32Array(d.length);
    [[1687, .82], [1601, .81], [2053, .84], [2251, .85]].forEach(([t, g]) => {
      const line = new Float32Array(t);
      let soft = 0;
      for (let i = 0; i < d.length; i++) { const e = line[i % t]; soft += (e - soft) * .55; line[i % t] = d[i] + soft * g; wet[i] += e * .25; }
    });
    let o = wet;
    [347, 113].forEach(t => { const line = new Float32Array(t), n = new Float32Array(d.length); for (let i = 0; i < d.length; i++) { const z = line[i % t], v = o[i] + z * .6; line[i % t] = v; n[i] = z - v * .6; } o = n; });
    return d.map((v, i) => v * .8 + o[i] * .45);
  }
  const VOICES = {
    deep: (d) => pitch(d, .78), high: (d) => pitch(d, 1.42),
    robot: (d, t) => slices(d, (re, im) => { for (let k = 0; k < BINS; k++) { re[k] = Math.hypot(re[k], im[k]) * (k & 1 ? -1 : 1); im[k] = 0; } }, t).map(v => v * 1.6),
    phone: (d) => lowpass(lowpass(highpass(highpass(d, 380), 380), 3200), 3200).map(v => Math.tanh(v * 3.2) * .55),
    echo: (d) => echo(d, .27, .42, .5), hall,
  };

  /* recipe = {noise: 0..1, voice: id|null, level: bool}. chs: 1 or 2 channels. */
  function treat(chs, recipe, tick = () => {}) {
    const steps = chs.length;
    let out = chs.map((d, i) => {
      if (recipe.noise > 0) d = denoise(d, recipe.noise, u => tick((i + u * .7) / steps));
      if (VOICES[recipe.voice]) d = VOICES[recipe.voice](d, u => tick((i + .7 + u * .2) / steps));
      return Float32Array.from(d);
    });
    if (recipe.level) out = level(out);
    // Voice effects can overshoot, so bring the whole file down if they do.
    const top = out.reduce((m, d) => { for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; } return m; }, 0);
    if (top > .99) out.forEach(d => { for (let i = 0; i < d.length; i++) d[i] *= .98 / top; });
    tick(1);
    return out;
  }

  function wav(chs) {
    const n = chs[0].length, c = chs.length, b = new ArrayBuffer(44 + n * c * 2), v = new DataView(b), s = (o, t) => [...t].forEach((x, i) => v.setUint8(o + i, x.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * c * 2, true);
    const o = new Int16Array(b, 44);
    for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) o[i * c + k] = Math.max(-32768, Math.min(32767, Math.round(chs[k][i] * 32767)));
    return b;
  }

  global.DZSound = { treat, denoise, loudness, level, pitch, stretch, wav, fft, RATE };
})(typeof self !== 'undefined' ? self : globalThis);
