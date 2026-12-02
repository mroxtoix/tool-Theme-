(function () {
  'use strict';

  const ESC_ANSI  = /(?:\u001b|\\033|\\x1b|\\u001b|\\e)\[([0-9;]*)m/g;
  const BARE_ANSI = /\[(38;2;\d+;\d+;\d+|38;5;\d+|0|1|4|24|39)m/g;
  const BASE16 = [
    [0,0,0],[170,0,0],[0,170,0],[170,85,0],
    [0,0,170],[170,0,170],[0,170,170],[170,170,170],
    [85,85,85],[255,85,85],[85,255,85],[255,255,85],
    [85,85,255],[255,85,255],[85,255,255],[255,255,255]
  ];

  // ── DOM ──
  const $ = (id) => document.getElementById(id);
  const preview      = $('preview');
  const asciiInput   = $('asciiInput');
  const cStart = $('c0'), hStart = $('h0');
  const cEnd   = $('c1'), hEnd   = $('h1');
  const colorInputs = [0,1,2,3].map(i => ({ c: $('c'+i), h: $('h'+i) }));
  const tgPreserve   = $('tgPreserve');
  const tgAuto       = $('tgAuto');
  const preserveHint = $('preserveHint');
  const statusEl     = $('status');
  const btnCopy      = $('btnCopy');
  const btnDownload  = $('btnDownload');
  const selBox       = $('selBox'),  selVal      = $('selVal');
  const cSolid       = $('cSolid'),  hSolid      = $('hSolid');
  const cSelA        = $('cSelA'),   cSelB       = $('cSelB');
  const btnApply     = $('btnApply');
  const btnEdit      = $('btnEdit');
  const btnClearSel  = $('btnClearSel');
  const quickbar     = $('quickbar');
  const qColor       = $('qColor');
  const toastEl      = $('toast');
  const editModal    = $('editModal');
  const editArea     = $('editArea');

  // ── State ──
  let srcText = '', srcFg = [], srcUl = [], regions = [];
  let direction = 'vertical';
  let colorCount = 2;
  let colorMode = 'truecolor';
  let autoApply = true;
  let preserveSrc = false;
  let showSpaces = false;
  let activeLine = -1;
  let findColorMode = 'solid';
  let findCaseSensitive = false;
  let lastAnsi = '';
  let curSel = null;
  let selMode = 'solid';
  let dragFrom = null, dragTarget = null;
  let debounceT = null;

  // ── Color utils ──
  function hexToRgb(hex) {
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length !== 6 || !/^[0-9a-f]+$/i.test(hex)) throw new Error('Invalid hex');
    return [parseInt(hex.slice(0,2),16), parseInt(hex.slice(2,4),16), parseInt(hex.slice(4,6),16)];
  }
  function xterm256(n) {
    if (n < 0) n = 0;
    if (n < 16) return BASE16[n].slice();
    if (n < 232) {
      n -= 16;
      const r = Math.floor(n/36), g = Math.floor((n%36)/6), b = n % 6;
      const cv = (v) => (v === 0 ? 0 : 55 + v*40);
      return [cv(r), cv(g), cv(b)];
    }
    const v = 8 + (n-232)*10;
    return [v, v, v];
  }
  const lerp    = (a, b, t) => a + (b - a) * t;
  const lerpRgb = (a, b, t) => [lerp(a[0],b[0],t)|0, lerp(a[1],b[1],t)|0, lerp(a[2],b[2],t)|0];
  function getStops() {
    const stops = [];
    for (let i = 0; i < colorCount; i++) {
      try { stops.push(hexToRgb(colorInputs[i].c.value)); }
      catch (_) { stops.push([128,128,128]); }
    }
    return stops.length ? stops : [[128,128,128]];
  }
  function sampleStops(stops, t) {
    t = Math.max(0, Math.min(1, t));
    if (stops.length === 1) return stops[0].slice();
    const seg = t * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(seg));
    const f = seg - i;
    return lerpRgb(stops[i], stops[i + 1], f);
  }
  function makeGradient(a, b, steps) {
    if (steps <= 1) return [a.slice()];
    const out = [];
    for (let i = 0; i < steps; i++) out.push(lerpRgb(a, b, i/(steps-1)));
    return out;
  }
  function makeMultiGradient(stops, steps) {
    if (steps <= 1) return [stops[0].slice()];
    const out = [];
    for (let i = 0; i < steps; i++) out.push(sampleStops(stops, i / (steps - 1)));
    return out;
  }
  function hashPos(x, y) {
    let n = (x * 374761393 + y * 668265263) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    n = n ^ (n >>> 16);
    return (n >>> 0) / 4294967295;
  }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) { const v = (l*255)|0; return [v,v,v]; }
    const q = l < 0.5 ? l*(1+s) : l+s-l*s;
    const p = 2*l - q;
    const hue = (t) => {
      if (t<0) t+=1; if (t>1) t-=1;
      if (t<1/6) return p+(q-p)*6*t;
      if (t<1/2) return q;
      if (t<2/3) return p+(q-p)*(2/3-t)*6;
      return p;
    };
    return [(hue(h+1/3)*255)|0, (hue(h)*255)|0, (hue(h-1/3)*255)|0];
  }
  function ansiFg(rgb, mode) {
    if (mode === '256') {
      const n = 16 + 36*Math.round(rgb[0]/255*5) + 6*Math.round(rgb[1]/255*5) + Math.round(rgb[2]/255*5);
      return '\x1b[38;5;' + n + 'm';
    }
    return '\x1b[38;2;' + rgb[0] + ';' + rgb[1] + ';' + rgb[2] + 'm';
  }

  // ── ANSI parser ──
  function parseAnsi(raw) {
    ESC_ANSI.lastIndex = 0;
    const re = ESC_ANSI.test(raw) ? ESC_ANSI : BARE_ANSI;
    re.lastIndex = 0;
    return runParser(raw, re);
  }
  function runParser(raw, re) {
    const textChars = [], fgChars = [], ulChars = [];
    let curFg = null, curUl = false, last = 0, m;
    while ((m = re.exec(raw)) !== null) {
      for (let i = last; i < m.index; i++) {
        textChars.push(raw[i]);
        fgChars.push(curFg ? curFg.slice() : null);
        ulChars.push(curUl);
      }
      const codes = m[1].split(';').filter((s) => s !== '').map(Number);
      if (!codes.length) codes.push(0);
      for (let j = 0; j < codes.length; j++) {
        const c = codes[j];
        if (c === 0) { curFg = null; curUl = false; }
        else if (c === 4) curUl = true;
        else if (c === 24) curUl = false;
        else if (c === 39) curFg = null;
        else if (c === 38) {
          if (codes[j+1] === 2) { curFg = [codes[j+2]|0, codes[j+3]|0, codes[j+4]|0]; j += 4; }
          else if (codes[j+1] === 5) { curFg = xterm256(codes[j+2]|0); j += 2; }
        }
        else if (c >= 30 && c <= 37) curFg = BASE16[c-30].slice();
        else if (c >= 90 && c <= 97) curFg = BASE16[c-90+8].slice();
      }
      last = m.index + m[0].length;
    }
    for (let i = last; i < raw.length; i++) {
      textChars.push(raw[i]);
      fgChars.push(curFg ? curFg.slice() : null);
      ulChars.push(curUl);
    }
    return { text: textChars.join(''), fg: fgChars, ul: ulChars };
  }
  function hasAnsi(raw) {
    ESC_ANSI.lastIndex = 0;
    if (ESC_ANSI.test(raw)) return true;
    BARE_ANSI.lastIndex = 0;
    return BARE_ANSI.test(raw);
  }

  // ── Gradient ──
  function buildGradient() {
    const lines = srcText.split('\n');
    const out = new Array(srcText.length).fill(null);
    const stops = getStops();
    let maxW = 1;
    for (const l of lines) if (l.length > maxW) maxW = l.length;
    let p = 0;

    if (direction === 'vertical') {
      const cols = makeMultiGradient(stops, lines.length);
      for (let y = 0; y < lines.length; y++) {
        const c = cols[y];
        for (let x = 0; x < lines[y].length; x++) out[p++] = c;
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'horizontal') {
      const cols = makeMultiGradient(stops, maxW), lastC = cols[cols.length - 1];
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) out[p++] = cols[x] || lastC;
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'diagonal') {
      const cols = makeMultiGradient(stops, lines.length + maxW), lastC = cols[cols.length - 1];
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) out[p++] = cols[y + x] || lastC;
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'radial') {
      const cx = maxW / 2, cy = lines.length / 2;
      const maxR = Math.sqrt(cx * cx + cy * cy) || 1;
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) {
          const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
          out[p++] = sampleStops(stops, Math.min(d / maxR, 1));
        }
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'perline') {
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        const cols = makeMultiGradient(stops, Math.max(L, 1)), lastC = cols[cols.length - 1];
        for (let x = 0; x < L; x++) out[p++] = cols[x] || lastC;
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'pulse') {
      const cycles = Math.max(1, stops.length);
      const n = Math.max(1, lines.length);
      for (let y = 0; y < lines.length; y++) {
        const t = 0.5 + 0.5 * Math.sin((y / n) * Math.PI * 2 * cycles - Math.PI / 2);
        const c = sampleStops(stops, t);
        for (let x = 0; x < lines[y].length; x++) out[p++] = c;
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'cycle') {
      const period = Math.max(4, Math.floor(maxW / Math.max(1, stops.length - 1)));
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) {
          const t = ((x % period) / period);
          out[p++] = sampleStops(stops, t);
        }
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'random') {
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) {
          const t = hashPos(x, y);
          out[p++] = sampleStops(stops, t);
        }
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'rainbow') {
      for (let y = 0; y < lines.length; y++) {
        const L = lines[y].length;
        for (let x = 0; x < L; x++) out[p++] = hslToRgb(((x + y * 3) * 3.2) % 360, 0.72, 0.6);
        if (y < lines.length - 1) p++;
      }
    } else if (direction === 'wave') {
      const cycles = 3, n = Math.max(1, lines.length);
      for (let y = 0; y < lines.length; y++) {
        const t = 0.5 + 0.5 * Math.sin((y / n) * Math.PI * 2 * cycles - Math.PI / 2);
        const c = sampleStops(stops, t);
        for (let x = 0; x < lines[y].length; x++) out[p++] = c;
        if (y < lines.length - 1) p++;
      }
    }
    return out;
  }

  function computeColors() {
    const grad = buildGradient();
    const out = new Array(srcText.length);
    for (let i = 0; i < srcText.length; i++) {
      if (srcText[i] === '\n') { out[i] = null; continue; }
      if (preserveSrc && srcFg[i]) out[i] = srcFg[i].slice();
      else out[i] = grad[i];
    }
    for (const r of regions) {
      if (r.type === 'solid') {
        const rgb = hexToRgb(r.color);
        for (let i = r.start; i < r.end && i < out.length; i++) {
          if (srcText[i] !== '\n') out[i] = rgb.slice();
        }
      } else if (r.type === 'gradient') {
        const a = hexToRgb(r.startColor), b = hexToRgb(r.endColor);
        const len = r.end - r.start;
        const cols = makeGradient(a, b, Math.max(len, 1));
        let gi = 0;
        for (let i = r.start; i < r.end && i < out.length; i++) {
          if (srcText[i] !== '\n') { out[i] = (cols[gi] || cols[cols.length-1]).slice(); gi++; }
        }
      } else if (r.type === 'rainbow') {
        const len = r.end - r.start;
        for (let i = r.start; i < r.end && i < out.length; i++) {
          if (srcText[i] !== '\n') {
            const t = (i - r.start) / Math.max(1, len);
            out[i] = hslToRgb((t * 720) % 360, 0.75, 0.6);
          }
        }
      } else if (r.type === 'wave') {
        const a = hexToRgb(r.startColor), b = hexToRgb(r.endColor);
        const len = Math.max(1, r.end - r.start);
        for (let i = r.start; i < r.end && i < out.length; i++) {
          if (srcText[i] !== '\n') {
            const t = 0.5 + 0.5 * Math.sin(((i - r.start)/len) * Math.PI * 2 * 2 - Math.PI/2);
            out[i] = lerpRgb(a, b, t);
          }
        }
      }
    }
    return out;
  }

  // ── Render ──
  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  }
  function sameRgb(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return a[0]===b[0] && a[1]===b[1] && a[2]===b[2];
  }

  function render() {
    if (!srcText.trim()) {
      preview.innerHTML =
        '<div class="placeholder"><div class="big">⬛</div>' +
        '<p>Your colored ASCII will appear here</p>' +
        '<small>Paste art or load a file — gradient applies live</small></div>';
      lastAnsi = '';
      updateButtons();
      updateStatus(null);
      return;
    }

    const colors = computeColors();
    const lines = srcText.split('\n');
    const html = [];
    let p = 0;

    for (let y = 0; y < lines.length; y++) {
      const line = lines[y];
      const L = line.length;
      let inner = '';
      let i = 0;
      while (i < L) {
        // ─── SPACE MARKER (selectable via nbsp) ───
        if (showSpaces && line[i] === ' ') {
          const c = colors[p + i];
          const bg = c
            ? `rgba(${c[0]},${c[1]},${c[2]},.35)`
            : 'rgba(139,124,246,.28)';
          inner += '<span class="sp-marker" style="background:' + bg + '">\u00a0</span>';
          i++;
          continue;
        }
        const c = colors[p + i];
        const u = srcUl[p + i];
        let j = i + 1;
        while (j < L) {
          if (showSpaces && line[j] === ' ') break;
          const c2 = colors[p + j], u2 = srcUl[p + j];
          if (!sameRgb(c, c2) || u !== u2) break;
          j++;
        }
        const chunk = escapeHtml(line.slice(i, j));
        if (c || u) {
          let style = '';
          if (c) style += 'color:rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
          if (u) style += (style ? ';' : '') + 'text-decoration:underline';
          inner += '<span style="' + style + '">' + chunk + '</span>';
        } else {
          inner += chunk;
        }
        i = j;
      }
      if (!inner) inner = '&nbsp;';
      const activeCls = activeLine === y ? ' active' : '';
      html.push(
        '<div class="pv-line' + activeCls + '" data-line="' + y + '">' +
          '<span class="pv-grip" title="Drag to reorder">⠿</span>' +
          '<span class="pv-text">' + inner + '</span>' +
        '</div>'
      );
      p += L + 1;
    }
    preview.innerHTML = html.join('');

    const ansiLines = [];
    p = 0;
    for (let y = 0; y < lines.length; y++) {
      const line = lines[y];
      let out = '', prevFg = null, prevUl = false;
      for (let i = 0; i < line.length; i++) {
        const c = colors[p + i], u = srcUl[p + i];
        if (!sameRgb(c, prevFg) || u !== prevUl) {
          out += '\x1b[0m';
          if (u) out += '\x1b[4m';
          if (c) out += ansiFg(c, colorMode);
          prevFg = c; prevUl = u;
        }
        out += line[i];
      }
      if (prevFg || prevUl) out += '\x1b[0m';
      ansiLines.push(out);
      p += line.length + 1;
    }
    lastAnsi = ansiLines.join('\n');
    updateButtons();
    updateStatus({ lines: lines.length, chars: srcText.length });
  }

  function updateButtons() {
    const empty = !lastAnsi;
    btnCopy.disabled = empty;
    btnDownload.disabled = empty;
  }
  function updateStatus(info) {
    if (!info) {
      statusEl.innerHTML = '<span>Lines: <b>—</b></span><span>Chars: <b>—</b></span><span>Direction: <b>—</b></span><span>Mode: <b>—</b></span>';
      return;
    }
    statusEl.innerHTML =
      '<span>Lines: <b>' + info.lines + '</b></span>' +
      '<span>Chars: <b>' + info.chars + '</b></span>' +
      '<span>Direction: <b>' + direction + '</b></span>' +
      '<span>Mode: <b>' + colorMode + '</b></span>' +
      '<span>Regions: <b>' + regions.length + '</b></span>';
  }
  function scheduleRender() {
    if (!autoApply) return;
    clearTimeout(debounceT);
    debounceT = setTimeout(render, 60);
  }
  function forceRender() { clearTimeout(debounceT); render(); }

  // ── Source management ──
  function setSourceFromRaw(raw, opts) {
    opts = opts || {};
    raw = String(raw).replace(/\r\n?/g, '\n');
    const parsed = parseAnsi(raw);
    srcText = parsed.text;
    srcFg = parsed.fg;
    srcUl = parsed.ul;
    asciiInput.value = srcText;
    if (opts.autoPreserve && hasAnsi(raw)) {
      preserveSrc = true;
      tgPreserve.classList.add('on');
      updatePreserveHint();
    }
    if (opts.clearRegions !== false) regions = [];
    activeLine = -1;
    clearSelectionUI();
    render();
  }
  function updatePreserveHint() {
    if (!preserveHint) return;
    if (preserveSrc && srcFg.some((c) => c)) {
      preserveHint.textContent = 'Gradient paused — turn off to apply.';
      preserveHint.classList.add('show');
    } else {
      preserveHint.textContent = '';
      preserveHint.classList.remove('show');
    }
  }
  function splitLinesWithColors() {
    const lines = srcText.split('\n');
    const colorLines = [], ulLines = [];
    let p = 0;
    for (const l of lines) {
      colorLines.push(srcFg.slice(p, p + l.length));
      ulLines.push(srcUl.slice(p, p + l.length));
      p += l.length + 1;
    }
    return { lines, colorLines, ulLines };
  }
  function joinLinesWithColors(lines, colorLines, ulLines) {
    srcText = lines.join('\n');
    const fg = [], ul = [];
    for (let i = 0; i < lines.length; i++) {
      fg.push(...colorLines[i]);
      ul.push(...ulLines[i]);
      if (i < lines.length - 1) { fg.push(null); ul.push(false); }
    }
    srcFg = fg;
    srcUl = ul;
  }
  function lineStartOffset(lineIdx) {
    const lines = srcText.split('\n');
    let off = 0;
    for (let i = 0; i < lineIdx && i < lines.length; i++) off += lines[i].length + 1;
    return off;
  }
  function lineOfOffset(offset) {
    const lines = srcText.split('\n');
    let cur = 0;
    for (let i = 0; i < lines.length; i++) {
      if (offset <= cur + lines[i].length) return i;
      cur += lines[i].length + 1;
    }
    return lines.length - 1;
  }
  function ensureLineLength(lines, colorLines, ulLines, idx, len) {
    if (lines[idx].length < len) {
      const pad = len - lines[idx].length;
      lines[idx] = lines[idx] + ' '.repeat(pad);
      colorLines[idx] = colorLines[idx].concat(new Array(pad).fill(null));
      ulLines[idx] = ulLines[idx].concat(new Array(pad).fill(false));
    }
  }

  // ── Selection mapping ──
  function offsetWithin(root, node, offset) {
    let count = 0, done = false;
    (function walk(n) {
      if (done) return;
      if (n === node) {
        if (n.nodeType === 3) count += offset;
        else for (let i = 0; i < offset && i < n.childNodes.length; i++) count += n.childNodes[i].textContent.length;
        done = true;
        return;
      }
      if (n.nodeType === 3) { count += n.nodeValue.length; return; }
      for (const c of n.childNodes) walk(c);
    })(root);
    return done ? count : -1;
  }
  function offsetFromPreview(node, offset) {
    let el = node.nodeType === 1 ? node : node.parentNode;
    while (el && el !== preview && !(el.classList && el.classList.contains('pv-line'))) el = el.parentNode;
    if (!el || el === preview) return -1;
    const lineIdx = parseInt(el.dataset.line, 10);
    const textEl = el.querySelector('.pv-text');
    const inLine = offsetWithin(textEl, node, offset);
    if (inLine < 0) return -1;
    return lineStartOffset(lineIdx) + inLine;
  }
  function readSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    if (!preview.contains(r.startContainer) || !preview.contains(r.endContainer)) return null;
    const a = offsetFromPreview(r.startContainer, r.startOffset);
    const b = offsetFromPreview(r.endContainer, r.endOffset);
    if (a < 0 || b < 0) return null;
    const start = Math.min(a, b), end = Math.max(a, b);
    if (start === end) return null;
    return { start, end, text: srcText.slice(start, end) };
  }
  function findDomPos(abs) {
    const lineEls = preview.querySelectorAll('.pv-line');
    const lines = srcText.split('\n');
    let cur = 0;
    for (let i = 0; i < lines.length; i++) {
      const len = lines[i].length;
      if (abs <= cur + len) {
        const textEl = lineEls[i] && lineEls[i].querySelector('.pv-text');
        if (!textEl) return null;
        return findInTextEl(textEl, abs - cur);
      }
      cur += len + 1;
    }
    return null;
  }
  function findInTextEl(root, offset) {
    let count = 0, res = null;
    (function walk(n) {
      if (res) return;
      if (n.nodeType === 3) {
        if (count + n.nodeValue.length >= offset) {
          res = { node: n, offset: Math.max(0, offset - count) };
          return;
        }
        count += n.nodeValue.length;
        return;
      }
      for (const c of n.childNodes) walk(c);
    })(root);
    if (!res) {
      let last = null;
      (function walk(n) { if (n.nodeType === 3) last = n; for (const c of n.childNodes) walk(c); })(root);
      if (last) res = { node: last, offset: last.nodeValue.length };
    }
    return res;
  }
  function restoreSelection(start, end) {
    const s = findDomPos(start), e = findDomPos(end);
    if (!s || !e) return;
    try {
      const r = document.createRange();
      r.setStart(s.node, s.offset);
      r.setEnd(e.node, e.offset);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } catch (_) {}
  }
  function showSelectionUI() {
    if (!curSel) return;
    selBox.classList.add('show');
    const t = curSel.text;
    selVal.textContent = t.length > 90 ? t.slice(0, 90) + '…' : t;
    btnApply.disabled = false;
    btnEdit.disabled = false;
    btnClearSel.disabled = false;
    ['mvUp','mvDown','mvLeft','mvRight'].forEach((id) => { const el = $(id); if (el) el.disabled = false; });
  }
  function clearSelectionUI() {
    curSel = null;
    selBox.classList.remove('show');
    btnApply.disabled = true;
    btnEdit.disabled = true;
    btnClearSel.disabled = true;
    ['mvUp','mvDown','mvLeft','mvRight'].forEach((id) => { const el = $(id); if (el) el.disabled = true; });
    quickbar.classList.remove('show');
  }
  function onPreviewMouseUp(e) {
    setTimeout(() => {
      const s = readSelection();
      if (s && s.text.trim()) {
        curSel = s;
        // Auto-activate the first line of selection
        setActiveLine(lineOfOffset(s.start));
        showSelectionUI();
        const x = Math.min(e.clientX + 10, window.innerWidth - 300);
        const y = Math.min(e.clientY + 14, window.innerHeight - 110);
        quickbar.style.left = x + 'px';
        quickbar.style.top = y + 'px';
        quickbar.classList.add('show');
      }
    }, 5);
  }

  // ── Active line ──
  function setActiveLine(idx) {
    activeLine = idx;
    const info = $('lineToolsInfo');
    if (info) {
      info.textContent = idx >= 0 ? 'Active: line ' + (idx + 1) : 'Click a line, or select text';
      info.style.color = idx >= 0 ? 'var(--accent-2)' : 'var(--muted)';
    }
  }
  function onPreviewClick(e) {
    const lineEl = e.target.closest('.pv-line');
    if (!lineEl) return;
    const idx = parseInt(lineEl.dataset.line, 10);
    setActiveLine(idx);
    // Update active class without full re-render
    preview.querySelectorAll('.pv-line.active').forEach((el) => el.classList.remove('active'));
    lineEl.classList.add('active');
  }

  // ── Space operations (LINE-BASED — no selection needed) ──
  function getTargetLines() {
    if (curSel) {
      const s = lineOfOffset(curSel.start), e = lineOfOffset(curSel.end);
      const arr = [];
      for (let i = s; i <= e; i++) arr.push(i);
      return arr;
    }
    if (activeLine >= 0) return [activeLine];
    return null;
  }
  function modifySpaces(op, count) {
    const targets = getTargetLines();
    if (!targets || !targets.length) {
      showToast('Click a line first (or select text)', 'err');
      return;
    }
    const applyAll = $('tgApplyAll') && $('tgApplyAll').classList.contains('on');
    const { lines, colorLines, ulLines } = splitLinesWithColors();

    let targetIdx = targets;
    if (applyAll) {
      targetIdx = [];
      for (let i = 0; i < lines.length; i++) targetIdx.push(i);
    }

    let totalChanged = 0;
    for (const idx of targetIdx) {
      if (idx < 0 || idx >= lines.length) continue;
      const L = lines[idx], C = colorLines[idx], U = ulLines[idx];

      if (op === 'removeStart') {
        let i = 0;
        while (i < L.length && L[i] === ' ' && i < count) i++;
        if (i > 0) {
          totalChanged += i;
          lines[idx] = L.slice(i);
          colorLines[idx] = C.slice(i);
          ulLines[idx] = U.slice(i);
        }
      } else if (op === 'removeEnd') {
        let i = 0;
        while (i < L.length && L[L.length - 1 - i] === ' ' && i < count) i++;
        if (i > 0) {
          totalChanged += i;
          lines[idx] = L.slice(0, L.length - i);
          colorLines[idx] = C.slice(0, C.length - i);
          ulLines[idx] = U.slice(0, U.length - i);
        }
      } else if (op === 'addStart') {
        const pad = ' '.repeat(count);
        lines[idx] = pad + L;
        colorLines[idx] = new Array(count).fill(null).concat(C);
        ulLines[idx] = new Array(count).fill(false).concat(U);
        totalChanged += count;
      } else if (op === 'addEnd') {
        const pad = ' '.repeat(count);
        lines[idx] = L + pad;
        colorLines[idx] = C.concat(new Array(count).fill(null));
        ulLines[idx] = U.concat(new Array(count).fill(false));
        totalChanged += count;
      }
    }

    if (totalChanged === 0) { showToast('No change', 'err'); return; }
    joinLinesWithColors(lines, colorLines, ulLines);
    asciiInput.value = srcText;
    regions = [];
    forceRender();
    showToast(
      (op.startsWith('remove') ? 'Removed ' : 'Added ') + totalChanged +
      ' space(s) on ' + targetIdx.length + ' line(s)'
    );
  }

  // ── Selection actions ──
  function applySelectionColor(type) {
    if (!curSel) return;
    const { start, end } = curSel;
    regions = regions.filter((r) => r.end <= start || r.start >= end);
    if (type === 'solid') regions.push({ start, end, type: 'solid', color: cSolid.value });
    else regions.push({ start, end, type: 'gradient', startColor: cSelA.value, endColor: cSelB.value });
    forceRender();
    restoreSelection(start, end);
    showToast(type === 'solid' ? 'Solid color applied' : 'Gradient applied');
  }
  function clearSelectionColor() {
    if (!curSel) return;
    const { start, end } = curSel;
    regions = regions.filter((r) => r.end <= start || r.start >= end);
    forceRender();
    restoreSelection(start, end);
    showToast('Selection color cleared');
  }
  function moveSelectionVert(dir) {
    if (!curSel) return;
    const startLine = lineOfOffset(curSel.start);
    const endLine = lineOfOffset(curSel.end);
    if (startLine !== endLine) { moveBlockVert(startLine, endLine, dir); return; }
    const lines = srcText.split('\n');
    const target = startLine + dir;
    if (target < 0) { showToast('Already at top', 'err'); return; }
    if (target >= lines.length) { showToast('Already at bottom', 'err'); return; }
    const lineStart = lineStartOffset(startLine);
    const c1 = curSel.start - lineStart, c2 = curSel.end - lineStart;
    const { lines: L, colorLines: C, ulLines: U } = splitLinesWithColors();
    ensureLineLength(L, C, U, startLine, c2);
    ensureLineLength(L, C, U, target, c2);
    const srcChunk = L[startLine].slice(c1, c2), dstChunk = L[target].slice(c1, c2);
    const srcColors = C[startLine].slice(c1, c2), dstColors = C[target].slice(c1, c2);
    const srcUls = U[startLine].slice(c1, c2), dstUls = U[target].slice(c1, c2);
    L[startLine] = L[startLine].slice(0, c1) + dstChunk + L[startLine].slice(c2);
    L[target]    = L[target].slice(0, c1) + srcChunk + L[target].slice(c2);
    C[startLine] = C[startLine].slice(0, c1).concat(dstColors, C[startLine].slice(c2));
    C[target]    = C[target].slice(0, c1).concat(srcColors, C[target].slice(c2));
    U[startLine] = U[startLine].slice(0, c1).concat(dstUls, U[startLine].slice(c2));
    U[target]    = U[target].slice(0, c1).concat(srcUls, U[target].slice(c2));
    joinLinesWithColors(L, C, U);
    asciiInput.value = srcText;
    regions = [];
    forceRender();
    const newStart = lineStartOffset(target) + c1;
    curSel = { start: newStart, end: newStart + srcChunk.length, text: srcChunk };
    showSelectionUI();
    restoreSelection(curSel.start, curSel.end);
  }
  function moveBlockVert(startLine, endLine, dir) {
    const { lines: L, colorLines: C, ulLines: U } = splitLinesWithColors();
    const blockLen = endLine - startLine + 1;
    if (dir < 0 && startLine === 0) { showToast('Already at top', 'err'); return; }
    if (dir > 0 && endLine === L.length - 1) { showToast('Already at bottom', 'err'); return; }
    const relStart = curSel.start - lineStartOffset(startLine);
    const relEnd = curSel.end - lineStartOffset(startLine);
    const bL = L.splice(startLine, blockLen), bC = C.splice(startLine, blockLen), bU = U.splice(startLine, blockLen);
    const insertAt = dir < 0 ? startLine - 1 : startLine + 1;
    L.splice(insertAt, 0, ...bL); C.splice(insertAt, 0, ...bC); U.splice(insertAt, 0, ...bU);
    joinLinesWithColors(L, C, U);
    asciiInput.value = srcText;
    regions = [];
    forceRender();
    const newLineStart = lineStartOffset(insertAt);
    curSel = { start: newLineStart + relStart, end: newLineStart + relEnd, text: curSel.text };
    showSelectionUI();
    restoreSelection(curSel.start, curSel.end);
  }
  function shiftSelectionH(dir) {
    if (!curSel) return;
    const { start, end } = curSel;
    if (dir < 0) {
      if (start === 0 || srcText[start - 1] === '\n') { showToast('Already at line start', 'err'); return; }
      srcText = srcText.slice(0, start - 1) + srcText.slice(start);
      srcFg = srcFg.slice(0, start - 1).concat(srcFg.slice(start));
      srcUl = srcUl.slice(0, start - 1).concat(srcUl.slice(start));
      remapRegionsAfterEdit(start - 1, -1);
      curSel = { start: start - 1, end: end - 1, text: curSel.text };
    } else {
      srcText = srcText.slice(0, start) + ' ' + srcText.slice(start);
      srcFg = srcFg.slice(0, start).concat([null], srcFg.slice(start));
      srcUl = srcUl.slice(0, start).concat([false], srcUl.slice(start));
      remapRegionsAfterEdit(start, +1);
      curSel = { start: start + 1, end: end + 1, text: curSel.text };
    }
    asciiInput.value = srcText;
    forceRender();
    restoreSelection(curSel.start, curSel.end);
  }
  function remapRegionsAfterEdit(editPos, delta) {
    regions = regions.map((r) => {
      let rs = r.start, re = r.end;
      if (delta > 0) {
        if (rs >= editPos) { rs += 1; re += 1; }
        else if (re > editPos) { re += 1; }
      } else {
        if (rs > editPos) { rs -= 1; re -= 1; }
        else if (re > editPos) { re -= 1; }
      }
      if (re <= rs) return null;
      return { ...r, start: rs, end: re };
    }).filter(Boolean);
  }
  function editSelection() {
    if (!curSel) return;
    editArea.value = curSel.text;
    editModal.classList.add('show');
    setTimeout(() => editArea.focus(), 30);
  }
