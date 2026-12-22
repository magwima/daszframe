/* DASZFRAME — video helpers (tools.js)
   Face tracking, beat finding, caption files and voice recording. All of it
   runs on the device. Attaches window.DZTools. */
(function (global) {
  'use strict';
  const T = global.DZTimeline, M = global.DZMedia;

  // ── Faces ──────────────────────────────────────────────────────────────────
  const STEP = .2; // seconds between looks

  // Looks through the part of the file a clip uses. → {faces, path, found}
  async function trackFaces(p, c, onProgress, signal) {
    const m = p.media[c.mediaId], fa = await global.DZFaces.ensure();
    const pad = document.createElement('canvas'), k = Math.min(1, 640 / Math.max(m.w, m.h));
    pad.width = Math.round(m.w * k); pad.height = Math.round(m.h * k);
    const x = pad.getContext('2d', { willReadFrequently: true });
    const opts = new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: .4 });
    const look = async () => (await fa.detectAllFaces(pad, opts)).map(d => ({ x: (d.box.x + d.box.width / 2) / pad.width, y: (d.box.y + d.box.height / 2) / pad.height, w: d.box.width / pad.width, h: d.box.height / pad.height }));
    const list = [], still = T.isStill(p, c);
    // Up to where the clip can show, plus a transition's run-on.
    const from = still ? 0 : Math.floor(c.in / STEP) * STEP, to = still ? 0 : Math.min(m.duration, T.sourceTime(p, c, T.shownUntil(p, c)) + STEP);
    if (still) { x.drawImage(M.images.get(m.id), 0, 0, pad.width, pad.height); list.push(await look()); }
    else {
      const B = await global.DZExport.load(), input = new B.Input({ source: new B.BlobSource(M.files.get(m.id)), formats: B.ALL_FORMATS });
      try {
        const track = await input.getPrimaryVideoTrack(), first = await track.getFirstTimestamp(), times = [];
        for (let t = from; t < to + STEP; t += STEP) times.push(Math.max(first, Math.min(m.duration - .001, t)));
        let n = 0;
        for await (const s of new B.VideoSampleSink(track).samplesAtTimestamps(times)) {
          if (signal.aborted) { if (s) s.close(); throw new DOMException('Cancelled', 'AbortError'); }
          if (s) { s.draw(x, 0, 0, pad.width, pad.height); s.close(); list.push(await look()); } else list.push([]);
          onProgress(++n / times.length);
          await new Promise(r => setTimeout(r));
        }
      } finally { input.dispose(); }
    }
    return { ...finish(list, from), found: list.some(l => l.length) };
  }

  // Bridge short misses (a blink, a turn of the head) and make a steady path.
  function finish(list, from) {
    const near = (i) => { for (let d = 1; d <= 4; d++) { if (list[i - d] && list[i - d].length) return list[i - d]; if (list[i + d] && list[i + d].length) return list[i + d]; } return []; };
    const full = list.map((l, i) => {
      if (!l.length) return near(i);
      // A face seen just before and just after was here too.
      const a = list[i - 1] || [], b = list[i + 1] || [], close = (q, o) => Math.hypot(q.x - o.x, q.y - o.y) < Math.max(q.w, o.w);
      return [...l, ...a.filter(q => b.some(o => close(q, o)) && !l.some(o => close(q, o)))];
    });
    let last = null;
    const raw = full.map(l => {
      if (!l.length) return last;
      const size = (q) => q.w * q.h, big = l.reduce((a, b) => size(b) > size(a) ? b : a);
      const same = last && l.find(q => Math.hypot(q.x - last.x, q.y - last.y) < last.w);
      return last = same && size(same) > size(big) * .4 ? same : big;
    });
    const start = raw.find(Boolean);
    const path = !start ? [] : raw.map(q => q || start).map((_, i, a) => {
      let sx = 0, sy = 0, n = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(a.length - 1, i + 4); j++) { const w = 5 - Math.abs(i - j); sx += (a[j] || start).x * w; sy += (a[j] || start).y * w; n += w; }
      return { x: sx / n, y: sy / n };
    });
    return { faces: { step: STEP, from, list: full }, path: { step: STEP, from, list: path } };
  }

  // Does the tracking reach over everything this clip shows?
  function facesCover(p, c) {
    const m = p.media[c.mediaId], F = m && m.faces;
    if (!F) return false;
    if (T.isStill(p, c)) return true;
    return c.in >= F.from - .01 && Math.min(m.duration, T.sourceTime(p, c, T.shownUntil(p, c))) <= F.from + F.list.length * F.step + .01;
  }

  // ── Beats ──────────────────────────────────────────────────────────────────
  // Onset strength → steady tempo → the best evenly spaced run of beats (Ellis 2007).
  function beatsFrom(d, rate) {
    const hop = Math.round(rate / 100), win = hop * 2, n = Math.floor((d.length - win) / hop);
    if (n < 200) return [];
    const on = new Float32Array(n);
    let pl = 0, ph = 0, low = 0;
    const a = 1 - Math.exp(-2 * Math.PI * 160 / rate);
    const L = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) { low += a * (d[i] - low); L[i] = low; }
    for (let i = 0; i < n; i++) {
      let el = 0, eh = 0;
      for (let j = i * hop; j < i * hop + win; j++) { el += L[j] * L[j]; const q = d[j] - L[j]; eh += q * q; }
      el = Math.log(1 + 1e4 * el / win); eh = Math.log(1 + 1e4 * eh / win);
      on[i] = Math.max(0, el - pl) * 1.5 + Math.max(0, eh - ph); pl = el; ph = eh;
    }
    let mean = 0;
    on.forEach(v => { mean += v / n; });
    const sd = Math.sqrt(on.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
    if (sd < .02) return []; // no hits to follow
    for (let i = 0; i < n; i++) on[i] = Math.max(0, (on[i] - mean) / sd);
    let best = 0, lag = 50;
    for (let l = 30; l <= 110; l++) { // 55 to 200 beats a minute, favouring 120
      let s = 0;
      for (let i = l; i < n; i++) s += on[i] * on[i - l];
      s *= Math.exp(-.5 * (Math.log2(l / 50) / .9) ** 2);
      if (s > best) { best = s; lag = l; }
    }
    if (best / n < .02) return [];
    const score = Float32Array.from(on), prev = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      let top = 0;
      for (let j = Math.max(0, i - 2 * lag); j <= i - (lag >> 1); j++) {
        const s = score[j] - 100 * Math.log((i - j) / lag) ** 2;
        if (s > top) { top = s; prev[i] = j; }
      }
      score[i] += top;
    }
    let i = n - 1;
    for (let j = Math.max(0, n - 1 - lag); j < n; j++) if (score[j] > score[i]) i = j;
    const out = [];
    for (; i >= 0; i = prev[i]) out.push((i * hop + hop / 2) / rate);
    return out.reverse();
  }
  async function findBeats(m) {
    const f = M.files.get(m.id);
    if (m.duration > 1200) throw new Error('That file is too long. Use music under 20 minutes.');
    const buf = await new OfflineAudioContext(1, 1, 11025).decodeAudioData(await f.arrayBuffer());
    const d = new Float32Array(buf.length);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) { const q = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] += q[i] / buf.numberOfChannels; }
    return beatsFrom(d, buf.sampleRate);
  }

  // ── Captions ───────────────────────────────────────────────────────────────
  function parseSrt(text) {
    const at = (s) => { const q = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/); return q ? (+q[1] || 0) * 3600 + +q[2] * 60 + +q[3] + +`.${q[4]}` : NaN; };
    return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(b => {
      const rows = b.split('\n'), i = rows.findIndex(r => r.includes('-->'));
      if (i < 0) return null;
      const [a, z] = rows[i].split('-->');
      return { from: at(a), to: at(z), text: rows.slice(i + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim() };
    }).filter(l => l && l.text && l.to > l.from);
  }
  function toSrt(lines) {
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const at = (s) => { const ms = Math.round(s * 1000); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`; };
    return lines.map((l, i) => `${i + 1}\n${at(l.from)} --> ${at(l.to)}\n${l.text}\n`).join('\n');
  }
  // Break a script into short lines and share the time out by length.
  function scriptLines(script, from, to) {
    const lines = [];
    script.split(/\n+/).forEach(par => {
      let cur = '';
      par.trim().split(/\s+/).forEach(w => {
        if (cur && (cur.length + w.length > 34 || /[.!?…]["”']?$/.test(cur))) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
      });
      if (cur) lines.push(cur);
    });
    const weight = lines.map(l => l.length + 6), all = weight.reduce((a, b) => a + b, 0);
    let t = from;
    return lines.map((text, i) => { const s = t; t += (to - from) * weight[i] / all; return { from: s, to: t, text }; });
  }

  // ── Voice recording ────────────────────────────────────────────────────────
  async function recorder() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const rec = new MediaRecorder(stream), parts = [];
    rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    const off = () => stream.getTracks().forEach(t => t.stop());
    return {
      start: () => new Promise(res => { rec.onstart = res; rec.start(1000); }),
      stop: () => new Promise(res => {
        rec.onstop = () => { off(); res(new File(parts, `Voice ${new Date().toTimeString().slice(0, 8).replace(/:/g, '.')}.webm`, { type: (rec.mimeType || 'audio/webm').split(';')[0] })); };
        if (rec.state === 'inactive') rec.onstop(); else rec.stop();
      }),
      cancel: () => { rec.onstop = null; if (rec.state !== 'inactive') rec.stop(); off(); },
    };
  }

  global.DZTools = { trackFaces, finish, facesCover, findBeats, beatsFrom, parseSrt, toSrt, scriptLines, recorder };
})(window);
