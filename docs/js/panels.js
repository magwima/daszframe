/* DASZFRAME — video editor panels (panels.js)
   The side panels of the video editor: text styles, captions and clip
   settings. They only read the project and call back with changes.
   Attaches window.DZPanels. */
(function (global) {
  'use strict';
  const { createElement: h, useState, useRef, useEffect, Fragment } = React;
  const T = global.DZTimeline, M = global.DZMedia, C = global.DZCompose, Z = global.DZTools;

  function Slider({ label, value, min, max, step, show, onChange, disabled, reset }) {
    return h('label', { className: 'vt-field', onDoubleClick: reset === undefined || disabled ? undefined : () => onChange(reset), title: reset === undefined ? undefined : 'Double-click to reset' }, h('span', null, label),
      h('input', { type: 'range', min, max, step, value, disabled, onChange: e => onChange(+e.target.value) }),
      h('output', null, show));
  }
  const Pick = ({ label, value, options, onChange, disabled }) => h('label', { className: 'vt-pick' }, h('span', null, label),
    h('select', { className: 'vt-select', value, disabled, onChange: e => onChange(e.target.value) }, options.map(([id, name]) => h('option', { key: id, value: id }, name))));
  const Check = ({ label, on, onChange, disabled }) => h('label', { className: 'vt-check' }, h('input', { type: 'checkbox', checked: !!on, disabled, onChange: e => onChange(e.target.checked) }), label);
  const Colour = ({ label, value, onChange, disabled }) => h('label', { className: 'vt-colour' }, h('input', { type: 'color', value, disabled, onChange: e => onChange(e.target.value) }), label);
  const Group = ({ title, children }) => h('div', { className: 'vt-group' }, title && h('h3', null, title), children);
  const pct = (v) => `${Math.round(v * 100)}%`;

  // ── Text styles to add ─────────────────────────────────────────────────────
  function TextPanel({ onAdd }) {
    return h('div', { className: 'vt-bin-list' },
      h('p', { className: 'vt-hint' }, 'Pick a style to add it at the playhead.'),
      h('div', { className: 'vt-styles' }, C.TEXT_STYLES.map(s => {
        const t = { ...C.TEXT_DEFAULTS, ...s.text };
        return h('button', { key: s.id, onClick: () => onAdd(s), style: { fontFamily: `"${t.font}", sans-serif`, color: t.box ? t.color : t.color === '#ffffff' ? undefined : t.color, background: t.box ? t.boxColor : undefined, textTransform: t.caps ? 'uppercase' : undefined } }, s.name);
      })));
  }

  // ── Captions ───────────────────────────────────────────────────────────────
  function CaptionPanel({ p, total, onLines, onAddOne, onEdit, onJump, player, say }) {
    const [script, setScript] = useState('');
    const [tap, setTap] = useState(null); // {lines, starts}
    const file = useRef(null), tapRef = useRef(null);
    tapRef.current = tap;
    const track = p.tracks.find(t => t.role === 'captions'), clips = track ? T.clipsOn(p, track.id) : [];
    const secs = total / p.fps;

    function mark() {
      const q = tapRef.current;
      if (!q) return;
      const starts = [...q.starts, player.frame / p.fps];
      if (starts.length < q.lines.length) setTap({ ...q, starts }); else finish({ ...q, starts });
    }
    function finish(q) {
      setTap(null);
      if (!q || !q.starts.length) { player.pause(); return; }
      const n = q.starts.length;
      onLines(q.lines.slice(0, n).map((text, i) => ({ text, from: q.starts[i], to: i + 1 < n ? q.starts[i + 1] : Math.min(secs, q.starts[i] + Math.max(1.2, text.length * .07)) })));
    }
    useEffect(() => {
      if (!tap) return;
      const f = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setTap(null); player.pause(); }
        else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) mark(); }
      };
      global.addEventListener('keydown', f, true);
      return () => global.removeEventListener('keydown', f, true);
    }, [!!tap]);

    const spread = () => { onLines(Z.scriptLines(script, 0, secs)); setScript(''); };
    const startTap = () => { const lines = Z.scriptLines(script, 0, 1).map(l => l.text); if (document.activeElement) document.activeElement.blur(); player.seekTo(0); setTap({ lines, starts: [] }); player.play(); };
    async function openSrt(f) {
      const lines = Z.parseSrt(await f.text());
      if (lines.length) onLines(lines); else say(`No captions found in ${f.name}. Choose an .srt or .vtt file.`);
    }
    function saveSrt() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([Z.toSrt(T.captionLines(p))], { type: 'text/plain' }));
      a.download = (p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'captions') + '.srt'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }

    if (tap) {
      const i = tap.starts.length;
      return h('div', { className: 'vt-bin-list vt-tap' },
        h('p', { className: 'vt-hint' }, `Press Space the moment each line is spoken. Line ${i + 1} of ${tap.lines.length}.`),
        i > 0 && h('p', { className: 'vt-tap-now' }, tap.lines[i - 1]),
        h('button', { className: 'vt-tap-next', onClick: mark }, h('small', null, 'Next'), tap.lines[i]),
        h('button', { className: 'btn sm', onClick: () => finish(tapRef.current) }, i ? 'Stop here and keep these' : 'Cancel'));
    }
    return h('div', { className: 'vt-bin-list' },
      h('label', { className: 'vt-script' }, h('span', { className: 'vt-hint' }, 'Paste or type everything that is said'),
        h('textarea', { rows: 5, value: script, onChange: e => setScript(e.target.value) })),
      h('div', { className: 'vt-actions' },
        h('button', { className: 'btn sm pri', disabled: !script.trim() || !total, onClick: startTap }, 'Time them by tapping'),
        h('button', { className: 'btn sm', disabled: !script.trim() || !total, onClick: spread }, 'Spread evenly over the video'),
        h('button', { className: 'btn sm', onClick: () => file.current.click() }, 'Open an .srt file'),
        h('input', { ref: file, type: 'file', accept: '.srt,.vtt', hidden: true, onChange: e => { if (e.target.files[0]) openSrt(e.target.files[0]); e.target.value = ''; } }),
        h('button', { className: 'btn sm', disabled: !track, onClick: onAddOne }, 'Add a caption at the playhead'),
        clips.length > 0 && h('button', { className: 'btn sm', onClick: saveSrt }, 'Save captions as .srt')),
      !total && h('p', { className: 'vt-hint' }, 'Add a video to the timeline first.'),
      clips.map(c => h('div', { key: c.id, className: 'vt-line' },
        h('button', { className: 'vt-toggle', title: 'Go to this caption', onClick: () => onJump(c) }, T.timecode(p, c.start).slice(0, -3)),
        h('textarea', { rows: 2, value: c.text.value, 'aria-label': `Caption at ${T.timecode(p, c.start)}`, disabled: track.locked, onChange: e => onEdit(c.id, e.target.value) }))));
  }

  // ── Clip settings ──────────────────────────────────────────────────────────
  const LOOKS = [['none', 'None'], ['cinematic', 'Cinematic'], ['vintage', 'Vintage'], ['bw', 'Black & white'], ['noir', 'Noir'], ['bleach', 'Bleach bypass'], ['teal', 'Teal & orange'], ['editorial', 'Editorial'], ['kodak', 'Warm film'], ['fuji', 'Cool film'], ['documentary', 'Documentary']];
  const ADJUST = [['exposure', 'Brightness', -1.5, 1.5], ['contrast', 'Contrast', -.6, .8], ['saturation', 'Colour', -1, 1], ['warmth', 'Warmth', -1, 1], ['tint', 'Tint', -1, 1], ['highlights', 'Highlights', -1, 1], ['shadows', 'Shadows', -1, 1], ['fade', 'Fade', 0, 1], ['sharpen', 'Sharpen', 0, 1], ['vignette', 'Vignette', 0, 1]];
  const EFFECTS = [['blur', 'Blur'], ['grain', 'Film grain'], ['split', 'Colour split'], ['pixel', 'Pixelate'], ['scan', 'Scan lines'], ['shake', 'Shake']];

  function Settings(o) {
    const { p, clip: c, frame, commit, tab, setTab, busy } = o;
    const m = T.mediaOf(p, c), t = T.trackOf(p, c.trackId), a = M.art.get(c.mediaId), off = !!t.locked;
    const visual = t.kind === 'video', isText = !!c.text, still = T.isStill(p, c);
    const sound = !still && !(a && a.sound === 'no');
    const tabs = !visual ? [['sound', 'Sound']] : isText ? [['text', 'Text'], ['frame', 'Frame'], ['motion', 'Motion']] : [['frame', 'Frame'], ['look', 'Look'], ['motion', 'Motion'], ...(still ? [] : [['sound', 'Sound']])];
    const now = tabs.some(x => x[0] === tab) ? tab : tabs[0][0];
    const set = (upd, key) => commit(T.patch(p, c.id, upd), key && key + c.id);
    const setFx = (k, v) => set({ fx: { ...c.fx, [k]: v } }, 'fx' + k);
    const caption = t.role === 'captions';

    function setText(upd, key) {
      if (upd.font) C.loadFonts([upd.font]).then(o.redraw);
      const all = caption && o.allCaptions && upd.value === undefined;
      const clips = p.clips.map(x => x.id === c.id || (all && x.trackId === c.trackId) ? { ...x, text: { ...x.text, ...upd } } : x);
      commit({ ...p, clips }, key && 'text' + key + c.id);
    }
    function setPlace(upd, key) {
      if (caption && o.allCaptions) return commit({ ...p, clips: p.clips.map(x => x.trackId === c.trackId ? { ...x, ...upd, keys: null } : x) }, 'place' + key);
      commit(T.setPlace(p, c.id, frame, upd), 'place' + key + c.id);
    }

    const everyCaption = caption && h(Check, { label: 'Change all captions together', on: o.allCaptions, onChange: o.setAllCaptions });

    function textTab() {
      const q = { ...C.TEXT_DEFAULTS, ...c.text };
      return h(Fragment, null,
        h('textarea', { className: 'vt-words', rows: 3, value: q.value, disabled: off, 'aria-label': 'Text', ref: o.wordsRef, onChange: e => setText({ value: e.target.value }, 'value') }),
        everyCaption,
        h(Pick, { label: 'Font', value: q.font, disabled: off, options: C.FONTS.map(f => [f[0], f[0]]), onChange: v => setText({ font: v }) }),
        h(Slider, { label: 'Size', min: .02, max: .5, step: .002, value: q.size, show: Math.round(q.size * 1000 / 10), disabled: off, onChange: v => setText({ size: v }, 'size') }),
        h('div', { className: 'vt-pair three', role: 'group', 'aria-label': 'Alignment' }, [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([id, name]) => h('button', { key: id, className: `chip${q.align === id ? ' on' : ''}`, 'aria-pressed': q.align === id, disabled: off, onClick: () => setText({ align: id }) }, name))),
        h('div', { className: 'vt-colours' },
          h(Colour, { label: 'Text', value: q.color, disabled: off, onChange: v => setText({ color: v }, 'color') }),
          h(Colour, { label: 'Outline', value: q.outlineColor, disabled: off, onChange: v => setText({ outlineColor: v, outline: q.outline || .1 }, 'oc') }),
          h(Colour, { label: 'Box', value: q.boxColor, disabled: off, onChange: v => setText({ boxColor: v, box: q.box || 1 }, 'bc') })),
        h(Slider, { label: 'Outline', min: 0, max: .3, step: .01, value: q.outline, show: pct(q.outline / .3), disabled: off, onChange: v => setText({ outline: v }, 'outline') }),
        h(Slider, { label: 'Box', min: 0, max: 1, step: .05, value: q.box, show: pct(q.box), disabled: off, onChange: v => setText({ box: v }, 'box') }),
        h(Slider, { label: 'Shadow', min: 0, max: 1, step: .05, value: q.shadow, show: pct(q.shadow), disabled: off, onChange: v => setText({ shadow: v }, 'shadow') }),
        h(Slider, { label: 'Letters', min: -.05, max: .3, step: .01, value: q.spacing, show: pct(q.spacing), disabled: off, reset: 0, onChange: v => setText({ spacing: v }, 'spacing') }),
        h(Slider, { label: 'Lines', min: .8, max: 2, step: .05, value: q.line, show: q.line.toFixed(2), disabled: off, reset: 1.15, onChange: v => setText({ line: v }, 'line') }),
        h(Check, { label: 'All capitals', on: q.caps, disabled: off, onChange: v => setText({ caps: v }) }));
    }

    function frameTab() {
      const at = T.placeAt(c, frame), keyed = !!(c.keys && c.keys.length), here = keyed && c.keys.some(k => k.f === Math.floor(frame) - c.start);
      const inside = frame >= c.start && frame < T.end(c);
      return h(Fragment, null,
        everyCaption && !isText ? null : everyCaption,
        !isText && !c.follow && h('div', { className: 'vt-pair', role: 'group', 'aria-label': 'Framing' },
          [['fit', 'Fit whole picture'], ['fill', 'Fill the frame']].map(([id, name]) => h('button', { key: id, className: `chip${c.fit === id ? ' on' : ''}`, 'aria-pressed': c.fit === id, disabled: off, onClick: () => set({ fit: id }) }, name))),
        h(Slider, { label: 'Size', min: Math.log(.05), max: Math.log(6), step: .01, value: Math.log(at.scale), show: pct(at.scale), disabled: off, reset: 0, onChange: v => setPlace({ scale: Math.exp(v) }, 'scale') }),
        h(Slider, { label: 'Across', min: -1, max: 1, step: .005, value: at.x, show: Math.round(at.x * 100), disabled: off, reset: 0, onChange: v => setPlace({ x: v }, 'x') }),
        h(Slider, { label: 'Down', min: -1, max: 1, step: .005, value: at.y, show: Math.round(at.y * 100), disabled: off, reset: 0, onChange: v => setPlace({ y: v }, 'y') }),
        h(Slider, { label: 'Turn', min: -180, max: 180, step: 1, value: at.rot, show: `${Math.round(at.rot)}°`, disabled: off, reset: 0, onChange: v => setPlace({ rot: v }, 'rot') }),
        h(Slider, { label: 'Opacity', min: 0, max: 1, step: .01, value: at.opacity, show: pct(at.opacity), disabled: off, reset: 1, onChange: v => setPlace({ opacity: v }, 'opacity') }),
        !isText && h(Check, { label: 'Mirror left to right', on: c.flip, disabled: off, onChange: v => set({ flip: v }) }),
        !caption && h(Group, { title: 'Keyframes' },
          h('p', { className: 'vt-hint' }, keyed ? `${c.keys.length} set. Move the playhead and change anything above to add another.` : 'Set one, move the playhead, then change size or position. The clip moves between them.'),
          h('div', { className: 'vt-actions' },
            h('button', { className: 'btn sm', disabled: off || !inside, onClick: () => commit(T.toggleKey(p, c.id, frame)) }, here ? 'Remove keyframe here' : 'Set keyframe here'),
            keyed && h('button', { className: 'btn sm', disabled: off, onClick: () => set({ ...T.placeAt(c, frame), keys: null }) }, 'Remove all keyframes'))),
        !isText && h(Group, { title: 'Background' },
          h(Pick, { label: 'Person', value: c.cut || '', disabled: off, options: [['', 'Leave as it is'], ['remove', 'Remove background'], ['blur', 'Blur background']], onChange: v => set({ cut: v || null }) }),
          c.cut && h('p', { className: 'vt-hint' }, 'Finds people only. The preview may lag behind a little. The export doesn’t.'),
          h(Check, { label: 'Green screen', on: c.key, disabled: off, onChange: v => set({ key: v ? { color: '#00c040', range: .45, soft: .3 } : null }) }),
          c.key && h(Fragment, null, h(Colour, { label: 'Colour to remove', value: c.key.color, disabled: off, onChange: v => set({ key: { ...c.key, color: v } }, 'keyc') }),
            h(Slider, { label: 'Range', min: .05, max: 1, step: .01, value: c.key.range, show: pct(c.key.range), disabled: off, onChange: v => set({ key: { ...c.key, range: v } }, 'keyr') }),
            h(Slider, { label: 'Soft edge', min: 0, max: 1, step: .01, value: c.key.soft, show: pct(c.key.soft), disabled: off, onChange: v => set({ key: { ...c.key, soft: v } }, 'keys') }))),
        !isText && h(Group, { title: 'Faces' }, facesPart()));
    }
    function facesPart() {
      const ready = m.faces && Z.facesCover(p, c), any = m.faces && m.faces.list.some(l => l.length);
      if (busy) return h(Fragment, null, h('p', { className: 'vt-hint', role: 'status' }, busy.label), h('button', { className: 'btn sm', onClick: busy.cancel }, 'Cancel'));
      return h(Fragment, null,
        !ready && h('p', { className: 'vt-hint' }, m.faces ? 'This clip now shows a part that was not searched.' : 'Find faces first, then blur them or keep one in the middle.'),
        !ready && h('button', { className: 'btn sm full', disabled: off, onClick: () => o.trackFaces(c) }, m.faces ? 'Find faces again' : 'Find faces'),
        ready && !any && h('p', { className: 'vt-hint' }, 'No faces found in this clip.'),
        any && h(Check, { label: 'Blur faces', on: c.hideFaces, disabled: off, onChange: v => set({ hideFaces: v }) }),
        any && c.hideFaces && h('p', { className: 'vt-hint' }, 'Watch the clip through before you share it. A face turned away can be missed.'),
        any && h(Check, { label: 'Keep the face in the middle', on: c.follow, disabled: off, onChange: v => set({ follow: v ? 1 : null }) }),
        any && c.follow && h(Slider, { label: 'Closer', min: 1, max: 3, step: .05, value: c.follow, show: `${c.follow.toFixed(1)}×`, disabled: off, onChange: v => set({ follow: v }, 'follow') }));
    }

    function lookTab() {
      const fx = { ...C.FX_DEFAULTS, ...c.fx }, look = c.look || { id: 'none', amount: 100 };
      const toAll = () => commit({ ...p, clips: p.clips.map(x => T.trackOf(p, x.trackId).kind === 'video' && !x.text && !T.isLocked(p, x) ? { ...x, look: c.look, fx: { ...c.fx } } : x) });
      return h(Fragment, null,
        h(Pick, { label: 'Look', value: look.id, disabled: off, options: LOOKS, onChange: v => set({ look: v === 'none' ? null : { ...look, id: v } }) }),
        c.look && h(Slider, { label: 'Strength', min: 0, max: 100, step: 1, value: look.amount, show: `${look.amount}%`, disabled: off, onChange: v => set({ look: { ...look, amount: v } }, 'look') }),
        h(Group, { title: 'Adjust' }, ADJUST.map(([k, name, lo, hi]) => h(Slider, { key: k, label: name, min: lo, max: hi, step: .01, value: fx[k], show: Math.round(fx[k] * 100), disabled: off, reset: 0, onChange: v => setFx(k, v) }))),
        h(Group, { title: 'Effects' }, EFFECTS.map(([k, name]) => h(Slider, { key: k, label: name, min: 0, max: 1, step: .01, value: fx[k] || 0, show: Math.round((fx[k] || 0) * 100), disabled: off, reset: 0, onChange: v => setFx(k, v) })),
          h(Check, { label: 'Mirror effect', on: fx.mirror, disabled: off, onChange: v => setFx('mirror', v ? 1 : 0) })),
        h('div', { className: 'vt-actions' },
          h('button', { className: 'btn sm', onClick: toAll }, 'Use this look on every clip'),
          h('button', { className: 'btn sm', disabled: off, onClick: () => set({ look: null, fx: null }) }, 'Clear look and effects')));
    }

    const seconds = (f) => `${(f / p.fps).toFixed(1)}s`;
    function motionTab() {
      const before = T.before(p, c), trans = c.trans;
      const anim = (key, label) => {
        const v = c[key] || { type: 'none', dur: Math.round(p.fps * .5) }, top = Math.max(2, Math.min(c.dur, p.fps * 3));
        return h(Fragment, null,
          h(Pick, { label, value: v.type, disabled: off, options: C.ANIMS.filter(x => isText || x[0] !== 'type').filter(x => key === 'animIn' || x[0] !== 'type'), onChange: x => {
            const next = x === 'none' ? null : { ...v, type: x };
            if (caption && o.allCaptions) commit({ ...p, clips: p.clips.map(q => q.trackId === c.trackId ? { ...q, [key]: next } : q) }); else set({ [key]: next });
          } }),
          v.type !== 'none' && h(Slider, { label: 'Length', min: 2, max: top, step: 1, value: Math.min(v.dur, top), show: seconds(Math.min(v.dur, top)), disabled: off, onChange: d => set({ [key]: { ...v, dur: d } }, key) }));
      };
      const zoom = (a, b) => set({ keys: [{ ...T.placeAt(c, c.start), scale: a, f: 0 }, { ...T.placeAt(c, c.start), scale: b, f: c.dur - 1 }] });
      return h(Fragment, null,
        everyCaption,
        !still && speed(),
        !caption && h(Group, { title: 'Transition from the clip before' },
          before ? h(Fragment, null,
            h(Pick, { label: 'Type', value: trans ? trans.type : 'none', disabled: off, options: [['none', 'None'], ...C.TRANSITIONS], onChange: v => set({ trans: v === 'none' ? null : { dur: Math.round(p.fps * .6), ...trans, type: v } }) }),
            trans && h(Slider, { label: 'Length', min: 4, max: Math.max(5, Math.min(c.dur, p.fps * 3)), step: 1, value: T.transFrames(c), show: seconds(T.transFrames(c)), disabled: off, onChange: d => set({ trans: { ...trans, dur: d } }, 'trans') }),
            trans && h('button', { className: 'btn sm full', onClick: () => commit({ ...p, clips: p.clips.map(x => x.trackId === c.trackId && T.before(p, x) ? { ...x, trans: { ...trans } } : x) }) }, 'Use on every cut in this track'))
            : h('p', { className: 'vt-hint' }, 'Place this clip right after another one to add a transition.')),
        h(Group, { title: 'Animation' }, anim('animIn', 'In'), anim('animOut', 'Out')),
        !isText && h(Group, { title: 'Slow zoom' }, h('div', { className: 'vt-pair' },
          h('button', { className: 'chip', disabled: off, onClick: () => zoom(1, 1.2) }, 'Zoom in'), h('button', { className: 'chip', disabled: off, onClick: () => zoom(1.2, 1) }, 'Zoom out'))));
    }
    const speed = () => h(Slider, { label: 'Speed', min: -2, max: 2, step: .1, value: Math.log2(c.speed), show: `${c.speed}×`, disabled: off, reset: 0,
      onChange: v => commit(T.setSpeed(p, c.id, Math.round(2 ** v * 100) / 100), 'speed' + c.id) });

    function soundTab() {
      if (!sound) return h('p', { className: 'vt-hint' }, 'This file has no sound.');
      const top = Math.min(10, c.dur / p.fps), beats = m.beats;
      return h(Fragment, null,
        !visual && speed(),
        h(Slider, { label: 'Volume', min: 0, max: 2, step: .01, value: c.volume, show: pct(c.volume), disabled: off || c.muted, reset: 1, onChange: v => set({ volume: v }, 'volume') }),
        h(Slider, { label: 'Fade in', min: 0, max: top, step: .1, value: Math.min(c.fadeIn || 0, top), show: `${Math.min(c.fadeIn || 0, top).toFixed(1)}s`, disabled: off || c.muted, reset: 0, onChange: v => set({ fadeIn: v }, 'fadeIn') }),
        h(Slider, { label: 'Fade out', min: 0, max: top, step: .1, value: Math.min(c.fadeOut || 0, top), show: `${Math.min(c.fadeOut || 0, top).toFixed(1)}s`, disabled: off || c.muted, reset: 0, onChange: v => set({ fadeOut: v }, 'fadeOut') }),
        h(Check, { label: 'Mute this clip', on: c.muted, disabled: off, onChange: v => set({ muted: v }) }),
        visual && !c.muted && h('button', { className: 'btn sm full', disabled: off, onClick: () => commit(T.detachAudio(p, c.id)) }, 'Separate audio'),
        !visual && h(Group, { title: 'Beats' },
          busy ? h('p', { className: 'vt-hint', role: 'status' }, busy.label)
            : !beats ? h(Fragment, null, h('p', { className: 'vt-hint' }, 'Marks the beats in music, so clips snap to them.'), h('button', { className: 'btn sm full', disabled: off, onClick: () => o.findBeats(m) }, 'Find beats'))
              : !beats.length ? h('p', { className: 'vt-hint' }, 'No steady beat found in this file.')
                : h(Fragment, null, h('p', { className: 'vt-hint' }, `${beats.length} beats marked. Clips snap to them.`),
                  h('div', { className: 'vt-actions' }, [[1, 'every beat'], [2, 'every 2nd beat'], [4, 'every 4th beat']].map(([n, name]) => h('button', { key: n, className: 'btn sm', onClick: () => o.cutToBeats(c, n) }, `Cut main clips to ${name}`))))));
    }

    const up = !caption && T.shiftTrack(p, c.id, -1) !== p, down = !caption && T.shiftTrack(p, c.id, 1) !== p;
    return h(Fragment, null,
      tabs.length > 1 && h('div', { className: 'vt-tabs', role: 'tablist' }, tabs.map(([id, name]) => h('button', { key: id, role: 'tab', 'aria-selected': now === id, className: now === id ? 'on' : '', onClick: () => setTab(id) }, name))),
      h('div', { className: 'vt-side-body' },
        h('p', { className: 'vt-clip-title' }, isText ? c.text.value : m.name),
        off && h('p', { className: 'vt-hint' }, 'This track is locked. Unlock it to edit the clip.'),
        { text: textTab, frame: frameTab, look: lookTab, motion: motionTab, sound: soundTab }[now](),
        h(Group, { title: 'On the timeline' },
          h('dl', { className: 'vt-facts' }, h('dt', null, 'Track'), h('dd', null, T.trackName(p, t.id)), h('dt', null, 'Starts'), h('dd', null, T.timecode(p, c.start)), h('dt', null, 'Length'), h('dd', null, T.timecode(p, c.dur))),
          h('div', { className: 'vt-actions' },
            h('button', { className: 'btn sm', disabled: off || !up, onClick: () => commit(T.shiftTrack(p, c.id, -1)) }, 'Move up a track'),
            h('button', { className: 'btn sm', disabled: off || !down, onClick: () => commit(T.shiftTrack(p, c.id, 1)) }, 'Move down a track')))));
  }

  global.DZPanels = { TextPanel, CaptionPanel, Settings };
})(window);
