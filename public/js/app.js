/**
 * app.js - changkx-panel 前端逻辑
 * 登录/初始化 → 面板渲染 → 用户管理 / 服务管理 / 全局设置（服务端持久化）
 */
'use strict';

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];

const state = {
  user: null,
  settings: null,
  categories: [],
  services: [],
  editingServiceId: null,
  editingUserId: null,
  netMaxBytes: 512 * 1024,
  timers: { clock: null, status: null, weather: null }
};

/* ---------------- API ---------------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...opts
  });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------------- 工具 ---------------- */
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2200);
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

const ENGINES = {
  google:     u => 'https://www.google.com/search?q=' + encodeURIComponent(u),
  bing:       u => 'https://www.bing.com/search?q=' + encodeURIComponent(u),
  duckduckgo: u => 'https://duckduckgo.com/?q=' + encodeURIComponent(u),
  baidu:      u => 'https://www.baidu.com/s?wd=' + encodeURIComponent(u)
};

/* ---------------- 三套配色方案（四色） ----------------
   scheme = light / dark / custom，三选一整套替换旧的 5 套预设 + 独立明暗下拉。
   四色分工：主色 primary = 分区区域底色，副色 card / button / text
   = 卡片色 / 按钮色 / 文字与图标色。 */
const SCHEMES = {
  light: {
    name: '明亮模式',
    colors: { primary: '#e0e5ec', card: '#d1d9e6', button: '#6d5dfc', text: '#3d4451' }
  },
  dark: {
    name: '暗色模式',
    colors: { primary: '#2c3244', card: '#363d51', button: '#8b7cff', text: '#e9edf8' }
  },
  custom: {
    name: '自定义配色',
    colors: { primary: '#cdd6ee', card: '#f6f8fc', button: '#6d5dfc', text: '#3d4451' }
  }
};
const COLOR_KEYS = ['primary', 'card', 'button', 'text'];
const DEFAULT_CUSTOM_COLOR = { ...SCHEMES.custom.colors };
/** 材质基底：明亮=标准新拟物，暗色=真深色底；阴影统一由主色派生（见 applyTheme） */
const MATERIAL = {
  light: { base: '#e0e5ec' },
  dark:  { base: '#232733' }
};
/** 双阴影混合幅度：暗阴影 = 主色混黑，亮阴影 = 主色混白 */
const SHADOW_BLEND = 0.10;

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
function normColor(v, fallback) {
  const s = String(v || '').trim();
  return HEX_RE.test(s) ? s.toLowerCase() : fallback;
}
/** 用户手输颜色：兼容不带 # 与 #rgb 简写，统一成服务端接受的 #rrggbb */
function normalizeHex(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const withHash = s.startsWith('#') ? s : '#' + s;
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    return '#' + withHash.slice(1).split('').map(c => c + c).join('').toLowerCase();
  }
  return HEX_RE.test(withHash) ? withHash.toLowerCase() : '';
}
/** blob: 是浏览器临时对象链接（跨源/刷新即失效），不能当作持久化的背景图 */
function safeBgImage(v) {
  const s = String(v || '').trim();
  return /^(blob:|javascript:)/i.test(s) ? '' : s;
}

/** hex → { r, g, b } */
function hexToRgb(hex) {
  const h = normColor(hex, '#000000').slice(1);
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
function rgbToHex(r, g, b) {
  const c = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
/** W3C 相对亮度，用于按钮文字对比色与自定义方案的材质推断 */
function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const f = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function mix(aHex, bHex, t) {
  const a = hexToRgb(aHex), b = hexToRgb(bHex);
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}
/** 材质基底：明亮/暗色方案固定；自定义方案由用户在设置里手动选择（theme.customBase） */
function baseOf(scheme, theme) {
  if (scheme === 'dark') return 'dark';
  if (scheme === 'custom') return theme?.customBase === 'dark' ? 'dark' : 'light';
  return 'light';
}

/** 解析当前生效方案：四色 + 材质基底 */
function currentColors(theme) {
  const t = theme || {};
  const scheme = SCHEMES[t.scheme] ? t.scheme : 'light';
  const src = scheme === 'custom' ? (t.colors?.custom || {}) : SCHEMES[scheme].colors;
  const fallback = SCHEMES[scheme].colors;
  const colors = Object.fromEntries(COLOR_KEYS.map(k => [k, normColor(src[k], fallback[k])]));
  return { scheme, base: baseOf(scheme, t), colors };
}

/** 把四色与材质写入 <html>（内联变量优先于样式表兜底） */
function applyTheme(theme) {
  const t = theme || {};
  const root = document.documentElement;
  const { scheme, base, colors } = currentColors(t);
  const mat = MATERIAL[base];
  root.dataset.scheme = scheme;
  root.dataset.base = base;
  root.dataset.mode = base;
  const raw = Number(t.sectionStrength);
  const strength = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 100;
  const sectionBg = mix(colors.primary, mat.base, 1 - strength / 100);

  root.style.setProperty('--color-base', mat.base);
  // 三种方案共用规则：阴影取当前主色同色系，暗影混黑 / 亮影混白各 10%
  root.style.setProperty('--color-shadow', mix(colors.primary, '#000000', SHADOW_BLEND));
  root.style.setProperty('--color-highlight', mix(colors.primary, '#ffffff', SHADOW_BLEND));
  root.style.setProperty('--color-text', colors.text);
  root.style.setProperty('--color-text-soft', mix(colors.text, mat.base, 0.42));
  root.style.setProperty('--section-bg', sectionBg);
  root.style.setProperty('--section-tint', mix(sectionBg, mat.base, 0.18));
  root.style.setProperty('--card-bg', colors.card);
  root.style.setProperty('--accent', colors.button);
  root.style.setProperty('--accent-soft', mix(colors.button, mat.base, 0.62));
  root.style.setProperty('--accent-ink', colors.text);
  root.style.setProperty('--accent-2', colors.button);
  root.style.setProperty('--accent-2-ink', colors.button);
  root.style.setProperty('--ink', colors.text);
  root.style.setProperty('--ink-soft', mix(colors.text, mat.base, 0.42));
  root.style.setProperty('--on-accent', luminance(colors.button) > 0.55 ? '#1e2230' : '#ffffff');
  updateStyleFallback(colors, mat);
  return colors;
}

/** 卡片编辑器「继承」时展示的兜底值，跟随当前主题四色 */
function updateStyleFallback(colors, mat) {
  STYLE_FALLBACK.nameColor = colors.text;
  STYLE_FALLBACK.descColor = mix(colors.text, mat.base, 0.42);
  STYLE_FALLBACK.cardBg = colors.card;
  STYLE_FALLBACK.cardBorder = colors.card;
}

/* ---------------- 网页标识（标题 + 网站图标） ---------------- */
const DEFAULT_BRAND = { name: 'changkx-panel', iconType: 'preset', iconPreset: 'gamepad', iconImage: '' };

/** 预设线性图标 → 可当 favicon 的 data URI（背景跟随按钮色，前景取对比色） */
function presetIconUri(name) {
  const root = document.documentElement;
  const bg = normColor(root.style.getPropertyValue('--accent'), DEFAULT_CUSTOM_COLOR.button);
  const fg = root.style.getPropertyValue('--on-accent') || '#ffffff';
  return window.PX_ICONS.toDataUri(name || 'gamepad', { fg, bg });
}

function brandIconUrl(b) {
  if (b?.iconType === 'image' && b.iconImage) return b.iconImage;
  return presetIconUri(b?.iconPreset || 'gamepad');
}

function applyBrand(s) {
  const b = { ...DEFAULT_BRAND, ...(s?.brand || {}) };
  const name = b.name || DEFAULT_BRAND.name;
  document.title = name;
  const t1 = $('#brand-title'), t2 = $('#login-title');
  if (t1) t1.textContent = name;
  if (t2) t2.textContent = name;

  let link = $('#favicon');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.id = 'favicon';
    document.head.appendChild(link);
  }
  link.href = brandIconUrl(b);

  const paint = (el, size) => {
    if (!el) return;
    el.innerHTML = (b.iconType === 'image' && b.iconImage)
      ? `<img src="${esc(b.iconImage)}" alt="">`
      : window.PX_ICONS.render(b.iconPreset || 'gamepad', size);
  };
  paint($('#login-logo-icon'), 26);
  paint($('#topbar-logo-icon'), 22);
}

/* ---------------- 主题应用（全局设置实时生效） ---------------- */
function applySettings(s) {
  if (!s) return;
  state.settings = s;
  applyBrand(s);
  applyTheme(s.theme);

  const grid = $('#main-grid');
  grid.classList.toggle('no-sidebar', !s.sidebar.showStatus && !s.sidebar.showClock);
  grid.classList.toggle('no-clock', !s.sidebar.showClock);
  grid.classList.toggle('no-status', !s.sidebar.showStatus);
  const wr = $('#weather-row');
  if (wr) wr.classList.toggle('hidden', s.weather?.enabled === false);

  // 网格配置现在由各分区自行解析（renderServices 读取 resolveCatConfig）
  if (state.categories?.length) renderServices();

  applyBackground(s);
}

/* ---------------- 背景图 + CRT 滤镜 ---------------- */
function applyBackground(s) {
  const b = s?.background || {};
  const bg = $('#bg-layer'), crt = $('#crt-layer');
  const raw = String(b.color || '').trim();
  const color = HEX_RE.test(raw) ? raw.toLowerCase() : '';
  // 空值必须移除变量：设为空字符串会让 var() 回退失效（?? 也不跳过空串）
  if (color) document.documentElement.style.setProperty('--bg-solid', color);
  else document.documentElement.style.removeProperty('--bg-solid');
  const image = safeBgImage(b.image);
  document.body.classList.toggle('has-bg', !!image);
  document.body.classList.toggle('has-solid-bg', !!color);
  bg.style.backgroundImage = image ? `url("${image}")` : 'none';
  bg.style.setProperty('--bg-blur', (b.blur || 0) + 'px');
  crt.style.setProperty('--crt-opacity', ((b.crt || 0) / 100).toFixed(3));
}

/** File → base64 data URL（用于上传图片到服务端持久化） */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 8 * 1024 * 1024) return reject(new Error('图片超过 8MB，请压缩后再上传'));
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
}

/** 挂载通用的“URL 输入 + 本地上传 + 预览”控件 */
function bindImagePicker({ fileBtn, fileInput, urlInput, previewEl, onChange }) {
  let value = urlInput.value.trim();
  const paint = () => {
    previewEl.innerHTML = value
      ? `<img src="${esc(value)}" alt="预览" onerror="this.replaceWith('图片加载失败')">`
      : '未设置';
    onChange(value);
  };
  urlInput.addEventListener('input', () => { value = urlInput.value.trim(); paint(); });
  fileBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      value = await fileToDataUrl(f);
      urlInput.value = value.length > 120 ? '(本地已上传图片)' : value;
      paint();
    } catch (e) { toast(e.message, true); }
    fileInput.value = '';
  });
  return {
    getValue: () => value,
    setValue(v) { value = v; urlInput.value = v && v.length > 120 ? '(本地已上传图片)' : v; paint(); }
  };
}

function fmtRate(bytesPerSec) {
  if (bytesPerSec == null) return '--';
  const MB = 1024 * 1024, KB = 1024;
  if (bytesPerSec >= MB) return (bytesPerSec / MB).toFixed(2) + ' MB/s';
  return Math.round(bytesPerSec / KB) + ' KB/s';
}

/* ---------------- 启动流程 ---------------- */
async function boot() {
  $('#login-logo-icon').innerHTML = window.PX_ICONS.render('gamepad', 26);
  $('#topbar-logo-icon').innerHTML = window.PX_ICONS.render('gamepad', 22);
  $('#user-chip-icon').innerHTML = window.PX_ICONS.render('user', 16);
  $('#btn-users').innerHTML = window.PX_ICONS.render('user', 18);
  $('#btn-services-admin').innerHTML = window.PX_ICONS.render('boxes', 18);
  $('#btn-settings').innerHTML = window.PX_ICONS.render('gear', 18);
  $('#search-icon').innerHTML = window.PX_ICONS.render('search', 20);
  drawDecorBg();

  let b;
  try {
    b = await api('/api/bootstrap');
  } catch (e) {
    $('#login-error').textContent = '无法连接服务器：' + e.message;
    $('#screen-login').classList.remove('hidden');
    $('#form-login').classList.remove('hidden');
    return;
  }

  applySettings(b.settings);

  if (b.needsSetup || !b.initialized) {
    $('#screen-login').classList.remove('hidden');
    $('#form-setup').classList.remove('hidden');
    $('#setup-username').focus();
  } else if (b.user) {
    enterPanel(b.user);
  } else {
    $('#screen-login').classList.remove('hidden');
    $('#form-login').classList.remove('hidden');
    $('#login-username').focus();
  }
}

