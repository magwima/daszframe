/* DASZFRAME — video editor screen (video.js)
   Media bin · preview · clip settings · multi-track timeline.
   The rules for cutting, trimming and moving live in js/timeline.js; import,
   storage and playback live in js/media.js. Attaches window.DZVideo. */
(function (global) {
  'use strict';
  const { createElement: h, useState, useRef, useEffect, useLayoutEffect, useReducer } = React;
  const T = global.DZTimeline, M = global.DZMedia;

  const HEAD = 108, RULER = 26, NEW_ROW = 22, SNAP_PX = 8, MIN_PPS = 1, MAX_PPS = 900;
  const ROW = { video: 58, audio: 46 };
  const SHAPES = [
    { id: '16:9', name: '16:9 wide', w: 1920, h: 1080 }, { id: '9:16', name: '9:16 vertical', w: 1080, h: 1920 },
    { id: '1:1', name: '1:1 square', w: 1080, h: 1080 }, { id: '4:5', name: '4:5 portrait', w: 1080, h: 1350 },
  ];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Kept outside React so switching to Photo and back loses nothing.
  const store = { project: T.create(), past: [], future: [], key: null, at: 0, loaded: null, clipboard: [], pps: 60 };
  const player = new global.DZPlayer();

  function matchShape(p) {
    if (p.sized) return p;
    const c = T.clipsOn(p, T.mainTrack(p).id)[0], m = c && p.media[c.mediaId];
    if (!m || !m.w) return p;
    const k = Math.min(1, 1920 / Math.max(m.w, m.h)), even = (n) => Math.max(2, Math.round(n * k / 2) * 2);
    return { ...p, w: even(m.w), h: even(m.h), sized: true };
  }

  // ── Clip drawing: only the part on screen gets a canvas ────────────────────
  function ClipArt({ p, clip, kind, pps, from, to, height, version }) {
    const ref = useRef(null);
    const w = Math.max(0, Math.ceil(to - from));
    useLayoutEffect(() => {
      const cv = ref.current, a = M.art.get(clip.mediaId), m = p.media[clip.mediaId];
      if (!cv || !w || !m) return;
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      cv.width = w * dpr; cv.height = height * dpr;
      const x = cv.getContext('2d');
      x.scale(dpr, dpr);
      if (!a) return;
      const at = (px) => clip.in + (px + from) / pps * clip.speed;
      const wave = (top, hgt, colour) => {
        if (!a.peaks) return;
        x.fillStyle = colour;
        const gain = clip.muted ? 0 : clip.volume;
        for (let i = 0; i < w; i += 2) {
          const s = Math.floor(at(i) * M.PEAKS_PER_SECOND), e = Math.max(s + 1, Math.floor(at(i + 2) * M.PEAKS_PER_SECOND));
          let mx = 0;
          for (let j = s; j < e; j++) mx = Math.max(mx, a.peaks[j] || 0);
          const v = Math.max(1, mx / 255 * gain * hgt);
          x.fillRect(i, top + hgt - v, 1.4, v);
        }
      };
      if (kind === 'audio') return wave(4, height - 8, '#8fd0a9');
      if (a.thumbs.length) {
        const t0 = a.thumbs[0].img, tw = t0.width * height / t0.height;
        for (let i = Math.floor(from / tw); i * tw < to; i++) {
          const t = at((i + .5) * tw - from);
          const best = a.thumbs.reduce((b, o) => Math.abs(o.t - t) < Math.abs(b.t - t) ? o : b);
          x.drawImage(best.img, i * tw - from, 0, tw + .5, height);
        }
      }
      if (a.peaks && !clip.muted) {
        x.fillStyle = 'rgba(7,7,7,.62)'; x.fillRect(0, height - 15, w, 15);
        wave(height - 14, 13, '#e8d5a3');
      }
    }, [clip, pps, from, to, height, version, p.media]);
    return h('canvas', { ref, className: 'vt-art', style: { left: from, width: w, height } });
  }

  function Ruler({ fps, pps, scroll, width }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
      const cv = ref.current, dpr = Math.min(2, global.devicePixelRatio || 1);
      cv.width = width * dpr; cv.height = RULER * dpr;
      const x = cv.getContext('2d');
      x.scale(dpr, dpr);
      const steps = [1 / fps, 2 / fps, 5 / fps, 10 / fps, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
      const step = steps.find(s => s * pps >= 74) || 7200;
      const minor = step / (step < .2 ? Math.max(1, Math.round(step * fps)) : 5);
      x.font = "10px 'DM Mono', monospace"; x.textBaseline = 'middle';
      for (let i = Math.max(0, Math.floor(scroll / pps / minor)); i * minor * pps < scroll + width; i++) {
        const t = i * minor, px = Math.round(t * pps - scroll) + .5;
        const major = Math.abs(t / step - Math.round(t / step)) < 1e-4;
        x.strokeStyle = major ? 'rgba(255,255,255,.32)' : 'rgba(255,255,255,.13)';
        x.beginPath(); x.moveTo(px, RULER); x.lineTo(px, RULER - (major ? 9 : 4)); x.stroke();
        if (!major) continue;
        const f = Math.round(t * fps), s = Math.floor(f / fps), pad = (n) => String(n).padStart(2, '0');
        x.fillStyle = '#9a9590';
        x.fillText(f % fps ? `${f % fps}f` : `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`, px + 4, 9);
      }
    }, [fps, pps, scroll, width]);
    return h('canvas', { ref, style: { width, height: RULER, display: 'block' } });
  }

  function Preview({ p }) {
    const box = useRef(null), cv = useRef(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    useEffect(() => {
      const ro = new ResizeObserver(() => {
        const r = box.current.getBoundingClientRect(), k = Math.min((r.width - 24) / p.w, (r.height - 24) / p.h);
        setSize({ w: Math.max(1, Math.floor(p.w * k)), h: Math.max(1, Math.floor(p.h * k)) });
      });
      ro.observe(box.current);
      return () => ro.disconnect();
    }, [p.w, p.h]);
    useLayoutEffect(() => {
      // Draw no more pixels than the screen shows: keeps small graphics chips smooth.
      const k = Math.min(global.devicePixelRatio || 1, 1280 / Math.max(size.w, size.h, 1));
      cv.current.width = Math.max(1, Math.round(size.w * k)); cv.current.height = Math.max(1, Math.round(size.h * k));
      player.setCanvas(cv.current);
    }, [size]);
    useEffect(() => () => { player.canvas = null; }, []);
    return h('div', { className: 'vt-preview', ref: box },
      h('canvas', { ref: cv, style: size, 'aria-label': 'Video preview' }),
      !p.clips.length && h('p', { className: 'vt-preview-hint' }, Object.keys(p.media).length
        ? 'Drag something from Media onto the timeline, or press its + button.'
        : 'Import video, music or pictures to begin. Your files stay on this device.'));
  }

  function Slider({ label, value, min, max, step, show, onChange, disabled }) {
    return h('label', { className: 'vt-field' }, h('span', null, label),
      h('input', { type: 'range', min, max, step, value, disabled, onChange: e => onChange(+e.target.value) }),
      h('output', null, show));
  }

  // ── Export window ──────────────────────────────────────────────────────────
  const megabytes = (b) => b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
  const duration = (s) => s < 60 ? plural(Math.max(1, Math.round(s)), 'second') : plural(Math.round(s / 60), 'minute');

  function ExportWindow({ p, onClose }) {
    const X = global.DZExport, sizes = X.sizes(p);
    const [sizeId, setSizeId] = useState('1080'), [fps, setFps] = useState(30);
    const [job, setJob] = useState(null); // {done, left} | {saved} | {error}
    const abort = useRef(null);
    const size = sizes.find(s => s.id === sizeId) || sizes[0];
    const running = !!job && job.done !== undefined;
    useEffect(() => { X.load().catch(() => {}); return () => abort.current && abort.current.abort(); }, []);
    useEffect(() => {
      if (!running) return;
      const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
      global.addEventListener('beforeunload', warn);
      return () => global.removeEventListener('beforeunload', warn);
    }, [running]);
    useEffect(() => {
      const f = (e) => { if (e.key === 'Escape' && !running) onClose(); };
      global.addEventListener('keydown', f);
      return () => global.removeEventListener('keydown', f);
    }, [running]);

    async function start() {
      const name = (p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled video') + '.mp4';
      let handle = null, writable = null;
      const ac = abort.current = new AbortController();
      try {
        if (global.showSaveFilePicker) {
          try { handle = await global.showSaveFilePicker({ suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] }); }
          catch (err) { if (err.name === 'AbortError') return; } // closed the save window; anything else falls back to a download
          if (handle) writable = await handle.createWritable();
        }
        const t0 = performance.now();
        setJob({ done: 0 });
        const out = await X.render(p, { size, fps, writable, signal: ac.signal, onProgress: (done) => {
          const spent = (performance.now() - t0) / 1000;
          setJob({ done, left: spent > 2 && done > .01 ? spent / done * (1 - done) : null });
        } });
        let bytes;
        if (out.blob) {
          bytes = out.blob.size;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(out.blob); a.download = name; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        } else bytes = (await handle.getFile()).size;
        setJob({ saved: handle ? handle.name : name, bytes, odd: out.video !== 'avc' || (out.audio && out.audio !== 'aac') });
      } catch (err) {
        if (writable) await writable.abort().catch(() => {});
        // The save window makes an empty file; don't leave it behind.
        if (handle && handle.remove) await handle.getFile().then(f => f.size ? null : handle.remove()).catch(() => {});
        if (err.name === 'AbortError') setJob(null);
        else {
          console.warn('Export failed:', err);
          setJob({ error: err.name === 'QuotaExceededError' ? 'There is not enough free disk space. Free some up or choose a smaller size.' : err.message || 'Something went wrong while exporting.' });
        }
      }
    }

    const seconds = T.duration(p) / p.fps;
    let body, actions;
    if (running) {
      const pc = Math.floor(job.done * 100);
      body = h('div', null,
        h('div', { className: 'vt-progress', role: 'progressbar', 'aria-label': 'Export progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pc }, h('i', { style: { transform: `scaleX(${job.done})` } })),
        h('p', { className: 'vt-hint' }, `${pc}%${job.left ? `, about ${duration(job.left)} left` : ''}. Keep this tab open. You can use other tabs meanwhile.`));
      actions = h('button', { className: 'btn', onClick: () => abort.current.abort() }, 'Cancel export');
    } else if (job && job.saved) {
      body = h('p', { className: 'vt-hint', role: 'status' }, `${job.saved} is saved (${megabytes(job.bytes)}).`,
        job.odd && ' This browser could not make a standard H.264 and AAC file, so some apps may not open it. Chrome or Edge on Windows or Mac makes the standard kind.');
      actions = h('button', { className: 'btn pri', onClick: onClose }, 'Done');
    } else {
      const pick = (label, value, onChange, options) => h('label', { className: 'vt-pick' }, h('span', null, label), h('select', { className: 'vt-select', value, onChange }, options));
      body = h('div', { className: 'vt-picks' },
        job && job.error && h('p', { className: 'vt-error', role: 'alert' }, job.error),
        pick('Size', size.id, e => setSizeId(e.target.value), sizes.map(s => h('option', { key: s.id, value: s.id }, `${s.name} (${s.w} × ${s.h})`))),
        pick('Frame rate', fps, e => setFps(+e.target.value), [h('option', { key: 30, value: 30 }, '30 frames a second'), h('option', { key: 60, value: 60 }, '60, for smooth motion')]),
        h('p', { className: 'vt-hint' }, `MP4, ${duration(seconds)} long, up to about ${megabytes(X.estimate(p, size, fps))}. No watermark, and nothing is uploaded.`));
      actions = [h('button', { key: 1, className: 'btn', onClick: onClose }, 'Keep editing'), h('button', { key: 2, className: 'btn pri', autoFocus: true, onClick: start }, 'Export video')];
    }
    return h('div', { className: 'modal-bg' },
      h('div', { className: 'modal vt-export', role: 'dialog', 'aria-modal': true, 'aria-label': 'Export video' },
        h('div', { className: 'modal-title' }, running ? 'Exporting' : job && job.saved ? 'Export finished' : 'Export video'), body, h('div', { className: 'vt-export-actions' }, actions)));
  }

  // ══ Editor ═════════════════════════════════════════════════════════════════
  function Editor() {
    const [, render] = useReducer(n => n + 1, 0);
    const [version, artChanged] = useReducer(n => n + 1, 0);
    const [sel, setSel] = useState([]);
    const [pps, setPpsState] = useState(store.pps);
    const [view, setView] = useState({ x: 0, w: 800 });
    const [playing, setPlaying] = useState(player.playing);
    const [snapOn, setSnapOn] = useState(true);
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState('');
    const [live, setLive] = useState(null);     // {project, ghost, line, over} while dragging
    const [height, setHeight] = useState(() => clamp(Math.round(global.innerHeight * .4), 210, 400));
    const [confirmNew, setConfirmNew] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [fileOver, setFileOver] = useState(false);
    const fileRef = useRef(null), scrollRef = useRef(null), headRef = useRef(null), timeRef = useRef(null), scrubRef = useRef(null);
    const dragRef = useRef(null), binRef = useRef(null), zoomAt = useRef(null), alive = useRef(true);
    const ppsRef = useRef(pps); ppsRef.current = pps;

    const p = store.project, shown = live ? live.project : p;
    const ppf = pps / p.fps, total = T.duration(p);
    const picked = p.clips.filter(c => sel.includes(c.id));

    // ── Changes and undo ─────────────────────────────────────────────────────
    // Changes with the same key in quick succession (a slider drag) undo as one.
    function commit(next, key) {
      if (next === store.project) return;
      next = matchShape(next);
      const now = performance.now();
      if (!key || key !== store.key || now - store.at > 900) store.past = [...store.past.slice(-99), store.project];
      store.key = key || null; store.at = now; store.future = [];
      apply(next);
    }
    function apply(next) {
      store.project = next;
      player.setProject(next);
      player.onFrame(player.frame);
      render();
    }
    function step(from, to) {
      if (!store[from].length) return;
      const next = store[from][store[from].length - 1];
      store[from] = store[from].slice(0, -1);
      store[to] = [...store[to], store.project];
      store.key = null;
      apply(next);
    }
    const undo = () => step('past', 'future'), redo = () => step('future', 'past');

    // ── Load once, then autosave ─────────────────────────────────────────────
    useEffect(() => {
      alive.current = true;
      if (!store.loaded) store.loaded = M.loadProject().then(saved => {
        if (saved && !Object.keys(store.project.media).length) { store.project = saved; player.setProject(saved); }
      }).catch(() => { store.noSave = true; });
      store.loaded.then(() => {
        store.ready = true;
        if (!alive.current) return;
        Object.values(store.project.media).forEach(m => M.prepare(m, () => alive.current && artChanged()));
        const lost = Object.values(store.project.media).filter(m => !M.files.has(m.id)).length;
        if (store.noSave) setNotice('This browser is blocking storage, so your project will be lost when you close the tab.');
        else if (lost) setNotice(`${plural(lost, 'file')} could not be found in browser storage. Import again to replace.`);
        render();
      });
      return () => { alive.current = false; player.pause(); };
    }, []);
    useEffect(() => {
      if (!store.ready || store.noSave) return;
      const t = setTimeout(() => M.saveProject(store.project).catch(saveFailed), 500);
      return () => clearTimeout(t);
    }, [p]);
    function saveFailed() {
      if (alive.current) setNotice('Browser storage is full, so the newest changes are not being saved. Remove large files from Media to free space.');
    }

    // ── Playhead: moved directly, not through React, so playback stays light ──
    function paintPlayhead(frame) {
      const x = frame * ppsRef.current / store.project.fps;
      if (headRef.current) {
        headRef.current.style.transform = `translateX(${x}px)`;
        // Scrolled out to the left, it would sit on top of the track names.
        headRef.current.style.visibility = scrollRef.current && x < scrollRef.current.scrollLeft ? 'hidden' : 'visible';
      }
      if (timeRef.current) timeRef.current.textContent = T.timecode(store.project, Math.floor(frame));
      if (scrubRef.current) {
        scrubRef.current.setAttribute('aria-valuenow', Math.floor(frame));
        scrubRef.current.setAttribute('aria-valuetext', T.timecode(store.project, Math.floor(frame)));
      }
      const s = scrollRef.current;
      if (s && player.playing) {
        const w = s.clientWidth - HEAD;
        if (x > s.scrollLeft + w - 30 || x < s.scrollLeft) s.scrollLeft = Math.max(0, x - 60);
      }
    }
    useEffect(() => {
      player.onFrame = paintPlayhead;
      player.onState = (on) => { setPlaying(on); };
      const hide = () => { if (document.hidden) player.pause(); };
      document.addEventListener('visibilitychange', hide);
      return () => { player.onFrame = player.onState = () => {}; document.removeEventListener('visibilitychange', hide); };
    }, []);
    useLayoutEffect(() => paintPlayhead(player.frame));

    function goTo(frame) {
      player.seekTo(clamp(frame, 0, Math.max(total, 0)));
      const s = scrollRef.current, x = player.frame * ppf;
      if (s && (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - HEAD)) s.scrollLeft = Math.max(0, x - (s.clientWidth - HEAD) / 2);
    }

    // ── Zoom, keeping the chosen point still ─────────────────────────────────
    function zoomTo(next, clientX) {
      const s = scrollRef.current;
      next = clamp(next, MIN_PPS, MAX_PPS);
      const offset = clientX === undefined
        ? clamp(player.frame * ppsRef.current / store.project.fps - s.scrollLeft, 0, s.clientWidth - HEAD)
        : clientX - s.getBoundingClientRect().left - HEAD;
      zoomAt.current = { sec: (s.scrollLeft + offset) / ppsRef.current, offset };
      store.pps = next; ppsRef.current = next;
      setPpsState(next);
    }
    const fitAll = () => { const s = scrollRef.current; if (total) { zoomTo((s.clientWidth - HEAD - 40) / (total / p.fps)); zoomAt.current = { sec: 0, offset: 0 }; } };
    useLayoutEffect(() => {
      if (zoomAt.current) scrollRef.current.scrollLeft = zoomAt.current.sec * pps - zoomAt.current.offset;
      zoomAt.current = null;
      measure();
    }, [pps]);
    function measure() {
      const s = scrollRef.current;
      if (s) setView(v => v.x === s.scrollLeft && v.w === s.clientWidth - HEAD ? v : { x: s.scrollLeft, w: Math.max(50, s.clientWidth - HEAD) });
    }
    useEffect(() => {
      const s = scrollRef.current, ro = new ResizeObserver(measure);
      const wheel = (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        zoomTo(ppsRef.current * Math.exp(-clamp(e.deltaY, -60, 60) * .006), e.clientX);
      };
      ro.observe(s);
      s.addEventListener('wheel', wheel, { passive: false });
      return () => { ro.disconnect(); s.removeEventListener('wheel', wheel); };
    }, []);

    // ── Import ───────────────────────────────────────────────────────────────
    async function importFiles(list, drop) {
      const all = [...list], bad = [];
      if (!all.length) return;
      await store.loaded;
      const added = [];
      for (let i = 0; i < all.length; i++) {
        setBusy(all.length > 1 ? `Importing ${i + 1} of ${all.length}` : 'Importing');
        try {
          const m = await M.importFile(all[i]);
          added.push(m);
          if (!store.noSave) M.saveFile(m.id).catch(saveFailed);
        } catch (_) { bad.push(all[i].name); }
      }
      setBusy('');
      if (added.length) {
        let next = { ...store.project, media: { ...store.project.media } };
        added.forEach(m => { next.media[m.id] = m; });
        if (drop) {
          let at = drop.frame;
          added.forEach(m => {
            let id;
            [next, id] = T.addMedia(next, m.id, at, drop.track);
            at = T.end(next.clips.find(c => c.id === id));
          });
        }
        commit(next);
        added.forEach(m => M.prepare(m, () => alive.current && artChanged()));
      }
      setNotice(bad.length ? `Your browser can't open ${bad.join(', ')}. MP4 (H.264), WebM, MP3, WAV, JPG and PNG work best.` : '');
    }

    function addToTimeline(m) {
      const at = m.kind === 'audio' ? Math.floor(player.frame) : total;
      const [next, id] = T.addMedia(p, m.id, at);
      commit(next); setSel([id]);
    }
    function forgetMedia(m) { commit(T.removeMedia(p, m.id)); setSel([]); }
    async function startNew() {
      player.pause();
      await M.clearProject().catch(() => {});
      Object.assign(store, { project: T.create(), past: [], future: [], key: null, clipboard: [] });
      player.setProject(store.project); player.seekTo(0);
      setSel([]); setConfirmNew(false); setNotice(''); render();
    }

    // ── Edits ────────────────────────────────────────────────────────────────
    const now = () => Math.floor(player.frame);
    // With nothing selected, cuts go to the main track, so music is left whole.
    function cutTargets() {
      if (sel.length) return sel;
      const f = now(), under = p.clips.filter(c => f > c.start && f < T.end(c) && !T.isLocked(p, c));
      const main = under.filter(c => c.trackId === T.mainTrack(p).id);
      return (main.length ? main : under).map(c => c.id);
    }
    function split() {
      const ids = cutTargets(), [next, made] = ids.length ? T.split(p, now(), ids) : [p, []];
      if (!made.length) return setNotice(sel.length ? 'Move the playhead over the selected clip to split it.' : 'Move the playhead over a clip to split it.');
      setNotice(''); commit(next); if (sel.length) setSel(made);
    }
    function trimToPlayhead(side) {
      const f = now(), targets = cutTargets();
      const ids = p.clips.filter(c => targets.includes(c.id) && f > c.start && f < T.end(c)).map(c => c.id);
      let next = p;
      ids.forEach(id => { next = T.trim(next, id, side, f, false); });
      if (next === p) return;
      next = T.tidy(next);
      commit(next);
      const c = next.clips.find(o => o.id === ids[0]);
      if (side === 'start' && c) goTo(c.start);
    }
    function remove(closeGap) { if (sel.length) { commit(T.remove(p, sel, closeGap)); setSel([]); } }
    function copy() { if (sel.length) store.clipboard = T.copy(p, sel); }
    function paste(clips, at) {
      const [next, made] = T.paste(p, clips, at);
      if (made.length) { commit(next); setSel(made); }
    }
    const duplicate = () => sel.length && paste(T.copy(p, sel), Math.max(...picked.map(T.end)));

    const keyRef = useRef(null);
    keyRef.current = (e) => {
      const el = e.target, tag = el.tagName, mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (/^(TEXTAREA|SELECT)$/.test(tag) || (tag === 'INPUT' && el.type !== 'range')) return;
      if (tag === 'INPUT' && /^(arrow|home|end)/.test(k)) return;
      if (exporting) return;
      if (confirmNew) { if (k === 'escape') setConfirmNew(false); return; }
      if (dragRef.current) { if (k === 'escape') dragRef.current.cancel(); return; }
      if (k === ' ' && tag === 'BUTTON' && el.matches(':focus-visible')) return;
      const run = (fn) => { e.preventDefault(); fn(); };
      if (mod) {
        if (k === 'z') run(e.shiftKey ? redo : undo);
        else if (k === 'y') run(redo);
        else if (k === 'c' && sel.length) run(copy);
        else if (k === 'x' && sel.length) run(() => { copy(); remove(); });
        else if (k === 'v' && store.clipboard.length) run(() => paste(store.clipboard, now()));
        else if (k === 'd') run(duplicate);
        else if (k === 'a') run(() => setSel(p.clips.filter(c => !T.isLocked(p, c)).map(c => c.id)));
        else if (k === 'b') run(split);
        return;
      }
      if (e.altKey) return;
      if (k === ' ') run(() => player.toggle());
      else if (k === 's') run(split);
      else if (k === 'q') run(() => trimToPlayhead('start'));
      else if (k === 'w') run(() => trimToPlayhead('end'));
      else if (k === 'n') run(() => setSnapOn(v => !v));
      else if (k === 'delete' || k === 'backspace') run(() => remove(e.shiftKey));
      else if (k === 'escape') setSel([]);
      else if (k === 'arrowleft' || k === 'arrowright') run(() => { player.pause(); goTo(now() + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? p.fps : 1)); });
      else if (k === 'home') run(() => goTo(0));
      else if (k === 'end') run(() => goTo(total));
      else if (k === '=' || k === '+') run(() => zoomTo(pps * 1.4));
      else if (k === '-') run(() => zoomTo(pps / 1.4));
    };
    useEffect(() => {
      const f = (e) => keyRef.current(e);
      global.addEventListener('keydown', f);
      return () => global.removeEventListener('keydown', f);
    }, []);

    // ── Rows ─────────────────────────────────────────────────────────────────
    // Rows come from the saved project, not the one being dragged, so they
    // stay put under the pointer.
    const rows = [];
    let y = RULER + NEW_ROW;
    p.tracks.forEach(t => { rows.push({ t, y, h: ROW[t.kind] }); y += ROW[t.kind] + 4; });
    const bottom = y;

    function pointAt(clientX, clientY) {
      const s = scrollRef.current, r = s.getBoundingClientRect();
      return { frame: (clientX - r.left - HEAD + s.scrollLeft) / ppsRef.current * p.fps, y: clientY - r.top + s.scrollTop };
    }
    function trackAt(py, kind) {
      const same = rows.filter(r => r.t.kind === kind);
      if (kind === 'video' && py < same[0].y) return 'new';
      if (kind === 'audio' && py > bottom) return 'new';
      return same.reduce((a, b) => Math.abs(b.y + b.h / 2 - py) < Math.abs(a.y + a.h / 2 - py) ? b : a).t.id;
    }
    const snapping = (edges, skip, e) => snapOn && !(e && e.altKey) ? T.snap(p, edges, skip, [now()], SNAP_PX / ppf) : null;

    // ── Dragging: one helper for clips, edges and the playhead ───────────────
    function startDrag(e, onMove, onDone) {
      let last = e, raf = 0, moved = false;
      const x0 = e.clientX, y0 = e.clientY;
      const tick = () => {
        const s = scrollRef.current, r = s.getBoundingClientRect();
        const push = last.clientX > r.right - 36 ? 12 : last.clientX < r.left + HEAD + 24 && s.scrollLeft > 0 ? -12 : 0;
        if (push && moved) { s.scrollLeft += push; onMove(last); }
        raf = requestAnimationFrame(tick);
      };
      const move = (ev) => {
        last = ev;
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true; onMove(ev);
      };
      const stop = (keep) => {
        cancelAnimationFrame(raf);
        global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); global.removeEventListener('pointercancel', cancel);
        dragRef.current = null; setLive(null);
        onDone(keep && moved, moved);
      };
      const up = () => stop(true), cancel = () => stop(false);
      global.addEventListener('pointermove', move); global.addEventListener('pointerup', up); global.addEventListener('pointercancel', cancel);
      dragRef.current = { cancel };
      raf = requestAnimationFrame(tick);
    }

    function scrub(e) {
      if (e.button) return;
      e.preventDefault();
      if (document.activeElement) document.activeElement.blur();
      const go = (ev) => player.seekTo(clamp(pointAt(ev.clientX, ev.clientY).frame, 0, total));
      player.pause(); go(e);
      startDrag(e, go, () => {});
    }

    function grabClip(e, c) {
      if (e.button) return;
      e.preventDefault(); e.stopPropagation();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      const many = e.shiftKey || e.ctrlKey || e.metaKey, was = sel.includes(c.id);
      const ids = many ? (was ? sel.filter(i => i !== c.id) : [...sel, c.id]) : was ? sel : [c.id];
      setSel(ids);
      if (many || T.isLocked(p, c)) return;
      player.pause();
      const from = pointAt(e.clientX, e.clientY), kind = T.trackOf(p, c.trackId).kind;
      const group = p.clips.filter(o => ids.includes(o.id));
      let next = p;
      startDrag(e, (ev) => {
        const at = pointAt(ev.clientX, ev.clientY);
        const target = ids.length === 1 ? trackAt(at.y, kind) : null;
        let shift = Math.round(at.frame - from.frame);
        const hit = snapping(group.flatMap(o => [o.start + shift, T.end(o) + shift]), ids, ev);
        // The main track finds its own slot, so snapping only matters elsewhere.
        const packed = T.isMagnetic(p, target && target !== 'new' ? target : target === 'new' ? '' : c.trackId);
        if (hit && !packed) shift += hit.shift;
        next = T.move(p, ids, shift, target);
        setLive({ project: next, over: target, line: hit && !packed ? hit.at : null, ids,
          ghost: ids.length === 1 ? { clip: c, kind, x: (c.start + shift) * ppsRef.current / p.fps, y: rows.find(r => r.t.id === c.trackId).y + at.y - from.y } : null });
      }, (keep, moved) => {
        if (keep) commit(next);
        else if (!moved && was && sel.length > 1) setSel([c.id]);
      });
    }

    function grabEdge(e, c, side) {
      if (e.button) return;
      e.preventDefault(); e.stopPropagation();
      setSel([c.id]);
      if (T.isLocked(p, c)) return;
      player.pause();
      const from = pointAt(e.clientX, e.clientY).frame, edge = side === 'start' ? c.start : T.end(c), back = player.frame;
      let next = p, frame = edge;
      startDrag(e, (ev) => {
        frame = Math.round(edge + pointAt(ev.clientX, ev.clientY).frame - from);
        const hit = snapping([frame], [c.id], ev);
        if (hit) frame = hit.at;
        next = T.trim(p, c.id, side, frame, false);
        const cut = next.clips.find(o => o.id === c.id);
        setLive({ project: next, ids: [c.id], line: hit && (side === 'start' ? cut.start : T.end(cut)) === frame ? frame : null, trim: cut.dur });
        // Show the frame at the edge being trimmed.
        player.project = next;
        player.frame = Math.max(0, side === 'start' ? cut.start : T.end(cut) - 1);
        player.sync();
      }, (keep) => {
        player.project = p; player.frame = back;
        if (keep) commit(T.tidy(next)); else player.sync();
        player.seekTo(Math.min(back, Math.max(0, T.duration(store.project))));
      });
    }

    function resizePanel(e) {
      e.preventDefault();
      const y0 = e.clientY, h0 = height;
      const move = (ev) => setHeight(clamp(h0 + y0 - ev.clientY, 170, global.innerHeight - 260));
      const up = () => { global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); };
      global.addEventListener('pointermove', move); global.addEventListener('pointerup', up);
    }

    // ── Dropping media and files on the timeline ─────────────────────────────
    function dropPlace(e, m) {
      const at = pointAt(e.clientX, e.clientY), kind = m && m.kind === 'audio' ? 'audio' : 'video';
      let frame = Math.max(0, Math.round(at.frame));
      const track = trackAt(at.y, kind), hit = snapping([frame], [], e);
      if (hit && !T.isMagnetic(p, track)) frame = hit.at;
      return { frame, track };
    }
    function overTimeline(e) {
      const m = binRef.current;
      if (!m && ![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault(); e.stopPropagation(); setFileOver(false);
      e.dataTransfer.dropEffect = 'copy';
      const at = dropPlace(e, m);
      if (!m) return setLive({ project: p, over: null, ids: [], line: at.frame });
      const [next, id] = T.addMedia(p, m.id, at.frame, at.track);
      setLive({ project: next, over: at.track, ids: [id], line: null });
    }
    function dropTimeline(e) {
      const m = binRef.current;
      e.preventDefault(); e.stopPropagation(); setLive(null); setFileOver(false);
      const at = dropPlace(e, m);
      if (m) { const [next, id] = T.addMedia(p, m.id, at.frame, at.track); commit(next); setSel([id]); binRef.current = null; }
      else if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files, { frame: at.frame });
    }

    // ── Pieces of the screen ─────────────────────────────────────────────────
    const tool = (label, title, onClick, o = {}) => h('button', { className: `btn xs ghost${o.on ? ' act' : ''}`, title, onClick, disabled: o.off, 'aria-pressed': o.on === undefined ? undefined : !!o.on }, label);

    function clipBox(c, row, ghost) {
      const m = p.media[c.mediaId];
      const left = ghost ? ghost.x : c.start * ppf, width = c.dur * ppf, h1 = row.h;
      if (!ghost && (left > view.x + view.w + 200 || left + width < view.x - 200)) return null;
      const from = clamp(view.x - 200 - left, 0, width), to = clamp(view.x + view.w + 200 - left, 0, width);
      const on = sel.includes(c.id), held = live && live.ids.includes(c.id), slot = held && live.ghost && !ghost;
      const cls = ['vt-clip', row.t.kind, on && 'on', slot && 'slot', ghost && 'ghost', held && live.trim && 'held', (row.t.hidden || (row.t.kind === 'audio' && (row.t.muted || c.muted))) && 'off', !M.files.has(c.mediaId) && 'lost'];
      return h('div', { key: ghost ? 'ghost' : c.id, className: cls.filter(Boolean).join(' '), style: { left, width, height: h1, top: ghost ? ghost.y : row.y },
          title: ghost ? undefined : m.name, 'data-clip': c.id, onPointerDown: ghost ? undefined : e => grabClip(e, c) },
        !slot && h(ClipArt, { p, clip: c, kind: row.t.kind, pps, from, to, height: h1 - 2, version }),
        !slot && width > 44 && h('span', { className: 'vt-clip-name', style: { left: Math.max(0, view.x - left) } },
          held && live.trim ? T.timecode(p, live.trim) : m.name, c.speed !== 1 && h('b', null, `${c.speed}×`), row.t.kind === 'video' && c.muted && h('b', null, 'muted')),
        !ghost && !row.t.locked && ['start', 'end'].map(side => h('i', { key: side, className: `vt-edge ${side}`, onPointerDown: e => grabEdge(e, c, side) })));
    }

    const media = Object.values(p.media);
    const bin = h('section', { className: 'vt-bin', 'aria-label': 'Media' },
      h('div', { className: 'vt-bar' }, h('h2', null, 'Media'),
        h('button', { className: 'btn xs pri', onClick: () => fileRef.current.click(), disabled: !!busy }, busy || 'Import files'),
        h('input', { ref: fileRef, type: 'file', multiple: true, accept: 'video/*,audio/*,image/*', hidden: true,
          onChange: e => { importFiles(e.target.files); e.target.value = ''; } })),
      h('div', { className: 'vt-bin-list' },
        !media.length && h('button', { className: 'vt-drop', onClick: () => fileRef.current.click() }, 'Drop video, music and pictures here, or click to choose'),
        media.map(m => {
          const a = M.art.get(m.id), uses = p.clips.filter(c => c.mediaId === m.id).length;
          return h('div', { key: m.id, className: 'vt-media', draggable: true, title: m.name,
              onDragStart: e => { binRef.current = m; e.dataTransfer.setData('text/plain', m.name); e.dataTransfer.effectAllowed = 'copy'; player.pause(); },
              onDragEnd: () => { binRef.current = null; setLive(null); } },
            h(Thumb, { a, kind: m.kind, version }),
            h('div', { className: 'vt-media-text' }, h('span', null, m.name),
              h('small', null, M.files.has(m.id) ? [m.kind === 'image' ? 'Picture' : T.timecode(p, m.duration * p.fps).slice(0, -3), uses ? `used ${uses}×` : ''].filter(Boolean).join(', ') : 'File missing')),
            h('button', { className: 'btn ico ghost', title: `Add ${m.name} to the timeline`, 'aria-label': `Add ${m.name} to the timeline`, onClick: () => addToTimeline(m) }, '+'),
            h('button', { className: 'btn ico ghost', title: uses ? 'Remove file and its clips (undo brings it back)' : 'Remove file', 'aria-label': `Remove ${m.name}`, onClick: () => forgetMedia(m) }, '×'));
        })));

    const one = picked.length === 1 ? picked[0] : null;
    function settings() {
      if (!picked.length) return h('p', { className: 'vt-hint' }, 'Select a clip to change its speed, volume or framing.');
      if (!one) return h('p', { className: 'vt-hint' }, `${picked.length} clips selected. Drag one to move them together, or press Delete to remove them.`);
      const m = p.media[one.mediaId], t = T.trackOf(p, one.trackId), a = M.art.get(m.id), off = !!t.locked;
      const set = (upd, key) => commit(T.patch(p, one.id, upd), key && key + one.id);
      const sound = m.kind !== 'image' && !(a && a.sound === 'no');
      const up = T.shiftTrack(p, one.id, -1) !== p, down = T.shiftTrack(p, one.id, 1) !== p;
      return h(React.Fragment, null,
        h('p', { className: 'vt-clip-title' }, m.name),
        h('dl', { className: 'vt-facts' }, h('dt', null, 'Track'), h('dd', null, T.trackName(p, t.id)), h('dt', null, 'Starts'), h('dd', null, T.timecode(p, one.start)), h('dt', null, 'Length'), h('dd', null, T.timecode(p, one.dur))),
        off && h('p', { className: 'vt-hint' }, 'This track is locked. Unlock it to edit the clip.'),
        m.kind !== 'image' && h(Slider, { label: 'Speed', min: -2, max: 2, step: .1, value: Math.log2(one.speed), show: `${one.speed}×`, disabled: off,
          onChange: v => commit(T.setSpeed(p, one.id, Math.round(2 ** v * 100) / 100), 'speed' + one.id) }),
        sound && h(Slider, { label: 'Volume', min: 0, max: 1, step: .01, value: one.volume, show: `${Math.round(one.volume * 100)}%`, disabled: off || one.muted, onChange: v => set({ volume: v }, 'volume') }),
        sound && h('label', { className: 'vt-check' }, h('input', { type: 'checkbox', checked: one.muted, disabled: off, onChange: e => set({ muted: e.target.checked }) }), 'Mute this clip'),
        t.kind === 'video' && h('div', { className: 'vt-pair', role: 'group', 'aria-label': 'Framing' },
          [['fit', 'Fit whole picture'], ['fill', 'Fill the frame']].map(([id, name]) => h('button', { key: id, className: `chip${one.fit === id ? ' on' : ''}`, 'aria-pressed': one.fit === id, disabled: off, onClick: () => set({ fit: id }) }, name))),
        h('div', { className: 'vt-actions' },
          t.kind === 'video' && sound && !one.muted && h('button', { className: 'btn sm', disabled: off, onClick: () => commit(T.detachAudio(p, one.id)) }, 'Separate audio'),
          h('button', { className: 'btn sm', disabled: off || !up, onClick: () => commit(T.shiftTrack(p, one.id, -1)) }, 'Move up a track'),
          h('button', { className: 'btn sm', disabled: off || !down, onClick: () => commit(T.shiftTrack(p, one.id, 1)) }, 'Move down a track')));
    }

    const shapeId = (SHAPES.find(s => s.w === p.w && s.h === p.h) || { id: 'clip' }).id;
    const contentW = Math.max(view.w, T.duration(shown) * ppf + view.w * .5);

    return h('div', { className: `vt${fileOver ? ' file-over' : ''}`,
        // After using a slider or button with the mouse, give the keys back to
        // the timeline. Keyboard focus is left alone.
        onPointerUp: e => { if (e.target.type === 'range') e.target.blur(); },
        onClick: e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); },
        onDragOver: e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setFileOver(true); } },
        onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) { setFileOver(false); setLive(null); } },
        onDrop: e => { if (e.dataTransfer.files.length) { e.preventDefault(); setFileOver(false); importFiles(e.dataTransfer.files); } } },
      notice && h('div', { className: 'restore-bar', role: 'status' }, h('span', null, notice), h('button', { className: 'btn xs ghost', onClick: () => setNotice('') }, 'Dismiss')),
      h('div', { className: 'vt-top' }, bin,
        h('section', { className: 'vt-stage', 'aria-label': 'Preview' },
          h('div', { className: 'vt-bar' },
            h('input', { type: 'text', className: 'vt-name', value: p.name, 'aria-label': 'Project name', onChange: e => commit({ ...p, name: e.target.value }, 'name') }),
            h('select', { className: 'vt-select', 'aria-label': 'Video shape', value: shapeId, onChange: e => {
                const s = SHAPES.find(o => o.id === e.target.value);
                commit(s ? { ...p, w: s.w, h: s.h, sized: true } : { ...p, sized: false });
              } }, SHAPES.map(s => h('option', { key: s.id, value: s.id }, s.name)), h('option', { value: 'clip' }, 'Match first clip')),
            h('button', { className: 'btn xs ghost', onClick: () => p.clips.length || media.length ? setConfirmNew(true) : startNew() }, 'New video'),
            h('button', { className: 'btn xs pri', disabled: !total, onClick: () => { player.pause(); setExporting(true); } }, 'Export')),
          h(Preview, { p }),
          h('div', { className: 'vt-transport' },
            tool('⏮', 'Go to start (Home)', () => goTo(0)),
            h('button', { className: 'btn pri vt-play', onClick: () => player.toggle(), disabled: !total, title: 'Play or pause (Space)' }, playing ? 'Pause' : 'Play'),
            tool('⏭', 'Go to end (End)', () => goTo(total)),
            h('span', { className: 'vt-time' }, h('b', { ref: timeRef }, '00:00:00'), ` / ${T.timecode(p, total)}`))),
        h('section', { className: 'vt-side', 'aria-label': 'Clip settings' }, h('div', { className: 'vt-bar' }, h('h2', null, 'Clip')), h('div', { className: 'vt-side-body' }, settings()))),

      h('section', { className: 'vt-timeline', style: { height }, 'aria-label': 'Timeline' },
        h('div', { className: 'vt-grip', onPointerDown: resizePanel }),
        h('div', { className: 'vt-bar vt-tools' },
          tool('Undo', 'Undo (Ctrl+Z)', undo, { off: !store.past.length }), tool('Redo', 'Redo (Ctrl+Y)', redo, { off: !store.future.length }), h('i', { className: 'tsep' }),
          tool('Split', 'Cut at the playhead (S)', split, { off: !total }),
          tool('Trim left', 'Remove everything before the playhead in this clip (Q)', () => trimToPlayhead('start'), { off: !total }),
          tool('Trim right', 'Remove everything after the playhead in this clip (W)', () => trimToPlayhead('end'), { off: !total }),
          tool('Duplicate', 'Duplicate (Ctrl+D)', duplicate, { off: !sel.length }),
          tool('Delete', 'Delete (Del). Shift+Del also closes the gap on overlay and audio tracks', () => remove(false), { off: !sel.length }),
          h('span', { style: { flex: 1 } }),
          tool('Magnet', 'Main track closes its own gaps', () => commit(T.tidy({ ...p, magnet: !p.magnet })), { on: p.magnet }),
          tool('Snap', 'Snap to clips and playhead (N). Hold Alt while dragging to ignore', () => setSnapOn(v => !v), { on: snapOn }), h('i', { className: 'tsep' }),
          tool('−', 'Zoom out (−)', () => zoomTo(pps / 1.4)),
          h('input', { type: 'range', className: 'vt-zoom', 'aria-label': 'Timeline zoom', min: Math.log(MIN_PPS), max: Math.log(MAX_PPS), step: .01, value: Math.log(pps), onChange: e => zoomTo(Math.exp(+e.target.value)) }),
          tool('+', 'Zoom in (+)', () => zoomTo(pps * 1.4)), tool('Fit', 'Show the whole video', fitAll, { off: !total })),

        h('div', { className: 'vt-scroll', ref: scrollRef, onScroll: measure, onDragOver: overTimeline, onDrop: dropTimeline },
          h('div', { className: 'vt-content', style: { width: HEAD + contentW, height: bottom + NEW_ROW + 6 } },
            h('div', { className: 'vt-ruler', style: { height: RULER } },
              h('div', { className: 'vt-corner', style: { width: HEAD } }),
              h('div', { className: 'vt-ruler-in', style: { left: HEAD, width: view.w }, ref: scrubRef, onPointerDown: scrub, tabIndex: 0, role: 'slider', 'aria-label': 'Playhead', 'aria-valuemin': 0, 'aria-valuemax': total },
                h(Ruler, { fps: p.fps, pps, scroll: view.x, width: view.w }))),
            rows.map(r => h('div', { key: r.t.id, className: `vt-row ${r.t.kind}${live && live.over === r.t.id ? ' over' : ''}${r.t.locked ? ' locked' : ''}`, style: { top: r.y, height: r.h } },
              h('div', { className: 'vt-head', style: { width: HEAD } }, h('span', null, T.trackName(p, r.t.id)),
                h('div', null,
                  r.t.kind === 'video' && toggle(r.t, 'hidden', 'Hide', 'Show'),
                  toggle(r.t, 'muted', 'Mute', 'Unmute'), toggle(r.t, 'locked', 'Lock', 'Unlock'))))),
            h('div', { className: 'vt-lanes', style: { left: HEAD, width: contentW }, onPointerDown: e => { setSel([]); scrub(e); } },
              live && live.over === 'new' && h('div', { className: 'vt-new', style: { top: (live.ghost ? live.ghost.kind : (binRef.current || {}).kind) === 'audio' ? bottom : RULER + 1, height: NEW_ROW - 3 } }, h('span', { style: { left: view.x + 8 } }, 'New track')),
              rows.map(r => shown.clips.filter(c => c.trackId === r.t.id).map(c => clipBox(c, r))),
              live && live.ghost && clipBox(live.ghost.clip, rows.find(r => r.t.id === live.ghost.clip.trackId), live.ghost),
              !p.clips.length && !live && h('p', { className: 'vt-empty', style: { top: rows[0].y, height: rows[0].h } }, 'Drop clips here'),
              live && live.line !== null && live.line !== undefined && h('div', { className: 'vt-snap', style: { left: live.line * ppf } })),
            h('div', { className: 'vt-playhead-clip', style: { left: HEAD, width: contentW } }, h('div', { className: 'vt-playhead', ref: headRef }))))),

      exporting && h(ExportWindow, { p, onClose: () => setExporting(false) }),
      confirmNew && h('div', { className: 'modal-bg', onClick: () => setConfirmNew(false) },
        h('div', { className: 'modal', role: 'alertdialog', 'aria-modal': true, 'aria-label': 'Start a new video', style: { width: 340 }, onClick: e => e.stopPropagation() },
          h('div', { className: 'modal-title' }, 'Start a new video?'),
          h('p', { className: 'vt-hint' }, `"${p.name}" and its imported files will be removed from this browser. The originals on your computer are not touched. This can't be undone.`),
          h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 14 } },
            h('button', { className: 'btn', autoFocus: true, onClick: () => setConfirmNew(false) }, 'Keep editing'),
            h('button', { className: 'btn red', onClick: startNew }, 'Remove and start new')))));

    function toggle(t, key, name, undoName) {
      const on = !!t[key];
      return h('button', { className: `vt-toggle${on ? ' on' : ''}`, 'aria-pressed': on, title: `${on ? undoName : name} ${T.trackName(p, t.id)}`, 'aria-label': `${name} ${T.trackName(p, t.id)}`,
        onClick: () => commit(T.setTrack(p, t.id, { [key]: !on })) }, name);
    }
  }

  function Thumb({ a, kind, version }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
      const cv = ref.current, x = cv.getContext('2d'), t = a && a.thumbs[Math.floor(a.thumbs.length / 3)];
      x.clearRect(0, 0, 88, 56);
      if (t) {
        const k = Math.max(88 / t.img.width, 56 / t.img.height);
        x.drawImage(t.img, (88 - t.img.width * k) / 2, (56 - t.img.height * k) / 2, t.img.width * k, t.img.height * k);
      } else if (kind === 'audio') {
        x.fillStyle = '#8fd0a9';
        for (let i = 0; i < 20; i++) {
          const v = a && a.peaks ? a.peaks[Math.floor((i + .5) / 20 * a.peaks.length)] / 255 * 44 : 4;
          x.fillRect(4 + i * 4.1, 28 - v / 2, 2.4, Math.max(2, v));
        }
      }
    }, [a, version, a && a.thumbs.length]);
    return h('canvas', { ref, width: 88, height: 56, className: 'vt-thumb' });
  }

  global.DZVideo = { Editor };
})(window);
