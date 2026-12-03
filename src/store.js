/**
 * store.js - JSON 文件持久化存储
 * 所有数据（用户、服务、设置、会话）保存到 /data/db.json，
 * 原子写入（先写临时文件再 rename），保证断电不损坏数据。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.CHANGKX_PANEL_DATA_DIR || process.env.PIXELNAS_DATA_DIR
  || path.join(__dirname, '..', 'data'); // 旧变量名保留兼容
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

const DEFAULTS = {
  users: [],      // { id, username, passwordHash, role: 'admin'|'user', createdAt }
  categories: [], // { id, name, order, settings: { columns, density, cardSize, cardLayout, iconScale, iconRatio, 文字/配色覆盖 } }
  services: [],   // { id, name, desc, url, icon, iconType, iconImage, iconScale, categoryId, order, enabled,
                  //   nameSize, nameColor, descSize, descColor, cardBg, cardBorder }
  settings: {
    // 网页标识：浏览器标签标题 + 网站图标
    brand: { name: 'changkx-panel', iconType: 'preset', iconPreset: 'gamepad', iconImage: '' },
    // 三选一配色：scheme = light / dark / custom；四色分工见前端 SCHEMES
    // 主色 primary=分区底色，card=卡片色，button=按钮色，text=文字与图标色
    // sectionStrength = 主色在分区底色中的占比（0-100，100 即纯主色）
    theme: {
      scheme: 'light',
      customBase: 'light',
      sectionStrength: 100,
      colors: {
        custom: { primary: '#cdd6ee', card: '#f6f8fc', button: '#6d5dfc', text: '#3d4451' }
      }
    },
    searchEngine: 'google',
    sidebar: { showStatus: true, showClock: true, time12h: false },
    layout: {
      columns: 3,
      density: 'comfortable',
      cardSize: 'medium',
      cardLayout: 'horizontal',
      iconRatio: 25,
      // 服务卡片文字 / 配色的全局默认值（null / 留空表示跟随主题）
      nameSize: null, nameColor: null, descSize: null, descColor: null,
      cardBg: null, cardBorder: null
    },
    background: { image: '', color: '', blur: 0, crt: 0 },
    weather: {
      enabled: true,
      city: '北京',
      latitude: null,
      longitude: null,
      unit: 'celsius',
      source: 'auto'      // auto | open-meteo | wttr
    },
    performance: { autoRefresh: true }
  },
  sessions: {},   // token -> { userId, createdAt }
  meta: { initialized: false }
};

// 卡片布局 / 大小 / 分页的合法取值
const CARD_VALUES = {
  cardSize: ['small', 'medium', 'large'],
  cardLayout: ['horizontal', 'vertical']
};

// 三套配色方案（明亮 / 暗色 / 自定义），四色键
const SCHEME_KEYS = ['light', 'dark', 'custom'];
const COLOR_KEYS = ['primary', 'card', 'button', 'text'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const FONT_SIZE_MIN = 8, FONT_SIZE_MAX = 48;

/** 颜色值：只接受 #rrggbb；空 / 非法一律存 null（null 表示「继承上一级」，?? 可正确跳过） */
function sanitizeColor(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return HEX_RE.test(s) ? s.toLowerCase() : null;
}

/** 字号：空 / null 表示继承，其余收敛到 8-48px */
function sanitizeFontSize(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)));
}

/** 服务卡片 / 分区 / 全局共用的文字与配色字段 */
function sanitizeStyleFields(src, out) {
  if (src.nameSize !== undefined) out.nameSize = sanitizeFontSize(src.nameSize);
  if (src.nameColor !== undefined) out.nameColor = sanitizeColor(src.nameColor);
  if (src.descSize !== undefined) out.descSize = sanitizeFontSize(src.descSize);
  if (src.descColor !== undefined) out.descColor = sanitizeColor(src.descColor);
  if (src.cardBg !== undefined) out.cardBg = sanitizeColor(src.cardBg);
  if (src.cardBorder !== undefined) out.cardBorder = sanitizeColor(src.cardBorder);
  return out;
}

/* ---------- 配置导出 / 导入 ----------
   配置文件只包含「面板配置」：全局设置 + 分区 + 服务卡片（含上传图片）。
   用户账号、密码哈希与会话一律不导出，导入也不会触碰，避免凭据泄露。 */
