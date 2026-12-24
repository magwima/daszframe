/* DASZFRAME — stickers and one-click styles (kit.js)
   Stickers are drawn here from simple shapes and saved as pictures, so they work
   like any other clip. Styles restyle a whole video at once. Attaches DZKit. */
(function (global) {
  'use strict';
  const T = global.DZTimeline;

  // ── Stickers: drawn in a 200 × 200 box, coloured with {c} ──────────────────
  const line = (d, w = 14) => `<path d="${d}" fill="none" stroke="{c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const fill = (d) => `<path d="${d}" fill="{c}" stroke="{e}" stroke-width="7" stroke-linejoin="round"/>`;
  const star = (n, a, b) => { let d = ''; for (let i = 0; i < n * 2; i++) { const r = i % 2 ? b : a, t = Math.PI * i / n - Math.PI / 2; d += `${i ? 'L' : 'M'}${(100 + r * Math.cos(t)).toFixed(1)} ${(100 + r * Math.sin(t)).toFixed(1)}`; } return d + 'Z'; };
  const STICKERS = [
    ['arrow', 'Arrow', line('M20 150C50 70 100 50 168 62M128 28L170 62L134 104')],
    ['down', 'Arrow down', fill('M75 18H125V100H165L100 180L35 100H75Z')],
    ['ring', 'Hand-drawn ring', line('M150 42C90 8 22 48 20 104C18 164 88 190 140 168C196 144 194 66 138 36C120 26 96 26 78 32', 10)],
    ['under', 'Underline', line('M14 96C70 82 130 80 188 88M40 122C84 112 128 112 164 116', 12)],
    ['burst', 'Burst', fill(star(14, 92, 66))],
    ['star', 'Star', fill(star(5, 92, 40))],
    ['heart', 'Heart', fill('M100 176C40 132 14 98 18 62C22 28 74 18 100 58C126 18 178 28 182 62C186 98 160 132 100 176Z')],
    ['tick', 'Tick', line('M28 106L80 158L174 42', 26)],
    ['cross', 'Cross', line('M42 42L158 158M158 42L42 158', 26)],
    ['bubble', 'Speech bubble', fill('M30 26H170Q188 26 188 44V116Q188 134 170 134H98L58 176L64 134H30Q12 134 12 116V44Q12 26 30 26Z')],
    ['bolt', 'Lightning', fill('M118 10L40 112H92L74 190L162 78H106Z')],
    ['spark', 'Sparkles', fill('M82 30C88 78 98 88 146 96C98 104 88 114 82 162C76 114 66 104 18 96C66 88 76 78 82 30ZM156 22C159 42 163 46 184 50C163 54 159 58 156 78C153 58 149 54 128 50C149 46 153 42 156 22Z')],
    ['bar', 'Label bar', fill('M10 66H190V134H10Z')],
    ['frame', 'Corner frame', line('M18 60V18H60M140 18H182V60M182 140V182H140M60 182H18V140', 12)],
    ['play', 'Play button', fill('M44 20L174 100L44 180Z')],
    ['splash', 'Paint splash', fill('M96 34C116 12 138 34 128 54C150 40 176 50 166 78C188 82 190 112 164 114C178 138 156 160 134 146C138 174 104 184 94 158C78 182 44 168 54 140C28 146 12 116 36 104C10 92 22 58 48 68C38 40 74 20 96 34Z')],
  ].map(([id, name, art]) => ({ id, name, art }));
  const svg = (s, colour) => {
    const n = parseInt(colour.slice(1), 16), dark = ((n >> 16) * .3 + (n >> 8 & 255) * .59 + (n & 255) * .11) > 120;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="800" height="800">${s.art.replace(/\{c\}/g, colour).replace(/\{e\}/g, dark ? '#111111' : '#ffffff')}</svg>`;
  };
  const EMOJI = '😂 😍 🔥 👍 👏 🎉 💯 😎 🤔 😱 🙏 💪 ✨ ❤️ 👀 🚀 🎨 🎮 🐸 🍕 ☕ 🌍 🎵 📷'.split(' ');
  const asFile = (cv, name) => new Promise((res, rej) => cv.toBlob(b => b ? res(new File([b], name, { type: 'image/png' })) : rej(new Error('The sticker could not be drawn.')), 'image/png'));
  async function stickerFile(s, colour) {
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(svg(s, colour));
    await img.decode();
    const cv = document.createElement('canvas'); cv.width = cv.height = 800;
    cv.getContext('2d').drawImage(img, 0, 0, 800, 800);
    return asFile(cv, `${s.name}.png`);
  }
  function emojiFile(e) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 512;
    const x = cv.getContext('2d');
    x.font = '400px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ffffff';
    x.fillText(e, 256, 276);
    return asFile(cv, `Emoji ${e}.png`);
  }

  // ── One-click styles ───────────────────────────────────────────────────────
  // cuts: transitions used in turn; zoom: alternate slow zooms; title/caption: text looks.
  const STYLES = [
    { id: 'clean', name: 'Clean', about: 'Light touch, soft cuts', look: null, fx: { contrast: .06, saturation: .06 }, cuts: ['dissolve'], len: .4, zoom: 0, title: 'clean', caption: 'plain' },
    { id: 'cinema', name: 'Cinema', about: 'Film colour, slow moves', look: { id: 'cinematic', amount: 75 }, fx: { vignette: .35, grain: .12 }, cuts: ['black', 'dissolve'], len: .7, zoom: .08, title: 'title', caption: 'plain' },
    { id: 'hype', name: 'Hype', about: 'Fast, loud, beat pushes', look: null, fx: { contrast: .22, saturation: .25, sharpen: .25 }, cuts: ['whip', 'glitch', 'zoom', 'spin'], len: .3, zoom: 0, pulse: .8, title: 'punch', caption: 'big' },
    { id: 'retro', name: 'Retro', about: 'Old film and light leaks', look: { id: 'vintage', amount: 70 }, fx: { old: .45, leak: .4, grain: .3, fade: .25 }, cuts: ['white', 'dissolve'], len: .5, zoom: .04, title: 'script', caption: 'karaoke' },
    { id: 'lesson', name: 'Lesson', about: 'Clear labels, simple wipes', look: null, fx: { exposure: .06 }, cuts: ['wipe', 'push'], len: .4, zoom: 0, title: 'label', caption: 'box' },
    { id: 'dream', name: 'Dream', about: 'Glow and soft focus', look: null, fx: { glow: .55, fade: .3, warmth: .2 }, cuts: ['blur'], len: .8, zoom: .1, title: 'classic', caption: 'glow' },
  ];
  function applyStyle(p, s) {
    const C = global.DZCompose, main = T.mainTrack(p).id, order = T.clipsOn(p, main).map(c => c.id), fps = p.fps;
    let clips = p.clips.map(c => {
      const t = T.trackOf(p, c.trackId);
      if (t.locked) return c;
      if (t.role === 'captions') return { ...c, text: { ...c.text, ...C.CAPTION_STYLES.find(o => o.id === s.caption).text } };
      if (t.kind !== 'video' || c.text || (p.media[c.mediaId] || {}).sticker) return c;
      const n = { ...c, look: s.look, fx: { ...s.fx } };
      if (c.trackId !== main) return n;
      const i = order.indexOf(c.id);
      n.trans = i > 0 ? { type: s.cuts[(i - 1) % s.cuts.length], dur: Math.max(4, Math.min(Math.round(s.len * fps), Math.floor(c.dur / 2))) } : null;
      n.pulse = s.pulse || null;
      if (!c.keys || c.auto) { // leave moves you made yourself alone
        n.keys = null; n.auto = false;
        if (s.zoom && c.dur > 8) { const at = T.placeAt({ ...c, keys: null }, c.start), a = { ...at, f: 0 }, b = { ...at, scale: at.scale * (1 + s.zoom), f: c.dur - 1 }; n.keys = i % 2 ? [{ ...b, f: 0 }, { ...a, f: c.dur - 1 }] : [a, b]; n.auto = true; }
      }
      return n;
    });
    p = { ...p, clips };
    // An opening title in the matching look, unless there is one already.
    if (order.length && !p.clips.some(c => c.text && c.opening) && p.name && p.name !== 'Untitled video') {
      const look = C.TEXT_STYLES.find(o => o.id === s.title);
      [p] = T.addText(p, 0, { ...C.TEXT_DEFAULTS, ...look.text, value: p.name }, { opening: true, animIn: { type: 'up', dur: Math.round(fps * .5) }, animOut: { type: 'fade', dur: Math.round(fps * .4) } });
    } else {
      const look = C.TEXT_STYLES.find(o => o.id === s.title);
      p = { ...p, clips: p.clips.map(c => c.opening && c.text ? { ...c, text: { ...C.TEXT_DEFAULTS, ...look.text, value: c.text.value } } : c) };
    }
    return p;
  }

  global.DZKit = { STICKERS, EMOJI, svg, stickerFile, emojiFile, STYLES, applyStyle };
})(typeof window !== 'undefined' ? window : globalThis);
