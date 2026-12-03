/**
 * server.js - changkx-panel 导航面板服务端
 * 登录认证 / 用户管理 / 服务卡片管理 / 全局面板设置（服务端持久化）
 */
'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const bcrypt = require('bcryptjs');
const store = require('./src/store');
const status = require('./src/status');
const weather = require('./src/weather');

const PORT = Number(process.env.PORT || 23005);
const COOKIE_NAME = 'changkx_panel_session';
const LEGACY_COOKIE_NAME = 'pixelnas_session'; // 兼容旧会话，升级后不掉登录

store.load();
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32mb' }));

// 上传的图片资源（背景图 / 自定义服务图标）——随机文件名，登录页也要能显示，故不做鉴权
app.get('/api/assets/:name', (req, res) => {
  const name = String(req.params.name).replace(/[^\w.-]/g, '');
  const file = path.join(store.UPLOAD_DIR, name);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.sendFile(file, { maxAge: '7d' });
});

/* ---------- 认证中间件 ---------- */
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function attachUser(req, _res, next) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME] || cookies[LEGACY_COOKIE_NAME];
  const session = store.getSession(token);
  req.sessionToken = token || null;
  req.user = null;
  if (session) {
    const u = store.findUserById(session.userId);
    if (u) req.user = { id: u.id, username: u.username, role: u.role };
  }
  next();
}
app.use(attachUser);

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '未登录' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '未登录' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' });
  next();
}

/* ---------- 认证 API ---------- */
app.get('/api/bootstrap', (req, res) => {
  res.json({
    initialized: store.isInitialized(),
    needsSetup: store.userCount() === 0,
    user: req.user,
    settings: store.getSettings()
  });
});

// 首次运行：创建管理员账号
app.post('/api/setup', async (req, res) => {
  if (store.userCount() > 0) return res.status(400).json({ error: '系统已初始化' });
  const { username, password } = req.body || {};
  if (!username || !/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,32}$/.test(username)) {
    return res.status(400).json({ error: '用户名需为 2-32 位字母/数字/下划线/中文' });
  }
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: '密码至少 6 位' });
  }
  const hash = await bcrypt.hash(String(password), 10);
  const admin = store.createUser({ username, passwordHash: hash, role: 'admin' });
  store.markInitialized();
  const token = store.createSession(admin.id);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
  res.json({ user: admin });
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });
  const user = store.findUserByUsername(String(username));
  if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const token = store.createSession(user.id);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
  const { passwordHash: _p, ...safe } = user;
  res.json({ user: safe });
});