const CONFIG_VERSION = 1;
const CONFIG_ASSET_LIMIT = 20 * 1024 * 1024; // 导出文件内嵌图片总量上限
const ASSET_PATH_RE = /^\/api\/assets\/([\w.-]+)$/;
const ASSET_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp'
};

function boundedText(v, max, dflt) {
  const s = String(v ?? '').trim().slice(0, max);
  return s || dflt;
}
function boundedInt(v, min, max, dflt) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt;
}
function assetToDataUrl(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ASSET_MIME[ext] || 'application/octet-stream';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

let db = null;

function uid() {
  return crypto.randomUUID();
}

const MAX_ASSET_BYTES = 8 * 1024 * 1024; // 单张图片上限 8MB

/**
 * 把 base64 data URL 落盘为 /data/uploads/ 下的文件，返回可访问路径。
 * 非 data URL 原样返回（通常是 http(s) 网络图片）。
 */
function resolveAsset(value) {
  if (typeof value !== 'string') return '';
  if (!value.startsWith('data:')) return value.trim();
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s.exec(value);
  if (!m) throw new Error('图片格式不支持，仅接受图片文件的 base64 数据');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_ASSET_BYTES) throw new Error('图片过大，请控制在 8MB 以内');
  const ext = (m[1].split('/')[1] || 'png').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'bin';
  const name = `asset-${crypto.randomBytes(6).toString('hex')}.${ext.toLowerCase()}`;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return `/api/assets/${name}`;
}

function load() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = {
        ...structuredClone(DEFAULTS),
        ...raw,
        settings: { ...structuredClone(DEFAULTS.settings), ...(raw.settings || {}) },
        meta: { ...DEFAULTS.meta, ...(raw.meta || {}) }
      };
      // 深合并 settings 子对象
      db.settings.brand = { ...DEFAULTS.settings.brand, ...(raw.settings?.brand || {}) };
      // 旧默认品牌名迁移到新项目名（用户自定义的名称不受影响）
      if (db.settings.brand.name === 'Bansbr-Panel') {
        db.settings.brand.name = DEFAULTS.settings.brand.name;
      }
      db.settings.theme = {
        ...structuredClone(DEFAULTS.settings.theme),
        ...(raw.settings?.theme || {}),
        colors: {
          custom: { ...DEFAULTS.settings.theme.colors.custom, ...(raw.settings?.theme?.colors?.custom || {}) }
        }
      };
      db.settings.sidebar = { ...DEFAULTS.settings.sidebar, ...(raw.settings?.sidebar || {}) };
      db.settings.layout = { ...DEFAULTS.settings.layout, ...(raw.settings?.layout || {}) };
      db.settings.background = { ...DEFAULTS.settings.background, ...(raw.settings?.background || {}) };
      db.settings.performance = { ...DEFAULTS.settings.performance, ...(raw.settings?.performance || {}) };
      db.settings.weather = { ...DEFAULTS.settings.weather, ...(raw.settings?.weather || {}) };
    } catch (e) {
      console.error('[store] db.json 解析失败，使用默认数据:', e.message);
      db = structuredClone(DEFAULTS);
    }
  } else {
    db = structuredClone(DEFAULTS);
  }
  migrate();
  return db;
}

/** 旧数据 / 空数据 补齐：确保至少有一个分区，所有服务都归属某个分区 */
function migrate() {
  let dirty = false;
  db.categories = Array.isArray(db.categories) ? db.categories : [];
  if (!db.categories.length) {
    db.categories.push({ id: uid(), name: '默认分区', order: 1, settings: {} });
    dirty = true;
  }
  // 主题配色：旧双色结构（accent / mode / custom）→ 三选一四色结构
  const th = db.settings.theme;
  if (th && (th.accent !== undefined || th.mode !== undefined || !th.scheme)) {
    const dark = th.mode === 'dark';
    const isCustom = th.accent === 'custom';
    th.scheme = isCustom ? 'custom' : (dark ? 'dark' : 'light');
    if (!Number.isFinite(+th.sectionStrength)) th.sectionStrength = 100;
    if (isCustom) {
      const old = th.custom || {};
      const cc = th.colors.custom;
      // 旧辅色（分区底色）→ 主色；旧主色（强调/按钮）→ 按钮色
      if (HEX_RE.test(String(old.secondary || ''))) cc.primary = old.secondary.toLowerCase();
      if (HEX_RE.test(String(old.primary || ''))) cc.button = old.primary.toLowerCase();
      // 旧明暗模式 → 自定义材质（手动字段），保留原来的明暗观感
      th.customBase = dark ? 'dark' : 'light';
    }
    delete th.accent; delete th.mode; delete th.custom;
    dirty = true;
  }
  const fallbackId = [...db.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0].id;
  for (const s of db.services) {
    if (!s.categoryId || !db.categories.some(c => c.id === s.categoryId)) {
      s.categoryId = fallbackId;
      dirty = true;
    }
    if (s.iconType === undefined) { s.iconType = 'preset'; s.iconImage = ''; dirty = true; }
  }
  if (dirty) persist();
}

