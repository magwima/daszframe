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

  // ── Speech to captions ─────────────────────────────────────────────────────
  const SPEECH_MODELS = [
    { id: 'onnx-community/whisper-base_timestamped', name: 'More accurate', bytes: 80e6 },
    { id: 'onnx-community/whisper-tiny_timestamped', name: 'Faster', bytes: 44e6 },
  ];
  const LANGUAGES = [['en', 'English'], ['pl', 'Polish'], ['ar', 'Arabic'], ['cs', 'Czech'], ['da', 'Danish'], ['nl', 'Dutch'], ['fi', 'Finnish'], ['fr', 'French'], ['de', 'German'], ['el', 'Greek'], ['hi', 'Hindi'], ['hu', 'Hungarian'], ['id', 'Indonesian'], ['it', 'Italian'], ['ko', 'Korean'], ['no', 'Norwegian'], ['pt', 'Portuguese'], ['ro', 'Romanian'], ['ru', 'Russian'], ['sk', 'Slovak'], ['es', 'Spanish'], ['sw', 'Swahili'], ['sv', 'Swedish'], ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['vi', 'Vietnamese']];
  const LENGTHS = { short: { chars: 18, words: 3 }, line: { chars: 34, words: 9 }, long: { chars: 66, words: 16 } };

  // Cut the sound into pieces under 28 seconds, at quiet moments, skipping silence.
  function speechParts(d, rate) {
    const hop = rate / 50, n = Math.floor(d.length / hop), e = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop; j < (i + 1) * hop; j++) s += d[j] * d[j]; e[i] = Math.sqrt(s / hop); }
    const sorted = Float32Array.from(e).sort(), at = (q) => sorted[Math.min(n - 1, Math.floor(q * n))] || 0;
    const gate = Math.max(.0015, Math.min(at(.95) * .12, at(.2) * 2.5 + .0005)), parts = [];
    const LONG = 28 * 50, GAP = 2.5 * 50, PAD = 12;
    let i = 0;
    while (i < n) {
      while (i < n && e[i] < gate) i++;
      if (i >= n) break;
      let last = i, j = i;
      while (j < n && j - i < LONG && j - last < GAP) { if (e[j] >= gate) last = j; j++; }
      let stop = last + 1;
      if (j - i >= LONG) { // still talking: cut at the quietest third of a second
        let best = Infinity;
        for (let k = i + 700; k + 15 <= i + LONG; k++) { let s = 0; for (let q = 0; q < 15; q++) s += e[k + q]; if (s < best) { best = s; stop = k + 7; } }
      }
      if (last - i > 6) parts.push([Math.max(0, i - PAD) * hop, Math.min(d.length, (stop + (j - i >= LONG ? 0 : PAD)) * hop)]);
      i = stop;
    }
    return parts;
  }

  // Tidy the model's words: no sound notes such as [Music], no endless repeats,
  // and no words that hang on through the silence after them.
  function cleanWords(list) {
    const out = [];
    let note = false;
    list.forEach(w => {
      const text = w.text.trim();
      if (/^[\[(♪*]/.test(text)) note = true;
      const skip = note;
      if (/[\])♪*][.,!?]*$/.test(text)) note = false;
      if (skip || !/[\p{L}\p{N}]/u.test(text)) return;
      const same = out.slice(-3);
      if (same.length === 3 && same.every(o => o.text.toLowerCase() === text.toLowerCase())) return;
      out.push({ text, from: w.from, to: Math.max(w.from + .06, Math.min(w.to === null ? Infinity : w.to, w.from + .35 + text.length * .11)) });
    });
    return out;
  }
  function wordLines(words, length) {
    const cap = LENGTHS[length], lines = [], chars = (l) => l.reduce((n, w) => n + w.text.length + 1, -1);
    // Sentences and pauses first, then each one into the fewest lines that fit,
    // evened out so no word is left alone at the end.
    let part = [];
    const flush = () => {
      const n = part.length, cost = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0);
      cost[0] = 0;
      for (let b = 1; b <= n; b++) for (let a = b - 1; a >= 0; a--) {
        const l = part.slice(a, b), size = chars(l);
        if (b - a > 1 && (l.length > cap.words || size > cap.chars)) break;
        // Breaking after a comma reads better than breaking anywhere else.
        const c = cost[a] + 1e5 + Math.max(0, cap.chars - size) ** 2 - (b < n && /[,;:]$/.test(l[l.length - 1].text) ? cap.chars * 4 : 0);
        if (c < cost[b]) { cost[b] = c; cut[b] = a; }
      }
      const out = [];
      for (let b = n; b > 0; b = cut[b]) out.unshift(part.slice(cut[b], b));
      lines.push(...out); part = [];
    };
    words.forEach(w => {
      const last = part[part.length - 1];
      if (last && (w.from - last.to > .7 || /[.!?…]["”']?$/.test(last.text))) flush();
      part.push(w);
    });
    if (part.length) flush();
    return lines.map((l, i) => {
      const next = lines[i + 1] ? lines[i + 1][0].from : Infinity;
      return { text: l.map(w => w.text).join(' '), from: l[0].from, to: Math.min(next, Math.max(l[0].from + .5, l[l.length - 1].to + .25)), words: l.map(w => w.from) };
    });
  }

  const canHear = (p, c) => { const a = M.art.get(c.mediaId); return !c.text && !c.muted && !T.isStill(p, c) && !(a && a.sound === 'no'); };

  // → caption lines for the clips, in timeline seconds
  async function listen(p, clips, { model, language, length }, show, signal) {
    show('Reading the sound', 0);
    const sound = await global.DZExport.mixDown(p, clips, { signal, onProgress: u => show('Reading the sound', u) });
    const parts = speechParts(sound, 16000);
    if (!parts.length) throw new Error('No sound was found in those clips.');
    const size = SPEECH_MODELS.find(m => m.id === model).bytes;
    const worker = new Worker('js/caption-worker.js', { type: 'module' });
    let settle;
    const stop = () => settle && settle[1](new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', stop);
    const ask = (msg, transfer) => new Promise((res, rej) => { settle = [res, rej]; worker.postMessage(msg, transfer || []); });
    worker.onerror = () => settle[1](new Error('The speech tool could not start. Use a recent version of Chrome or Edge.'));
    worker.onmessage = ({ data }) => {
      if (data.error) settle[1](new Error(/fetch|network|load|Unauthorized|resolve/i.test(data.error) ? 'The speech model could not be downloaded. Check your connection and try again.' : /memory|alloc|bad_/i.test(data.error) ? 'This device ran out of memory. Close some tabs or choose Faster.' : 'The speech model stopped. Try again, or choose Faster.'));
      else if (data.loaded !== undefined) show('Getting the speech model', Math.min(1, data.loaded / size));
      else settle[0](data);
    };
    const words = [];
    try {
      if (signal.aborted) stop();
      show('Getting the speech model', 0);
      await ask({ model });
      for (let i = 0; i < parts.length; i++) {
        show('Listening', i / parts.length);
        // Half a second of quiet first, so the opening word isn't clipped.
        const [a, b] = parts[i], lead = 8000, bit = new Float32Array(lead + b - a);
        bit.set(sound.subarray(a, b), lead);
        const peak = bit.reduce((m, v) => Math.max(m, Math.abs(v)), 0), k = Math.min(20, .9 / Math.max(peak, 1e-6));
        for (let j = 0; j < bit.length; j++) bit[j] *= k;
        const got = await ask({ id: i, sound: bit, language }, [bit.buffer]), off = (a - lead) / 16000, end = b / 16000;
        got.words.forEach(w => { if (w.from !== null && off + w.from < end) words.push({ ...w, from: off + w.from, to: w.to === null ? null : off + w.to }); });
      }
    } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
    return wordLines(cleanWords(words), length);
  }

  // ── Clean sound ────────────────────────────────────────────────────────────
  // Makes a copy of a file with treated sound (js/sound.js, off the main thread).
  // A video keeps its picture exactly as it was: only the sound is replaced.
  async function cleanSound(m, recipe, show, signal) {
    if (m.duration > 1200) throw new Error('That file is longer than 20 minutes. Cut it into shorter files first.');
    const f = M.files.get(m.id);
    if (!f) throw new Error('The original file is missing.');
    if (m.kind === 'video' && f.size > 1.2e9) throw new Error('That video is over 1.2 GB. Use Separate audio, export the sound, or start from a smaller file.');
    const channels = await global.DZExport.readSound(m, { onProgress: u => show(u * .3), signal });
    const wav = await new Promise((res, rej) => {
      const w = new Worker('js/sound-worker.js'), done = (fn, v) => { w.terminate(); signal.removeEventListener('abort', stop); fn(v); };
      const stop = () => done(rej, new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', stop);
      w.onmessage = ({ data }) => data.file ? done(res, data.file) : data.error ? done(rej, new Error(data.error)) : show(.3 + data.progress * .6);
      w.onerror = () => done(rej, new Error('The sound tool could not start.'));
      w.postMessage({ channels, recipe }, channels.map(c => c.buffer));
    });
    const base = m.name.replace(/\.[^.]+$/, '');
    if (m.kind === 'audio') return new File([wav], `${base} clean.wav`, { type: 'audio/wav' });
    const B = await global.DZExport.load(), input = new B.Input({ source: new B.BlobSource(f), formats: B.ALL_FORMATS });
    let output = null;
    try {
      const track = await input.getPrimaryVideoTrack(), codec = track.codec, mp4 = new B.Mp4OutputFormat({ fastStart: 'in-memory' }).getSupportedVideoCodecs().includes(codec), target = new B.BufferTarget();
      if (!codec) throw new Error('This video can\'t be copied. Convert it to MP4 (H.264) and import it again.');
      const n = new Int16Array(wav, 44), c = new DataView(wav).getUint16(22, true), ac = await B.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: c, sampleRate: 48000, bitrate: 192000 });
      if (!ac) throw new Error('This browser can\'t save sound in a video. Use a recent Chrome or Edge.');
      output = new B.Output({ format: mp4 ? new B.Mp4OutputFormat({ fastStart: 'in-memory' }) : new B.WebMOutputFormat(), target });
      const vs = new B.EncodedVideoPacketSource(codec), as = new B.AudioBufferSource({ codec: ac, bitrate: 192000 }), config = await track.getDecoderConfig();
      output.addVideoTrack(vs, { rotation: track.rotation }); output.addAudioTrack(as);
      await output.start();
      const total = n.length / c;
      let at = 0;
      const soundTo = async (end) => {
        while (at < end) {
          const len = Math.min(48000, total - at), buf = new AudioBuffer({ length: len, numberOfChannels: c, sampleRate: 48000 });
          for (let ch = 0; ch < c; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = n[(at + i) * c + ch] / 32768; }
          await as.add(buf); at += len;
        }
      };
      let first = true, k = 0;
      for await (const q of new B.EncodedPacketSink(track).packets()) {
        await soundTo(Math.min(total, Math.round((q.timestamp + 1) * 48000)));
        await vs.add(q.timestamp < 0 ? q.clone({ timestamp: 0 }) : q, first ? { decoderConfig: config } : undefined);
        first = false;
        if (++k % 60 === 0) { if (signal.aborted) throw new DOMException('Cancelled', 'AbortError'); show(.9 + .1 * Math.min(1, q.timestamp / m.duration)); }
      }
      await soundTo(total);
      await output.finalize();
      return new File([target.buffer], `${base} clean.${mp4 ? 'mp4' : 'webm'}`, { type: mp4 ? 'video/mp4' : 'video/webm' });
    } catch (err) { if (output && !['finalized', 'canceled'].includes(output.state)) await output.cancel().catch(() => {}); throw err; }
    finally { input.dispose(); }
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

  global.DZTools = { trackFaces, finish, facesCover, findBeats, beatsFrom, parseSrt, toSrt, scriptLines, recorder,
    SPEECH_MODELS, LANGUAGES, speechParts, cleanWords, wordLines, canHear, listen, cleanSound };
})(window);
