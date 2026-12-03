/**
 * weather.js - 天气获取
 * ------------------------------------------------------------------
 * 设计要点（解决「位置选择错误」）：
 *   1. 地名解析优先使用内置的中国地名库（src/cn-cities.js），中文地名精确命中，
 *      不会出现在线地理编码常见的「同名村镇错位」问题（搜北京命中重庆的北京村等）。
 *   2. 本地库没命中时，才回退 Open-Meteo 在线地理编码（用于国外城市）。
 *   3. 天气数据双源：
 *        - open-meteo（默认主源，WMO/ECMWF 数据，免密钥，全球覆盖）
 *        - wttr.in（备用源，同样免密钥；主源失败时自动回退，也可手动指定）
 *      设置里的「数据源」可选：自动 / Open-Meteo / wttr.in
 * 服务端代理 + 内存缓存，避免前端直连与频繁请求。
 */
'use strict';

const cnCities = require('./cn-cities');

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FCST_URL = 'https://api.open-meteo.com/v1/forecast';
const WTTR_URL = 'https://wttr.in';

const FORECAST_CACHE_MS = 10 * 60 * 1000;   // 天气缓存 10 分钟
const GEO_CACHE_MS = 24 * 60 * 60 * 1000;   // 在线地理编码缓存 24 小时
const TIMEOUT_MS = 8000;

let forecastCache = { key: '', at: 0, data: null };
let geoCache = { key: '', at: 0, data: null };

/** WMO 天气码 → 中文描述 + 图标名 */
const WMO = {
  0: ['晴', 'w_sun'],
  1: ['大部晴朗', 'w_sun'],
  2: ['局部多云', 'w_partly'],
  3: ['阴', 'w_cloud'],
  45: ['雾', 'w_fog'],
  48: ['冻雾', 'w_fog'],
  51: ['毛毛雨', 'w_rain'],
  53: ['细雨', 'w_rain'],
  55: ['密集细雨', 'w_rain'],
  56: ['冻毛毛雨', 'w_rain'],
  57: ['冻细雨', 'w_rain'],
  61: ['小雨', 'w_rain'],
  63: ['中雨', 'w_rain'],
  65: ['大雨', 'w_rain'],
  66: ['冻雨', 'w_rain'],
  67: ['强冻雨', 'w_rain'],
  71: ['小雪', 'w_snow'],
  73: ['中雪', 'w_snow'],
  75: ['大雪', 'w_snow'],
  77: ['米雪', 'w_snow'],
  80: ['阵雨', 'w_rain'],
  81: ['强阵雨', 'w_rain'],
  82: ['暴雨', 'w_rain'],
  85: ['阵雪', 'w_snow'],
  86: ['强阵雪', 'w_snow'],
  95: ['雷阵雨', 'w_thunder'],
  96: ['雷阵雨伴冰雹', 'w_thunder'],
  99: ['强雷暴伴冰雹', 'w_thunder']
};

/** wttr.in 自有天气码 → WMO 码（用于统一图标与描述） */
const WTTR2WMO = {
  113: 0, 116: 2, 119: 3, 122: 3, 143: 45, 176: 80, 179: 85, 182: 71, 185: 56,
  200: 95, 227: 71, 230: 75, 248: 45, 260: 48, 263: 51, 266: 51, 281: 56, 284: 57,
  293: 61, 296: 61, 299: 63, 302: 63, 305: 65, 308: 65, 311: 66, 314: 67, 317: 71,
  320: 73, 323: 71, 326: 73, 329: 73, 332: 75, 335: 75, 338: 75, 350: 77,
  353: 80, 356: 82, 359: 82, 362: 85, 365: 86, 368: 85, 371: 86, 374: 77, 377: 77,
  386: 95, 389: 95, 392: 96, 395: 99
};

function describeCode(code, isDay) {
  const hit = WMO[Number(code)];
  if (!hit) return { text: '未知', icon: 'w_na' };
  let [text, icon] = hit;
  if (Number(code) === 0 && isDay === 0) icon = 'w_moon';
  return { text, icon };
}