function persist() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function get() {
  if (!db) load();
  return db;
}

/* ---------- 用户 ---------- */
function listUsers() {
  return get().users.map(({ passwordHash, ...u }) => u);
}
function findUserByUsername(username) {
  return get().users.find(u => u.username === username);
}
function findUserById(id) {
  return get().users.find(u => u.id === id);
}
function createUser({ username, passwordHash, role }) {
  const user = {
    id: uid(),
    username,
    passwordHash,
    role: role === 'admin' ? 'admin' : 'user',
    createdAt: Date.now()
  };
  get().users.push(user);
  persist();
  const { passwordHash: _p, ...safe } = user;
  return safe;
}
function updateUser(id, patch) {
  const user = findUserById(id);
  if (!user) return null;
  if (patch.username !== undefined) user.username = patch.username;
  if (patch.passwordHash !== undefined) user.passwordHash = patch.passwordHash;
  if (patch.role !== undefined) user.role = patch.role === 'admin' ? 'admin' : 'user';
  persist();
  const { passwordHash: _p, ...safe } = user;
  return safe;
}
function deleteUser(id) {
  const d = get();
  const idx = d.users.findIndex(u => u.id === id);
  if (idx === -1) return false;
  d.users.splice(idx, 1);
  // 清掉该用户的会话
  for (const [token, s] of Object.entries(d.sessions)) {
    if (s.userId === id) delete d.sessions[token];
  }
  persist();
  return true;
}
function userCount() {
  return get().users.length;
}

/* ---------- 会话 ---------- */
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  get().sessions[token] = { userId, createdAt: Date.now() };
  persist();
  return token;
}
function getSession(token) {
  if (!token) return null;
  return get().sessions[token] || null;
}
function destroySession(token) {
  if (token && get().sessions[token]) {
    delete get().sessions[token];
    persist();
  }
}