/* 装饰云朵 + 十字星背景 */
function drawDecorBg() {
  const svg = $('.decor-bg');
  let out = '';
  const rnd = (seed => () => (seed = (seed * 9301 + 49297) % 233280) / 233280)(7);
  const fill = 'var(--panel)';
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rnd() * 92) + 2, y = Math.floor(rnd() * 80) + 4, s = 1.6 + rnd() * 1.8;
    // 装饰云：3x1 + 2 块
    out += `<g fill="${fill}" stroke="var(--ink-soft)" stroke-width="0.3">` +
      `<rect x="${x}" y="${y}" width="${4 * s}" height="${2 * s}"/>` +
      `<rect x="${x + s}" y="${y - s}" width="${2 * s}" height="${s}"/>` +
      `</g>`;
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * 96) + 2, y = Math.floor(rnd() * 90) + 2;
    out += `<rect x="${x}" y="${y}" width="1.4" height="1.4" fill="var(--accent-soft)"/>`;
  }
  svg.innerHTML = out;
}

/* ---------------- 登录 / 初始化 ---------------- */
$('#form-setup').addEventListener('submit', async e => {
  e.preventDefault();
  const errEl = $('#setup-error');
  errEl.textContent = '';
  const username = $('#setup-username').value.trim();
  const p1 = $('#setup-password').value, p2 = $('#setup-password2').value;
  if (p1 !== p2) { errEl.textContent = '两次输入的密码不一致'; return; }
  try {
    const r = await api('/api/setup', { method: 'POST', body: JSON.stringify({ username, password: p1 }) });
    applySettings((await api('/api/bootstrap')).settings);
    enterPanel(r.user);
  } catch (e2) { errEl.textContent = e2.message; }
});

$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const errEl = $('#login-error');
  errEl.textContent = '';
  try {
    const r = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('#login-username').value.trim(),
        password: $('#login-password').value
      })
    });
    $('#login-password').value = '';
    const b = await api('/api/bootstrap');
    applySettings(b.settings);
    enterPanel(r.user);
  } catch (e2) { errEl.textContent = e2.message; }
});

/* ---------------- 进入面板 ---------------- */
function enterPanel(user) {
  state.user = user;
  $('#screen-login').classList.add('hidden');
  $('#screen-panel').classList.remove('hidden');
  document.body.classList.toggle('admin-mode', user.role === 'admin');
  $('#user-chip-name').textContent = user.username;
  $('#user-chip-role').textContent = user.role === 'admin' ? 'ADMIN' : 'USER';
  $$('#btn-users,#btn-services-admin,#btn-settings').forEach(el =>
    el.classList.toggle('hidden', user.role !== 'admin'));

  startClock();
  startQuoteRotation();
  loadServices();
  pollStatus();
  loadWeather();
  clearInterval(state.timers.status);
  clearInterval(state.timers.weather);
  state.timers.status = setInterval(pollStatus, 5000);
  state.timers.weather = setInterval(() => loadWeather(), 15 * 60 * 1000);
}

/* ---------------- 时钟 ---------------- */
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function startClock() {
  clearInterval(state.timers.clock);
  const tick = () => {
    const now = new Date();
    const t12 = state.settings?.sidebar?.time12h;
    let h = now.getHours();
    const ampm = h < 12 ? 'AM' : 'PM';
    if (t12) { h = h % 12 || 12; }
    const hh = String(h).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    $('#clock-time').innerHTML = t12
      ? `${hh}:${mm}<span class="sec">:${ss} ${ampm}</span>`
      : `${hh}:${mm}<span class="sec">:${ss}</span>`;
    $('#clock-week').textContent = WEEK[now.getDay()];
    $('#clock-date').textContent =
      `${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')}·${String(now.getDate()).padStart(2, '0')} ` +
      `${WEEK[now.getDay()]}`;
  };
  tick();
  state.timers.clock = setInterval(tick, 1000);
}

/* ---------------- 系统状态 ---------------- */
function buildBar(el) {
  if (!el.childElementCount) {
    el.innerHTML = Array.from({ length: 14 }, () => '<span class="seg"></span>').join('');
  }
}
function setBar(el, pct) {
  buildBar(el);
  const n = Math.round((pct / 100) * el.childElementCount);
  [...el.children].forEach((seg, i) => seg.classList.toggle('on', i < n));
}
function fmtUptime(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}D ${h}H` : `${h}H ${m}M`;
}
/** 缺口圆环：由若干径向线段拼成的环形图，底部留缺口 */
function ringSvg(pct, opt) {
  const o = opt || {};
  const N = o.segments || 36;
  const gapSeg = o.gapSeg == null ? 5 : o.gapSeg;   // 缺口占几段
  const size = 48, c = size / 2;
  const ri = size * 0.30, ro = size * 0.47;
  const usable = N - gapSeg;
  const filled = pct == null ? 0 : Math.round(Math.max(0, Math.min(100, pct)) / 100 * usable);
  const step = 360 / N;
  const start = 90 + (gapSeg / 2) * step;           // 缺口居中在正下方
  let out = '';
  for (let i = 0; i < usable; i++) {
    const a = (start + i * step) * Math.PI / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    out += `<line x1="${(c + ri * cos).toFixed(2)}" y1="${(c + ri * sin).toFixed(2)}" ` +
      `x2="${(c + ro * cos).toFixed(2)}" y2="${(c + ro * sin).toFixed(2)}" ` +
      `stroke-width="3.6" class="${i < filled ? 'on' : 'off'}"/>`;
  }
  return `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true">${out}</svg>`;
}

/** 更新一个圆环（pct 为 null 或 unsupported 时显示 --） */
function setRing(key, pct, label, unsupported) {
  const slot = $('#ring-' + key);
  if (!slot) return;
  const cell = slot.closest('.ring-cell');
  const off = !!unsupported || pct == null;
  slot.innerHTML = ringSvg(off ? null : pct);
  $('#val-' + key).textContent = off ? '--' : Math.round(pct) + '%';
  cell.classList.toggle('dim', off);
  const nameEl = cell.querySelector('.ring-name');
  if (unsupported) nameEl.textContent = (label || key) + ' · 不支持';
  else nameEl.textContent = label || key;
}

async function pollStatus() {
  try {
    const r = await api('/api/status');
    $('#clock-uptime').textContent = 'UPTIME ' + fmtUptime(r.system.uptimeSec);
    setRing('cpu', r.system.cpu, '处理器');
    setRing('gpu', r.system.gpu ? r.system.gpu.util : null, '显卡', !r.system.gpu);
    setRing('mem', r.system.memory, '内存');
    setRing('disk', r.system.disk, '硬盘');

    // 网络上下行速率
    const net = r.system.net || {};
    const note = $('#net-note');
    if (net.supported) {
      note.textContent = '网络接口 ' + (net.iface || '--');
      $('#stat-rx').textContent = fmtRate(net.rx);
      $('#stat-tx').textContent = fmtRate(net.tx);
      const peak = Math.max(net.rx || 0, net.tx || 0);
      state.netMaxBytes = Math.max(peak, state.netMaxBytes * 0.94, 256 * 1024);
      setBar($('#bar-rx'), Math.min(100, ((net.rx || 0) / state.netMaxBytes) * 100));
      setBar($('#bar-tx'), Math.min(100, ((net.tx || 0) / state.netMaxBytes) * 100));
    } else {
      $('#stat-rx').textContent = '--';
      $('#stat-tx').textContent = '--';
      note.textContent = '当前平台不支持读取网卡速率（Linux 容器可用）';
      setBar($('#bar-rx'), 0);
      setBar($('#bar-tx'), 0);
    }
    updateNetworkSpark(net);
    updateMascot(r.system);
  } catch { /* 忽略轮询错误 */ }
}

/* ---------------- 天气（时钟卡片内） ---------------- */
async function loadWeather(force) {
  const row = $('#weather-row');
  if (!row) return;
  const cfg = state.settings?.weather || {};
  if (cfg.enabled === false) { row.classList.add('hidden'); return; }
  row.classList.remove('hidden');
  try {
    const r = await api('/api/weather' + (force ? '?force=1' : ''));
    renderWeather(r);
  } catch {
    renderWeather({ ok: false, error: '天气服务不可达' });
  }
}

function renderWeather(r) {
  const iconEl = $('#weather-icon');
  const textEl = $('#weather-text');
  if (!iconEl || !textEl) return;
  if (!r || !r.ok) {
    iconEl.innerHTML = window.PX_ICONS.render('w_na', 22);
    textEl.innerHTML = `<span class="w-meta">${esc(r?.error || '天气不可用')}</span>`;
    return;
  }
  const unitSym = r.unit === 'F' ? '°F' : '°C';
  const temp = Number.isFinite(r.temperature) ? Math.round(r.temperature) + unitSym : '--';
  const meta = [r.text, r.location,
    Number.isFinite(r.humidity) ? '湿度 ' + Math.round(r.humidity) + '%' : ''
  ].filter(Boolean).join(' · ');
  const src = { 'open-meteo': 'Open-Meteo', wttr: 'wttr.in' }[r.source] || '';
  iconEl.innerHTML = window.PX_ICONS.render(r.icon || 'w_na', 22);
  textEl.innerHTML =
    `<span class="w-temp">${esc(temp)}</span>` +
    `<span class="w-meta">${esc(meta)}${src ? ' · ' + src : ''}${r.stale ? ' · 缓存' : ''}</span>`;
  textEl.title = [
    r.location,
    Number.isFinite(r.latitude) ? `${r.latitude.toFixed(3)}, ${r.longitude.toFixed(3)}` : '',
    r.placeSource === 'local' ? '内置地名库解析'
      : r.placeSource === 'coord' ? '使用指定经纬度' : '在线地理编码解析',
    src ? '数据源 ' + src : ''
  ].filter(Boolean).join(' · ');
}

/* ---------------- 状态栏趣味内容 ---------------- */
const SPARK_MAX = 24;                 // 保留 24 个采样点（约 2 分钟）
const QUOTES = [
  'ALL SYSTEMS NOMINAL',
  'BYTES NEVER SLEEP',
  'DATA IS SAFE HERE',
  'DISK PLATTER SPINNING',
  'RAID ARRAY IS HAPPY',
  'NO PACKET LEFT BEHIND',
  'COOLING FANS WHISPERING',
  'BACKUP ELVES AT WORK'
];

function updateNetworkSpark(net) {
  state.netHistory = state.netHistory || [];
  state.netHistory.push({ rx: net.supported ? net.rx || 0 : 0, tx: net.supported ? net.tx || 0 : 0 });
  if (state.netHistory.length > SPARK_MAX) state.netHistory.shift();

  const box = $('#net-spark');
  if (!box) return;
  const peak = Math.max(1, ...state.netHistory.map(p => Math.max(p.rx, p.tx)));
  // 先补齐列数，避免每次重建 DOM 导致重排闪烁
  while (box.childElementCount < SPARK_MAX) {
    const col = document.createElement('div');
    col.className = 'col';
    col.innerHTML = '<span class="tx zero"></span><span class="rx zero"></span>';
    box.appendChild(col);
  }
  [...box.children].forEach((col, i) => {
    const point = state.netHistory[i];
    const [txEl, rxEl] = col.children;
    if (!point) {
      txEl.className = 'tx zero'; rxEl.className = 'rx zero';
      txEl.style.height = ''; rxEl.style.height = '';
      return;
    }
    const t = Math.max(0, Math.min(1, point.tx / peak));
    const r = Math.max(0, Math.min(1, point.rx / peak));
    txEl.className = 'tx' + (point.tx > 0 ? '' : ' zero');
    rxEl.className = 'rx' + (point.rx > 0 ? '' : ' zero');
    // 上下各占半格高度
    txEl.style.height = Math.round(t * 46) + '%';
    rxEl.style.height = Math.round(r * 46) + '%';
  });
}

/** 根据负载显示不同的系统心情 */
function updateMascot(sys) {
  const load = Math.max(sys.cpu ?? 0, sys.memory ?? 0);
  let key = 'face_ok', text = '轻松';
  if (load >= 85) { key = 'face_hot'; text = '太热了！'; }
  else if (load >= 60) { key = 'face_busy'; text = '有点忙'; }
  const face = $('#mascot-face');
  if (!face) return;
  if (face.dataset.key !== key) {
    face.dataset.key = key;
    face.innerHTML = window.PX_ICONS.render(key, 30);
  }
  face.classList.toggle('hot', key === 'face_hot');
  $('#mascot-state').textContent = text;
}

/** 终端语录轮播 + 点击吉祥物换一句（吐个新梗） */
function startQuoteRotation() {
  let i = 0;
  const tick = () => {
    const el = $('#quote-line');
    if (el) el.textContent = '> ' + QUOTES[i % QUOTES.length];
    i++;
  };
  tick();
  setInterval(tick, 9000);
  // 点一下吉祥物就换一句话
  const mascot = $('.mascot');
  if (mascot) mascot.addEventListener('click', () => {
    i = Math.floor(Math.random() * QUOTES.length);
    tick();
  });
}

/* ---------------- 服务列表（分区渲染） ---------------- */
async function loadServices() {
  const [svcRes, catRes] = await Promise.all([
    api('/api/services'),
    api('/api/categories')
  ]);
  state.services = svcRes.services;
  state.categories = catRes.categories;
  renderServices();
}

/** 分区生效配置：分区自定义项覆盖全局设置。
 *  注意：不能用 ??——历史数据里「已清空」的颜色字段存的是 ''，?? 不会跳过空字符串，
 *  会把全局值挡住。这里统一用 isSet 判断（null / undefined / '' 都视为未设置）。 */
