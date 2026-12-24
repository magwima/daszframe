/* DASZFRAME — building blocks for the video editor's panels (parts.js)
   Sliders and pickers, the colour tools, sound clean-up, stickers, styles and
   the projects window. Attaches window.DZParts. */
(function (global) {
  'use strict';
  const { createElement: h, useState, useRef, useEffect, Fragment } = React;
  const T = global.DZTimeline, M = global.DZMedia, K = global.DZKit;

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
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ── Colour tools: grade = {curvePoints, low, mid, high, mixer, lutData, lutName} ──
  const FLAT = [[0, 0], [64, 64], [128, 128], [192, 192], [255, 255]];
  function Curve({ points, onChange, disabled }) {
    const held = useRef(null);
    const pts = [...(points || FLAT)].sort((a, b) => a[0] - b[0]), f = global.DZ.curveFn(pts);
    let d = '';
    for (let x = 0; x <= 256; x += 4) { const v = Math.min(255, x); d += `${x ? 'L' : 'M'}${v} ${255 - clamp(f(v), 0, 255)}`; }
    const local = (e) => { const r = e.currentTarget.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width * 268 - 6, 0, 255), clamp(261 - (e.clientY - r.top) / r.height * 268, 0, 255)]; };
    const nearest = (x, y) => { let b = -1, bd = 16; pts.forEach((q, i) => { const n = Math.hypot(q[0] - x, q[1] - y); if (n < bd) { bd = n; b = i; } }); return b; };
    const drop = () => { held.current = null; };
    return h('svg', { className: 'curve', viewBox: '-6 -6 268 268', role: 'img', 'aria-label': 'Tone curve',
      onPointerDown: disabled ? undefined : e => {
        const [x, y] = local(e);
        let i = nearest(x, y), np = pts;
        if (i < 0) {
          if (pts.some(q => Math.abs(q[0] - x) < 8)) return;
          np = [...pts, [Math.round(x), Math.round(y)]].sort((a, b) => a[0] - b[0]); i = np.findIndex(q => q[0] === Math.round(x)); onChange(np);
        }
        held.current = { i, np }; e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: e => {
        const D = held.current;
        if (!D) return;
        const [x, y] = local(e), last = D.np.length - 1;
        const nx = D.i === 0 ? 0 : D.i === last ? 255 : clamp(Math.round(x), D.np[D.i - 1][0] + 3, D.np[D.i + 1][0] - 3);
        D.np = D.np.map((q, k) => k === D.i ? [nx, Math.round(y)] : q); onChange(D.np);
      },
      onPointerUp: drop, onPointerCancel: drop,
      onDoubleClick: disabled ? undefined : e => { const [x, y] = local(e), i = nearest(x, y); if (i > 0 && i < pts.length - 1) onChange(pts.filter((_, k) => k !== i)); } },
    [64, 128, 192].map(v => h(Fragment, { key: v }, h('line', { x1: v, y1: 0, x2: v, y2: 255, className: 'curve-grid' }), h('line', { x1: 0, y1: v, x2: 255, y2: v, className: 'curve-grid' }))),
    h('rect', { x: 0, y: 0, width: 255, height: 255, className: 'curve-frame' }), h('line', { x1: 0, y1: 255, x2: 255, y2: 0, className: 'curve-diag' }), h('path', { d, className: 'curve-line' }),
    pts.map(([x, y], i) => h('circle', { key: i, cx: x, cy: 255 - y, r: 5.5, className: 'curve-pt' })));
  }

  // Drag the dot towards a colour. Arrow keys work too.
  function Wheel({ label, value, onChange, disabled }) {
    const v = value || { x: 0, y: 0, l: 0 }, held = useRef(false);
    const put = (x, y) => { const n = Math.hypot(x, y); if (n > 1) { x /= n; y /= n; } onChange({ ...v, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }); };
    const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); put((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); };
    const drop = () => { held.current = false; };
    return h('div', { className: 'vt-wheel' },
      h('div', { className: 'vt-wheel-face', tabIndex: disabled ? -1 : 0, role: 'group', 'aria-label': `${label} colour. Use the arrow keys to move the dot`, title: 'Double-click to reset',
        onPointerDown: disabled ? undefined : e => { held.current = true; e.currentTarget.setPointerCapture(e.pointerId); at(e); }, onPointerMove: e => held.current && at(e), onPointerUp: drop, onPointerCancel: drop,
        onDoubleClick: () => !disabled && onChange({ ...v, x: 0, y: 0 }),
        onKeyDown: e => { const k = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, .05], ArrowDown: [0, -.05] }[e.key]; if (k && !disabled) { e.preventDefault(); e.stopPropagation(); put(v.x + k[0], v.y + k[1]); } } },
      h('i', { style: { left: `${50 + v.x * 50}%`, top: `${50 - v.y * 50}%` } })),
      h('input', { type: 'range', min: -1, max: 1, step: .02, value: v.l, disabled, 'aria-label': `${label} brightness`, title: 'Brightness. Double-click to reset', onDoubleClick: () => onChange({ ...v, l: 0 }), onChange: e => onChange({ ...v, l: +e.target.value }) }),
      h('span', null, label));
  }

  function ColourTools({ grade, onChange, disabled, say }) {
    const g = grade || {}, [band, setBand] = useState('red'), file = useRef(null), mx = g.mixer || {}, b = mx[band] || {};
    const put = (upd, key) => onChange({ ...g, ...upd }, key);
    async function openLut(f) {
      try {
        const lut = global.DZ.parseCube(await f.text());
        put({ lutData: { size: lut.size, data: lut.data.map(v => v.map(n => Math.round(n * 1e4) / 1e4)) }, lutName: f.name.replace(/\.cube$/i, '') });
      } catch (_) { say(`${f.name} is not a colour file this editor can read. Choose a 3D .cube file.`); }
    }
    return h(Group, { title: 'Colour tools' },
      h('details', { className: 'vt-more' }, h('summary', null, 'Curve'), h(Curve, { points: g.curvePoints, disabled, onChange: v => put({ curvePoints: v }, 'curve') }),
        h('p', { className: 'vt-hint' }, 'Drag up to brighten, down to darken. Left is shadows, right is highlights. Double-click a point to remove it.')),
      h('details', { className: 'vt-more' }, h('summary', null, 'Colour wheels'), h('div', { className: 'vt-wheels' }, [['low', 'Shadows'], ['mid', 'Midtones'], ['high', 'Highlights']].map(([k, name]) => h(Wheel, { key: k, label: name, value: g[k], disabled, onChange: v => put({ [k]: v }, k) })))),
      h('details', { className: 'vt-more' }, h('summary', null, 'Change one colour'),
        h('div', { className: 'bands' }, global.DZ.MIX_BANDS.map(([name, deg]) => h('button', { key: name, title: name, 'aria-label': name, 'aria-pressed': band === name, className: `band${band === name ? ' on' : ''}${mx[name] && (mx[name].h || mx[name].s || mx[name].l) ? ' edited' : ''}`, style: { background: `hsl(${deg},72%,52%)` }, onClick: () => setBand(name) }))),
        [['h', 'Shift'], ['s', 'Strength'], ['l', 'Lightness']].map(([k, name]) => h(Slider, { key: k, label: name, min: -100, max: 100, step: 1, value: b[k] || 0, show: b[k] || 0, reset: 0, disabled, onChange: v => put({ mixer: { ...mx, [band]: { ...b, [k]: v } } }, 'mix' + band + k) }))),
      h('div', { className: 'vt-actions' },
        h('button', { className: 'btn sm', disabled, title: 'A LUT: a ready-made colour look saved as a .cube file', onClick: () => file.current.click() }, g.lutName ? `Colour file: ${g.lutName}` : 'Open a colour file (.cube)'),
        h('input', { ref: file, type: 'file', accept: '.cube', hidden: true, onChange: e => { if (e.target.files[0]) openLut(e.target.files[0]); e.target.value = ''; } }),
        g.lutData && h('button', { className: 'btn sm', disabled, onClick: () => put({ lutData: null, lutName: null }) }, 'Remove colour file'),
        global.DZCompose.gradeOn(grade) && h('button', { className: 'btn sm', disabled, onClick: () => onChange(null) }, 'Clear colour tools')));
  }

  // ── Sound clean-up ─────────────────────────────────────────────────────────
  const VOICES = [['', 'As it is'], ['deep', 'Deeper'], ['high', 'Higher'], ['robot', 'Robot'], ['phone', 'Telephone'], ['echo', 'Echo'], ['hall', 'Big hall']];
  function CleanSound({ m, busy, disabled, onApply, onOriginal }) {
    const [r, setR] = useState(m.recipe || { noise: .7, voice: null, level: true });
    const change = (upd) => setR({ ...r, ...upd }), nothing = !r.noise && !r.voice && !r.level;
    return h(Group, { title: 'Clean up and voice' }, busy ? h(Busy, busy) : h(Fragment, null,
      h(Slider, { label: 'Noise', min: 0, max: 1, step: .05, value: r.noise, show: r.noise ? pct(r.noise) : 'Off', disabled, onChange: v => change({ noise: v }) }),
      h(Check, { label: 'Even out the loudness', on: r.level, disabled, onChange: v => change({ level: v }) }),
      h(Pick, { label: 'Voice', value: r.voice || '', options: VOICES, disabled, onChange: v => change({ voice: v || null }) }),
      h('div', { className: 'vt-actions' },
        h('button', { className: 'btn sm', disabled: disabled || nothing || (m.recipe && JSON.stringify(m.recipe) === JSON.stringify(r)), onClick: () => onApply(m, r) }, m.recipe ? 'Apply again' : 'Apply to this file'),
        m.recipe && onOriginal && h('button', { className: 'btn sm', disabled, onClick: () => onOriginal(m) }, 'Use the original sound')),
      h('p', { className: 'vt-hint' }, m.recipe ? 'This is a cleaned copy. Your original file is untouched.' : 'Makes a copy and uses it for every clip cut from this file.')));
  }
  const Busy = ({ label, cancel }) => h('div', { className: 'vt-actions' }, h('p', { className: 'vt-hint', role: 'status' }, label), h('button', { className: 'btn sm', onClick: cancel }, 'Cancel'));

  // ── Stickers and styles ────────────────────────────────────────────────────
  function StickerPanel({ onAdd }) {
    const [colour, setColour] = useState('#ffe14d');
    return h('div', { className: 'vt-bin-list' },
      h('p', { className: 'vt-hint' }, 'Pick one to add it at the playhead.'),
      h(Colour, { label: 'Sticker colour', value: colour, onChange: setColour }),
      h('div', { className: 'vt-stickers' }, K.STICKERS.map(s => h('button', { key: s.id, title: s.name, 'aria-label': s.name, onClick: () => onAdd({ key: s.id + colour, make: () => K.stickerFile(s, colour) }) },
        h('img', { alt: '', draggable: false, src: 'data:image/svg+xml,' + encodeURIComponent(K.svg(s, colour)) })))),
      h('div', { className: 'vt-stickers emoji' }, K.EMOJI.map(e => h('button', { key: e, 'aria-label': `Emoji ${e}`, onClick: () => onAdd({ key: e, make: () => K.emojiFile(e) }) }, e))));
  }
  function StylePanel({ onApply, ready }) {
    return h('div', { className: 'vt-bin-list' },
      h('p', { className: 'vt-hint' }, ready ? 'Restyles the whole video: colour, cuts, movement, title and captions. Undo takes it back.' : 'Add clips to the timeline first, then pick a style for the whole video.'),
      h('div', { className: 'vt-looks' }, K.STYLES.map(s => h('button', { key: s.id, disabled: !ready, onClick: () => onApply(s) }, h('b', null, s.name), h('small', null, s.about)))));
  }

  // ── Projects window ────────────────────────────────────────────────────────
  const size = (b) => b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
  function Projects({ current, onOpen, onNew, onClose, onSave, onLoad, onDelete, busy }) {
    const [list, setList] = useState(null), [sure, setSure] = useState(null), file = useRef(null);
    const refresh = () => M.listProjects().then(setList).catch(() => setList([]));
    useEffect(() => { refresh(); }, []);
    useEffect(() => {
      const f = (e) => { if (e.key === 'Escape' && !busy) { e.stopImmediatePropagation(); onClose(); } };
      global.addEventListener('keydown', f, true);
      return () => global.removeEventListener('keydown', f, true);
    }, [busy]);
    return h('div', { className: 'modal-bg' },
      h('div', { className: 'modal vt-projects', role: 'dialog', 'aria-modal': true, 'aria-label': 'Projects' },
        h('div', { className: 'modal-title' }, 'Projects'),
        list && !list.length && h('p', { className: 'vt-hint' }, 'Nothing saved yet. Projects save by themselves once you import something.'),
        h('div', { className: 'vt-project-list' }, (list || []).map(q => h('div', { key: q.id, className: `vt-project${q.id === current ? ' on' : ''}` },
          sure === q.id ? h(Fragment, null, h('p', null, `Delete "${q.name}" from this browser? This can't be undone.`),
            h('button', { className: 'btn xs', autoFocus: true, onClick: () => setSure(null) }, 'Keep it'), h('button', { className: 'btn xs red', onClick: () => onDelete(q.id).then(() => { setSure(null); refresh(); }) }, 'Delete'))
            : h(Fragment, null, h('div', null, h('b', null, q.name), h('small', null, [q.length, q.bytes ? size(q.bytes) : 'no files', q.edited ? new Date(q.edited).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''].filter(Boolean).join(', '))),
              q.id === current ? h('span', { className: 'vt-hint' }, 'Open now') : h('button', { className: 'btn xs', disabled: !!busy, onClick: () => onOpen(q.id) }, 'Open'),
              h('button', { className: 'btn xs ghost', disabled: !!busy, 'aria-label': `Delete ${q.name}`, onClick: () => setSure(q.id) }, 'Delete'))))),
        h('div', { className: 'vt-actions' },
          h('button', { className: 'btn sm', disabled: !!busy, onClick: onNew }, 'New video'),
          h('button', { className: 'btn sm', disabled: !!busy, onClick: onSave }, 'Save this project to a file'),
          h('button', { className: 'btn sm', disabled: !!busy, onClick: () => file.current.click() }, 'Open a project file'),
          h('input', { ref: file, type: 'file', accept: '.daszvideo', hidden: true, onChange: e => { if (e.target.files[0]) onLoad(e.target.files[0]); e.target.value = ''; } })),
        h('p', { className: 'vt-hint', role: 'status' }, busy || 'A project file holds the edit and all its videos, sounds and pictures, so you can carry on with it on another computer.'),
        h('div', { className: 'vt-export-actions' }, h('button', { className: 'btn', disabled: !!busy, onClick: onClose }, 'Close'))));
  }

  global.DZParts = { Slider, Pick, Check, Colour, Group, pct, Busy, ColourTools, CleanSound, StickerPanel, StylePanel, Projects };
})(window);