/* ---------- 分类分区 ---------- */
function listCategories() {
  return [...get().categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
function findCategory(id) {
  return get().categories.find(c => c.id === id);
}
function createCategory({ name, settings }) {
  const d = get();
  const maxOrder = d.categories.reduce((m, c) => Math.max(m, c.order ?? 0), 0);
  const cat = {
    id: uid(),
    name: String(name || '新分区').slice(0, 40),
    order: maxOrder + 1,
    settings: sanitizeCategorySettings(settings)
  };
  d.categories.push(cat);
  persist();
  return cat;
}
/** 分区个性化设置：未配置的项留空表示继承全局 */
function sanitizeCategorySettings(s) {
  const src = s || {};
  const out = {};
  if (src.columns !== undefined && src.columns !== '') out.columns = Math.min(6, Math.max(1, +src.columns || 3));
  if (src.density) out.density = src.density === 'compact' ? 'compact' : 'comfortable';
  if (src.cardSize && CARD_VALUES.cardSize.includes(src.cardSize)) out.cardSize = src.cardSize;
  if (src.cardLayout && CARD_VALUES.cardLayout.includes(src.cardLayout)) out.cardLayout = src.cardLayout;
  if (src.iconScale !== undefined && src.iconScale !== '') out.iconScale = Math.min(64, Math.max(12, +src.iconScale || 28));
  if (src.iconRatio !== undefined && src.iconRatio !== '') out.iconRatio = Math.min(70, Math.max(15, +src.iconRatio || 25));
  // 分区级「文字 / 卡片配色」默认值，未配置则继承全局
  sanitizeStyleFields(src, out);
  return out;
}
function updateCategory(id, patch) {
  const cat = findCategory(id);
  if (!cat) return null;
  if (patch.name !== undefined) cat.name = String(patch.name).slice(0, 40) || cat.name;
  if (patch.settings !== undefined) cat.settings = sanitizeCategorySettings(patch.settings);
  persist();
  return cat;
}
function deleteCategory(id) {
  const d = get();
  const idx = d.categories.findIndex(c => c.id === id);
  if (idx === -1) return false;
  if (d.categories.length <= 1) return false; // 至少保留一个分区
  d.categories.splice(idx, 1);
  const rest = listCategories();
  const fallback = rest[0].id;
  d.services.forEach(s => { if (s.categoryId === id) s.categoryId = fallback; });
  persist();
  return true;
}
function reorderCategories(orderedIds) {
  const d = get();
  orderedIds.forEach((id, i) => {
    const c = d.categories.find(x => x.id === id);
    if (c) c.order = i + 1;
  });
  persist();
  return listCategories();
}

/* ---------- 服务卡片 ---------- */
function listServices() {
  return [...get().services].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
function createService(data) {
  const d = get();
  const maxOrder = d.services.reduce((m, s) => Math.max(m, s.order ?? 0), 0);
  const svc = {
    id: uid(),
    name: String(data.name || '未命名服务').slice(0, 50),
    desc: String(data.desc || '').slice(0, 100),
    url: String(data.url || '').slice(0, 500),
    icon: String(data.icon || 'link').slice(0, 30),
    iconType: data.iconType === 'image' ? 'image' : 'preset',
    iconImage: resolveAsset(data.iconImage || ''),
    iconScale: Math.min(64, Math.max(12, Number(data.iconScale) || 28)),
    // 单卡尺寸：横向占几列（1-6），纵向占几行（1-6）
    colSpan: Math.min(6, Math.max(1, Number(data.colSpan) || 1)),
    rowSpan: Math.min(6, Math.max(1, Number(data.rowSpan) || 1)),
    categoryId: data.categoryId && findCategory(data.categoryId) ? data.categoryId : listCategories()[0].id,
    order: Number.isFinite(+data.order) ? +data.order : maxOrder + 1,
    enabled: data.enabled !== false
  };
  // 单卡文字与配色（留空 = 继承分区 / 全局）
  sanitizeStyleFields(data, svc);
  d.services.push(svc);
  persist();
  return svc;
}
function updateService(id, patch) {
  const svc = get().services.find(s => s.id === id);
  if (!svc) return null;
  for (const key of ['name', 'desc', 'url', 'icon']) {
    if (patch[key] !== undefined) svc[key] = String(patch[key]).slice(0, key === 'url' ? 500 : 100);
  }
  if (patch.iconType !== undefined) svc.iconType = patch.iconType === 'image' ? 'image' : 'preset';
  if (patch.iconImage !== undefined) svc.iconImage = resolveAsset(patch.iconImage || '');
  if (patch.iconScale !== undefined) svc.iconScale = Math.min(64, Math.max(12, Number(patch.iconScale) || 28));
  if (patch.colSpan !== undefined) svc.colSpan = Math.min(6, Math.max(1, Number(patch.colSpan) || 1));
  if (patch.rowSpan !== undefined) svc.rowSpan = Math.min(6, Math.max(1, Number(patch.rowSpan) || 1));
  if (patch.categoryId !== undefined && findCategory(patch.categoryId)) svc.categoryId = patch.categoryId;
  if (patch.order !== undefined && Number.isFinite(+patch.order)) svc.order = +patch.order;
  if (patch.enabled !== undefined) svc.enabled = !!patch.enabled;
  sanitizeStyleFields(patch, svc);
  persist();
  return svc;
}
function deleteService(id) {
  const d = get();
  const idx = d.services.findIndex(s => s.id === id);
  if (idx === -1) return false;
  d.services.splice(idx, 1);
  persist();
  return true;
}
function reorderServices(orderedIds) {
  const d = get();
  orderedIds.forEach((id, i) => {
    const svc = d.services.find(s => s.id === id);
    if (svc) svc.order = i + 1;
  });
  persist();
  return listServices();
}

/* ---------- 设置 ---------- */
function getSettings() {
  return structuredClone(get().settings);
}
function updateSettings(patch) {
  const s = get().settings;
  if (patch.brand) {
    const b = patch.brand;
    const next = { ...s.brand };
    if (b.name !== undefined) next.name = String(b.name || '').trim().slice(0, 40) || DEFAULTS.settings.brand.name;
    if (b.iconType !== undefined) next.iconType = b.iconType === 'image' ? 'image' : 'preset';
    if (b.iconPreset !== undefined) next.iconPreset = String(b.iconPreset || '').slice(0, 30) || 'gamepad';
    if (b.iconImage !== undefined) next.iconImage = resolveAsset(b.iconImage || '');
    s.brand = next;
  }
  if (patch.theme) {
    const t = patch.theme;
    const defCustom = DEFAULTS.settings.theme.colors.custom;
    const next = {
      scheme: SCHEME_KEYS.includes(String(t.scheme)) ? String(t.scheme)
        : (SCHEME_KEYS.includes(String(s.theme.scheme)) ? s.theme.scheme : 'light'),
      customBase: t.customBase === 'dark' ? 'dark'
        : (t.customBase === 'light' ? 'light'
          : (s.theme.customBase === 'dark' ? 'dark' : DEFAULTS.settings.theme.customBase)),
      sectionStrength: DEFAULTS.settings.theme.sectionStrength,
      colors: { custom: { ...(s.theme.colors?.custom || defCustom) } }
    };
    if (t.sectionStrength !== undefined) {
      const n = Number(t.sectionStrength);
      next.sectionStrength = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : DEFAULTS.settings.theme.sectionStrength;
    } else if (Number.isFinite(+s.theme.sectionStrength)) {
      next.sectionStrength = Math.min(100, Math.max(0, Math.round(+s.theme.sectionStrength)));
    }
    if (t.colors?.custom) {
      for (const k of COLOR_KEYS) {
        if (t.colors.custom[k] !== undefined) {
          next.colors.custom[k] = sanitizeColor(t.colors.custom[k]) || defCustom[k];
        }
      }
    }
    s.theme = next;
  }
  if (patch.sidebar) s.sidebar = { ...s.sidebar, ...patch.sidebar };
  if (patch.layout) {
    const L = patch.layout;
    const next = { ...s.layout };
    if (L.columns !== undefined) next.columns = Math.min(6, Math.max(1, +L.columns || 3));
    if (L.density) next.density = L.density === 'compact' ? 'compact' : 'comfortable';
    if (L.cardSize && CARD_VALUES.cardSize.includes(L.cardSize)) next.cardSize = L.cardSize;
    if (L.cardLayout && CARD_VALUES.cardLayout.includes(L.cardLayout)) next.cardLayout = L.cardLayout;
    if (L.iconRatio !== undefined) next.iconRatio = Math.min(70, Math.max(15, Number(L.iconRatio) || 25));
    // 服务卡片文字 / 配色的全局默认值
    sanitizeStyleFields(L, next);
    s.layout = next;
  }
  if (patch.searchEngine !== undefined) s.searchEngine = String(patch.searchEngine);
  if (patch.background) {
    const b = patch.background;
    const next = { ...s.background };
    if (b.image !== undefined) next.image = resolveAsset(b.image || '');
    // 纯色背景：非法 / 空值存 ''，表示继承主题基底（不用 null，避免 ?? 判断踩空串）
    if (b.color !== undefined) next.color = sanitizeColor(b.color) || '';
    if (b.blur !== undefined) next.blur = Math.min(40, Math.max(0, Number(b.blur) || 0));
    if (b.crt !== undefined) next.crt = Math.min(100, Math.max(0, Number(b.crt) || 0));
    s.background = next;
  }
  if (patch.performance) s.performance = { ...s.performance, ...patch.performance };
  if (patch.weather) {
    const w = patch.weather;
    const next = { ...s.weather };
    if (w.enabled !== undefined) next.enabled = !!w.enabled;
    if (w.city !== undefined) next.city = String(w.city || '').slice(0, 60);
    if (w.unit !== undefined) next.unit = w.unit === 'fahrenheit' ? 'fahrenheit' : 'celsius';
    if (w.source !== undefined) {
      next.source = ['auto', 'open-meteo', 'wttr'].includes(String(w.source)) ? String(w.source) : 'auto';
    }
    if (w.latitude !== undefined) {
      const v = Number(w.latitude);
      next.latitude = (w.latitude === '' || w.latitude === null) ? null : (Number.isFinite(v) ? Math.max(-90, Math.min(90, v)) : null);
    }
    if (w.longitude !== undefined) {
      const v = Number(w.longitude);
      next.longitude = (w.longitude === '' || w.longitude === null) ? null : (Number.isFinite(v) ? Math.max(-180, Math.min(180, v)) : null);
    }
    s.weather = next;
  }
  persist();
  return structuredClone(s);
}

/**
 * 恢复默认。
 * @param {string} scope 'settings' 仅重置设置（保留用户 / 服务 / 分区）
 *                       'all'      重置设置 + 清空所有服务与分区（保留用户账号）
 */
function resetSettings(scope) {
  const d = get();
  d.settings = structuredClone(DEFAULTS.settings);
  if (scope === 'all') {
    d.services = [];
    d.categories = [];
    migrate();   // 至少保留一个分区
  }
  persist();
  return { settings: structuredClone(d.settings), services: d.services.length, categories: d.categories.length };
}

/* ---------- 配置导出 / 导入实现 ---------- */

/** 导出当前面板配置；上传过的图片内嵌为 data URL，便于跨实例迁移 */
function exportConfig() {
  const d = get();
  const settings = structuredClone(d.settings);
  const categories = structuredClone(d.categories);
  const services = structuredClone(d.services);

  const refs = new Set();
  const collect = v => { if (ASSET_PATH_RE.test(String(v || ''))) refs.add(String(v)); };
  collect(settings.brand?.iconImage);
  collect(settings.background?.image);
  services.forEach(s => collect(s.iconImage));

  const assets = {};
  const skipped = [];
  let total = 0;
  for (const ref of refs) {
    const name = ASSET_PATH_RE.exec(ref)[1];
    const file = path.join(UPLOAD_DIR, name);
    try {
      if (!fs.existsSync(file)) { skipped.push(ref); continue; }
      const size = fs.statSync(file).size;
      if (total + size > CONFIG_ASSET_LIMIT) { skipped.push(ref); continue; }
      total += size;
      assets[ref] = assetToDataUrl(file);
    } catch (e) {
      skipped.push(ref);
    }
  }
  const warnings = [];
  if (skipped.length) warnings.push('以下图片未包含在导出文件中（文件缺失或总量超过 20MB）：' + skipped.join('、'));
  return {
    app: 'changkx-panel',
    version: CONFIG_VERSION,
    exportedAt: new Date().toISOString(),
    settings, categories, services, assets, warnings
  };
}

/** 把配置文件里的图片引用还原成本地资产路径 */
function resolveImportedImage(value, assets, label, warnings) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^data:image\//i.test(raw)) {
    try { return resolveAsset(raw); }
    catch (e) { warnings.push(`${label}：${e.message}`); return ''; }
  }
  const m = ASSET_PATH_RE.exec(raw);
  if (m) {
    const embedded = assets[raw];
    if (embedded) {
      try { return resolveAsset(embedded); }
      catch (e) { warnings.push(`${label}：${e.message}`); return ''; }
    }
    if (fs.existsSync(path.join(UPLOAD_DIR, m[1]))) return raw; // 同一实例内的原文件仍可用
    warnings.push(`${label}：图片未随配置导出，已清除`);
    return '';
  }
  if (/^https?:\/\//i.test(raw)) return raw.slice(0, 500);
  warnings.push(`${label}：图片地址无效，已清除`);
  return '';
}

/** 导入配置：校验 → 清洗 → 原子替换；失败时回滚，用户与会话不受影响 */
function importConfig(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('配置文件格式不正确');
  }
  if (payload.app && !['changkx-panel', 'pixelnas'].includes(String(payload.app))) {
    throw new Error('这不是 changkx-panel 的配置文件');
  }
  const srcSettings = payload.settings;
  const srcCats = payload.categories;
  const srcSvcs = payload.services;
  if (!srcSettings || typeof srcSettings !== 'object' || Array.isArray(srcSettings)) {
    throw new Error('配置缺少 settings 对象');
  }
  if (!Array.isArray(srcCats) || !Array.isArray(srcSvcs)) {
    throw new Error('配置缺少 categories / services 数组');
  }
  if (srcCats.length > 200 || srcSvcs.length > 1000) {
    throw new Error('配置文件内容超出限制（分区最多 200、服务最多 1000）');
  }

  const warnings = [];
  const assets = (payload.assets && typeof payload.assets === 'object' && !Array.isArray(payload.assets))
    ? payload.assets : {};

  // 设置：只接受已知字段，图片先还原再交给 updateSettings 做原有校验
  const patch = {};
  for (const key of ['brand', 'theme', 'searchEngine', 'sidebar', 'layout', 'background', 'performance', 'weather']) {
    if (srcSettings[key] !== undefined) patch[key] = srcSettings[key];
  }
  if (patch.brand && typeof patch.brand === 'object') {
    patch.brand = { ...patch.brand, iconImage: resolveImportedImage(patch.brand.iconImage, assets, '网站图标', warnings) };
  }
  if (patch.background && typeof patch.background === 'object') {
    patch.background = { ...patch.background, image: resolveImportedImage(patch.background.image, assets, '背景图', warnings) };
  }
  if (patch.sidebar && typeof patch.sidebar === 'object') {
    const w = patch.sidebar;
    patch.sidebar = { showClock: w.showClock !== false, showStatus: w.showStatus !== false, time12h: !!w.time12h };
  }
  if (patch.performance && typeof patch.performance === 'object') {
    patch.performance = { autoRefresh: patch.performance.autoRefresh !== false };
  }

  // 分区：保留原 ID（便于同源恢复），冲突或缺失时重新生成
  const cats = [];
  const catIdMap = new Map();
  const usedCatIds = new Set();
  srcCats.forEach((c, i) => {
    if (!c || typeof c !== 'object') return;
    const oldId = String(c.id ?? '');
    let id = oldId.slice(0, 80);
    if (!id || usedCatIds.has(id)) id = uid();
    usedCatIds.add(id);
    catIdMap.set(oldId, id);
    cats.push({
      id,
      name: boundedText(c.name, 40, '新分区'),
      order: i + 1,
      settings: sanitizeCategorySettings(c.settings)
    });
  });
  if (!cats.length) cats.push({ id: uid(), name: '默认分区', order: 1, settings: {} });
  const fallbackCatId = cats[0].id;

  // 服务：分区引用按 ID 映射，失效时并入第一个分区；URL 仅接受 http(s)
  const svcs = [];
  const usedSvcIds = new Set();
  srcSvcs.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    let id = String(s.id ?? '').slice(0, 80);
    if (!id || usedSvcIds.has(id)) id = uid();
    usedSvcIds.add(id);
    let url = String(s.url ?? '').trim().slice(0, 500);
    if (url && !/^https?:\/\//i.test(url)) {
      warnings.push(`服务「${boundedText(s.name, 20, '未命名')}」的 URL 无效，已清除`);
      url = '';
    }
    const svc = {
      id,
      name: boundedText(s.name, 50, '未命名服务'),
      desc: String(s.desc ?? '').slice(0, 100),
      url,
      icon: boundedText(s.icon, 30, 'link'),
      iconType: s.iconType === 'image' ? 'image' : 'preset',
      iconImage: resolveImportedImage(s.iconImage, assets, `服务「${boundedText(s.name, 20, '未命名')}」图标`, warnings),
      iconScale: boundedInt(s.iconScale, 12, 64, 28),
      colSpan: boundedInt(s.colSpan, 1, 6, 1),
      rowSpan: boundedInt(s.rowSpan, 1, 6, 1),
      categoryId: catIdMap.get(String(s.categoryId ?? '')) || fallbackCatId,
      order: i + 1,
      enabled: s.enabled !== false
    };
    svcs.push(sanitizeStyleFields(s, svc));
  });

  // 原子替换：任一步失败都回滚到导入前的完整快照
  const snapshot = structuredClone(db);
  try {
    updateSettings(patch);
    db.categories = cats;
    db.services = svcs;
    persist();
  } catch (e) {
    db = snapshot;
    persist();
    throw e;
  }
  return {
    ok: true,
    categories: cats.length,
    services: svcs.length,
    assets: Object.keys(assets).length,
    warnings
  };
}

/* ---------- 元信息 ---------- */
function isInitialized() {
  return get().meta.initialized;
}
function markInitialized() {
  get().meta.initialized = true;
  persist();
}

module.exports = {
  load, persist, get, uid, DB_FILE, UPLOAD_DIR, resolveAsset,
  listUsers, findUserByUsername, findUserById, createUser, updateUser, deleteUser, userCount,
  createSession, getSession, destroySession,
  listCategories, findCategory, createCategory, updateCategory, deleteCategory, reorderCategories,
  listServices, createService, updateService, deleteService, reorderServices,
  getSettings, updateSettings, resetSettings,
  exportConfig, importConfig,
  isInitialized, markInitialized
};