function resolveCatConfig(cat) {
  const L = state.settings?.layout || {};
  const S = cat?.settings || {};
  const inherit = (own, up, dflt) => {
    if (isSet(own)) return own;
    if (isSet(up)) return up;
    return dflt === undefined ? null : dflt;
  };
  return {
    columns: isSet(S.columns) ? S.columns : L.columns,
    density: isSet(S.density) ? S.density : L.density,
    cardSize: inherit(S.cardSize, L.cardSize, 'medium'),
    cardLayout: inherit(S.cardLayout, L.cardLayout, 'horizontal'),
    iconScale: isSet(S.iconScale) ? S.iconScale : null,
    iconRatio: isSet(S.iconRatio) ? S.iconRatio : (isSet(L.iconRatio) ? L.iconRatio : 25),
    // 服务卡片文字 / 配色的分区级默认值（未设置则继承全局）
    nameSize: inherit(S.nameSize, L.nameSize),
    nameColor: inherit(S.nameColor, L.nameColor),
    descSize: inherit(S.descSize, L.descSize),
    descColor: inherit(S.descColor, L.descColor),
    cardBg: inherit(S.cardBg, L.cardBg),
    cardBorder: inherit(S.cardBorder, L.cardBorder)
  };
}

/* ---------------- 卡片文字 / 配色编辑器（设置 / 分区 / 单卡共用） ---------------- */
const STYLE_KEYS = ['nameSize', 'nameColor', 'descSize', 'descColor', 'cardBg', 'cardBorder'];
const STYLE_FALLBACK = {
  nameSize: 14, nameColor: '#3d4451',
  descSize: 11, descColor: '#6b7280',
  cardBg: '#f6f8fc', cardBorder: '#f6f8fc'
};
const isColorKey = k => k === 'nameColor' || k === 'descColor' || k === 'cardBg' || k === 'cardBorder';
const isSet = v => v !== null && v !== undefined && v !== '';

/**
 * 生成一组「字号 / 颜色」编辑控件。
 * @param p        控件 id 前缀（gs=全局 / cs=分区 / sc=单卡）
 * @param v       本级已设置的值（稀疏，空=继承）
 * @param inherited 上一级链路合并后的生效值（显示「继承会得到什么」，让优先级透明）
 * @param fromLabel 继承来源说明，如「分区/全局」「全局」
 */
function styleFieldsHtml(p, v, inherited, fromLabel) {
  const src = v || {};
  const inh = inherited || {};
  const row = (key, label) => {
    const on = isSet(src[key]);
    const val = on ? src[key] : STYLE_FALLBACK[key];
    // 继承链上游的当前生效值；上游也没有时走主题兜底
    const up = isSet(inh[key]) ? inh[key] : null;
    const upTxt = up !== null
      ? (isColorKey(key) ? up : up + 'px') + `（来自${fromLabel || '上级'}）`
      : '主题默认';
    return `<div class="field">
      <label>${label}</label>
      <div class="${isColorKey(key) ? 'color-field' : 'slider-row has-clear'}">
        ${isColorKey(key)
          ? `<input type="color" id="${p}-${key}" value="${esc(val)}">
             <input type="text" id="${p}-${key}-hex" value="${on ? esc(val) : ''}" placeholder="${esc(upTxt)}" maxlength="7">
             <button type="button" class="btn-clear" id="${p}-${key}-clear" title="清除后继承：${esc(upTxt)}">继承</button>`
          : `<input type="range" id="${p}-${key}" min="8" max="40" step="1" value="${val}">
             <span style="font-size:11px;color:var(--ink-soft)">px</span>
             <span class="slider-val" id="${p}-${key}-val" title="继承：${esc(upTxt)}"></span>
             <button type="button" class="btn-clear" id="${p}-${key}-clear" title="清除后继承：${esc(upTxt)}">继承</button>`}
      </div></div>`;
  };
  return `
    <div class="settings-grid2">
      ${row('nameSize', '服务名称字号')}
      ${row('nameColor', '服务名称颜色')}
      ${row('descSize', '描述字号')}
      ${row('descColor', '描述颜色')}
      ${row('cardBg', '卡片背景色')}
      ${row('cardBorder', '卡片边框色')}
    </div>`;
}

/** 绑定上面那组控件，返回 read() 取当前值（未启用返回 null，表示继承上一级） */
function bindStyleFields(p, mask, initial, inherited, onChange) {
  const src = initial || {};
  const inh = inherited || {};
  const getters = {};
  for (const key of STYLE_KEYS) {
    const color = isColorKey(key);
    let on = isSet(src[key]);
    let v = on ? (color ? String(src[key]) : Number(src[key])) : STYLE_FALLBACK[key];
    const mainEl = $(`#${p}-${key}`, mask);
    const hexEl = color ? $(`#${p}-${key}-hex`, mask) : null;
    const valEl = color ? null : $(`#${p}-${key}-val`, mask);
    const clearEl = $(`#${p}-${key}-clear`, mask);
    if (!mainEl) continue;

    // 继承时显示：上游生效值（有则带来源），否则主题默认值
    const inheritText = () => isSet(inh[key])
      ? (color ? inh[key] : inh[key] + 'px')
      : (color ? STYLE_FALLBACK[key] : STYLE_FALLBACK[key] + 'px');

    const fire = () => { if (onChange) onChange(key, on ? v : null); };
    const paint = () => {
      mainEl.classList.toggle('off', !on);
      if (on) {
        mainEl.value = v;
        if (hexEl) hexEl.value = v;
        if (valEl) valEl.textContent = v + 'px';
      } else {
        // 未启用：色板/滑块展示「继承会得到的值」，文本区显示来源提示
        const disp = isSet(inh[key]) ? (color ? inh[key] : Number(inh[key])) : (color ? STYLE_FALLBACK[key] : (isSet(src[key]) ? v : STYLE_FALLBACK[key]));
        mainEl.value = disp;
        if (hexEl) hexEl.value = '';
        if (valEl) valEl.textContent = '继承 ' + inheritText();
      }
    };
    mainEl.addEventListener('input', () => {
      on = true;
      v = color ? mainEl.value : Number(mainEl.value);
      if (hexEl) hexEl.value = v;
      paint(); fire();
    });
    if (hexEl) {
      hexEl.addEventListener('input', () => {
        const s = hexEl.value.trim();
        if (!HEX_RE.test(s)) return;
        on = true; v = s.toLowerCase(); mainEl.value = v; fire();
      });
    }
    clearEl.addEventListener('click', () => { on = false; paint(); fire(); });
    paint();
    getters[key] = () => (on ? v : null);
  }
  return {
    read: () => Object.fromEntries(STYLE_KEYS.map(k => [k, getters[k] ? getters[k]() : null]))
  };
}

/** 把一组样式值写到一个已渲染的卡片元素上（实时预览用） */
function styleToCssVars(v) {
  const out = {};
  if (v.nameSize) out['--svc-name-size'] = v.nameSize + 'px';
  if (v.nameColor) out['--svc-name-color'] = v.nameColor;
  if (v.descSize) out['--svc-desc-size'] = v.descSize + 'px';
  if (v.descColor) out['--svc-desc-color'] = v.descColor;
  if (v.cardBg) out['--svc-bg'] = v.cardBg;
  if (v.cardBorder) out['--svc-border-col'] = v.cardBorder;
  return out;
}

function applyStyleVars(el, v) {
  const vars = styleToCssVars(v);
  for (const k of ['--svc-name-size', '--svc-name-color', '--svc-desc-size', '--svc-desc-color', '--svc-bg', '--svc-border-col']) {
    if (vars[k]) el.style.setProperty(k, vars[k]);
    else el.style.removeProperty(k);
  }
}

/**
 * 单卡文字 / 配色：优先级 单卡 > 分区 > 全局 > CSS 兜底
 * 空值（null / '' / undefined）表示「继承上一级」
 */
function cardStyleOf(svc, cfg) {
  const pick = k => {
    const v = svc[k];
    if (v !== null && v !== undefined && v !== '') return v;
    const c = cfg[k];
    return (c === null || c === undefined || c === '') ? null : c;
  };
  return {
    nameSize: pick('nameSize'),
    nameColor: pick('nameColor'),
    descSize: pick('descSize'),
    descColor: pick('descColor'),
    cardBg: pick('cardBg'),
    cardBorder: pick('cardBorder')
  };
}

/** 服务卡片图标：预设线性图标 或 自定义图片。
 *  方块尺寸由「图标占比」决定（CSS --icon-ratio），这里只给出图标本身的尺寸上限。 */
function renderServiceIcon(svc, sizeOverride) {
  const size = Math.min(64, Math.max(12, sizeOverride || svc.iconScale || 28));
  if (svc.iconType === 'image' && svc.iconImage) {
    return `<div class="svc-icon"><img src="${esc(svc.iconImage)}" alt=""></div>`;
  }
  return `<div class="svc-icon">${window.PX_ICONS.render(svc.icon, size)}</div>`;
}

/** 图标尺寸上限写入卡片 CSS 变量（方块大小由 --icon-ratio 控制） */
function iconPxOf(svc, sizeOverride) {
  return Math.min(64, Math.max(12, sizeOverride || svc.iconScale || 28));
}

/** 未自定义跨行时的默认行数：上下排列 / 大卡片默认占 2 行 */
function defaultRowSpan(cfg) {
  return (cfg.cardLayout === 'vertical' || cfg.cardSize === 'large') ? 2 : 1;
}

/** 网格行高（与 CSS --row-h 保持一致的唯一数据源） */
const GRID_ROW_H = 76;
const MAX_SPAN = 6;
const clamp01 = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 左上角/右下角拖拽调整单张卡片尺寸（管理员可用，保存到服务端） */
function attachResizer(wrap, svc, cfg) {
  const maxCol = Math.max(1, cfg.columns);
  const baseRow = defaultRowSpan(cfg);
  const colSpan = svc.colSpan ?? 1;
  const rowSpan = svc.rowSpan ?? baseRow;

  wrap.style.gridColumn = `span ${clamp01(colSpan, 1, maxCol)}`;
  wrap.style.gridRow = `span ${clamp01(rowSpan, 1, MAX_SPAN)}`;
  wrap.dataset.col = String(clamp01(colSpan, 1, maxCol));
  wrap.dataset.row = String(clamp01(rowSpan, 1, MAX_SPAN));

  if (state.user?.role !== 'admin') return;

  const tip = document.createElement('div');
  tip.className = 'size-tip';
  const handle = document.createElement('div');
  handle.className = 'svc-resize';
  handle.textContent = '◢';
  handle.title = '拖动调整这张卡片的大小 · 右键恢复默认';
  wrap.appendChild(tip);
  wrap.appendChild(handle);

  let dragging = false, dirty = false, curCol = 1, curRow = 1;
  let startX = 0, startY = 0, cellW = 100, cellH = 100;
  let startColSpan = 1, startRowSpan = 1;

  const onMove = e => {
    const dc = Math.round((e.clientX - startX) / cellW);
    const dr = Math.round((e.clientY - startY) / cellH);
    const col = clamp01(startColSpan + dc, 1, maxCol);
    const row = clamp01(startRowSpan + dr, 1, MAX_SPAN);
    curCol = col; curRow = row;
    wrap.style.gridColumn = `span ${col}`;
    wrap.style.gridRow = `span ${row}`;
    wrap.dataset.col = String(col);
    wrap.dataset.row = String(row);
    tip.textContent = `${col} × ${row}`;
    dirty = true;
  };
  const onUp = async () => {
    dragging = false;
    wrap.classList.remove('resizing');
    document.body.style.userSelect = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (!dirty) return;
    if (curCol === (svc.colSpan ?? 1) && curRow === (svc.rowSpan ?? baseRow)) return;
    try {
      await api('/api/services/' + svc.id, {
        method: 'PUT',
        body: JSON.stringify({ colSpan: curCol, rowSpan: curRow })
      });
      toast('卡片尺寸已保存');
      loadServices();
    } catch (e2) { toast(e2.message, true); loadServices(); }
  };

  handle.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const grid = wrap.parentElement;
    const cs = getComputedStyle(grid);
    const gap = parseFloat(cs.columnGap || cs.gap || '14') || 14;
    cellW = (grid.getBoundingClientRect().width - gap * (maxCol - 1)) / maxCol + gap;
    cellH = GRID_ROW_H + gap;               // 行高 + 间距
    startX = e.clientX; startY = e.clientY;
    startColSpan = clamp01(svc.colSpan ?? 1, 1, maxCol);
    startRowSpan = clamp01(svc.rowSpan ?? baseRow, 1, MAX_SPAN);
    curCol = startColSpan; curRow = startRowSpan;
    tip.textContent = `${curCol} × ${curRow}`;
    dragging = true; dirty = false;
    wrap.classList.add('resizing');
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  // 右键恢复默认尺寸
  handle.addEventListener('contextmenu', async e => {
    e.preventDefault();
    try {
      await api('/api/services/' + svc.id, {
        method: 'PUT',
        body: JSON.stringify({ colSpan: 1, rowSpan: baseRow })
      });
      toast('已恢复默认大小');
      loadServices();
    } catch (e2) { toast(e2.message, true); }
  });
}