app.post('/api/auth/logout', (req, res) => {
  store.destroySession(req.sessionToken);
  res.setHeader('Set-Cookie', [
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    `${LEGACY_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  ]);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.user });
});

// 修改自己的密码（所有登录用户）
app.put('/api/auth/password', requireAuth, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!oldPassword || !newPassword) return res.status(400).json({ error: '参数不完整' });
  if (String(newPassword).length < 6) return res.status(400).json({ error: '新密码至少 6 位' });
  const u = store.findUserById(req.user.id);
  if (!(await bcrypt.compare(String(oldPassword), u.passwordHash))) {
    return res.status(401).json({ error: '原密码错误' });
  }
  u.passwordHash = await bcrypt.hash(String(newPassword), 10);
  store.persist();
  res.json({ ok: true });
});

/* ---------- 用户管理（管理员） ---------- */
app.get('/api/users', requireAdmin, (_req, res) => {
  res.json({ users: store.listUsers() });
});

app.post('/api/users', requireAdmin, async (req, res) => {
  const { username, password, role } = req.body || {};
  if (!username || !/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,32}$/.test(username)) {
    return res.status(400).json({ error: '用户名需为 2-32 位字母/数字/下划线/中文' });
  }
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: '密码至少 6 位' });
  }
  if (store.findUserByUsername(username)) {
    return res.status(409).json({ error: '用户名已存在' });
  }
  const hash = await bcrypt.hash(String(password), 10);
  res.json({ user: store.createUser({ username, passwordHash: hash, role }) });
});

app.put('/api/users/:id', requireAdmin, async (req, res) => {
  const { username, password, role } = req.body || {};
  const target = store.findUserById(req.params.id);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  // 防止把最后一个管理员降级或删除
  const admins = store.listUsers().filter(u => u.role === 'admin');
  if (target.role === 'admin' && role && role !== 'admin' && admins.length <= 1) {
    return res.status(400).json({ error: '不能降级最后一个管理员' });
  }
  const patch = {};
  if (username !== undefined) {
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,32}$/.test(username)) {
      return res.status(400).json({ error: '用户名格式不正确' });
    }
    const dup = store.findUserByUsername(username);
    if (dup && dup.id !== target.id) return res.status(409).json({ error: '用户名已存在' });
    patch.username = username;
  }
  if (role !== undefined) patch.role = role;
  if (password) {
    if (String(password).length < 6) return res.status(400).json({ error: '密码至少 6 位' });
    patch.passwordHash = await bcrypt.hash(String(password), 10);
  }
  const updated = store.updateUser(target.id, patch);
  res.json({ user: updated });
});

app.delete('/api/users/:id', requireAdmin, (req, res) => {
  const target = store.findUserById(req.params.id);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  if (target.id === req.user.id) return res.status(400).json({ error: '不能删除自己' });
  const admins = store.listUsers().filter(u => u.role === 'admin');
  if (target.role === 'admin' && admins.length <= 1) {
    return res.status(400).json({ error: '不能删除最后一个管理员' });
  }
  store.deleteUser(target.id);
  res.json({ ok: true });
});

/* ---------- 分类分区 ---------- */
app.get('/api/categories', requireAuth, (_req, res) => {
  res.json({ categories: store.listCategories() });
});

app.post('/api/categories', requireAdmin, (req, res) => {
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: '分区名称不能为空' });
  res.json({ category: store.createCategory({ name, settings: req.body.settings }) });
});

app.put('/api/categories/:id', requireAdmin, (req, res) => {
  const updated = store.updateCategory(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: '分区不存在' });
  res.json({ category: updated });
});

app.delete('/api/categories/:id', requireAdmin, (req, res) => {
  if (!store.deleteCategory(req.params.id)) {
    return res.status(400).json({ error: '删除失败：分区不存在或至少需保留一个分区' });
  }
  res.json({ ok: true });
});

app.put('/api/categories/reorder/all', requireAdmin, (req, res) => {
  const { orderedIds } = req.body || {};
  if (!Array.isArray(orderedIds)) return res.status(400).json({ error: 'orderedIds 必须为数组' });
  res.json({ categories: store.reorderCategories(orderedIds.map(String)) });
});

/* ---------- 服务卡片 ---------- */
app.get('/api/services', requireAuth, (_req, res) => {
  res.json({ services: store.listServices() });
});

app.post('/api/services', requireAdmin, (req, res) => {
  const { name, url } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: '服务名称不能为空' });
  if (!url || !/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'URL 必须以 http:// 或 https:// 开头' });
  res.json({ service: store.createService(req.body) });
});

app.put('/api/services/:id', requireAdmin, (req, res) => {
  const updated = store.updateService(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: '服务不存在' });
  res.json({ service: updated });
});

app.delete('/api/services/:id', requireAdmin, (req, res) => {
  if (!store.deleteService(req.params.id)) return res.status(404).json({ error: '服务不存在' });
  res.json({ ok: true });
});

app.put('/api/services/reorder/all', requireAdmin, (req, res) => {
  const { orderedIds } = req.body || {};
  if (!Array.isArray(orderedIds)) return res.status(400).json({ error: 'orderedIds 必须为数组' });
  res.json({ services: store.reorderServices(orderedIds.map(String)) });
});

/* ---------- 全局面板设置 ---------- */
app.get('/api/settings', requireAuth, (_req, res) => {
  res.json({ settings: store.getSettings() });
});

app.put('/api/settings', requireAdmin, (req, res) => {
  const next = store.updateSettings(req.body || {});
  // 天气位置/单位变了，立即作废天气缓存
  if ((req.body || {}).weather) weather.clearCache();
  res.json({ settings: next });
});

// 恢复默认：scope = settings（仅设置） | all（设置 + 清空服务与分区）
app.post('/api/settings/reset', requireAdmin, (req, res) => {
  const scope = String((req.body || {}).scope || 'settings');
  if (scope !== 'settings' && scope !== 'all') {
    return res.status(400).json({ error: 'scope 只能是 settings 或 all' });
  }
  const out = store.resetSettings(scope);
  weather.clearCache();
  res.json({ ok: true, ...out });
});

/* ---------- 配置导出 / 导入 ---------- */
// 导出：面板设置 + 分区 + 服务卡片 + 内嵌图片；不含用户账号与凭据
app.get('/api/config/export', requireAdmin, (_req, res) => {
  const config = store.exportConfig();
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  res.setHeader('Content-Disposition', `attachment; filename="changkx-panel-config-${stamp}.json"`);
  res.json(config);
});

// 导入：覆盖当前设置 / 分区 / 服务，用户与会话保持不变
app.post('/api/config/import', requireAdmin, (req, res) => {
  try {
    const out = store.importConfig(req.body);
    weather.clearCache();
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: e.message || '配置导入失败' });
  }
});

/* ---------- 天气（服务端代理 + 缓存） ---------- */
app.get('/api/weather', requireAuth, async (req, res) => {
  const force = String(req.query.force || '') === '1';
  res.json(await weather.getWeather(store.getSettings().weather, force));
});

// 地名搜索（更换地点时用）：内置中国地名库优先，在线结果补充
app.get('/api/weather/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').slice(0, 80);
  try {
    res.json(await weather.searchPlaces(q));
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message || '地名搜索失败' });
  }
});

// 内置地名库的省级列表 / 某个省下的城市（离线、免密钥，用于快捷选择）
app.get('/api/weather/provinces', requireAuth, (_req, res) => {
  res.json(weather.listProvinces());
});

app.get('/api/weather/cities', requireAuth, (req, res) => {
  res.json(weather.listCitiesOf(String(req.query.province || '')));
});

/* ---------- 系统状态（仅本机指标，不做服务探测） ---------- */
app.get('/api/status', requireAuth, async (_req, res) => {
  res.json({ system: await status.getSystemStats() });
});

/* ---------- 静态资源 ---------- */
app.use(express.static(path.join(__dirname, 'public')));
// SPA 兜底
app.get(/^\/(?!api\/).*/, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[changkx-panel] 服务已启动: http://0.0.0.0:${PORT}`);
  console.log(`[changkx-panel] 数据目录: ${store.DB_FILE}`);
});