function applyEdit() {
  if (!curSel) { editModal.classList.remove('show'); return; }

  const preserve = document.getElementById('editPreserve')
    ? document.getElementById('editPreserve').checked
    : true;

  const { start, end } = curSel;
  const newText = editArea.value;
  const oldText = srcText;
  const newSrc  = oldText.slice(0, start) + newText + oldText.slice(end);
  const newFg   = new Array(newSrc.length).fill(null);
  const newUl   = new Array(newSrc.length).fill(false);

  // 1) انسخ الألوان قبل منطقة التعديل
  for (let i = 0; i < start; i++) {
    newFg[i] = srcFg[i] || null;
    newUl[i] = srcUl[i] || false;
  }

  // 2) ★ الأهم: استرجع الألوان لنفس المواضع في النص الجديد
  const oldLen = end - start;
  const newLen = newText.length;

  if (preserve && oldLen > 0) {
    // كل حرف جديد يرث لون الحرف القديم في نفس الموضع
    // إذا كان النص الجديد أطول → يرث آخر لون
    for (let k = 0; k < newLen; k++) {
      const oldIdx = start + Math.min(k, oldLen - 1);
      newFg[start + k] = srcFg[oldIdx] ? srcFg[oldIdx].slice() : null;
      newUl[start + k] = srcUl[oldIdx] || false;
    }
  }
  // else: preserve=false → يبقى null (سيلوّن بالتدرّج)

  // 3) انسخ الألوان بعد منطقة التعديل (مع الإزاحة)
  const delta = newLen - oldLen;
  for (let i = end; i < oldText.length; i++) {
    const ni = i + delta;
    if (ni >= 0 && ni < newSrc.length) {
      newFg[ni] = srcFg[i] ? srcFg[i].slice() : null;
      newUl[ni] = srcUl[i] || false;
    }
  }

  srcText = newSrc;
  srcFg   = newFg;
  srcUl   = newUl;

  // 4) عدّل المناطق (regions) — انظر التفاصيل أدناه
  const newRegions = [];
  for (const r of regions) {
    if (r.end <= start) {
      // منطقة كاملة قبل التعديل → كما هي
      newRegions.push(r);
    } else if (r.start >= end) {
      // منطقة كاملة بعد التعديل → إزاحة
      newRegions.push({ ...r, start: r.start + delta, end: r.end + delta });
    } else if (r.start <= start && r.end >= end) {
      // المنطقة تحتوي على التعديل بالكامل → تمدد أو تتقلص
      newRegions.push({ ...r, end: r.end + delta });
    }
    // أي حالة أخرى: تداخل جزئي → نتجاهلها (المستخدم يستطيع إعادة التطبيق)
  }
  regions = newRegions;

  asciiInput.value = srcText;
  curSel = { start, end: start + newLen, text: newText };
  editModal.classList.remove('show');
  forceRender();
  restoreSelection(curSel.start, curSel.end);
  showToast(preserve
    ? 'Text updated · colors preserved'
    : 'Text updated · colors wiped');
}

  // ── Find & Replace ──
  function findAll(needle) {
    if (!needle) return [];
    const hay = findCaseSensitive ? srcText : srcText.toLowerCase();
    const nee = findCaseSensitive ? needle : needle.toLowerCase();
    const hits = [];
    let pos = 0;
    while (true) {
      const i = hay.indexOf(nee, pos);
      if (i === -1) break;
      hits.push(i);
      pos = i + nee.length;
    }
    return hits;
  }
  function pushColorRegion(rgs, range, mode, colorA, colorB) {
    if (range.end <= range.start) return;
    if (mode === 'solid') rgs.push({ ...range, type: 'solid', color: colorA });
    else if (mode === 'gradient') rgs.push({ ...range, type: 'gradient', startColor: colorA, endColor: colorB });
    else if (mode === 'rainbow') rgs.push({ ...range, type: 'rainbow' });
    else if (mode === 'wave') rgs.push({ ...range, type: 'wave', startColor: colorA, endColor: colorB });
  }
  function colorMatches() {
    const findEl = $('findInput');
    if (!findEl) return;
    const needle = findEl.value;
    if (!needle) { showToast('Enter text to find', 'err'); return; }
    const hits = findAll(needle);
    if (!hits.length) { showToast('No matches found', 'err'); return; }
    const ranges = hits.map((h) => ({ start: h, end: h + needle.length }));
    regions = regions.filter((r) => !ranges.some((x) => !(r.end <= x.start || r.start >= x.end)));
    for (const rg of ranges) pushColorRegion(regions, rg, findColorMode, cSolid.value, cSelB.value);
    forceRender();
    showToast(hits.length + ' match(es) colored');
  }
  function replaceAll(applyColor) {
    const findEl = $('findInput'), replaceEl = $('replaceInput');
    if (!findEl || !replaceEl) return;
    const needle = findEl.value, replacer = replaceEl.value;
    if (!needle) { showToast('Enter text to find', 'err'); return; }
    const hits = findAll(needle);
    if (!hits.length) { showToast('No matches found', 'err'); return; }
    const outText = [], outFg = [], outUl = [];
    const newRegions = [];
    let lastCopy = 0;
    for (const h of hits) {
      for (let k = lastCopy; k < h; k++) {
        outText.push(srcText[k]); outFg.push(srcFg[k] || null); outUl.push(srcUl[k] || false);
      }
      const newStart = outText.length;
      for (let k = 0; k < replacer.length; k++) { outText.push(replacer[k]); outFg.push(null); outUl.push(false); }
      if (applyColor) pushColorRegion(newRegions, { start: newStart, end: outText.length }, findColorMode, cSolid.value, cSelB.value);
      lastCopy = h + needle.length;
    }
    for (let k = lastCopy; k < srcText.length; k++) {
      outText.push(srcText[k]); outFg.push(srcFg[k] || null); outUl.push(srcUl[k] || false);
    }
    srcText = outText.join('');
    srcFg = outFg; srcUl = outUl;
    regions = newRegions;
    asciiInput.value = srcText;
    clearSelectionUI();
    forceRender();
    showToast(hits.length + ' replacement(s) made');
  }

  // ── UI injection ──
  function injectPanels() {
    const colRight = document.querySelector('.col-right');
    if (!colRight) return;
    const tips = colRight.lastElementChild;

    // Move panel
    const movePanel = document.createElement('section');
    movePanel.className = 'panel';
    movePanel.innerHTML =
      '<header class="panel-head"><h2>Move Selection</h2></header>' +
      '<div class="panel-body">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">' +
          '<div></div><button class="btn soft sm" id="mvUp" disabled>↑</button><div></div>' +
          '<button class="btn soft sm" id="mvLeft" disabled>←</button>' +
          '<button class="btn soft sm" id="mvDown" disabled>↓</button>' +
          '<button class="btn soft sm" id="mvRight" disabled>→</button>' +
        '</div>' +
        '<p style="margin-top:10px;font-size:.72rem;color:var(--muted);line-height:1.5">' +
          '↑↓ swap selection with line above/below at same column.' +
        '</p>' +
      '</div>';
    colRight.insertBefore(movePanel, tips);

    // ★ NEW Spaces panel — line-based, no selection required
    const spacePanel = document.createElement('section');
    spacePanel.className = 'panel';
    spacePanel.innerHTML =
      '<header class="panel-head"><h2>Spaces</h2></header>' +
      '<div class="panel-body">' +
        '<div id="lineToolsInfo" style="font-size:.74rem;color:var(--muted);padding:8px 10px;' +
             'background:var(--elev);border:1px solid var(--border);border-radius:6px;margin-bottom:12px;' +
             'font-family:var(--font-mono)">Click a line, or select text</div>' +

        '<div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:6px">Remove from start</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-bottom:12px">' +
          '<button class="btn soft sm" data-sp-op="removeStart" data-n="1">−1</button>' +
          '<button class="btn soft sm" data-sp-op="removeStart" data-n="2">−2</button>' +
          '<button class="btn soft sm" data-sp-op="removeStart" data-n="5">−5</button>' +
        '</div>' +

        '<div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:6px">Remove from end</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-bottom:12px">' +
          '<button class="btn soft sm" data-sp-op="removeEnd" data-n="1">−1</button>' +
          '<button class="btn soft sm" data-sp-op="removeEnd" data-n="2">−2</button>' +
          '<button class="btn soft sm" data-sp-op="removeEnd" data-n="5">−5</button>' +
        '</div>' +

        '<div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:6px">Add to start</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-bottom:12px">' +
          '<button class="btn soft sm" data-sp-op="addStart" data-n="1">+1</button>' +
          '<button class="btn soft sm" data-sp-op="addStart" data-n="2">+2</button>' +
          '<button class="btn soft sm" data-sp-op="addStart" data-n="5">+5</button>' +
        '</div>' +

        '<div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:6px">Add to end</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-bottom:12px">' +
          '<button class="btn soft sm" data-sp-op="addEnd" data-n="1">+1</button>' +
          '<button class="btn soft sm" data-sp-op="addEnd" data-n="2">+2</button>' +
          '<button class="btn soft sm" data-sp-op="addEnd" data-n="5">+5</button>' +
        '</div>' +

        '<div class="toggle-row" style="padding:6px 0;font-size:.78rem">' +
          '<span>Apply to all lines</span>' +
          '<div class="toggle" id="tgApplyAll"></div>' +
        '</div>' +
        '<div class="toggle-row" style="padding:6px 0;font-size:.78rem">' +
          '<span>Show space markers</span>' +
          '<div class="toggle" id="tgSpaces"></div>' +
        '</div>' +
      '</div>';
    colRight.insertBefore(spacePanel, tips);

    // Find & Replace
    const findPanel = document.createElement('section');
    findPanel.className = 'panel';
    findPanel.innerHTML =
      '<header class="panel-head"><h2>Find &amp; Replace</h2></header>' +
      '<div class="panel-body">' +
        '<div class="field">' +
          '<label>Find</label>' +
          '<input type="text" id="findInput" class="hex" style="text-align:left" placeholder="[L4]">' +
        '</div>' +
        '<div class="field">' +
          '<label>Replace with</label>' +
          '<input type="text" id="replaceInput" class="hex" style="text-align:left" placeholder="(leave empty to just color)">' +
        '</div>' +
        '<div class="field">' +
          '<label>Color Mode</label>' +
          '<div class="chips" id="findColorModeGroup">' +
            '<button class="chip on" data-v="solid">Solid</button>' +
            '<button class="chip"    data-v="gradient">Gradient</button>' +
            '<button class="chip"    data-v="rainbow">Rainbow</button>' +
            '<button class="chip"    data-v="wave">Wave</button>' +
          '</div>' +
        '</div>' +
        '<div class="toggle-row" style="padding:6px 0;font-size:.78rem">' +
          '<span>Case sensitive</span>' +
          '<div class="toggle" id="tgCase"></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px">' +
          '<button class="btn soft sm"    id="findColor">Color All</button>' +
          '<button class="btn primary sm" id="findReplace">Replace All</button>' +
        '</div>' +
        '<button class="btn soft sm" id="findReplaceColor" style="width:100%;margin-top:6px">Replace + Color</button>' +
      '</div>';
    colRight.insertBefore(findPanel, tips);
  }

  // ── Toast ──
  let toastTimer;
  function showToast(msg, type) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (type === 'err' ? 'err' : 'ok');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  function bindChips(groupId, cb) {
    const g = $(groupId);
    if (!g) return;
    g.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        g.querySelectorAll('.chip').forEach((b) => b.classList.remove('on'));
        btn.classList.add('on');
        cb(btn.dataset.v);
      });
    });
  }

  // ═══════════════ INIT ═══════════════
  injectPanels();


  bindChips('dirGroup', (v) => { direction = v; scheduleRender(); });
  bindChips('modeGroup', (v) => { colorMode = v; scheduleRender(); });
  bindChips('selModeGroup', (v) => { selMode = v; });
  bindChips('findColorModeGroup', (v) => { findColorMode = v; });
  bindChips('colorCountGroup', (v) => {
    colorCount = parseInt(v, 10) || 2;
    document.querySelectorAll('#colorSlots .color-slot').forEach((el) => {
      const idx = parseInt(el.dataset.idx, 10);
      el.style.display = idx < colorCount ? '' : 'none';
    });
    scheduleRender();
  });

  colorInputs.forEach(({ c, h }) => {
    c.addEventListener('input', () => { h.value = c.value.toUpperCase(); scheduleRender(); });
    h.addEventListener('input', () => {
      if (/^#[0-9a-f]{6}$/i.test(h.value)) { c.value = h.value; scheduleRender(); }
    });
  });
  cSolid.addEventListener('input', () => { hSolid.value = cSolid.value.toUpperCase(); });
  hSolid.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(hSolid.value)) cSolid.value = hSolid.value; });

  tgAuto.addEventListener('click', () => {
    autoApply = !autoApply;
    tgAuto.classList.toggle('on', autoApply);
    if (autoApply) forceRender();
  });
  tgPreserve.addEventListener('click', () => {
    preserveSrc = !preserveSrc;
    tgPreserve.classList.toggle('on', preserveSrc);
    updatePreserveHint();
    scheduleRender();
  });
  $('tgCase').addEventListener('click', () => {
    findCaseSensitive = !findCaseSensitive;
    $('tgCase').classList.toggle('on', findCaseSensitive);
  });
  $('tgApplyAll').addEventListener('click', () => {
    $('tgApplyAll').classList.toggle('on');
  });
  $('tgSpaces').addEventListener('click', () => {
    showSpaces = !showSpaces;
    $('tgSpaces').classList.toggle('on', showSpaces);
    forceRender();
  });

  // Space op buttons
  document.querySelectorAll('[data-sp-op]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modifySpaces(btn.dataset.spOp, parseInt(btn.dataset.n, 10));
    });
  });

  asciiInput.addEventListener('input', () => {
    const val = asciiInput.value;
    if (val === srcText) return;
    if (hasAnsi(val)) {
      const parsed = parseAnsi(val);
      srcText = parsed.text; srcFg = parsed.fg; srcUl = parsed.ul;
      asciiInput.value = srcText;
      if (!preserveSrc) { preserveSrc = true; tgPreserve.classList.add('on'); updatePreserveHint(); }
    } else {
      const oldText = srcText, oldFg = srcFg, oldUl = srcUl;
      const n = val.length;
      const newFg = new Array(n).fill(null), newUl = new Array(n).fill(false);
      let p = 0;
      const minLen = Math.min(oldText.length, n);
      while (p < minLen && oldText[p] === val[p]) p++;
      let s = 0;
      while (s < minLen - p && oldText[oldText.length - 1 - s] === val[n - 1 - s]) s++;
      for (let i = 0; i < p; i++) { newFg[i] = oldFg[i] || null; newUl[i] = oldUl[i] || false; }
      for (let i = 0; i < s; i++) {
        const oi = oldText.length - 1 - i, ni = n - 1 - i;
        newFg[ni] = oldFg[oi] || null; newUl[ni] = oldUl[oi] || false;
      }
      srcText = val; srcFg = newFg; srcUl = newUl;
    }
    regions = []; activeLine = -1;
    clearSelectionUI();
    scheduleRender();
  });

  preview.addEventListener('mouseup', onPreviewMouseUp);
  preview.addEventListener('click', onPreviewClick);

  document.addEventListener('mousedown', (e) => {
    if (!quickbar.contains(e.target) && !preview.contains(e.target)) quickbar.classList.remove('show');
  });
  document.addEventListener('scroll', () => quickbar.classList.remove('show'), true);

  $('qSolid').addEventListener('click', () => { cSolid.value = qColor.value; hSolid.value = qColor.value.toUpperCase(); applySelectionColor('solid'); });
  $('qGrad').addEventListener('click', () => { cSelA.value = qColor.value; applySelectionColor('gradient'); });
  $('qEdit').addEventListener('click', () => { quickbar.classList.remove('show'); editSelection(); });
  $('qClose').addEventListener('click', () => quickbar.classList.remove('show'));

  btnApply.addEventListener('click', () => applySelectionColor(selMode));
  btnEdit.addEventListener('click', editSelection);
  btnClearSel.addEventListener('click', clearSelectionColor);

  $('mvUp').addEventListener('click', () => moveSelectionVert(-1));
  $('mvDown').addEventListener('click', () => moveSelectionVert(+1));
  $('mvLeft').addEventListener('click', () => shiftSelectionH(-1));
  $('mvRight').addEventListener('click', () => shiftSelectionH(+1));

  $('findColor').addEventListener('click', colorMatches);
  $('findReplace').addEventListener('click', () => replaceAll(false));
  $('findReplaceColor').addEventListener('click', () => replaceAll(true));

  $('editClose').addEventListener('click', () => editModal.classList.remove('show'));
  $('editCancel').addEventListener('click', () => editModal.classList.remove('show'));
  $('editApply').addEventListener('click', applyEdit);
  editModal.addEventListener('mousedown', (e) => { if (e.target === editModal) editModal.classList.remove('show'); });

  document.querySelectorAll('#presets .preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      colorInputs[0].c.value = btn.dataset.s;
      colorInputs[0].h.value = btn.dataset.s.toUpperCase();
      colorInputs[1].c.value = btn.dataset.e;
      colorInputs[1].h.value = btn.dataset.e.toUpperCase();
      scheduleRender(); showToast('Preset applied');
    });
  });

  $('btnClear').addEventListener('click', () => {
    srcText = ''; srcFg = []; srcUl = []; regions = []; activeLine = -1;
    asciiInput.value = '';
    clearSelectionUI(); render(); showToast('Cleared');
  });

  $('btnSample').addEventListener('click', () => {
    const sample = [
      '    █████╗ ███████╗ ██████╗██╗██╗',
      '   ██╔══██╗██╔════╝██╔════╝██║██║',
      '   ███████║███████╗██║     ██║██║',
      '   ██╔══██║╚════██║██║     ██║██║',
      '   ██║  ██║███████║╚██████╗██║██║',
      '   ╚═╝  ╚═╝╚══════╝ ╚═════╝╚═╝╚═╝',
      '', '         GRADIENT STUDIO', '   ─────────────────────────', '    Beautiful terminal colors'
    ].join('\n');
    setSourceFromRaw(sample, { clearRegions: true });
    showToast('Sample loaded');
  });

  btnCopy.addEventListener('click', async () => {
    if (!lastAnsi) return;
    try { await navigator.clipboard.writeText(lastAnsi); showToast('ANSI copied to clipboard'); }
    catch (_) { showToast('Copy failed', 'err'); }
  });
  btnDownload.addEventListener('click', () => {
    if (!lastAnsi) return;
    const blob = new Blob([lastAnsi], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'ascii_gradient.txt';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded ascii_gradient.txt');
  });

  const drop = $('drop'), fileInput = $('file');
  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) readFile(e.target.files[0]); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
  });
  function readFile(f) {
    const r = new FileReader();
    r.onload = (ev) => {
      setSourceFromRaw(ev.target.result, { autoPreserve: true, clearRegions: true });
      showToast('Loaded: ' + f.name);
    };
    r.readAsText(f);
  }

  // ── Line drag reorder ──
  preview.addEventListener('mousedown', (e) => {
    const grip = e.target.closest('.pv-grip');
    if (!grip) return;
    e.preventDefault();
    dragFrom = parseInt(grip.closest('.pv-line').dataset.line, 10);
    document.body.classList.add('dragging');
  });
  document.addEventListener('mousemove', (e) => {
    if (dragFrom === null) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const lineEl = el && el.closest ? el.closest('.pv-line') : null;
    document.querySelectorAll('.pv-line.drop-above,.pv-line.drop-below').forEach((x) => {
      x.classList.remove('drop-above', 'drop-below');
    });
    dragTarget = null;
    if (lineEl) {
      const idx = parseInt(lineEl.dataset.line, 10);
      const rect = lineEl.getBoundingClientRect();
      const side = (e.clientY - rect.top) < rect.height / 2 ? 'above' : 'below';
      lineEl.classList.add(side === 'above' ? 'drop-above' : 'drop-below');
      dragTarget = { index: idx, side };
    }
  });
  document.addEventListener('mouseup', () => {
    if (dragFrom === null) return;
    document.body.classList.remove('dragging');
    document.querySelectorAll('.pv-line.drop-above,.pv-line.drop-below').forEach((x) => {
      x.classList.remove('drop-above', 'drop-below');
    });
    if (dragTarget) {
      const insertBefore = dragTarget.side === 'above' ? dragTarget.index : dragTarget.index + 1;
      moveLineTo(dragFrom, insertBefore);
    }
    dragFrom = null; dragTarget = null;
  });
  function moveLineTo(from, insertBefore) {
    if (from === insertBefore || from + 1 === insertBefore) return;
    const { lines, colorLines, ulLines } = splitLinesWithColors();
    const [l] = lines.splice(from, 1);
    const [c] = colorLines.splice(from, 1);
    const [u] = ulLines.splice(from, 1);
    let idx = insertBefore;
    if (from < insertBefore) idx--;
    lines.splice(idx, 0, l); colorLines.splice(idx, 0, c); ulLines.splice(idx, 0, u);
    joinLinesWithColors(lines, colorLines, ulLines);
    asciiInput.value = srcText;
    regions = []; activeLine = -1;
    clearSelectionUI();
    forceRender();
  }

  // ── Keyboard ──
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      quickbar.classList.remove('show');
      editModal.classList.remove('show');
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (editModal.classList.contains('show')) applyEdit();
      else forceRender();
    }
    if (e.altKey && curSel) {
      if (e.key === 'ArrowUp')    { e.preventDefault(); moveSelectionVert(-1); }
      if (e.key === 'ArrowDown')  { e.preventDefault(); moveSelectionVert(+1); }
      if (e.key === 'ArrowLeft')  { e.preventDefault(); shiftSelectionH(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); shiftSelectionH(+1); }
    }
  });

// ═══ حقن خيار Preserve colors في نافذة الـedit ═══
(function injectEditPreserveToggle() {
  const foot = document.querySelector('.modal-foot');
  if (!foot || document.getElementById('editPreserve')) return;
  const lbl = document.createElement('label');
  lbl.style.cssText =
    'display:flex;align-items:center;gap:6px;margin-right:auto;' +
    'font-size:.78rem;color:var(--muted);cursor:pointer;user-select:none;font-family:var(--font-sans)';
  lbl.innerHTML =
    '<input type="checkbox" id="editPreserve" checked ' +
    'style="accent-color:var(--accent);cursor:pointer"> Preserve colors';
  foot.insertBefore(lbl, foot.firstChild);
})();

  render();
})();