function buildServiceCard(svc, cfg) {
  const wrap = document.createElement('div');
  wrap.className = 'svc-wrap';
  wrap.dataset.svcId = svc.id;

  const a = document.createElement('a');
  a.className = 'svc-card panel';
  a.href = svc.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.dataset.size = cfg.cardSize;
  a.dataset.layout = cfg.cardLayout;
  // 图标占比（图标区 vs 文字区）+ 图标尺寸上限
  a.style.setProperty('--icon-ratio', clamp01(cfg.iconRatio ?? 25, 15, 70) + '%');
  a.style.setProperty('--icon-px', iconPxOf(svc, cfg.iconScale) + 'px');

  // 单卡文字与配色（未设置则不写内联变量，继续走 CSS / 分区 / 全局兜底）
  const st = cardStyleOf(svc, cfg);
  if (st.nameSize) a.style.setProperty('--svc-name-size', st.nameSize + 'px');
  if (st.nameColor) a.style.setProperty('--svc-name-color', st.nameColor);
  if (st.descSize) a.style.setProperty('--svc-desc-size', st.descSize + 'px');
  if (st.descColor) a.style.setProperty('--svc-desc-color', st.descColor);
  if (st.cardBg) a.style.setProperty('--svc-bg', st.cardBg);
  if (st.cardBorder) a.style.setProperty('--svc-border-col', st.cardBorder);
  // 标记：本卡自己设置过样式（全局/分区预览时跳过这些卡，避免覆盖单卡设置）
  if (STYLE_KEYS.some(k => isSet(svc[k]))) a.dataset.styled = '1';
  // 未填写描述时保持留空，不回退显示 URL
  const descHtml = svc.desc
    ? `<div class="svc-desc" title="${esc(svc.desc)}">${esc(svc.desc)}</div>`
    : '';
  a.innerHTML = `
    ${renderServiceIcon(svc, cfg.iconScale)}
    <div class="svc-info">
      <div class="svc-name">${esc(svc.name)}</div>
      ${descHtml}
    </div>`;
  wrap.appendChild(a);

  if (state.user?.role === 'admin') {
    const tools = document.createElement('div');
    tools.className = 'svc-admin-tools';
    tools.innerHTML = `
      <button class="mini-btn" data-act="up" title="上移">▲</button>
      <button class="mini-btn" data-act="down" title="下移">▼</button>
      <button class="mini-btn" data-act="edit" title="编辑">✎</button>
      <button class="mini-btn" data-act="del" title="删除">✕</button>`;
    tools.addEventListener('click', async e => {
      e.preventDefault();
      e.stopPropagation();
      const act = e.target.closest('.mini-btn')?.dataset.act;
      if (!act) return;
      if (act === 'edit') return openServiceModal(svc);
      if (act === 'del') {
        if (!confirm(`确定删除服务「${svc.name}」吗？`)) return;
        try { await api('/api/services/' + svc.id, { method: 'DELETE' }); toast('已删除'); loadServices(); }
        catch (e2) { toast(e2.message, true); }
        return;
      }
      // 同分区内上下移动
      if (act === 'up' || act === 'down') {
        const same = state.services.filter(s => s.categoryId === svc.categoryId);
        const ids = same.map(x => x.id);
        const i = ids.indexOf(svc.id);
        const j = act === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        try {
          await api('/api/services/reorder/all', { method: 'PUT', body: JSON.stringify({ orderedIds: ids }) });
          loadServices();
        } catch (e2) { toast(e2.message, true); }
      }
    });
      wrap.appendChild(tools);
    }
    attachResizer(wrap, svc, cfg);
    return wrap;
  }

function renderServices() {
  const area = $('#services-area');
  area.innerHTML = '';
  const isAdmin = state.user?.role === 'admin';

  state.categories.forEach(cat => {
    const cfg = resolveCatConfig(cat);
    const items = state.services.filter(s => s.categoryId === cat.id);

    const block = document.createElement('section');
    block.className = 'cat-block panel';

    // 分区头部
    const head = document.createElement('div');
    head.className = 'cat-head';
    head.innerHTML = `
      <span class="title">${esc(cat.name)}</span>
      <span class="count">${items.length}</span>
      <span class="crumb">＞ ${cfg.columns} 列网格 · ${cfg.cardLayout === 'vertical' ? '上下排列' : '左右排列'} · 图标占比 ${cfg.iconRatio}%</span>
      <div class="spacer"></div>`;
    if (isAdmin) {
      const addBtn = document.createElement('button');
      addBtn.className = 'btn small primary';
      addBtn.textContent = '＋ 服务';
      addBtn.addEventListener('click', () => openServiceModal(null, cat.id));
      head.appendChild(addBtn);

      const cfgBtn = document.createElement('button');
      cfgBtn.className = 'btn small';
      cfgBtn.textContent = '⚙ 分区设置';
      cfgBtn.addEventListener('click', () => openCategoryModal(cat));
      head.appendChild(cfgBtn);
    }
    block.appendChild(head);

    // 分区内容
    const body = document.createElement('div');
    body.className = 'cat-body';
    const grid = document.createElement('div');
    grid.className = 'services-grid';
    grid.dataset.columns = String(cfg.columns);
    grid.dataset.density = cfg.density;
    grid.style.setProperty('--row-h', GRID_ROW_H + 'px');

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'cat-empty';
      empty.textContent = isAdmin ? '本分区暂无服务，点右上角「＋ 服务」添加' : '本分区暂无服务';
      grid.appendChild(empty);
    }
    items.forEach(svc => grid.appendChild(buildServiceCard(svc, cfg)));

    body.appendChild(grid);
    block.appendChild(body);
    area.appendChild(block);
  });
}

/** 分区管理弹窗：新增 / 重命名 / 删除 / 排序 */
function openCategoryManager() {
  const mask = openModal(`
    <div class="modal panel narrow">
      <div class="modal-head">
        <span class="title">▦ 分区管理</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div id="cat-list">加载中…</div>
        <div class="section-title">新增分区</div>
        <form id="form-cat">
          <div class="field"><label>分区名称</label>
            <input type="text" id="c-name" required maxlength="40" placeholder="影音 / 下载 / 运维"></div>
          <div class="form-error" id="c-error"></div>
          <button type="submit" class="btn primary">添加分区</button>
        </form>
      </div>
    </div>`);

  mask.querySelector('[data-close]').addEventListener('click', closeModal);
  const listEl = mask.querySelector('#cat-list');

  async function refresh() {
    const r = await api('/api/categories');
    state.categories = r.categories;
    listEl.innerHTML = r.categories.map((c, i) => `
      <div class="user-row">
        <span class="u-name">${esc(c.name)}</span>
        <span class="u-role">${Object.keys(c.settings || {}).length ? '独立配置' : '继承全局'}</span>
        <div class="spacer"></div>
        <button class="btn small" data-up="${c.id}">▲</button>
        <button class="btn small" data-down="${c.id}">▼</button>
        <button class="btn small" data-edit="${c.id}">设置</button>
        <button class="btn small danger" data-del="${c.id}">删除</button>
      </div>`).join('') || '<div class="status-empty">暂无分区</div>';

    const move = async (id, dir) => {
      const ids = state.categories.map(c => c.id);
      const i = ids.indexOf(id), j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await api('/api/categories/reorder/all', { method: 'PUT', body: JSON.stringify({ orderedIds: ids }) });
      refresh(); loadServices();
    };
    listEl.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', () => move(b.dataset.up, -1)));
    listEl.querySelectorAll('[data-down]').forEach(b => b.addEventListener('click', () => move(b.dataset.down, 1)));
    listEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
      closeModal();
      openCategoryModal(state.categories.find(c => c.id === b.dataset.edit));
    }));
    listEl.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const cat = state.categories.find(c => c.id === b.dataset.del);
      if (!confirm(`删除分区「${cat.name}」？分区内的服务会自动移动到第一个分区。`)) return;
      try { await api('/api/categories/' + cat.id, { method: 'DELETE' }); toast('分区已删除'); refresh(); loadServices(); }
      catch (e) { toast(e.message, true); }
    }));
  }
  refresh();

  mask.querySelector('#form-cat').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = mask.querySelector('#c-error');
    errEl.textContent = '';
    try {
      await api('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name: mask.querySelector('#c-name').value.trim() })
      });
      mask.querySelector('#c-name').value = '';
      toast('分区已创建');
      refresh();
      loadServices();
    } catch (e2) { errEl.textContent = e2.message; }
  });
}

/** 分区个性化设置弹窗（未配置项继承全局） */
function openCategoryModal(cat) {
  const S = cat.settings || {};
  const G = state.settings.layout;
  const v = (key, fallback) => S[key] !== undefined ? S[key] : fallback;
  const opts = (arr, cur, labels) => arr.map(a =>
    `<option value="${a}" ${String(cur) === String(a) ? 'selected' : ''}>${labels[a]}</option>`).join('');
  const sizeLabels = { small: '小卡片', medium: '中等卡片', large: '大卡片' };
  const layoutLabels = { horizontal: '左右排列（图标在左）', vertical: '上下排列（图标在上）' };

  const mask = openModal(`
    <div class="modal panel section-modal">
      <div class="modal-head">
        <span class="title">⚙ ${esc(cat.name)} · 分区设置</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div class="field"><label>分区名称</label>
          <input type="text" id="cat-name" value="${esc(cat.name)}" maxlength="40"></div>

        <div class="section-title">本分区外观（留空=继承全局）</div>
        <div class="field"><label>卡片大小</label>
          <select id="cat-size">
            <option value="">继承全局（${sizeLabels[G.cardSize] || '中等卡片'}）</option>
            ${opts(['small', 'medium', 'large'], v('cardSize', ''), sizeLabels)}
          </select></div>
        <div class="field"><label>图标与名称排布</label>
          <select id="cat-layout">
            <option value="">继承全局（${layoutLabels[G.cardLayout] || '左右排列（图标在左）'}）</option>
            ${opts(['horizontal', 'vertical'], v('cardLayout', ''), layoutLabels)}
          </select></div>
        <div class="field"><label>网格列数</label>
          <select id="cat-columns">
            <option value="">继承全局（${G.columns} 列）</option>
            ${[2, 3, 4, 5, 6].map(n => `<option value="${n}" ${v('columns', '') === n ? 'selected' : ''}>${n} 列</option>`).join('')}
          </select></div>
        <div class="field"><label>本分区图标大小</label>
          <div class="slider-row">
            <input type="range" id="cat-icon" min="12" max="64" step="2" value="${v('iconScale', 28)}">
            <label class="checkbox-row" style="white-space:nowrap">
              <input type="checkbox" id="cat-icon-inherit" ${S.iconScale === undefined ? 'checked' : ''}> 继承
            </label>
            <span class="slider-val" id="cat-icon-val">${v('iconScale', 28)}px</span>
          </div></div>
        <div class="field"><label>图标占比（图标区 : 文字区）</label>
          <div class="slider-row">
            <input type="range" id="cat-ratio" min="15" max="70" step="1" value="${v('iconRatio', 25)}">
            <label class="checkbox-row" style="white-space:nowrap">
              <input type="checkbox" id="cat-ratio-inherit" ${S.iconRatio === undefined ? 'checked' : ''}> 继承
            </label>
            <span class="slider-val" id="cat-ratio-val">${v('iconRatio', 25)}%</span>
          </div></div>
        <div class="section-title">密度</div>
        <div class="field"><select id="cat-density">
          <option value="">继承全局</option>
          <option value="comfortable" ${v('density', '') === 'comfortable' ? 'selected' : ''}>舒适</option>
          <option value="compact" ${v('density', '') === 'compact' ? 'selected' : ''}>紧凑</option>
        </select></div>
        <div class="section-title">本分区卡片文字与配色（留空=继承全局）</div>
        ${styleFieldsHtml('cs', S, state.settings.layout, '全局')}
        <div class="hint-note">这里的设置只作用于本分区的卡片（单张卡片还能再单独覆盖）；点「继承」则回到全局默认。</div>
        <div class="form-error" id="cat-error"></div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="cat-save">保存分区设置</button>
      </div>
    </div>`);

  mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
  const iconEl = mask.querySelector('#cat-icon');
  const iconVal = mask.querySelector('#cat-icon-val');
  const inheritEl = mask.querySelector('#cat-icon-inherit');
  iconEl.addEventListener('input', () => {
    iconVal.textContent = iconEl.value + 'px';
    inheritEl.checked = false;
  });
  inheritEl.addEventListener('change', () => {
    if (inheritEl.checked) iconVal.textContent = '继承全局';
  });

  const ratioEl = mask.querySelector('#cat-ratio');
  const ratioVal = mask.querySelector('#cat-ratio-val');
  const ratioInheritEl = mask.querySelector('#cat-ratio-inherit');
  ratioEl.addEventListener('input', () => {
    ratioVal.textContent = ratioEl.value + '%';
    ratioInheritEl.checked = false;
  });
  ratioInheritEl.addEventListener('change', () => {
    if (ratioInheritEl.checked) ratioVal.textContent = '继承全局';
  });

  const csStyle = bindStyleFields('cs', mask, S, state.settings.layout, () => {});

  mask.querySelector('#cat-save').addEventListener('click', async () => {
    const body = {
      name: mask.querySelector('#cat-name').value.trim() || cat.name,
      settings: {
        cardSize: mask.querySelector('#cat-size').value || undefined,
        cardLayout: mask.querySelector('#cat-layout').value || undefined,
        columns: mask.querySelector('#cat-columns').value || undefined,
        density: mask.querySelector('#cat-density').value || undefined,
        iconScale: inheritEl.checked ? undefined : +iconEl.value,
        iconRatio: ratioInheritEl.checked ? undefined : +ratioEl.value,
        ...csStyle.read()
      }
    };
    try {
      await api('/api/categories/' + cat.id, { method: 'PUT', body: JSON.stringify(body) });
      closeModal();
      toast('分区设置已保存');
      loadServices();
    } catch (e) { mask.querySelector('#cat-error').textContent = e.message; }
  });
}