async function jsonFetch(url, { headers } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'changkx-panel/1.0 weather', ...(headers || {}) }
    });
    if (!res.ok) throw new Error(`上游返回 ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 地名解析 ---------------- */

/**
 * 把配置解析为一个确定的地点。
 * @returns {Promise<{latitude, longitude, name, source}|null>}
 *   source: 'coord' 用户指定经纬度 | 'local' 内置中国地名库 | 'geo' 在线地理编码
 */
async function resolvePlace(cfg) {
  const c = cfg || {};
  const latRaw = c.latitude, lonRaw = c.longitude;
  const hasCoord = [latRaw, lonRaw].every(v => v !== null && v !== undefined && v !== '');
  const lat = hasCoord ? Number(latRaw) : NaN;
  const lon = hasCoord ? Number(lonRaw) : NaN;
  const city = String(c.city || '').trim();

  // 1) 显式经纬度优先（注意 Number(null)===0，必须先判空）
  if (hasCoord && Number.isFinite(lat) && Number.isFinite(lon)) {
    const local = city ? cnCities.resolve(city) : null;
    return {
      latitude: lat,
      longitude: lon,
      name: local ? `${local.province}·${local.name}` : (city || `${lat.toFixed(2)}, ${lon.toFixed(2)}`),
      source: 'coord'
    };
  }
  if (!city) return null;

  // 2) 内置中国地名库（精确、可靠）
  const hit = cnCities.resolve(city);
  if (hit) {
    return {
      latitude: hit.latitude,
      longitude: hit.longitude,
      name: `${hit.province}·${hit.name}`,
      source: 'local'
    };
  }

  // 3) 在线地理编码（国外地名）
  return await geocode(city);
}

/** 在线地理编码（仅用于本地库未命中的场景，多数是国外城市） */
async function geocode(city) {
  const key = String(city || '').trim();
  if (!key) return null;
  if (geoCache.key === key && Date.now() - geoCache.at < GEO_CACHE_MS) return geoCache.data;

  const url = `${GEO_URL}?name=${encodeURIComponent(key)}&count=1&language=zh&format=json`;
  const data = await jsonFetch(url);
  const first = (data.results || [])[0];
  if (!first) throw new Error(`未找到地点「${key}」`);
  const out = {
    latitude: first.latitude,
    longitude: first.longitude,
    name: [first.name, first.admin1, first.country].filter(Boolean).join('·'),
    source: 'geo'
  };
  geoCache = { key, at: Date.now(), data: out };
  return out;
}

/**
 * 地名搜索候选：内置库优先（中国城市），再补充在线结果（国外）。
 * 返回 { ok, results:[{ name, province, country, latitude, longitude, label, source }] }
 */
async function searchPlaces(query, count = 10) {
  const key = String(query || '').trim();
  if (!key) return { ok: true, results: [] };
  const limit = Math.min(12, Math.max(1, +count || 10));

  const out = [];
  const seen = new Set();

  // 1) 本地库（中国）
  for (const c of cnCities.match(key, limit)) {
    const k = `${c.name}|${c.province}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      name: c.name,
      province: c.province,
      country: c.country,
      latitude: c.latitude,
      longitude: c.longitude,
      label: `${c.province} · ${c.name}`,
      sub: `${c.latitude.toFixed(3)}, ${c.longitude.toFixed(3)}`,
      source: 'local'
    });
  }

  // 2) 在线补充（国外 / 未收录地名）
  if (out.length < limit) {
    try {
      const url = `${GEO_URL}?name=${encodeURIComponent(key)}&count=${limit}&language=zh&format=json`;
      const data = await jsonFetch(url);
      for (const r of data.results || []) {
        const province = r.admin1 || '';
        const k = `${r.name}|${province}`;
        if (seen.has(k)) continue;
        // 中国境内的在线结果若与本地库同名，跳过（本地库更准）
        if (r.country_code === 'CN' && out.some(x => x.country === '中国' && x.name === r.name)) continue;
        seen.add(k);
        out.push({
          name: r.name,
          province,
          country: r.country || '',
          latitude: r.latitude,
          longitude: r.longitude,
          label: [r.name, province, r.country].filter(Boolean).join(' · '),
          sub: `${r.latitude.toFixed(3)}, ${r.longitude.toFixed(3)}`,
          source: 'geo'
        });
        if (out.length >= limit) break;
      }
    } catch (_) { /* 在线搜索失败不影响本地结果 */ }
  }

  return { ok: true, results: out.slice(0, limit) };
}

/** 省级行政区列表（供前端做二级快捷选择） */
function listProvinces() {
  return { ok: true, provinces: cnCities.provinces() };
}

/** 某个省下收录的城市 */
function listCitiesOf(province) {
  const p = String(province || '').trim();
  const list = cnCities.all().filter(c => c.province === p);
  return {
    ok: true,
    cities: list.map(c => ({
      name: c.name, province: c.province, country: c.country,
      latitude: c.latitude, longitude: c.longitude,
      label: `${c.province} · ${c.name}`,
      sub: `${c.latitude.toFixed(3)}, ${c.longitude.toFixed(3)}`,
      source: 'local'
    }))
  };
}

/* ---------------- 数据源 ---------------- */

function toF(c) { return c * 9 / 5 + 32; }

