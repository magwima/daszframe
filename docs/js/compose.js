/* DASZFRAME — video picture building (compose.js)
   Draws one moment of the timeline: placement, text, looks and effects,
   animations and transitions. The preview and the export both call compose(),
   so what you see is what gets saved. Colour work runs on the graphics chip
   (WebGL). Attaches window.DZCompose. */
(function (global) {
  'use strict';
  const T = global.DZTimeline;

  const FONTS = [ // [family, weight, group]
    ['DM Sans', 700], ['Bebas Neue', 400], ['Anton', 400], ['Oswald', 600], ['Montserrat', 800], ['Poppins', 600],
    ['Playfair Display', 700], ['Pacifico', 400], ['Caveat', 700], ['Bangers', 400], ['Space Mono', 700],
  ];
  const fontCss = (t, px) => `${(FONTS.find(f => f[0] === t.font) || FONTS[0])[1]} ${px}px "${t.font}", "DM Sans", sans-serif`;
  // Canvas text does not wait for web fonts, so load them first.
  // Polish and other accented letters are in a separate font file.
  const loadFonts = (names) => Promise.all([...new Set(names)].map(n => {
    const f = FONTS.find(x => x[0] === n);
    return f && document.fonts.load(`${f[1]} 20px "${n}"`, 'Aaąęłżś').catch(() => {});
  }));

  const TEXT_DEFAULTS = { value: 'Your text', font: 'DM Sans', size: .1, color: '#ffffff', align: 'center', caps: false, line: 1.15, spacing: 0, outline: 0, outlineColor: '#000000', shadow: .4, box: 0, boxColor: '#000000', width: .86 };
  const TEXT_STYLES = [
    { id: 'title', name: 'Title', text: { font: 'Bebas Neue', size: .19, spacing: .03 } },
    { id: 'clean', name: 'Clean', text: { font: 'DM Sans', size: .085 } },
    { id: 'punch', name: 'Punchy', text: { font: 'Anton', size: .15, caps: true, color: '#ffe14d', outline: .1, shadow: 0 } },
    { id: 'label', name: 'Label', text: { font: 'Poppins', size: .062, color: '#111111', box: 1, boxColor: '#ffffff', shadow: 0 } },
    { id: 'classic', name: 'Classic', text: { font: 'Playfair Display', size: .12 } },
    { id: 'script', name: 'Script', text: { font: 'Pacifico', size: .12 } },
    { id: 'note', name: 'Handwritten', text: { font: 'Caveat', size: .14 } },
    { id: 'comic', name: 'Comic', text: { font: 'Bangers', size: .16, color: '#ffffff', outline: .12, outlineColor: '#d6293e', shadow: 0 } },
    { id: 'type', name: 'Typewriter', text: { font: 'Space Mono', size: .062, box: .75, shadow: 0 }, animIn: { type: 'type', dur: 45 } },
  ];
  // How a caption shows the word being spoken: text.speak = {mode, color}
  const SPEAK = [['none', 'Off'], ['color', 'Colour the word'], ['box', 'Box behind the word'], ['grow', 'Make the word bigger'], ['fill', 'Fill in as spoken'], ['build', 'Appear one by one']];
  const CAPTION_STYLES = [
    { id: 'plain', name: 'Plain', text: { font: 'Montserrat', size: .062, outline: .13, box: 0, shadow: 0, caps: false, color: '#ffffff', speak: null } },
    { id: 'glow', name: 'Yellow word', text: { font: 'Montserrat', size: .066, outline: .14, box: 0, shadow: 0, caps: false, color: '#ffffff', speak: { mode: 'color', color: '#ffe14d' } } },
    { id: 'box', name: 'Boxed word', text: { font: 'Poppins', size: .066, outline: 0, box: 0, shadow: .6, caps: false, color: '#ffffff', speak: { mode: 'box', color: '#2f6bff' } } },
    { id: 'big', name: 'Big word', text: { font: 'Anton', size: .1, outline: .12, box: 0, shadow: 0, caps: true, color: '#ffffff', speak: { mode: 'grow', color: '#5dff8f' } } },
    { id: 'karaoke', name: 'Fill in', text: { font: 'DM Sans', size: .066, outline: 0, box: .7, shadow: 0, caps: false, color: '#a8a8a8', speak: { mode: 'fill', color: '#ffffff' } } },
    { id: 'build', name: 'One by one', text: { font: 'Bebas Neue', size: .1, outline: .1, box: 0, shadow: 0, caps: true, color: '#ffffff', speak: { mode: 'build', color: '#ffffff' } } },
  ];
  const CAPTION_STYLE = { font: 'Montserrat', size: .062, outline: .13, shadow: 0, width: .84 };

  // ── Text ───────────────────────────────────────────────────────────────────
  const pad = document.createElement('canvas').getContext('2d');
  function layoutText(t, W, H) {
    const px = Math.max(4, t.size * Math.min(W, H)), max = t.width * W, value = t.caps ? t.value.toUpperCase() : t.value;
    pad.font = fontCss(t, px);
    if ('letterSpacing' in pad) pad.letterSpacing = t.spacing * px + 'px';
    const wide = (s) => pad.measureText(s).width, lines = [];
    value.split('\n').forEach(par => {
      let cur = '';
      par.split(/(\s+)/).forEach(word => {
        if (cur.trim() && wide((cur + word).trimEnd()) > max) { lines.push(cur.trimEnd()); cur = word.trimStart(); } else cur += word;
        while (wide(cur.trimEnd()) > max && cur.length > 1) { // one word wider than the frame
          let n = cur.length - 1;
          while (n > 1 && wide(cur.slice(0, n)) > max) n--;
          lines.push(cur.slice(0, n)); cur = cur.slice(n);
        }
      });
      lines.push(cur.trimEnd());
    });
    const widths = lines.map(wide), lh = px * t.line, inset = t.box ? px * .32 : px * .08;
    return { px, lines, widths, lh, w: Math.max(px * .5, ...widths) + inset * 2, h: lh * lines.length + inset * 1.2, inset };
  }
  // One line, word by word. `first` is the index of its first word.
  function drawSpoken(x, t, L, line, left, y, first, current) {
    const { mode, color } = t.speak, words = [...line.matchAll(/\S+/g)].map((m, k) => ({ s: m[0], i: first + k, x: left + x.measureText(line.slice(0, m.index)).width, w: x.measureText(m[0]).width }));
    const paint = (q, now) => {
      if (mode === 'build' && q.i > current) return;
      const lit = mode === 'fill' ? q.i <= current : now && mode !== 'box';
      x.save();
      if (now && mode === 'grow') { x.translate(q.x + q.w / 2, y); x.scale(1.14, 1.14); x.translate(-q.x - q.w / 2, -y); }
      if (now && mode === 'box') { x.fillStyle = color; x.beginPath(); x.roundRect(q.x - L.px * .13, y - L.px * .58, q.w + L.px * .26, L.px * 1.1, L.px * .16); x.fill(); }
      if (t.shadow) { x.shadowColor = `rgba(0,0,0,${t.shadow})`; x.shadowBlur = L.px * .14; x.shadowOffsetY = L.px * .05; }
      if (t.outline) { x.strokeStyle = t.outlineColor; x.lineWidth = L.px * t.outline * 1.6; x.strokeText(q.s, q.x, y); x.shadowColor = 'transparent'; }
      x.fillStyle = lit ? color : t.color; x.fillText(q.s, q.x, y);
      x.restore();
    };
    words.forEach(q => { if (q.i !== current) paint(q, false); });
    words.forEach(q => { if (q.i === current) paint(q, true); });
    return words.length;
  }
  function drawText(x, t, L, shown, current) {
    x.font = fontCss(t, L.px); x.textBaseline = 'middle'; x.textAlign = 'left'; x.lineJoin = 'round';
    if ('letterSpacing' in x) x.letterSpacing = t.spacing * L.px + 'px';
    if (t.box) {
      x.save(); x.globalAlpha *= t.box; x.fillStyle = t.boxColor;
      x.beginPath(); x.roundRect(-L.w / 2, -L.h / 2, L.w, L.h, L.px * .14); x.fill(); x.restore();
    }
    let left = shown === undefined ? Infinity : Math.round(shown * L.lines.reduce((s, l) => s + l.length, 0));
    let word = 0;
    L.lines.forEach((line, i) => {
      const room = L.w - L.inset * 2 - L.widths[i];
      const px = -L.w / 2 + L.inset + (t.align === 'left' ? 0 : t.align === 'right' ? room : room / 2);
      const py = (i - (L.lines.length - 1) / 2) * L.lh + L.px * .04, s = line.slice(0, left);
      left -= s.length;
      if (!s) return;
      if (current !== undefined && shown === undefined) { word += drawSpoken(x, t, L, line, px, py, word, current); return; }
      x.save();
      if (t.shadow) { x.shadowColor = `rgba(0,0,0,${t.shadow})`; x.shadowBlur = L.px * .14; x.shadowOffsetY = L.px * .05; }
      if (t.outline) { x.strokeStyle = t.outlineColor; x.lineWidth = L.px * t.outline * 1.6; x.strokeText(s, px, py); x.shadowColor = 'transparent'; }
      x.fillStyle = t.color; x.fillText(s, px, py);
      x.restore();
    });
  }

  // ── Looks and effects on the graphics chip ─────────────────────────────────
  const FX_DEFAULTS = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, highlights: 0, shadows: 0, fade: 0, vignette: 0, grain: 0, sharpen: 0, split: 0, pixel: 0, mirror: 0, scan: 0, glow: 0, rush: 0, wave: 0, poster: 0, dots: 0, leak: 0, old: 0, kaleido: 0 };
  const FRAG = `#version 300 es
  precision highp float;
  uniform sampler2D src, mask, lut; uniform vec2 px; uniform float glow, rush, wave, poster, dots, leak, old, kaleido, even, time, faceUp; uniform vec4 face; uniform int graded; uniform mat3 lookM; uniform vec3 lookO;
  uniform float exposure, contrast, saturation, warmth, tint, highlights, shadows, fade, vignette, grain, sharpen, split, pixel, mirror, scan, seed, aspect;
  uniform int cut; uniform vec4 key; uniform vec2 keyR;
  in vec2 uv; out vec4 o;
  float rnd(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031 + seed); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec4 tex(vec2 p){ return texture(src, clamp(p, px * .5, 1. - px * .5)); }
  vec3 grade(vec3 c){ // 32-step colour cube laid out as 32 tiles in a row
    c = clamp(c, 0., 1.); float b = c.b * 31., s = floor(b);
    vec2 q = vec2((c.r * 31. + .5) / 1024., (c.g * 31. + .5) / 32.);
    return mix(texture(lut, q + vec2(s / 32., 0.)).rgb, texture(lut, q + vec2(min(s + 1., 31.) / 32., 0.)).rgb, b - s);
  }
  void main(){
    vec2 p = uv;
    if (kaleido > .5) { vec2 q = (p - .5) * vec2(aspect, 1.); float r = length(q), g = 1.0472, a = mod(atan(q.y, q.x) + time * .15, g); a = abs(a - g * .5); p = vec2(cos(a), sin(a)) * r / vec2(aspect, 1.) + .5; p = 1. - abs(1. - mod(p, 2.)); }
    if (wave > 0.) p += vec2(sin(p.y * 18. + time * 3.), cos(p.x * 14. + time * 2.4)) * wave * .014;
    if (old > 0.) p.y += old * .004 * (rnd(vec2(floor(time * 12.), 3.)) - .5);
    if (mirror > .5) p.x = p.x > .5 ? 1. - p.x : p.x;
    if (pixel > 0.) { float n = mix(160., 14., pixel); vec2 g = vec2(n, n / aspect); p = (floor(p * g) + .5) / g; }
    vec4 t = tex(p);
    vec3 c = t.rgb;
    if (split > 0.) { float d = split * .018; c.r = tex(p + vec2(d, 0.)).r; c.b = tex(p - vec2(d, 0.)).b; }
    if (rush > 0.) { // streaks towards the middle
      vec3 s = c; for (int i = 1; i < 10; i++) s += tex(mix(p, vec2(.5), float(i) * .013 * rush * 1.6)).rgb;
      c = mix(c, s / 10., smoothstep(.05, .35, distance(uv, vec2(.5))));
    }
    if (glow > 0.) {
      vec3 s = vec3(0.); float n = 0.;
      for (int i = 0; i < 24; i++) { float a = float(i) * 2.39996, r = sqrt(float(i) + .5) * .0085; vec3 v = tex(p + vec2(cos(a), sin(a) * aspect) * r).rgb; s += v * smoothstep(.45, 1., max(v.r, max(v.g, v.b))); n += 1.; }
      c = 1. - (1. - clamp(c, 0., 1.)) * (1. - clamp(s / n * glow * 1.5, 0., 1.));
    }
    if (sharpen > 0.) { vec3 n = tex(p + vec2(px.x, 0.)).rgb + tex(p - vec2(px.x, 0.)).rgb + tex(p + vec2(0., px.y)).rgb + tex(p - vec2(0., px.y)).rgb; c += (c - n * .25) * sharpen * 2.; }
    float a = t.a;
    if (key.a > .5) {
      // Compare colour without brightness, so shadows on a green screen still go.
      vec2 k = vec2(dot(key.rgb, vec3(-.169, -.331, .5)), dot(key.rgb, vec3(.5, -.419, -.081)));
      vec2 q = vec2(dot(c, vec3(-.169, -.331, .5)), dot(c, vec3(.5, -.419, -.081)));
      float d = distance(k, q);
      a *= smoothstep(keyR.x, keyR.x + keyR.y, d);
      float spill = 1. - smoothstep(keyR.x, keyR.x + keyR.y + .18, d);
      c = mix(c, vec3(dot(c, vec3(.299, .587, .114))), spill * .8);
    }
    if (cut == 1) a *= smoothstep(.5, .9, texture(mask, p).a);
    c *= exp2(exposure) * even;
    if (faceUp > 0.) { vec2 q = (uv - face.xy) / max(face.zw, vec2(.001)); c += c * faceUp * .75 * exp(-dot(q, q) * 1.2) * (1. - .55 * dot(c, vec3(.33))); }
    c *= vec3(1. + warmth * .22, 1. - tint * .16, 1. - warmth * .22);
    float l = dot(c, vec3(.2126, .7152, .0722));
    c += c * (highlights * .55 * smoothstep(.45, 1., l)) + (shadows * .32) * (1. - smoothstep(0., .5, l)) * (c + .06);
    c = (c - .5) * (1. + contrast) + .5;
    c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1. + saturation);
    c = lookM * c + lookO;
    if (graded == 1) c = grade(c);
    c = mix(c, c * .82 + .13, fade);
    if (poster > 0.) { float n = mix(16., 3., poster); c = floor(clamp(c, 0., 1.) * n + .5) / n; }
    if (dots > 0.) {
      vec2 g = mat2(.866, -.5, .5, .866) * (uv * vec2(aspect, 1.)) * mix(170., 60., dots); float d = length(fract(g) - .5), v = dot(clamp(c, 0., 1.), vec3(.3, .59, .11));
      c = mix(c, c * .35 + smoothstep(.0, .12, sqrt(v) * .72 - d) * (.35 + c), min(1., dots * 1.4));
    }
    if (leak > 0.) {
      float a = exp(-pow(distance(uv, vec2(.05 + .12 * sin(time * .7), .3 + .3 * sin(time * .43))) * 1.7, 2.) * 2.2), b = exp(-pow(distance(uv, vec2(1. + .1 * cos(time * .5), .7 + .25 * sin(time * .61))) * 1.9, 2.) * 2.4);
      vec3 k = clamp(vec3(1., .42, .12) * a + vec3(1., .2, .3) * b, 0., 1.) * leak * .85; c = 1. - (1. - clamp(c, 0., 1.)) * (1. - k);
    }
    if (old > 0.) {
      float tick = floor(time * 12.), v = dot(c, vec3(.3, .59, .11));
      c = mix(c, vec3(v) * vec3(1.06, .95, .76), old * .8) * (1. - old * .16 * rnd(vec2(tick, 9.)));
      float line = rnd(vec2(tick, 1.)); if (abs(uv.x - line) < .0012 && rnd(vec2(tick, 2.)) > .45) c += old * .28;
      vec2 cell = floor(uv * vec2(46., 28.)); if (rnd(cell + tick) > .9975) c -= old * .4 * smoothstep(.5, .1, length(fract(uv * vec2(46., 28.)) - .5));
    }
    if (scan > 0.) c *= 1. - scan * .35 * step(.5, fract(uv.y * 160.));
    if (vignette > 0.) { vec2 v = uv - .5; c *= 1. - vignette * smoothstep(.12, .62, dot(v, v) * 1.25); }
    if (grain > 0.) c += (rnd(floor(uv / px / max(1., .0009 / px.y))) - .5) * grain * .28;
    o = vec4(clamp(c, 0., 1.) * a, a);
  }`;
  const VERT = `#version 300 es
  in vec2 p; out vec2 uv; void main(){ uv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

  // One renderer per user, so an export never fights the preview for a canvas.
  class Fx {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; });
      this.canvas.addEventListener('webglcontextrestored', () => this.setup());
      this.setup();
    }
    setup() {
      const gl = this.gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
      if (!gl) return;
      const pr = gl.createProgram();
      [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(([k, s]) => {
        const sh = gl.createShader(k);
        gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(pr, sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(sh));
      });
      gl.linkProgram(pr); gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(pr, 'p');
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      this.u = new Proxy({}, { get: (o, k) => o[k] !== undefined ? o[k] : (o[k] = gl.getUniformLocation(pr, k)) });
      this.tex = [0, 1, 2].map(i => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t);
        [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        return t;
      });
      gl.uniform1i(this.u.src, 0); gl.uniform1i(this.u.mask, 1); gl.uniform1i(this.u.lut, 2); this.cube = null;
    }
    // src: anything drawable. Returns the treated picture, or null if unavailable.
    run(src, w, h, c, mask, seed, extra = {}) {
      const gl = this.gl, u = this.u;
      if (!gl) return null;
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex[0]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (mask) {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex[1]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
      }
      const cube = bakeGrade(c.grade);
      if (cube && cube !== this.cube) {
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.tex[2]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cube); this.cube = cube;
      }
      gl.uniform1i(u.graded, cube ? 1 : 0); gl.uniform1f(u.even, extra.even || 1); gl.uniform1f(u.time, seed / 30);
      const face = c.faceUp && extra.face;
      gl.uniform1f(u.faceUp, face ? c.faceUp : 0); if (face) gl.uniform4f(u.face, face.x, face.y, face.w * .85, face.h * 1.05);
      const fx = c.fx || {};
      for (const k in FX_DEFAULTS) gl.uniform1f(u[k], fx[k] || 0);
      gl.uniform2f(u.px, 1 / w, 1 / h); gl.uniform1f(u.aspect, w / h); gl.uniform1f(u.seed, (seed * .6180339) % 1);
      const m = (c.look && global.DZ.lookMatrix(c.look.id, c.look.amount)) || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
      gl.uniformMatrix3fv(u.lookM, false, [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]]);
      gl.uniform3f(u.lookO, m[3], m[7], m[11]);
      gl.uniform1i(u.cut, mask ? 1 : 0);
      const k = c.key, n = k ? parseInt(k.color.slice(1), 16) : 0;
      gl.uniform4f(u.key, (n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, k ? 1 : 0);
      gl.uniform2f(u.keyR, k ? k.range * .4 : 0, k ? .02 + k.soft * .25 : 1);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return this.canvas;
    }
  }
  // Curves, wheels, mixer and LUT files use the Photo editor's own colour maths,
  // worked out once for a 32-step cube of colours. The graphics chip does the rest.
  const WHEELS = ['low', 'mid', 'high'];
  const gradeOn = (g) => !!g && (global.DZ.needsColor(g) || WHEELS.some(k => g[k] && (g[k].x || g[k].y || g[k].l)));
  const baked = new WeakMap();
  function bakeGrade(g) {
    if (!g) return null;
    if (baked.has(g)) return baked.get(g);
    let cv = null;
    if (gradeOn(g)) {
      cv = document.createElement('canvas'); cv.width = 1024; cv.height = 32;
      const x = cv.getContext('2d', { willReadFrequently: true }), id = x.createImageData(1024, 32), d = id.data;
      for (let b = 0; b < 32; b++) for (let gr = 0; gr < 32; gr++) for (let r = 0; r < 32; r++) { const i = (gr * 1024 + b * 32 + r) * 4; d[i] = r * 255 / 31; d[i + 1] = gr * 255 / 31; d[i + 2] = b * 255 / 31; d[i + 3] = 255; }
      x.putImageData(id, 0, 0);
      if (global.DZ.needsColor(g)) global.DZ.applyColor(cv, g);
      const w = WHEELS.map(k => g[k]).map(q => {
        if (!q) return null;
        const a = Math.atan2(q.y, q.x), n = Math.min(1, Math.hypot(q.x, q.y)) * .28; // hue by direction, strength by distance
        return [0, 1, 2].map(i => Math.cos(a - i * 2 * Math.PI / 3) * n + (q.l || 0) * .3);
      });
      if (w.some(Boolean)) {
        const out = x.getImageData(0, 0, 1024, 32), o = out.data;
        for (let i = 0; i < o.length; i += 4) {
          const l = (o[i] * .2126 + o[i + 1] * .7152 + o[i + 2] * .0722) / 255, lo = (1 - l) ** 2, hi = l * l, k = [lo * .9, 1 - lo - hi, hi];
          for (let ch = 0; ch < 3; ch++) { let v = 0; for (let j = 0; j < 3; j++) if (w[j]) v += w[j][ch] * k[j]; o[i + ch] += v * 255; }
        }
        x.putImageData(out, 0, 0);
      }
    }
    baked.set(g, cv);
    return cv;
  }
  const needsFx = (c) => !!((c.look && c.look.id !== 'none') || c.key || c.cut || c.even || c.faceUp || gradeOn(c.grade) || (c.fx && Object.keys(FX_DEFAULTS).some(k => c.fx[k])));

  // ── Geometry ───────────────────────────────────────────────────────────────
  // Where a clip sits: centre, unscaled size, scale and turn, in output pixels.
  function boxOf(p, c, frame, W, H) {
    const b = ownBox(p, c, frame, W, H), q = c.pin && pinPoint(p, c, frame, W, H);
    if (q) { b.cx += q.x - W / 2; b.cy += q.y - H / 2; if (c.pin.grow) b.scale *= Math.max(.1, Math.min(8, q.w / c.pin.w)); }
    return b;
  }
  // The clip a pin belongs to: the one showing that file now, or else the nearest in time.
  // A box drawn on the picture (output pixels) as a place in the clip's own file, 0..1.
  function toMedia(p, c, frame, W, H, q) {
    if (!c) return null;
    const b = ownBox(p, c, frame, W, H), s = steadyAt(p, c, frame), z = s ? s.z : 1, a = -b.rot * Math.PI / 180;
    const dx = q.x + q.w / 2 - b.cx, dy = q.y + q.h / 2 - b.cy;
    let x = (dx * Math.cos(a) - dy * Math.sin(a)) / b.scale * (c.flip ? -1 : 1), y = (dx * Math.sin(a) + dy * Math.cos(a)) / b.scale;
    if (s) { x -= s.x * b.w; y -= s.y * b.h; const X = (x * Math.cos(-s.r) - y * Math.sin(-s.r)) / z; y = (x * Math.sin(-s.r) + y * Math.cos(-s.r)) / z; x = X; }
    const o = { x: x / b.w + .5, y: y / b.h + .5, w: Math.min(1, q.w / (b.w * b.scale * z)), h: Math.min(1, q.h / (b.h * b.scale * z)) };
    return o.x > 0 && o.x < 1 && o.y > 0 && o.y < 1 ? o : null;
  }
  function pinHost(p, c, frame) {
    const all = p.clips.filter(o => o.id !== c.id && !o.text && o.mediaId === c.pin.media);
    const gap = (o) => frame < o.start ? o.start - frame : Math.max(0, frame - T.end(o) + 1);
    return all.reduce((a, o) => !a || gap(o) < gap(a) ? o : a, null);
  }
  // Where a tracked object or face is on the finished picture, in output pixels.
  function pinPoint(p, c, frame, W, H) {
    const host = pinHost(p, c, frame);
    if (!host) return null;
    const f = Math.max(host.start, Math.min(T.end(host) - 1, frame)), q = objectAt(p, host, c.pin.track, f);
    if (!q) return null;
    const b = ownBox(p, host, f, W, H), s = steadyAt(p, host, f), z = s ? s.z : 1;
    let x = (q.x - .5) * b.w, y = (q.y - .5) * b.h;
    if (s) { const X = x * z * Math.cos(s.r) - y * z * Math.sin(s.r), Y = x * z * Math.sin(s.r) + y * z * Math.cos(s.r); x = X + s.x * b.w; y = Y + s.y * b.h; }
    x *= b.scale * (host.flip ? -1 : 1); y *= b.scale;
    const a = b.rot * Math.PI / 180;
    return { x: b.cx + x * Math.cos(a) - y * Math.sin(a), y: b.cy + x * Math.sin(a) + y * Math.cos(a), w: q.w * b.w * b.scale * z / W };
  }
  function ownBox(p, c, frame, W, H) {
    const at = T.placeAt(c, frame), m = T.mediaOf(p, c);
    let w, h, L = null;
    if (c.text) { L = layoutText({ ...TEXT_DEFAULTS, ...c.text }, W, H); w = L.w; h = L.h; }
    else {
      const k = (c.fit === 'fill' ? Math.max : Math.min)(W / m.w, H / m.h);
      w = m.w * k; h = m.h * k;
    }
    const b = { cx: W / 2 + at.x * W, cy: H / 2 + at.y * H, w, h, scale: at.scale, rot: at.rot, opacity: at.opacity, L };
    const f = c.follow && followPoint(p, c, frame);
    if (f) { // keep the tracked face in the middle, without showing past the edges
      const k = Math.max(W / m.w, H / m.h) * c.follow, fw = m.w * k, fh = m.h * k;
      const slide = (size, room, v) => Math.max(-(size - room) / 2, Math.min((size - room) / 2, size * (.5 - v)));
      Object.assign(b, { w: fw, h: fh, cx: b.cx + slide(fw, W, f.x), cy: b.cy + slide(fh, H, f.y - .03) });
    }
    return b;
  }

  // ── Tracked objects, steadying and even light ──────────────────────────────
  // media.tracks = [{id, name, from, step, list:[{x,y,w,h,ok}]}]
  const mixAt = (list, i) => { const k = Math.max(0, Math.min(list.length - 1, i)), a = Math.floor(k), b = Math.min(list.length - 1, a + 1), u = k - a, o = {}; for (const q of ['x', 'y', 'w', 'h']) if (list[a][q] !== undefined) o[q] = list[a][q] * (1 - u) + list[b][q] * u; return o; };
  function objectAt(p, c, id, frame) {
    const m = T.mediaOf(p, c);
    if (!m) return null;
    if (id === 'face') { // size from the largest face nearby, place from the smooth path
      if (!m.path || !m.path.list.length) return null;
      const q = mixAt(m.path.list, (sampleAt(p, c, frame) - m.path.from) / m.path.step), near = facesNear(p, c, frame), big = near.reduce((a, o) => !a || o.w > a.w ? o : a, null);
      return { ...q, w: big ? big.w : .1, h: big ? big.h : .1 };
    }
    const t = (m.tracks || []).find(o => o.id === id);
    return t ? mixAt(t.list, (sampleAt(p, c, frame) - t.from) / t.step) : null;
  }
  function shakeIndex(s, t) { // last measured frame at or before t
    let a = 0, b = s.ts.length - 1;
    while (a < b) { const k = (a + b + 1) >> 1; if (s.ts[k] <= t + .006) a = k; else b = k - 1; }
    return a;
  }
  function steadyAt(p, c, frame) {
    const m = c.steady && T.mediaOf(p, c), s = m && m.shake;
    if (!s) return null;
    const i = shakeIndex(s, sampleAt(p, c, frame)), k = c.steady, z = 1 + (s.zoom - 1) * k, r = Math.max(-.12, Math.min(.12, s.r[i] * k)), room = Math.max(0, (z - 1) / 2 - Math.abs(Math.sin(r)) * .5 * Math.max(m.w / m.h, 1) * .5), fit = (v) => Math.max(-room, Math.min(room, v * k));
    return { x: fit(s.x[i]), y: fit(s.y[i]), r, z };
  }
  const lightAt = (p, c, frame) => { const m = c.even && T.mediaOf(p, c), s = m && m.shake; return s ? s.light[shakeIndex(s, sampleAt(p, c, frame))] : 1; };

  // ── Tracked faces: media.faces = {step, from, list:[[{x,y,w,h}]]} in 0..1 ──
  const sampleAt = (p, c, frame) => T.isStill(p, c) ? 0 : T.sourceTime(p, c, frame);
  function facesNear(p, c, frame) {
    const m = T.mediaOf(p, c), F = m && m.faces;
    if (!F) return [];
    const i = (sampleAt(p, c, frame) - F.from) / F.step, out = [];
    for (let j = Math.floor(i); j <= Math.ceil(i); j++) if (F.list[j]) out.push(...F.list[j]);
    return out;
  }
  function followPoint(p, c, frame) {
    const m = T.mediaOf(p, c), F = m && (c.followTrack ? (m.tracks || []).find(o => o.id === c.followTrack) : m.path);
    if (!F || !F.list.length) return null;
    const i = Math.max(0, Math.min(F.list.length - 1, (sampleAt(p, c, frame) - F.from) / F.step)), a = Math.floor(i), b = Math.min(F.list.length - 1, a + 1), u = i - a;
    return { x: F.list[a].x * (1 - u) + F.list[b].x * u, y: F.list[a].y * (1 - u) + F.list[b].y * u };
  }

  // ── Animations ─────────────────────────────────────────────────────────────
  const ANIMS = [['none', 'None'], ['fade', 'Fade'], ['up', 'Slide up'], ['left', 'Slide sideways'], ['pop', 'Pop'], ['zoom', 'Zoom'], ['spin', 'Spin'], ['drop', 'Drop and bounce'], ['swing', 'Swing'], ['stretch', 'Stretch'], ['type', 'Typewriter']];
  const smooth = (u) => 1 - Math.pow(1 - u, 3);
  const back = (u) => 1 + 2.4 * Math.pow(u - 1, 3) + 1.4 * Math.pow(u - 1, 2);
  function animate(b, a, u, W, H, out) { // u: 0 hidden → 1 in place
    if (!a || a.type === 'none' || u >= 1) return;
    const e = smooth(u), dir = out ? -1 : 1;
    if (a.type === 'type') { b.shown = u; return; }
    if (a.type === 'drop') { // falls in and bounces twice
      const k = 7.5625, v = u < .3636 ? k * u * u : u < .7273 ? k * (u - .5454) ** 2 + .75 : u < .9091 ? k * (u - .8182) ** 2 + .9375 : k * (u - .9545) ** 2 + .984375;
      b.cy -= (1 - v) * (H * .6) * dir; b.opacity *= Math.min(1, u * 5); return;
    }
    if (a.type === 'swing') { b.rot += Math.sin(u * 14) * (1 - u) ** 2 * 26; b.opacity *= Math.min(1, u * 4); return; }
    if (a.type === 'stretch') { b.wide = 1 + (1 - e) * 1.6; b.opacity *= Math.min(1, u * 2); return; }
    if (a.type === 'pop') { b.scale *= Math.max(.001, back(u)); b.opacity *= Math.min(1, u * 4); return; }
    b.opacity *= a.type === 'fade' ? u : Math.min(1, u * 2);
    if (a.type === 'up') b.cy += (1 - e) * H * .14 * dir;
    if (a.type === 'left') b.cx -= (1 - e) * W * .22 * dir;
    if (a.type === 'zoom') b.scale *= 1 + (1 - e) * .6;
    if (a.type === 'spin') { b.rot += (1 - e) * -120 * dir; b.scale *= Math.max(.001, e); }
  }

  // ── Drawing ────────────────────────────────────────────────────────────────
  const TRANSITIONS = [['dissolve', 'Dissolve'], ['black', 'Dip to black'], ['white', 'Flash white'], ['slide', 'Slide'], ['push', 'Push up'], ['wipe', 'Wipe'], ['zoom', 'Zoom through'], ['blur', 'Blur'], ['whip', 'Whip pan'], ['spin', 'Spin'], ['circle', 'Circle'], ['doors', 'Doors'], ['glitch', 'Glitch']];

  class Composer {
    constructor() { this.pads = {}; }
    pad(name, w, h) {
      const c = this.pads[name] || (this.pads[name] = document.createElement('canvas'));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const x = c.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none'; x.clearRect(0, 0, w, h);
      return x;
    }

    drawClip(x, W, H, p, c, f, get) {
      const m = T.mediaOf(p, c);
      if (!m) return;
      const b = boxOf(p, c, f, W, H), rel = f - c.start;
      if (c.animIn && rel < c.animIn.dur) animate(b, c.animIn, Math.max(0, rel / c.animIn.dur), W, H, false);
      if (c.animOut && c.dur - rel < c.animOut.dur && rel < c.dur) animate(b, c.animOut, Math.max(0, (c.dur - rel) / c.animOut.dur), W, H, true);
      if (c.pulse) { // a small push in on every beat of the music
        const last = beatBefore(p, f);
        if (last !== null) b.scale *= 1 + .12 * c.pulse * Math.exp(-(f - last) / p.fps * 7);
      }
      const shake = c.fx && c.fx.shake;
      if (shake) { const s = f * 1.7; b.cx += Math.sin(s * 2.1) * W * .012 * shake; b.cy += Math.cos(s * 2.9) * H * .012 * shake; b.scale *= 1 + .03 * shake; }
      if (b.opacity <= 0 || b.scale <= 0) return;
      x.save();
      x.globalAlpha *= Math.min(1, b.opacity);
      x.translate(b.cx, b.cy); x.rotate(b.rot * Math.PI / 180); x.scale(b.scale * (c.flip ? -1 : 1) * (b.wide || 1), b.scale / (b.wide ? Math.sqrt(b.wide) : 1));
      if (c.text) {
        const t = { ...TEXT_DEFAULTS, ...c.text }, speaking = t.speak && t.speak.mode !== 'none';
        drawText(x, t, b.L, b.shown, speaking ? T.wordFrames(c).filter(k => k <= rel).length - 1 : undefined);
      }
      else {
        let src = get.picture(c, m);
        if (src) {
          const area = [-b.w / 2, -b.h / 2, b.w, b.h];
          const put = (s, grow = 1) => { try { x.drawImage(s, area[0] * grow, area[1] * grow, area[2] * grow, area[3] * grow); } catch (_) { /* broken picture */ } };
          // Blurred pictures are drawn a little larger, so their borders stay solid.
          const hidden = c.hideTrack && objectAt(p, c, c.hideTrack, f), steady = steadyAt(p, c, f), extra = { even: lightAt(p, c, f), face: c.faceUp ? objectAt(p, c, 'face', f) : null };
          const faces = [...(c.hideFaces ? facesNear(p, c, f) : []), ...(hidden ? [{ ...hidden, w: hidden.w * 1.15, h: hidden.h * 1.05 }] : [])], cut = c.cut && get.mask ? get.mask(c) : null;
          const blur = c.fx && c.fx.blur ? c.fx.blur * Math.min(b.w, b.h) * .05 : 0;
          if (faces.length || needsFx(c) || src.toVideoFrame) {
            // Work no larger than it will be shown.
            const k = Math.min(1, Math.max(b.w * b.scale / m.w, b.h * b.scale / m.h, .05)), w = Math.max(2, Math.round(m.w * k)), h = Math.max(2, Math.round(m.h * k));
            const s = this.pad('src', w, h);
            if (src.toVideoFrame) src.draw(s, 0, 0, w, h); else { try { s.drawImage(src, 0, 0, w, h); } catch (_) { /* broken picture */ } }
            faces.forEach(q => {
              const ex = q.w * w * .62, ey = q.h * h * .72, n = 4;
              const t = this.pad('tiny', n, n);
              t.drawImage(s.canvas, q.x * w - ex, q.y * h - ey, ex * 2, ey * 2, 0, 0, n, n);
              s.save(); s.beginPath(); s.ellipse(q.x * w, q.y * h, ex, ey, 0, 0, 7); s.clip(); s.imageSmoothingEnabled = true;
              s.drawImage(t.canvas, q.x * w - ex, q.y * h - ey, ex * 2, ey * 2); s.restore();
            });
            src = s.canvas;
            if (steady) { x.beginPath(); x.rect(...area); x.clip(); x.translate(steady.x * b.w, steady.y * b.h); x.rotate(steady.r); x.scale(steady.z, steady.z); }
            if (c.cut === 'blur' && cut) { // soft background, sharp person
              x.save(); x.beginPath(); x.rect(...area); x.clip(); x.filter = `blur(${Math.max(1, Math.min(b.w, b.h) * .022 * this.unit(x))}px)`;
              put(needsFx({ ...c, cut: null }) ? this.fx.run(src, w, h, { ...c, cut: null }, null, f, extra) || src : src, 1.12);
              x.restore();
            }
            if (needsFx(c)) src = this.fx.run(src, w, h, c, cut, f, extra) || src;
          } else if (steady) { x.beginPath(); x.rect(...area); x.clip(); x.translate(steady.x * b.w, steady.y * b.h); x.rotate(steady.r); x.scale(steady.z, steady.z); }
          if (blur > .3) { x.beginPath(); x.rect(...area); x.clip(); x.filter = `blur(${blur * this.unit(x)}px)`; }
          put(src, blur > .3 ? 1 + blur * 4 / Math.min(b.w, b.h) : 1);
        }
      }
      x.restore();
    }
    // Canvas blur ignores scaling, so match it to the current size.
    unit(x) { const m = x.getTransform(); return Math.hypot(m.a, m.b); }
    get fx() { return this._fx || (this._fx = new Fx()); }

    /* get = {picture(clip, media), mask(clip)} */
    compose(x, W, H, p, f, get) {
      x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none';
      x.fillStyle = p.back || '#000'; x.fillRect(0, 0, W, H);
      const tracks = p.tracks.filter(t => t.kind === 'video' && !t.hidden), main = T.mainTrack(p);
      for (let i = tracks.length - 1; i >= 0; i--) {
        const t = tracks[i], c = p.clips.find(o => o.trackId === t.id && f >= o.start && f < T.end(o));
        if (!c) continue;
        const from = T.before(p, c), rel = f - c.start, n = from ? T.transFrames(c) : 0;
        if (!n || rel >= n) { this.drawClip(x, W, H, p, c, f, get); continue; }
        const u = (rel + .5) / n, e = u * u * (3 - 2 * u);
        const side = (name, clip) => { const s = this.pad(name, W, H); if (t === main) { s.fillStyle = p.back || '#000'; s.fillRect(0, 0, W, H); } this.drawClip(s, W, H, p, clip, f, get); return s.canvas; };
        const kind = c.trans.type;
        const show = (cv, a, dx = 0, dy = 0, k = 1, blur = 0) => {
          x.save(); x.globalAlpha = a; if (blur > .3) x.filter = `blur(${blur}px)`;
          x.translate(W / 2 + dx * W, H / 2 + dy * H); x.scale(k, k); x.drawImage(cv, -W / 2, -H / 2); x.restore();
        };
        const under = t === main ? 1 : 1 - e;
        if (kind === 'black' || kind === 'white') {
          show(u < .5 ? side('a', from) : side('b', c), 1);
          x.globalAlpha = 1 - Math.abs(u * 2 - 1); x.fillStyle = kind === 'black' ? '#000' : '#fff'; x.fillRect(0, 0, W, H); x.globalAlpha = 1;
          continue;
        }
        const a = side('a', from), b = side('b', c);
        if (kind === 'slide') { show(a, 1, -e); show(b, 1, 1 - e); }
        else if (kind === 'push') { show(a, 1, 0, -e); show(b, 1, 0, 1 - e); }
        else if (kind === 'wipe') {
          x.save(); x.beginPath(); x.rect(W * e, 0, W, H); x.clip(); show(a, 1); x.restore();
          x.save(); x.beginPath(); x.rect(0, 0, W * e, H); x.clip(); show(b, 1); x.restore();
        }
        else if (kind === 'zoom') { show(a, under, 0, 0, 1 + e * .8); show(b, e, 0, 0, 1.4 - e * .4); }
        else if (kind === 'blur') { const r = Math.min(W, H) * .03; show(a, under, 0, 0, 1 + e * .06, e * r); show(b, e, 0, 0, 1.06 - e * .06, (1 - e) * r); }
        else if (kind === 'whip') { const r = Math.min(W, H) * .05 * Math.sin(Math.PI * u); show(a, 1, -e * 1.05, 0, 1, r); show(b, 1, (1 - e) * 1.05, 0, 1, r); }
        else if (kind === 'spin') {
          const turn = (cv, al, deg, k) => { x.save(); x.globalAlpha = al; x.translate(W / 2, H / 2); x.rotate(deg * Math.PI / 180); x.scale(k, k); x.drawImage(cv, -W / 2, -H / 2); x.restore(); };
          turn(a, under, e * 90, 1 + e); turn(b, e, (e - 1) * 90, 2 - e);
        }
        else if (kind === 'circle') { show(a, 1); x.save(); x.beginPath(); x.arc(W / 2, H / 2, Math.hypot(W, H) / 2 * e + .01, 0, 7); x.clip(); show(b, 1); x.restore(); }
        else if (kind === 'doors') {
          show(b, under === 1 ? 1 : e, 0, 0, 1.12 - e * .12);
          [-1, 1].forEach(s => { x.save(); x.beginPath(); x.rect(s < 0 ? -W * e / 2 : W / 2 + W * e / 2, 0, W / 2, H); x.clip(); show(a, 1, s * e / 2); x.restore(); });
        }
        else if (kind === 'glitch') {
          const pick = u < .5 ? a : b, k = Math.sin(Math.PI * u), rnd = (n) => { const v = Math.sin(n * 127.1 + Math.floor(rel / 2) * 311.7) * 43758.5453; return v - Math.floor(v); };
          show(pick, 1);
          for (let j = 0; j < 14; j++) { const y = rnd(j) * H, hh = (rnd(j + 20) * .09 + .01) * H; x.save(); x.beginPath(); x.rect(0, y, W, hh); x.clip(); show(rnd(j + 40) > .5 ? a : b, 1, (rnd(j + 60) - .5) * .25 * k); x.restore(); }
        }
        else { show(a, under); show(b, e); }
      }
      x.restore();
    }
  }

  // Beats of every audible music clip, as timeline frames, sorted. One list per project.
  const beatLists = new WeakMap();
  function beatBefore(p, f) {
    let l = beatLists.get(p);
    if (!l) { l = [...new Set(p.clips.flatMap(c => T.clipBeats(p, c)))].sort((a, b) => a - b); beatLists.set(p, l); }
    let r = null;
    for (const b of l) { if (b > f) break; r = b; }
    return r;
  }

  // Topmost clip under a point, for picking on the preview.
  function hit(p, f, W, H, px, py) {
    for (const t of p.tracks) {
      if (t.kind !== 'video' || t.hidden || t.locked) continue;
      const c = p.clips.find(o => o.trackId === t.id && f >= o.start && f < T.end(o));
      if (!c || !T.mediaOf(p, c)) continue;
      const b = boxOf(p, c, f, W, H), r = -b.rot * Math.PI / 180, dx = px - b.cx, dy = py - b.cy;
      const lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
      if (Math.abs(lx) <= b.w * b.scale / 2 && Math.abs(ly) <= b.h * b.scale / 2) return c;
    }
    return null;
  }

  global.DZCompose = { Composer, boxOf, ownBox, pinPoint, toMedia, objectAt, steadyAt, gradeOn, bakeGrade, WHEELS, hit, FONTS, loadFonts, TEXT_DEFAULTS, TEXT_STYLES, CAPTION_STYLE, CAPTION_STYLES, SPEAK, FX_DEFAULTS, ANIMS, TRANSITIONS };
})(window);