/* ---------------- 搜索 ---------------- */
$('#search-engine').addEventListener('change', async () => {
  // 管理员的修改直接全局保存；普通用户仅本次会话生效
  if (state.user?.role === 'admin') {
    try {
      const r = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ searchEngine: $('#search-engine').value })
      });
      applySettings(r.settings);
      toast('搜索引擎偏好已全局保存');
    } catch (e) { toast(e.message, true); }
  }
});
$('#search-form').addEventListener('submit', e => {
  e.preventDefault();
  const q = $('#search-input').value.trim();
  if (!q) return;
  const engine = $('#search-engine').value;
  window.open((ENGINES[engine] || ENGINES.google)(q), '_blank', 'noopener');
});

/* ---------------- 弹窗基础 ---------------- */
function openModal(html) {
  closeModal();
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = html;
  mask.addEventListener('mousedown', e => { if (e.target === mask) closeModal(); });
  document.body.appendChild(mask);
  return mask;
}
/* 弹窗关闭时的清理回调（如还原编辑弹窗留在卡片上的预览样式） */
let modalCleanup = null;
function onModalClose(fn) { modalCleanup = fn; }
function closeModal() {
  $$('.modal-mask').forEach(m => m.remove());
  if (modalCleanup) { try { modalCleanup(); } catch { /* ignore */ } modalCleanup = null; }
}

/* ---------------- 用户管理（管理员） ---------------- */
async function openUsersModal() {
  const mask = openModal(`
    <div class="modal panel">
      <div class="modal-head">
        <span class="title">▣ 用户管理</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div id="user-list">加载中…</div>
        <div class="section-title">新增用户</div>
        <form id="form-user" data-mode="create">
          <input type="hidden" id="u-id">
          <div class="settings-grid2">
            <div class="field"><label>用户名</label><input type="text" id="u-username" required></div>
            <div class="field"><label>角色</label>
              <select id="u-role">
                <option value="user">普通用户</option>
                <option value="admin">管理员</option>
              </select>
            </div>
          </div>
          <div class="field"><label>密码${'' }（新增必填；编辑留空表示不改）</label>
            <input type="password" id="u-password" autocomplete="new-password"></div>
          <div class="form-error" id="u-error"></div>
          <button type="submit" class="btn primary" id="u-submit">添加用户</button>
          <button type="button" class="btn hidden" id="u-cancel">取消编辑</button>
        </form>
      </div>
    </div>`);

  mask.querySelector('[data-close]').addEventListener('click', closeModal);
  const listEl = mask.querySelector('#user-list');
  const form = mask.querySelector('#form-user');

  async function refreshList() {
    try {
      const r = await api('/api/users');
      listEl.innerHTML = r.users.map(u => `
        <div class="user-row">
          <span class="u-name">${esc(u.username)}</span>
          <span class="u-role ${u.role}">${u.role === 'admin' ? '管理员' : '用户'}</span>
          <div class="spacer"></div>
          <button class="btn small" data-edit="${u.id}">编辑</button>
          <button class="btn small danger" data-del="${u.id}">删除</button>
        </div>`).join('');
      listEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => startEdit(b.dataset.edit, r.users)));
      listEl.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => delUser(b.dataset.del, refreshList)));
    } catch (e) { listEl.textContent = e.message; }
  }
  await refreshList();

  function startEdit(id, users) {
    const u = users.find(x => x.id === id);
    if (!u) return;
    form.dataset.mode = 'edit';
    $('#u-id', mask).value = u.id;
    $('#u-username', mask).value = u.username;
    $('#u-role', mask).value = u.role;
    $('#u-password', mask).value = '';
    $('#u-submit', mask).textContent = '保存修改';
    $('#u-cancel', mask).classList.remove('hidden');
  }
  $('#u-cancel', mask).addEventListener('click', () => {
    form.dataset.mode = 'create';
    form.reset();
    $('#u-submit', mask).textContent = '添加用户';
    $('#u-cancel', mask).classList.add('hidden');
    $('#u-error', mask).textContent = '';
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#u-error', mask);
    errEl.textContent = '';
    const isEdit = form.dataset.mode === 'edit';
    const username = $('#u-username', mask).value.trim();
    const role = $('#u-role', mask).value;
    const password = $('#u-password', mask).value;
    try {
      if (isEdit) {
        const body = { username, role };
        if (password) body.password = password;
        await api('/api/users/' + $('#u-id', mask).value, { method: 'PUT', body: JSON.stringify(body) });
        toast('用户已更新');
      } else {
        if (!password) { errEl.textContent = '新增用户需要设置密码'; return; }
        await api('/api/users', { method: 'POST', body: JSON.stringify({ username, role, password }) });
        toast('用户已创建');
      }
      $('#u-cancel', mask).click();
      refreshList();
    } catch (e2) { errEl.textContent = e2.message; }
  });
}

async function delUser(id, refresh) {
  if (!confirm('确定删除该用户吗？其登录会话将同时失效。')) return;
  try { await api('/api/users/' + id, { method: 'DELETE' }); toast('已删除'); refresh(); }
  catch (e) { toast(e.message, true); }
}