/** 主源：Open-Meteo */
async function fetchOpenMeteo(place, unit) {
  const url = `${FCST_URL}?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,` +
    `weather_code,wind_speed_10m,is_day&timezone=auto`;
  const data = await jsonFetch(url);
  const cur = data.current || {};
  const { text, icon } = describeCode(cur.weather_code, cur.is_day);
  return {
    temperature: Number(cur.temperature_2m),
    apparent: Number(cur.apparent_temperature),
    humidity: Number(cur.relative_humidity_2m),
    wind: Number(cur.wind_speed_10m),
    code: Number(cur.weather_code),
    text,
    icon
  };
}

/** 备用源：wttr.in */
async function fetchWttr(place, unit) {
  const q = `${place.latitude},${place.longitude}`;
  const data = await jsonFetch(`${WTTR_URL}/${encodeURIComponent(q)}?format=j1&lang=zh`, {
    headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' }
  });
  const cur = (data.current_condition || [])[0];
  if (!cur) throw new Error('wttr.in 返回数据为空');
  const wmo = WTTR2WMO[Number(cur.weatherCode)] ?? 3;
  const isDay = Number(cur.is_day ?? 1);
  // 描述统一用 WMO 中文码表，避免两个源文案不一致（wttr 只提供数值）
  const { text, icon } = describeCode(wmo, isDay);
  return {
    temperature: Number(cur.temp_C),
    apparent: Number(cur.FeelsLikeC),
    humidity: Number(cur.humidity),
    wind: Number(cur.windspeedKmph),
    code: wmo,
    text,
    icon
  };
}

function pack(base, place, unit, sourceName, extra) {
  const out = {
    ok: true,
    source: sourceName,
    location: place.name,
    placeSource: place.source,
    latitude: place.latitude,
    longitude: place.longitude,
    temperature: base.temperature,
    apparent: base.apparent,
    humidity: base.humidity,
    wind: base.wind,
    code: base.code,
    text: base.text,
    icon: base.icon,
    unit: unit === 'fahrenheit' ? 'F' : 'C',
    updatedAt: Date.now(),
    ...(extra || {})
  };
  if (out.unit === 'F' && Number.isFinite(out.temperature)) {
    out.temperature = Math.round(toF(out.temperature) * 10) / 10;
    out.apparent = Math.round(toF(out.apparent) * 10) / 10;
  }
  return out;
}

/**
 * 获取当前天气。
 * @param {object} cfg  { enabled, city, latitude, longitude, unit, source }
 * @param {boolean} force 忽略缓存强制刷新
 */
async function getWeather(cfg, force) {
  const c = cfg || {};
  if (c.enabled === false) return { ok: false, disabled: true };

  const unit = c.unit === 'fahrenheit' ? 'fahrenheit' : 'celsius';
  const source = ['auto', 'open-meteo', 'wttr'].includes(c.source) ? c.source : 'auto';

  let place = null;
  try {
    place = await resolvePlace(c);
  } catch (e) {
    if (forecastCache.data) return { ...forecastCache.data, stale: true };
    return { ok: false, error: e.message || '地点解析失败' };
  }
  if (!place) return { ok: false, error: '未配置城市或经纬度' };

  const cacheKey = `${place.latitude.toFixed(3)},${place.longitude.toFixed(3)}|${unit}|${source}`;
  if (!force && forecastCache.data && forecastCache.key === cacheKey &&
      Date.now() - forecastCache.at < FORECAST_CACHE_MS) {
    return forecastCache.data;
  }

  const errors = [];
  const trySource = async name => {
    const fetcher = name === 'wttr' ? fetchWttr : fetchOpenMeteo;
    const base = await fetcher(place, unit);
    if (!Number.isFinite(base.temperature)) throw new Error(`${name} 返回温度无效`);
    return pack(base, place, unit, name);
  };

  const order = source === 'auto' ? ['open-meteo', 'wttr'] : [source];
  for (const name of order) {
    try {
      const out = await trySource(name);
      if (errors.length) out.degradedFrom = errors[0];
      forecastCache = { key: cacheKey, at: Date.now(), data: out };
      return out;
    } catch (e) {
      errors.push(`${name}: ${e.message || e}`);
    }
  }

  // 全部失败时退回上一次成功结果，避免界面闪空
  if (forecastCache.data) return { ...forecastCache.data, stale: true };
  return { ok: false, error: errors.join(' / ') || '天气获取失败' };
}

function clearCache() {
  forecastCache = { key: '', at: 0, data: null };
}

module.exports = {
  getWeather, searchPlaces, listProvinces, listCitiesOf, clearCache, describeCode, resolvePlace
};
