(function () {
  'use strict';

  /* ═══════════ STYLES ═══════════ */
  const style = document.createElement('style');
  style.textContent = `
    .ia-panel .ia-canvas-box {
      width: 100%;
      background: #0a0d13;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 140px;
      overflow: hidden;
    }
    .ia-panel .ia-canvas {
      display: block;
      max-width: 100%;
      max-height: 340px;
      height: auto;
      image-rendering: pixelated;
      image-rendering: crisp-edges;
      border-radius: 4px;
    }
    .ia-panel .ia-row {
      display: flex; align-items: center; gap: 9px; margin-top: 10px;
    }
    .ia-panel .ia-row label {
      font-size: .7rem; color: var(--muted);
      white-space: nowrap; font-weight: 500;
    }
    .ia-panel .ia-row input[type=range] {
      flex: 1; accent-color: var(--accent);
    }
    .ia-panel .ia-val {
      font-family: var(--font-mono); font-size: .72rem;
      min-width: 34px; text-align: right; color: var(--text);
    }
    .ia-panel .ia-modes {
      display: grid; grid-template-columns: 1fr 1fr 1fr;
      gap: 5px; margin-top: 10px;
    }
    .ia-panel .ia-mode {
      padding: 7px 4px; font-size: .7rem;
      background: var(--elev); border: 1px solid var(--border);
      border-radius: 6px; color: var(--muted);
      cursor: pointer; font-family: inherit; text-align: center;
      transition: all .14s;
    }
    .ia-panel .ia-mode:hover { border-color: var(--border-2); color: var(--text); }
    .ia-panel .ia-mode.on {
      background: var(--accent-dim); border-color: var(--accent);
      color: var(--accent-2);
    }
    .ia-panel .ia-opts {
      display: flex; gap: 14px; margin-top: 9px;
      font-size: .72rem; color: var(--muted);
    }
    .ia-panel .ia-opts label {
      display: flex; align-items: center; gap: 5px;
      cursor: pointer; user-select: none;
    }
    .ia-panel .ia-opts input[type=checkbox] { accent-color: var(--accent); }
    .ia-panel .ia-info {
      font-family: var(--font-mono); font-size: .68rem;
      color: var(--muted); margin-top: 9px;
      padding: 6px 9px; background: var(--elev);
      border-radius: 6px; border: 1px solid var(--border);
    }
    .ia-panel .ia-btns {
      display: grid; grid-template-columns: 1fr 1fr;
      gap: 6px; margin-top: 10px;
    }
    .ia-panel .ia-btns .full { grid-column: 1 / -1; }
    .ia-panel .ia-wrap { display: none; margin-top: 10px; }
    .ia-panel .ia-wrap.show { display: block; }
  `;
  document.head.appendChild(style);

  /* ═══════════ PANEL ═══════════ */
  const panel = document.createElement('section');
  panel.className = 'panel ia-panel';
  panel.innerHTML = `
    <header class="panel-head">
      <h2>Image → ANSI</h2>
      <span class="badge live">NEW</span>
    </header>
    <div class="panel-body">
      <div class="drop" id="iaDrop">
        <div class="drop-icon">🖼️</div>
        <p>Drop an <b>image</b><br>or click to browse</p>
        <input type="file" id="iaFile" accept="image/*" hidden>
      </div>

      <div class="ia-wrap" id="iaWrap">
        <div class="ia-canvas-box">
          <canvas class="ia-canvas" id="iaCanvas"></canvas>
        </div>

        <div class="ia-row">
          <label>Width</label>
          <input type="range" id="iaWidth" min="30" max="200" value="80">
          <span class="ia-val" id="iaWidthVal">80</span>
        </div>

        <div class="ia-modes" id="iaModes">
          <button class="ia-mode on" data-v="half"  title="Two pixels per cell — upper half block ▀">▀ Half</button>
          <button class="ia-mode"    data-v="block" title="One pixel per cell — full block █ with foreground color">█ Block</button>
          <button class="ia-mode"    data-v="ramp"  title="Brightness ramp with foreground color">@ Ramp</button>
        </div>

        <div class="ia-opts">
          <label><input type="checkbox" id="iaInvert"> Invert (ramp mode)</label>
        </div>

        <div class="ia-info" id="iaInfo">—</div>

        <div class="ia-btns">
          <button class="btn soft sm"         id="iaCopy">Copy ANSI</button>
          <button class="btn soft sm"         id="iaDown">Download</button>
          <button class="btn primary sm full" id="iaSend">→ Send to Editor</button>
        </div>
      </div>
    </div>
  `;

  const colLeft = document.querySelector('.col-left');
  if (!colLeft) return;
  const panels = colLeft.querySelectorAll('.panel');
  const ref = panels[1] || null;
  if (ref) colLeft.insertBefore(panel, ref);
  else colLeft.appendChild(panel);

  /* ═══════════ ELEMENTS ═══════════ */
  const drop       = document.getElementById('iaDrop');
  const fileInput  = document.getElementById('iaFile');
  const wrap       = document.getElementById('iaWrap');
  const canvas     = document.getElementById('iaCanvas');
  const ctx        = canvas.getContext('2d');
  const canvasBox  = canvas.parentElement;
  const widthEl    = document.getElementById('iaWidth');
  const widthVal   = document.getElementById('iaWidthVal');
  const modesEl    = document.getElementById('iaModes');
  const invertEl   = document.getElementById('iaInvert');
  const infoEl     = document.getElementById('iaInfo');
  const toastEl    = document.getElementById('toast');
  const asciiInput = document.getElementById('asciiInput');

  /* ═══════════ STATE ═══════════ */
  let img = null, imgW = 0, imgH = 0;
  let mode = 'half';
  let targetW = 80;
  let lastAnsi = '';
  let renderTimer = null;

  const RAMP_CHARS = ' .:-=+*#%@';

  function toast(msg, type) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (type === 'err' ? 'err' : 'ok');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  /* ═══════════ FILE ═══════════ */
  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) loadImage(e.target.files[0]); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) loadImage(f);
  });

  function loadImage(file) {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      img = im; imgW = im.naturalWidth; imgH = im.naturalHeight;
      wrap.classList.add('show');
      scheduleRender();
      toast('Loaded: ' + imgW + '×' + imgH);
    };
    im.onerror = () => { URL.revokeObjectURL(url); toast('Failed to load image', 'err'); };
    im.src = url;
  }

  /* ═══════════ CONTROLS ═══════════ */
  widthEl.addEventListener('input', () => {
    targetW = parseInt(widthEl.value, 10);
    widthVal.textContent = targetW;
    scheduleRender();
  });
  modesEl.querySelectorAll('.ia-mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      modesEl.querySelectorAll('.ia-mode').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
      mode = btn.dataset.v;
      scheduleRender();
    });
  });
  invertEl.addEventListener('change', scheduleRender);

  /* ═══════════ RENDER ═══════════ */
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, 70);
  }

  function render() {
    if (!img) return;

    const W    = Math.max(20, Math.min(200, targetW));
    const rows = Math.max(1, Math.min(200, Math.round(W * imgH / imgW / 2)));

    // Cell canvas (W × rows) — for block & ramp
    const cellCanvas = document.createElement('canvas');
    cellCanvas.width  = W;
    cellCanvas.height = rows;
    const ccx = cellCanvas.getContext('2d', { willReadFrequently: true });
    ccx.imageSmoothingEnabled = true;
    ccx.imageSmoothingQuality = 'high';
    ccx.fillStyle = '#000000';
    ccx.fillRect(0, 0, W, rows);
    ccx.drawImage(img, 0, 0, W, rows);
    const cellData = ccx.getImageData(0, 0, W, rows).data;

    // Half canvas (W × rows*2) — for half mode
    let halfCanvas = null;
    let halfData = null;
    if (mode === 'half') {
      halfCanvas = document.createElement('canvas');
      halfCanvas.width  = W;
      halfCanvas.height = rows * 2;
      const hcx = halfCanvas.getContext('2d', { willReadFrequently: true });
      hcx.imageSmoothingEnabled = true;
      hcx.imageSmoothingQuality = 'high';
      hcx.fillStyle = '#000000';
      hcx.fillRect(0, 0, W, rows * 2);
      hcx.drawImage(img, 0, 0, W, rows * 2);
      halfData = hcx.getImageData(0, 0, W, rows * 2).data;
    }

    // ANSI generation
    if (mode === 'half')       lastAnsi = genHalf(halfData, W, rows * 2);
    else if (mode === 'block') lastAnsi = genBlock(cellData, W, rows);
    else                       lastAnsi = genRamp(cellData, W, rows, invertEl.checked);

    // Preview canvas — upscale to fill panel width
    const boxW = Math.max(200, (canvasBox.clientWidth || 280) - 16);
    const SCALE = Math.max(1, Math.floor(boxW / W));
    canvas.width  = W * SCALE;
    canvas.height = rows * 2 * SCALE;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (mode === 'half') {
      ctx.drawImage(halfCanvas, 0, 0, canvas.width, canvas.height);
    } else {
      // Upscale cell grid with nearest-neighbor (shows real cell aspect)
      ctx.drawImage(cellCanvas, 0, 0, W, rows, 0, 0, canvas.width, canvas.height);
    }

    infoEl.textContent = W + ' × ' + rows + ' cells · ' +
                         (lastAnsi.length / 1024).toFixed(1) + ' KB · ' +
                         (mode === 'half' ? '2px/cell' : '1px/cell');
  }

  /* ═══════════ ANSI GENERATORS ═══════════ */

  // Half-block: two pixels per cell, one char (▀), fg + bg
  function genHalf(data, W, H) {
    const rows = H >> 1;
    const lines = new Array(rows);
    for (let y = 0; y < rows; y++) {
      const parts = [];
      let prevFg = -1, prevBg = -1;
      const topRow = (y * 2) * W;
      const botRow = (y * 2 + 1) * W;
      for (let x = 0; x < W; x++) {
        const ti = (topRow + x) << 2;
        const bi = (botRow + x) << 2;
        const tr = data[ti], tg = data[ti+1], tb = data[ti+2];
        const br = data[bi], bg = data[bi+1], bb = data[bi+2];
        const fgKey = (tr << 16) | (tg << 8) | tb;
        const bgKey = (br << 16) | (bg << 8) | bb;
        if (fgKey !== prevFg && bgKey !== prevBg) {
          parts.push('\x1b[38;2;', tr, ';', tg, ';', tb,
                     ';48;2;', br, ';', bg, ';', bb, 'm');
          prevFg = fgKey; prevBg = bgKey;
        } else if (fgKey !== prevFg) {
          parts.push('\x1b[38;2;', tr, ';', tg, ';', tb, 'm');
          prevFg = fgKey;
        } else if (bgKey !== prevBg) {
          parts.push('\x1b[48;2;', br, ';', bg, ';', bb, 'm');
          prevBg = bgKey;
        }
        parts.push('\u2580');
      }
      parts.push('\x1b[0m');
      lines[y] = parts.join('');
    }
    return lines.join('\n');
  }

  // Block: one pixel per cell, full block █ + foreground color.
  // Uses fg (not bg) for maximum terminal compatibility and editor parser support.
  function genBlock(data, W, H) {
    const lines = new Array(H);
    for (let y = 0; y < H; y++) {
      const parts = [];
      let prevKey = -1;
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const i = (rowOff + x) << 2;
        const r = data[i], g = data[i+1], b = data[i+2];
        const key = (r << 16) | (g << 8) | b;
        if (key !== prevKey) {
          parts.push('\x1b[38;2;', r, ';', g, ';', b, 'm');
          prevKey = key;
        }
        parts.push('\u2588');
      }
      parts.push('\x1b[0m');
      lines[y] = parts.join('');
    }
    return lines.join('\n');
  }

  // Ramp: brightness-mapped ASCII characters, colored by source pixel
  function genRamp(data, W, H, invert) {
    const lines = new Array(H);
    const maxIdx = RAMP_CHARS.length - 1;
    for (let y = 0; y < H; y++) {
      const parts = [];
      let prevFg = -1;
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const i = (rowOff + x) << 2;
        const r = data[i], g = data[i+1], b = data[i+2];
        let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        if (invert) lum = 1 - lum;
        const idx = Math.min(maxIdx, (lum * RAMP_CHARS.length) | 0);
        const key = (r << 16) | (g << 8) | b;
        if (key !== prevFg) {
          parts.push('\x1b[38;2;', r, ';', g, ';', b, 'm');
          prevFg = key;
        }
        parts.push(RAMP_CHARS[idx]);
      }
      parts.push('\x1b[0m');
      lines[y] = parts.join('');
    }
    return lines.join('\n');
  }

  /* ═══════════ ACTIONS ═══════════ */
  document.getElementById('iaCopy').addEventListener('click', async () => {
    if (!lastAnsi) return;
    try {
      await navigator.clipboard.writeText(lastAnsi);
      toast('ANSI copied to clipboard');
    } catch (_) {
      toast('Copy failed', 'err');
    }
  });

  document.getElementById('iaDown').addEventListener('click', () => {
    if (!lastAnsi) return;
    const blob = new Blob([lastAnsi], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'image_ascii.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('Downloaded image_ascii.txt');
  });

  document.getElementById('iaSend').addEventListener('click', () => {
    if (!lastAnsi || !asciiInput) return;
    asciiInput.value = lastAnsi;
    asciiInput.dispatchEvent(new Event('input', { bubbles: true }));
    toast('Sent to main editor');
  });

  /* ═══════════ RESIZE ═══════════ */
  let resizeT = null;
  window.addEventListener('resize', () => {
    if (!img) return;
    clearTimeout(resizeT);
    resizeT = setTimeout(scheduleRender, 150);
  });
})();