/* ---------------- 服务编辑（管理员） ---------------- */
function openServiceModal(svc, presetCategoryId) {
  state.editingServiceId = svc ? svc.id : null;
  const iconKeys = window.PX_ICONS.names;
  const iconOptions = iconKeys.map(k =>
    `<option value="${k}" ${svc?.icon === k ? 'selected' : ''}>${k}</option>`).join('');
  const catOptions = state.categories.map(c =>
    `<option value="${c.id}" ${(svc?.categoryId || presetCategoryId) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const presetCat = state.categories.find(c => c.id === (svc?.categoryId || presetCategoryId));
  const baseRow = defaultRowSpan(resolveCatConfig(presetCat || { settings: {} }));
  // 继承链上游（分区+全局合并后）的生效值，用于「继承」提示
  const inheritCfg = resolveCatConfig(presetCat || { settings: {} });
  const mask = openModal(`
    <div class="modal panel narrow">
      <div class="modal-head">
        <span class="title">${svc ? '✎ 编辑服务' : '＋ 添加服务'}</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <form id="form-service">
          <div class="field"><label>服务名称 *</label>
            <input type="text" id="s-name" required maxlength="50" value="${esc(svc?.name || '')}" placeholder="Jellyfin 媒体中心"></div>
          <div class="field"><label>描述</label>
            <input type="text" id="s-desc" maxlength="100" value="${esc(svc?.desc || '')}" placeholder="媒体库 · 4K HDR"></div>
          <div class="field"><label>URL *（以 http:// 或 https:// 开头）</label>
            <input type="url" id="s-url" required value="${esc(svc?.url || '')}" placeholder="http://192.168.1.10:8096"></div>
          <div class="field"><label>所属分区</label>
            <select id="s-category">${catOptions}</select></div>
          <div class="field"><label>图标</label>
            <select id="s-icon-type">
              <option value="preset" ${svc?.iconType !== 'image' ? 'selected' : ''}>预设线性图标</option>
              <option value="image" ${svc?.iconType === 'image' ? 'selected' : ''}>自定义图片</option>
            </select></div>
          <div class="field" id="s-icon-preset-wrap"><label>预设图标</label>
            <select id="s-icon">${iconOptions}</select></div>
          <div class="field hidden" id="s-icon-image-wrap">
            <label>自定义图标图片</label>
            <input type="url" id="s-icon-url" placeholder="https://example.com/icon.png 或上传本地图片">
            <button type="button" class="btn small" id="s-icon-pick" style="margin-top:6px">上传本地图片</button>
            <input type="file" id="s-icon-file" accept="image/*" hidden>
            <div class="img-preview"><span class="thumb" id="s-icon-thumb">未设置</span>
              <span style="font-size:10px;color:var(--ink-soft)">建议方形 PNG，支持透明</span></div>
          </div>
          <div class="field"><label>图标大小</label>
            <div class="slider-row">
              <input type="range" id="s-icon-scale" min="12" max="64" step="2" value="${svc?.iconScale || 28}">
              <span style="font-size:11px;color:var(--ink-soft)">px</span>
              <span class="slider-val" id="s-icon-scale-val">${svc?.iconScale || 28}px</span>
            </div></div>
          <div class="section-title">卡片占格（也可在卡片右下角直接拖拉 ◢）</div>
          <div class="settings-grid2">
            <div class="field"><label>横向占几列</label>
              <select id="s-colspan">
                ${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${(svc?.colSpan || 1) === n ? 'selected' : ''}>${n} 列</option>`).join('')}
              </select></div>
            <div class="field"><label>纵向占几行</label>
              <select id="s-rowspan">
                ${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${(svc?.rowSpan || baseRow) === n ? 'selected' : ''}>${n} 行</option>`).join('')}
              </select></div>
          </div>
          <div class="section-title">这张卡片的文字与配色（优先级最高，留空则继承分区 / 全局）</div>
          ${styleFieldsHtml('sc', svc || {}, inheritCfg, '分区/全局')}
          <div class="hint-note">调整后立即在面板上预览；点「继承」清除本卡设置，回到分区或全局的值（各字段下方会提示当前继承到什么）。</div>
          <div class="form-error" id="s-error"></div>
        </form>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="s-save">${svc ? '保存' : '添加'}</button>
      </div>
    </div>`);

  mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));

  // 图标类型切换
  const typeSel = $('#s-icon-type', mask);
  const syncIconType = () => {
    const isImg = typeSel.value === 'image';
    $('#s-icon-preset-wrap', mask).classList.toggle('hidden', isImg);
    $('#s-icon-image-wrap', mask).classList.toggle('hidden', !isImg);
  };
  typeSel.addEventListener('change', syncIconType);
  syncIconType();

  // 自定义图片：URL 或本地上传
  const iconPicker = bindImagePicker({
    fileBtn: $('#s-icon-pick', mask),
    fileInput: $('#s-icon-file', mask),
    urlInput: $('#s-icon-url', mask),
    previewEl: $('#s-icon-thumb', mask),
    onChange: () => {}
  });
  iconPicker.setValue(svc?.iconImage || '');

  // 图标大小滑块
  const scaleEl = $('#s-icon-scale', mask), scaleVal = $('#s-icon-scale-val', mask);
  scaleEl.addEventListener('input', () => { scaleVal.textContent = scaleEl.value + 'px'; });

  // 文字与配色：实时预览到面板上那张卡片；关闭弹窗（含 ESC/遮罩）时还原，避免预览残留
  const previewCard = () => (svc ? $(`.svc-wrap[data-svc-id="${svc.id}"] .svc-card`) : null);
  const scStyle = bindStyleFields('sc', mask, svc || {}, inheritCfg, () => {
    const el = previewCard();
    if (el) applyStyleVars(el, scStyle.read());
  });
  onModalClose(() => {
    const el = previewCard();
    if (el && state.categories?.length) renderServices();
  });

  $('#s-save', mask).addEventListener('click', async () => {
    const body = {
      name: $('#s-name', mask).value.trim(),
      desc: $('#s-desc', mask).value.trim(),
      url: $('#s-url', mask).value.trim(),
      icon: $('#s-icon', mask).value,
      iconType: typeSel.value,
      iconImage: typeSel.value === 'image' ? iconPicker.getValue() : '',
      iconScale: +scaleEl.value,
      categoryId: $('#s-category', mask).value,
      colSpan: +$('#s-colspan', mask).value,
      rowSpan: +$('#s-rowspan', mask).value,
      ...scStyle.read()
    };
    try {
      if (state.editingServiceId) {
        await api('/api/services/' + state.editingServiceId, { method: 'PUT', body: JSON.stringify(body) });
        toast('服务已更新');
      } else {
        await api('/api/services', { method: 'POST', body: JSON.stringify(body) });
        toast('服务已添加');
      }
      closeModal();
      loadServices();
    } catch (e) { $('#s-error', mask).textContent = e.message; }
  });
}

/* ---------------- 面板设置（管理员，全局保存） ---------------- */
function openSettingsModal() {
  const s = state.settings;
  const theme = s.theme || {};
  const custom = { ...DEFAULT_CUSTOM_COLOR, ...(theme.colors?.custom || {}) };
  const bgColor = normalizeHex(s.background?.color);
  const schemeKeys = Object.keys(SCHEMES);
  const currentScheme = SCHEMES[theme.scheme] ? theme.scheme : 'light';
  const swatches = schemeKeys.map(k => {
    const c = k === 'custom'
      ? Object.fromEntries(COLOR_KEYS.map(key => [key, normColor(custom[key], DEFAULT_CUSTOM_COLOR[key])]))
      : SCHEMES[k].colors;
    const label = SCHEMES[k].name;
    const cs = COLOR_KEYS.map(key => normColor(c[key], DEFAULT_CUSTOM_COLOR[key]));
    return `<div class="swatch ${currentScheme === k ? 'active' : ''}" data-scheme="${k}" title="${esc(label)} · 四色预览" ` +
      `style="--c1:${cs[0]};--c2:${cs[1]};--c3:${cs[2]};--c4:${cs[3]}"><span></span><span></span><span></span><span></span></div>`;
  }).join('');
  const mask = openModal(`
    <div class="modal panel">
      <div class="modal-head">
        <span class="title">❖ 面板设置（全局保存）</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div class="section-title">网页标识（名称 + 网站图标）</div>
        <div class="settings-grid2">
          <div class="field"><label>网页名称（浏览器标签 / 顶栏品牌名）</label>
            <input type="text" id="set-brand-name" value="${esc(s.brand?.name || 'changkx-panel')}" placeholder="changkx-panel" maxlength="40"></div>
          <div class="field"><label>图标类型</label>
            <select id="set-brand-type">
              <option value="preset" ${(s.brand?.iconType || 'preset') === 'preset' ? 'selected' : ''}>预设线性图标</option>
              <option value="image" ${s.brand?.iconType === 'image' ? 'selected' : ''}>自定义图片</option>
            </select></div>
        </div>
        <div class="field" id="set-brand-preset-field"><label>预设图标</label>
          <select id="set-brand-preset">
            ${window.PX_ICONS.names.map(k =>
              `<option value="${k}" ${(s.brand?.iconPreset || 'gamepad') === k ? 'selected' : ''}>${k}</option>`).join('')}
          </select></div>
        <div class="field" id="set-brand-image-field"><label>网站图标图片（网络 URL 或上传本地图片）</label>
          <input type="url" id="set-brand-url" placeholder="https://example.com/icon.png">
          <div class="img-preview">
            <span class="thumb" id="set-brand-thumb">未设置</span>
            <button type="button" class="btn small" id="set-brand-pick">上传本地图片</button>
            <button type="button" class="btn small danger" id="set-brand-clear">清除</button>
          </div>
          <input type="file" id="set-brand-file" accept="image/*" hidden>
        </div>
        <div class="hint-note">留空或清除则回到默认的线性游戏手柄图标；上传的图片会保存在服务端 /data/uploads 下</div>

        <div class="section-title">主题配色（三套方案 · 四色分工）</div>
        <div class="swatches" id="set-scheme">${swatches}</div>
        <div class="swatch-preview-name" id="set-scheme-name"></div>
        <div class="theme-custom" id="set-theme-custom">
          <div class="hint">四色分工：主色 = 分区区域底色（顶栏、搜索框、时钟、状态、服务区）；卡片色 = 服务卡片背景；按钮色 = 主按钮 / 强调；文字色 = 文字与图标。只有选择「自定义配色」时这里才生效。</div>
          ${COLOR_KEYS.map((key, i) => {
            const label = { primary: '主色 · 分区底色', card: '副色 1 · 卡片色', button: '副色 2 · 按钮色', text: '副色 3 · 文字 / 图标色' }[key];
            const val = esc(normColor(custom[key], DEFAULT_CUSTOM_COLOR[key]));
            return `<div class="color-field">
              <label>${label}</label>
              <input type="color" id="set-c${i + 1}" value="${val}">
              <input type="text" id="set-c${i + 1}-hex" maxlength="7" value="${val}">
            </div>`;
          }).join('')}
          <div class="field" style="grid-column:1/-1; margin-top:4px">
            <label>明暗材质（手动选择，不随卡片色自动变化）</label>
            <select id="set-custom-base">
              <option value="light" ${theme.customBase !== 'dark' ? 'selected' : ''}>明亮材质（浅色底 · 白色高光）</option>
              <option value="dark" ${theme.customBase === 'dark' ? 'selected' : ''}>暗色材质（深色底 · 深色阴影）</option>
            </select>
            <div class="hint">决定阴影与高光的明暗风格；与上方四色独立，改卡片色不会自动切换。</div>
          </div>
        </div>
        <div class="field" style="margin-top:12px">
          <label>分区背景浓度（主色占比，越高越接近所选主色）</label>
          <div class="slider-row">
            <input type="range" id="set-strength" min="0" max="100" step="5" value="${Number.isFinite(+s.theme.sectionStrength) ? +s.theme.sectionStrength : 100}">
            <span style="font-size:11px;color:var(--ink-soft)">浓度</span>
            <span class="slider-val" id="set-strength-val">${Number.isFinite(+s.theme.sectionStrength) ? +s.theme.sectionStrength : 100}%</span>
          </div>
          <div class="hint">0% = 分区不着色（页面基底色）；100% = 纯主色。对三套方案都生效。</div>
        </div>

        <div class="section-title">服务卡片文字与配色（全局默认，分区和单卡可覆盖）</div>
        ${styleFieldsHtml('gs', s.layout || {}, null, '')}
        <div class="hint-note">优先级：单张卡片 &gt; 分区 &gt; 这里的全局默认 &gt; 主题默认。在「分区设置」里可为本分区单独设置，在单张卡片的编辑里还能再单独覆盖；点「继承」即可回到上一级。</div>

        <div class="section-title">搜索引擎偏好</div>
        <div class="field"><select id="set-engine">
          <option value="google" ${s.searchEngine === 'google' ? 'selected' : ''}>Google</option>
          <option value="bing" ${s.searchEngine === 'bing' ? 'selected' : ''}>Bing</option>
          <option value="duckduckgo" ${s.searchEngine === 'duckduckgo' ? 'selected' : ''}>DuckDuckGo</option>
          <option value="baidu" ${s.searchEngine === 'baidu' ? 'selected' : ''}>百度</option>
        </select></div>

        <div class="section-title">背景图片与 CRT 滤镜</div>
        <div class="field">
          <label>背景图片（网络 URL 或上传本地图片）</label>
          <input type="url" id="set-bg-url" placeholder="https://example.com/bg.png">
          <div class="img-preview">
            <span class="thumb" id="set-bg-thumb">未设置</span>
            <button type="button" class="btn small" id="set-bg-pick">上传本地图片</button>
            <button type="button" class="btn small danger" id="set-bg-clear">清除</button>
          </div>
          <input type="file" id="set-bg-file" accept="image/*" hidden>
        </div>
        <div class="field">
          <div class="color-field">
            <label>纯色背景（留空则跟随主题底色）</label>
            <input type="color" id="set-bg-color" value="${bgColor || '#e0e5ec'}">
            <input type="text" id="set-bg-color-hex" maxlength="7" placeholder="继承" value="${bgColor}">
            <button type="button" class="btn-clear" id="set-bg-color-clear">继承</button>
          </div>
          <div class="hint">设置后页面底色即为所选颜色；若同时设置了背景图片，图片会以低透明度叠加在该颜色上。</div>
        </div>
        <div class="field">
          <label>CRT 扫描线遮罩强度</label>
          <div class="slider-row">
            <input type="range" id="set-crt" min="0" max="100" step="5" value="${s.background?.crt ?? 0}">
            <span style="font-size:11px;color:var(--ink-soft)">滤镜</span>
            <span class="slider-val" id="set-crt-val">${s.background?.crt ?? 0}%</span>
          </div>
        </div>
        <div class="field">
          <label>背景模糊</label>
          <div class="slider-row">
            <input type="range" id="set-blur" min="0" max="40" step="1" value="${s.background?.blur ?? 0}">
            <span style="font-size:11px;color:var(--ink-soft)">px</span>
            <span class="slider-val" id="set-blur-val">${s.background?.blur ?? 0}px</span>
          </div>
        </div>

        <div class="section-title">侧栏系统状态</div>
        <label class="checkbox-row"><input type="checkbox" id="set-clock" ${s.sidebar.showClock ? 'checked' : ''}> 显示本地时间卡片</label>
        <label class="checkbox-row"><input type="checkbox" id="set-status" ${s.sidebar.showStatus ? 'checked' : ''}> 显示系统状态卡片（CPU/内存/磁盘）</label>
        <label class="checkbox-row"><input type="checkbox" id="set-time12" ${s.sidebar.time12h ? 'checked' : ''}> 使用 12 小时制</label>

        <div class="section-title">布局密度</div>
        <div class="settings-grid2">
          <div class="field"><label>服务卡片列数</label>
            <select id="set-columns">
              <option value="2" ${s.layout.columns === 2 ? 'selected' : ''}>2 列</option>
              <option value="3" ${s.layout.columns === 3 ? 'selected' : ''}>3 列</option>
              <option value="4" ${s.layout.columns === 4 ? 'selected' : ''}>4 列</option>
              <option value="5" ${s.layout.columns === 5 ? 'selected' : ''}>5 列</option>
              <option value="6" ${s.layout.columns === 6 ? 'selected' : ''}>6 列</option>
            </select></div>
          <div class="field"><label>卡片密度</label>
            <select id="set-density">
              <option value="comfortable" ${s.layout.density === 'comfortable' ? 'selected' : ''}>舒适</option>
              <option value="compact" ${s.layout.density === 'compact' ? 'selected' : ''}>紧凑</option>
            </select></div>
        </div>
        <div class="settings-grid2">
          <div class="field"><label>卡片大小（全局默认，分区可覆盖）</label>
            <select id="set-cardsize">
              <option value="small" ${s.layout.cardSize === 'small' ? 'selected' : ''}>小卡片</option>
              <option value="medium" ${(s.layout.cardSize || 'medium') === 'medium' ? 'selected' : ''}>中等卡片</option>
              <option value="large" ${s.layout.cardSize === 'large' ? 'selected' : ''}>大卡片</option>
            </select></div>
          <div class="field"><label>图标与名称排布（分区可覆盖）</label>
            <select id="set-cardlayout">
              <option value="horizontal" ${(s.layout.cardLayout || 'horizontal') === 'horizontal' ? 'selected' : ''}>左右排列（图标在左）</option>
              <option value="vertical" ${s.layout.cardLayout === 'vertical' ? 'selected' : ''}>上下排列（图标在上）</option>
            </select></div>
        </div>
        <div class="field"><label>图标占比（图标区 : 文字区，分区可覆盖）</label>
          <div class="slider-row">
            <input type="range" id="set-iconratio" min="15" max="70" step="1" value="${s.layout.iconRatio ?? 25}">
            <span style="font-size:11px;color:var(--ink-soft)">占比</span>
            <span class="slider-val" id="set-iconratio-val">${s.layout.iconRatio ?? 25}%</span>
          </div></div>

        <div class="section-title">天气（显示在时钟卡片内）</div>
        <label class="checkbox-row"><input type="checkbox" id="set-w-enable" ${(s.weather?.enabled ?? true) ? 'checked' : ''}> 启用天气显示</label>
        <div class="settings-grid2">
          <div class="field"><label>城市名称（留空则用下方经纬度）</label>
            <input type="text" id="set-w-city" value="${esc(s.weather?.city ?? '')}" placeholder="例如：北京 / Shanghai"></div>
          <div class="field"><label>温度单位</label>
            <select id="set-w-unit">
              <option value="celsius" ${(s.weather?.unit || 'celsius') === 'celsius' ? 'selected' : ''}>摄氏度 °C</option>
              <option value="fahrenheit" ${s.weather?.unit === 'fahrenheit' ? 'selected' : ''}>华氏度 °F</option>
            </select></div>
        </div>
        <div class="settings-grid2">
          <div class="field"><label>纬度（可选，优先于城市名）</label>
            <input type="number" step="0.0001" id="set-w-lat" value="${s.weather?.latitude ?? ''}" placeholder="39.9042"></div>
          <div class="field"><label>经度（可选）</label>
            <input type="number" step="0.0001" id="set-w-lon" value="${s.weather?.longitude ?? ''}" placeholder="116.4074"></div>
        </div>
        <div class="settings-grid2">
          <div class="field"><label>天气数据源</label>
            <select id="set-w-source">
              <option value="auto" ${(s.weather?.source || 'auto') === 'auto' ? 'selected' : ''}>自动（Open-Meteo 优先，失败自动切换备用源）</option>
              <option value="open-meteo" ${s.weather?.source === 'open-meteo' ? 'selected' : ''}>Open-Meteo（WMO / ECMWF 数据）</option>
              <option value="wttr" ${s.weather?.source === 'wttr' ? 'selected' : ''}>wttr.in（备用源）</option>
            </select></div>
        </div>
        <div class="hint-note">中文地名由内置地名库精确解析（不会再选到同名村镇）；未收录的地名才会走在线地理编码。服务端每 10 分钟更新一次并缓存，点时钟里的 ◈ 可快速更换地点。</div>

        <div class="section-title">配置备份与迁移</div>
        <div class="reset-box">
          <div class="reset-row">
            <div>
              <div class="reset-title">导出配置</div>
              <div class="reset-desc">把主题、背景、布局、天气、分区与服务卡片下载为 JSON；已上传的图片会一并打包。<b>不包含账号、密码与会话</b></div>
            </div>
            <button class="btn small" id="set-export-config">导出</button>
          </div>
          <div class="reset-row">
            <div>
              <div class="reset-title">导入配置</div>
              <div class="reset-desc">从 JSON 文件恢复配置，覆盖当前设置、分区与服务卡片；<b>用户账号与密码不受影响</b>，导入前会二次确认</div>
            </div>
            <button class="btn small" id="set-import-config">导入</button>
          </div>
        </div>
        <input type="file" id="set-config-file" accept=".json,application/json" hidden>
        <div class="hint-note">导出的文件可用于换机迁移或升级前备份；导入后页面会自动重新载入。跨实例导入时，上传过的图片会作为新文件写入目标服务。</div>

        <div class="section-title">恢复默认</div>
        <div class="reset-box">
          <div class="reset-row">
            <div>
              <div class="reset-title">恢复面板设置</div>
              <div class="reset-desc">主题、背景、布局、天气、网页标识等全部回到默认值；<b>用户账号、服务卡片与分区保留</b></div>
            </div>
            <button class="btn small danger" id="set-reset-settings">恢复</button>
          </div>
          <div class="reset-row">
            <div>
              <div class="reset-title">清空全部内容</div>
              <div class="reset-desc">在恢复设置的基础上，<b>同时删除所有服务卡片与分区</b>（用户账号保留），不可撤销</div>
            </div>
            <button class="btn small danger" id="set-reset-all">清空</button>
          </div>
        </div>

        <div class="form-error" id="set-error"></div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="set-save">保存并全局生效</button>
      </div>
    </div>`);

  mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));

  /* 三选一配色：点色板即时预览；改自定义颜色时自动切到「自定义配色」 */
  const schemeBox = $('#set-scheme', mask);
  const schemeNameEl = $('#set-scheme-name', mask);
  const customBox = $('#set-theme-custom', mask);
  const colorInputs = COLOR_KEYS.map((_, i) => ({
    color: $(`#set-c${i + 1}`, mask), hex: $(`#set-c${i + 1}-hex`, mask)
  }));

  const customBaseSel = $('#set-custom-base', mask);
  function readScheme() {
    const scheme = schemeBox.querySelector('.swatch.active')?.dataset.scheme || 'light';
    const custom = Object.fromEntries(COLOR_KEYS.map((key, i) =>
      [key, normColor(colorInputs[i].color.value, DEFAULT_CUSTOM_COLOR[key])]));
    return { scheme, customBase: customBaseSel.value === 'dark' ? 'dark' : 'light', colors: { custom } };
  }
  const strengthEl = $('#set-strength', mask), strengthVal = $('#set-strength-val', mask);
  function previewTheme() {
    const d = readScheme();
    const meta = currentColors(d);
    const hexes = COLOR_KEYS.map(k => meta.colors[k]).join(' / ');
    schemeNameEl.textContent = d.scheme === 'custom'
      ? `自定义配色 · 主色 ${meta.colors.primary} / 卡片 ${meta.colors.card} / 按钮 ${meta.colors.button} / 文字 ${meta.colors.text} · ${meta.base === 'dark' ? '深色材质' : '明亮材质'}`
      : `${SCHEMES[d.scheme].name} · ${hexes} · ${meta.base === 'dark' ? '深色材质' : '明亮材质'}`;
    customBox.classList.toggle('hidden', d.scheme !== 'custom');
    applyTheme({ ...d, sectionStrength: +strengthEl.value });
  }
  strengthEl.addEventListener('input', () => { strengthVal.textContent = strengthEl.value + '%'; previewTheme(); });
  schemeBox.addEventListener('click', e => {
    const sw = e.target.closest('.swatch');
    if (!sw) return;
    $$('.swatch', mask).forEach(x => x.classList.remove('active'));
    sw.classList.add('active');
    previewTheme();
  });
  const pickCustom = () => {
    $$('.swatch', mask).forEach(x => x.classList.toggle('active', x.dataset.scheme === 'custom'));
    previewTheme();
  };
  colorInputs.forEach(({ color, hex }) => {
    color.addEventListener('input', () => { hex.value = color.value; pickCustom(); });
    hex.addEventListener('input', () => {
      if (!HEX_RE.test(hex.value.trim())) return;
      color.value = hex.value.trim().toLowerCase();
      pickCustom();
    });
  });
  customBaseSel.addEventListener('change', () => { pickCustom(); });
  previewTheme();

  /* 服务卡片文字 / 配色（全局默认）：拖动即时预览（只预览没单独设置过的卡片，避免覆盖单卡设置） */
  const gsStyle = bindStyleFields('gs', mask, s.layout || {}, null, () => {
    const v = gsStyle.read();
    $$('.svc-card:not([data-styled])').forEach(el => applyStyleVars(el, v));
  });
  // 网页标识：类型切换 + 实时预览
  const brandType = $('#set-brand-type', mask);
  const brandPreset = $('#set-brand-preset', mask);
  const brandName = $('#set-brand-name', mask);
  const brandThumb = $('#set-brand-thumb', mask);
  const brandPicker = bindImagePicker({
    fileBtn: $('#set-brand-pick', mask),
    fileInput: $('#set-brand-file', mask),
    urlInput: $('#set-brand-url', mask),
    previewEl: brandThumb,
    onChange: () => previewBrand()
  });
  brandPicker.setValue(s.brand?.iconImage || '');
  if (brandType.value === 'preset') brandThumb.innerHTML = window.PX_ICONS.render(brandPreset.value, 26);

  function previewBrand() {
    const isImg = brandType.value === 'image';
    $('#set-brand-preset-field', mask).classList.toggle('hidden', isImg);
    $('#set-brand-image-field', mask).classList.toggle('hidden', !isImg);
    if (!isImg) brandThumb.innerHTML = window.PX_ICONS.render(brandPreset.value, 26);
    applyBrand({
      brand: {
        name: brandName.value.trim() || DEFAULT_BRAND.name,
        iconType: brandType.value,
        iconPreset: brandPreset.value,
        iconImage: isImg ? brandPicker.getValue() : ''
      }
    });
  }
  brandType.addEventListener('change', previewBrand);
  brandPreset.addEventListener('change', previewBrand);
  brandName.addEventListener('input', previewBrand);
  $('#set-brand-clear', mask).addEventListener('click', () => { brandPicker.setValue(''); previewBrand(); });
  previewBrand();

  // 背景 / 滤镜：滑块与颜色实时预览，保存时才写入服务端
  const bgInput = $('#set-bg-url', mask);
  const bgColorEl = $('#set-bg-color', mask), bgColorHexEl = $('#set-bg-color-hex', mask);
  const readBgColor = () => normalizeHex(bgColorHexEl.value);
  const bgPicker = bindImagePicker({
    fileBtn: $('#set-bg-pick', mask),
    fileInput: $('#set-bg-file', mask),
    urlInput: bgInput,
    previewEl: $('#set-bg-thumb', mask),
    onChange: v => applyBackground({
      background: { image: safeBgImage(v), color: readBgColor(), blur: +$('#set-blur', mask).value, crt: +$('#set-crt', mask).value }
    })
  });
  bgPicker.setValue(safeBgImage(s.background?.image || ''));
  bgInput.addEventListener('input', () => {
    if (/^blob:/i.test(bgInput.value.trim())) toast('浏览器临时链接（blob:）刷新后会失效，请点「上传本地图片」', true);
  });
  $('#set-bg-clear', mask).addEventListener('click', () => {
    bgPicker.setValue('');
    applyBackground({ background: { image: '', color: readBgColor(), blur: +$('#set-blur', mask).value, crt: +$('#set-crt', mask).value } });
  });
  const previewBroadcastBackground = () => {
    applyBackground({
      background: {
        image: safeBgImage(bgPicker.getValue()),
        color: readBgColor(),
        blur: +$('#set-blur', mask).value,
        crt: +$('#set-crt', mask).value
      }
    });
  };
  bgColorEl.addEventListener('input', () => {
    bgColorHexEl.value = bgColorEl.value;
    previewBroadcastBackground();
  });
  bgColorHexEl.addEventListener('input', () => {
    const v = normalizeHex(bgColorHexEl.value);
    if (v) bgColorEl.value = v;
    previewBroadcastBackground();
  });
  bgColorHexEl.addEventListener('blur', () => {
    const v = normalizeHex(bgColorHexEl.value);
    if (v) bgColorHexEl.value = v;
  });
  $('#set-bg-color-clear', mask).addEventListener('click', () => {
    bgColorHexEl.value = '';
    previewBroadcastBackground();
  });
  const crtEl = $('#set-crt', mask), crtVal = $('#set-crt-val', mask);
  const blurEl = $('#set-blur', mask), blurVal = $('#set-blur-val', mask);
  crtEl.addEventListener('input', () => { crtVal.textContent = crtEl.value + '%'; previewBroadcastBackground(); });
  blurEl.addEventListener('input', () => { blurVal.textContent = blurEl.value + 'px'; previewBroadcastBackground(); });

  $('#set-save', mask).addEventListener('click', async () => {
    const scheme = readScheme();
    const isImgBrand = $('#set-brand-type', mask).value === 'image';
    const body = {
      brand: {
        name: $('#set-brand-name', mask).value.trim() || DEFAULT_BRAND.name,
        iconType: $('#set-brand-type', mask).value,
        iconPreset: $('#set-brand-preset', mask).value,
        iconImage: isImgBrand ? brandPicker.getValue() : ''
      },
      theme: {
        scheme: scheme.scheme,
        customBase: scheme.customBase,
        sectionStrength: +strengthEl.value,
        colors: { custom: scheme.colors.custom }
      },
      searchEngine: $('#set-engine', mask).value,
      background: {
        image: safeBgImage(bgPicker.getValue()),
        color: readBgColor(),
        blur: +blurEl.value,
        crt: +crtEl.value
      },
      sidebar: {
        showClock: $('#set-clock', mask).checked,
        showStatus: $('#set-status', mask).checked,
        time12h: $('#set-time12', mask).checked
      },
      layout: {
        columns: +$('#set-columns', mask).value,
        density: $('#set-density', mask).value,
        cardSize: $('#set-cardsize', mask).value,
        cardLayout: $('#set-cardlayout', mask).value,
        iconRatio: +$('#set-iconratio', mask).value,
        ...gsStyle.read()
      },
      weather: {
        enabled: $('#set-w-enable', mask).checked,
        city: $('#set-w-city', mask).value.trim(),
        unit: $('#set-w-unit', mask).value,
        source: $('#set-w-source', mask).value,
        latitude: $('#set-w-lat', mask).value === '' ? null : Number($('#set-w-lat', mask).value),
        longitude: $('#set-w-lon', mask).value === '' ? null : Number($('#set-w-lon', mask).value)
      }
    };
    try {
      const r = await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
      applySettings(r.settings);
      $('#search-engine').value = r.settings.searchEngine;
      closeModal();
      toast('设置已全局保存');
      loadWeather(true);
    } catch (e) { $('#set-error', mask).textContent = e.message; }
  });

  // 配置导出 / 导入
  const configStamp = () => {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  };
  $('#set-export-config', mask).addEventListener('click', async () => {
    try {
      const cfg = await api('/api/config/export');
      const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `changkx-panel-config-${configStamp()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      if (cfg.warnings?.length) toast('配置已导出（部分图片未包含，见文件 warnings）');
      else toast('配置已导出');
    } catch (e) { $('#set-error', mask).textContent = e.message; }
  });

  const configFile = $('#set-config-file', mask);
  $('#set-import-config', mask).addEventListener('click', () => configFile.click());
  configFile.addEventListener('change', async () => {
    const file = configFile.files?.[0];
    configFile.value = '';
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) { toast('配置文件超过 30MB，无法导入', true); return; }
    let cfg;
    try {
      cfg = JSON.parse(await file.text());
    } catch {
      toast('文件不是有效的 JSON 配置', true);
      return;
    }
    if (!cfg || typeof cfg !== 'object' || !cfg.settings || !Array.isArray(cfg.categories) || !Array.isArray(cfg.services)) {
      toast('配置结构不完整，缺少 settings / categories / services', true);
      return;
    }
    const catCount = cfg.categories.length, svcCount = cfg.services.length;
    const preview = openModal(`
      <div class="modal panel narrow">
        <div class="modal-head">
          <span class="title">⇩ 导入配置</span><div class="spacer"></div>
          <span class="close-x" data-close>✕</span>
        </div>
        <div class="modal-body">
          <div class="hint-note">文件：${esc(file.name)}（${(file.size / 1024).toFixed(1)} KB）</div>
          <div class="reset-box" style="margin-top:10px">
            <div class="reset-row"><div>
              <div class="reset-title">将恢复</div>
              <div class="reset-desc">${catCount} 个分区 · ${svcCount} 个服务卡片 · 全局设置与随包图片</div>
            </div></div>
            <div class="reset-row"><div>
              <div class="reset-title">将覆盖</div>
              <div class="reset-desc">当前的设置、分区与服务卡片。<b>此操作不可撤销；用户账号与密码不受影响。</b></div>
            </div></div>
          </div>
          <div class="form-error" id="cfg-error"></div>
        </div>
        <div class="modal-foot">
          <button class="btn" id="cfg-cancel">取消</button>
          <button class="btn primary" id="cfg-confirm">确认导入</button>
        </div>
      </div>`);
    preview.querySelector('.close-x').addEventListener('click', () => openSettingsModal());
    $('#cfg-cancel', preview).addEventListener('click', () => openSettingsModal());
    $('#cfg-confirm', preview).addEventListener('click', async () => {
      const errEl = $('#cfg-error', preview);
      errEl.textContent = '';
      try {
        const r = await api('/api/config/import', { method: 'POST', body: JSON.stringify(cfg) });
        closeModal();
        const b = await api('/api/bootstrap');
        await loadServices();
        applySettings(b.settings);
        $('#search-engine').value = b.settings.searchEngine;
        loadWeather(true);
        toast(`配置已导入：${r.categories} 个分区 / ${r.services} 个服务`);
        if (r.warnings?.length) console.warn('[配置导入]', r.warnings);
      } catch (e) { errEl.textContent = e.message; }
    });
  });

  // 恢复默认
  const doReset = async scope => {
    const tip = scope === 'all'
      ? '确定清空所有服务卡片与分区，并把面板设置恢复默认吗？此操作不可撤销。'
      : '确定把面板设置（主题 / 背景 / 布局 / 天气 / 网页标识）恢复为默认值吗？用户与服务不会受影响。';
    if (!confirm(tip)) return;
    try {
      const r = await api('/api/settings/reset', { method: 'POST', body: JSON.stringify({ scope }) });
      applySettings(r.settings);
      $('#search-engine').value = r.settings.searchEngine;
      closeModal();
      toast(scope === 'all' ? '已恢复默认并清空服务' : '面板设置已恢复默认');
      await loadServices();
      loadWeather(true);
    } catch (e) { $('#set-error', mask).textContent = e.message; }
  };
  $('#set-reset-settings', mask).addEventListener('click', () => doReset('settings'));
  $('#set-reset-all', mask).addEventListener('click', () => doReset('all'));

  // 图标占比：拖动即时预览
  const ratioGlobal = $('#set-iconratio', mask), ratioGlobalVal = $('#set-iconratio-val', mask);
  ratioGlobal.addEventListener('input', () => {
    ratioGlobalVal.textContent = ratioGlobal.value + '%';
    $$('.svc-card').forEach(c => c.style.setProperty('--icon-ratio', ratioGlobal.value + '%'));
  });

  // 取消 / 关闭时还原到已保存的背景、主题、网页标识与卡片效果
  mask.querySelectorAll('[data-close]').forEach(b =>
    b.addEventListener('click', () => {
      applyBackground(state.settings);
      applyTheme(state.settings.theme);
      applyBrand(state.settings);
      if (state.categories?.length) renderServices();
    }));
}

/* ---------------- 修改自己密码 + 用户菜单 ---------------- */
function openUserMenu() {
  const isAdmin = state.user?.role === 'admin';
  const mask = openModal(`
    <div class="modal panel narrow">
      <div class="modal-head">
        <span class="title">▣ ${esc(state.user.username)} · 账户</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div class="section-title">修改我的密码</div>
        <form id="form-passwd">
          <div class="field"><label>原密码</label>
            <input type="password" id="p-old" autocomplete="current-password" required></div>
          <div class="field"><label>新密码（至少 6 位）</label>
            <input type="password" id="p-new" autocomplete="new-password" required></div>
          <div class="form-error" id="p-error"></div>
          <button type="submit" class="btn primary">保存新密码</button>
        </form>
      </div>
      <div class="modal-foot">
        ${isAdmin ? '<button class="btn" id="m-users">用户管理</button><button class="btn" id="m-settings">面板设置</button>' : ''}
        <div class="spacer" style="flex:1"></div>
        <button class="btn danger" id="m-logout">退出登录</button>
      </div>
    </div>`);

  mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
  $('#form-passwd', mask).addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#p-error', mask);
    errEl.textContent = '';
    try {
      await api('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ oldPassword: $('#p-old', mask).value, newPassword: $('#p-new', mask).value })
      });
      toast('密码已修改');
      closeModal();
    } catch (e2) { errEl.textContent = e2.message; }
  });
  const logout = $('#m-logout', mask);
  if (logout) logout.addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.reload();
  });
  const mu = $('#m-users', mask);
  if (mu) mu.addEventListener('click', () => { closeModal(); openUsersModal(); });
  const ms = $('#m-settings', mask);
  if (ms) ms.addEventListener('click', () => { closeModal(); openSettingsModal(); });
}

/* ---------------- 顶栏按钮 ---------------- */
$('#user-chip').addEventListener('click', openUserMenu);
$('#btn-users').addEventListener('click', openUsersModal);
$('#btn-services-admin').addEventListener('click', openCategoryManager);
$('#btn-settings').addEventListener('click', openSettingsModal);
// 点击天气行强制刷新
$('#weather-row').addEventListener('click', e => {
  if (e.target.closest('#weather-loc')) return;   // 地点按钮单独处理
  $('#weather-text').innerHTML = '<span class="w-meta">刷新中…</span>';
  loadWeather(true);
});
$('#weather-loc').addEventListener('click', e => {
  e.stopPropagation();
  openWeatherLocationModal();
});

/* ---------------- 更换天气地点 ---------------- */
const QUICK_CITIES = ['北京', '上海', '广州', '深圳', '杭州', '成都', '西安', '武汉', '南京', '重庆', '长沙', '青岛'];

function openWeatherLocationModal() {
  const w = state.settings?.weather || {};
  const mask = openModal(`
    <div class="modal panel narrow">
      <div class="modal-head">
        <span class="title">◈ 更换天气地点</span><div class="spacer"></div>
        <span class="close-x" data-close>✕</span>
      </div>
      <div class="modal-body">
        <div class="field"><label>搜索城市 / 地区</label>
          <div class="slider-row" style="grid-template-columns:1fr 72px">
            <input type="text" id="loc-q" placeholder="例如：杭州 / 深圳 / Tokyo" value="${esc(w.city || '')}">
            <button class="btn small primary" id="loc-search">搜索</button>
          </div>
        </div>
        <div class="loc-chips" id="loc-chips">
          ${QUICK_CITIES.map(c => `<button type="button" data-city="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
        <div class="section-title">按省份选择（内置地名库，坐标精确）</div>
        <div class="loc-chips" id="loc-provinces"><span class="loc-item" data-none>加载中…</span></div>
        <div class="loc-list" id="loc-list"><div class="loc-item" data-none>输入地名后点搜索，或点上方快捷城市 / 省份</div></div>

        <div class="settings-grid2" style="margin-top:12px">
          <div class="field"><label>纬度（留空则用城市名解析）</label>
            <input type="number" step="0.0001" id="loc-lat" value="${w.latitude ?? ''}" placeholder="39.9042"></div>
          <div class="field"><label>经度</label>
            <input type="number" step="0.0001" id="loc-lon" value="${w.longitude ?? ''}" placeholder="116.4074"></div>
        </div>
        <div class="settings-grid2">
          <div class="field"><label>地点名称（显示用）</label>
            <input type="text" id="loc-name" value="${esc(w.city || '')}" placeholder="北京"></div>
          <div class="field"><label>温度单位</label>
            <select id="loc-unit">
              <option value="celsius" ${(w.unit || 'celsius') === 'celsius' ? 'selected' : ''}>摄氏度 °C</option>
              <option value="fahrenheit" ${w.unit === 'fahrenheit' ? 'selected' : ''}>华氏度 °F</option>
            </select></div>
        </div>
        <div class="img-preview">
          <button class="btn small" id="loc-geo">使用我的当前位置</button>
          <button class="btn small danger" id="loc-clear-coord">清除经纬度</button>
        </div>
        <div class="hint-note" id="loc-resolved">当前解析：${esc(w.city || '未设置')}</div>
        <div class="form-error" id="loc-error"></div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="loc-save">保存并刷新</button>
      </div>
    </div>`);

  const errEl = $('#loc-error', mask);
  const listEl = $('#loc-list', mask);
  const qEl = $('#loc-q', mask);
  const nameEl = $('#loc-name', mask);
  const latEl = $('#loc-lat', mask);
  const lonEl = $('#loc-lon', mask);
  const resolvedEl = $('#loc-resolved', mask);

  mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));

  const pick = item => {
    latEl.value = item.latitude;
    lonEl.value = item.longitude;
    nameEl.value = item.name;
    qEl.value = item.name;
    resolvedEl.textContent =
      `已选择：${item.label || item.name}（${item.latitude}, ${item.longitude}）` +
      `${item.source === 'local' ? ' · 内置地名库' : item.source === 'geo' ? ' · 在线地理编码' : ''}`;
  };

  const renderResults = (results, emptyText) => {
    if (!results?.length) {
      listEl.innerHTML = `<div class="loc-item" data-none>${esc(emptyText || '没有找到匹配的地名')}</div>`;
      return;
    }
    listEl.innerHTML = results.map(x =>
      `<button type="button" class="loc-item" data-lat="${x.latitude}" data-lon="${x.longitude}" ` +
      `data-name="${esc(x.name)}" data-label="${esc(x.label || x.name)}" data-source="${esc(x.source || '')}">` +
      `${esc(x.label || x.name)}` +
      `<span class="loc-sub">${esc(x.sub || (x.latitude + ', ' + x.longitude))}` +
      `${x.source === 'local' ? ' · 内置地名库' : x.source === 'geo' ? ' · 在线' : ''}</span></button>`).join('');
    [...listEl.children].forEach(btn => {
      if (btn.dataset.lat === undefined) return;
      btn.addEventListener('click', () => pick({
        latitude: btn.dataset.lat,
        longitude: btn.dataset.lon,
        name: btn.dataset.name,
        label: btn.dataset.label,
        source: btn.dataset.source
      }));
    });
  };

  const search = async () => {
    const q = qEl.value.trim();
    if (!q) { errEl.textContent = '请输入地名'; return; }
    errEl.textContent = '';
    listEl.innerHTML = '<div class="loc-item" data-none>搜索中…</div>';
    try {
      const r = await api('/api/weather/search?q=' + encodeURIComponent(q));
      renderResults(r.results, '没有找到匹配的地名，可试试更完整的名称（如「杭州市」）');
    } catch (e) { errEl.textContent = e.message; listEl.innerHTML = '<div class="loc-item" data-none>搜索失败</div>'; }
  };

  // 省份快捷选择
  const provEl = $('#loc-provinces', mask);
  api('/api/weather/provinces').then(r => {
    provEl.innerHTML = (r.provinces || []).map(p =>
      `<button type="button" data-province="${esc(p)}">${esc(p)}</button>`).join('') ||
      '<span class="loc-item" data-none>无</span>';
    [...provEl.querySelectorAll('button')].forEach(btn => {
      btn.addEventListener('click', async () => {
        errEl.textContent = '';
        listEl.innerHTML = '<div class="loc-item" data-none>加载中…</div>';
        try {
          const r2 = await api('/api/weather/cities?province=' + encodeURIComponent(btn.dataset.province));
          renderResults(r2.cities, `${btn.dataset.province} 暂无收录城市`);
        } catch (e2) { errEl.textContent = e2.message; }
      });
    });
  }).catch(() => { provEl.innerHTML = '<span class="loc-item" data-none>省份列表加载失败</span>'; });

  $('#loc-search', mask).addEventListener('click', search);
  qEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  $('#loc-chips', mask).addEventListener('click', e => {
    const btn = e.target.closest('button[data-city]');
    if (!btn) return;
    qEl.value = btn.dataset.city;
    nameEl.value = btn.dataset.city;
    latEl.value = ''; lonEl.value = '';
    search();
  });
  $('#loc-clear-coord', mask).addEventListener('click', () => { latEl.value = ''; lonEl.value = ''; });
  $('#loc-geo', mask).addEventListener('click', () => {
    if (!navigator.geolocation) { errEl.textContent = '当前浏览器不支持定位'; return; }
    errEl.textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(pos => {
      latEl.value = pos.coords.latitude.toFixed(4);
      lonEl.value = pos.coords.longitude.toFixed(4);
      if (!nameEl.value.trim()) nameEl.value = '我的位置';
      errEl.textContent = '';
    }, () => { errEl.textContent = '定位失败或被拒绝（非 HTTPS 站点通常不可用）'; }, { timeout: 8000 });
  });

  $('#loc-save', mask).addEventListener('click', async () => {
    const numOrNull = v => (v === '' || v === null) ? null : Number(v);
    try {
      const r = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          weather: {
            enabled: true,
            city: nameEl.value.trim(),
            unit: $('#loc-unit', mask).value,
            latitude: numOrNull(latEl.value),
            longitude: numOrNull(lonEl.value)
          }
        })
      });
      applySettings(r.settings);
      closeModal();
      toast('地点已更新');
      loadWeather(true);
    } catch (e) { errEl.textContent = e.message; }
  });
}

/* ---------------- ESC 关闭弹窗 ---------------- */
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ---------------- 启动 ---------------- */
boot();
