/**
 * status.js - 系统指标采集（CPU / 内存 / 磁盘 / 网络速率）
 * 说明：服务在线探测已移除，避免后台定时请求外部服务带来的资源开销。
 */
'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const store = require('./store');

// 网络流量采样: { iface, rx, tx, ts }
let netSample = null;

/* ---------- GPU 占用率 ---------- */
// 自定义命令可用 CHANGKX_PANEL_GPU_CMD 覆盖：需输出 "利用率,显存已用MB,显存总量MB"
const GPU_CMD = process.env.CHANGKX_PANEL_GPU_CMD || process.env.PIXELNAS_GPU_CMD || '';
const GPU_VALUE_TTL = 10000;    // 有结果时缓存 10s
const GPU_RETRY_TTL = 300000;   // 探测不到时 5 分钟后再试，避免反复拉起进程
let gpuCache = { value: null, at: 0, triedAt: 0 };

function runCmd(file, args) {
  return new Promise(resolve => {
    execFile(file, args, { timeout: 3500, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(String(stdout || '').trim());
    });
  });
}

async function queryNvidia() {
  const out = await runCmd('nvidia-smi',
    ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,numeric']);
  if (!out) return null;
  const parts = out.split('\n')[0].split(',').map(s => Number(String(s).trim()));
  if (parts.length < 3 || !Number.isFinite(parts[0])) return null;
  return {
    util: parts[0],
    memUsed: Number.isFinite(parts[1]) ? parts[1] : null,
    memTotal: Number.isFinite(parts[2]) ? parts[2] : null,
    name: 'NVIDIA GPU',
    source: 'nvidia-smi'
  };
}

/** Linux AMD / Intel：/sys/class/drm/cardN/device/gpu_busy_percent */
function querySysfs() {
  const base = '/sys/class/drm';
  if (!fs.existsSync(base)) return null;
  try {
    for (const d of fs.readdirSync(base)) {
      if (!/^card\d+$/.test(d)) continue;
      const p = path.join(base, d, 'device', 'gpu_busy_percent');
      if (!fs.existsSync(p)) continue;
      const util = Number(fs.readFileSync(p, 'utf8').trim());
      if (!Number.isFinite(util)) continue;
      let memUsed = null, memTotal = null;
      const mu = path.join(base, d, 'device', 'mem_info_vram_used');
      const mt = path.join(base, d, 'device', 'mem_info_vram_total');
      try {
        if (fs.existsSync(mu) && fs.existsSync(mt)) {
          memUsed = Math.round(Number(fs.readFileSync(mu, 'utf8').trim()) / 1048576);
          memTotal = Math.round(Number(fs.readFileSync(mt, 'utf8').trim()) / 1048576);
        }
      } catch { /* 显存信息不可读时忽略 */ }
      return { util, memUsed, memTotal, name: d.toUpperCase(), source: 'sysfs' };
    }
  } catch { /* 忽略读取异常 */ }
  return null;
}

async function queryCustom() {
  const [cmd, ...args] = GPU_CMD.split(/\s+/).filter(Boolean);
  const out = await runCmd(cmd, args);
  if (!out) return null;
  const parts = out.split(/[\s,]+/).map(Number);
  if (!Number.isFinite(parts[0])) return null;
  return {
    util: parts[0],
    memUsed: Number.isFinite(parts[1]) ? parts[1] : null,
    memTotal: Number.isFinite(parts[2]) ? parts[2] : null,
    name: 'GPU',
    source: 'custom'
  };
}

/** 获取 GPU 占用；平台不支持时返回 null（前端显示“不支持”） */
async function getGpuStats() {
  const now = Date.now();
  if (gpuCache.value && now - gpuCache.at < GPU_VALUE_TTL) return gpuCache.value;
  if (!gpuCache.value && gpuCache.triedAt && now - gpuCache.triedAt < GPU_RETRY_TTL) return null;

  let v = null;
  try {
    v = GPU_CMD ? await queryCustom() : null;
    if (!v) v = await queryNvidia();
    if (!v) v = querySysfs();
  } catch { v = null; }

  gpuCache.triedAt = now;
  if (v) gpuCache = { value: v, at: now, triedAt: now };
  else gpuCache = { value: null, at: 0, triedAt: now };
  return v;
}

let lastCpuSample = null;

function sampleCpu() {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.idle + c.times.user + c.times.nice + c.times.sys + c.times.irq;
  }
  return { idle, total };
}

function cpuPercent() {
  const now = sampleCpu();
  if (!lastCpuSample) {
    lastCpuSample = now;
    return null; // 第一次采样无法计算，返回 null
  }
  const idleDelta = now.idle - lastCpuSample.idle;
  const totalDelta = now.total - lastCpuSample.total;
  lastCpuSample = now;
  if (totalDelta <= 0) return null;
  return Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100));
}

function diskPercent() {
  try {
    // Node 18.15+ 提供 fs.statfs
    if (typeof fs.statfs !== 'function') return null;
    const target = process.env.CHANGKX_PANEL_DISK_PATH || process.env.PIXELNAS_DISK_PATH || store.DB_FILE;
    const st = fs.statfsSync(target);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    if (!total) return null;
    return ((total - free) / total) * 100;
  } catch {
    return null;
  }
}

/* ---------- 网络速率 ---------- */
const DEFAULT_NET_IFACE = process.env.CHANGKX_PANEL_NET_IFACE || process.env.PIXELNAS_NET_IFACE || '';
// Linux 网卡统计文件路径（可用环境变量覆盖，便于容器/测试环境适配）
const NET_DEV_PATH = process.env.CHANGKX_PANEL_NET_DEV || process.env.PIXELNAS_NET_DEV || '/proc/net/dev';

/** 读取当前网卡收发字节（Linux: /proc/net/dev；其他平台返回 null） */
function readNetBytes() {
  if (!fs.existsSync(NET_DEV_PATH)) return null;
  try {
    const lines = fs.readFileSync(NET_DEV_PATH, 'utf8').split('\n');
    const stat = {};
    for (const line of lines.slice(2)) {
      const [rawName, rest] = line.split(':');
      if (!rest) continue;
      const name = rawName.trim();
      if (!name || name === 'lo') continue;
      const f = rest.trim().split(/\s+/);
      const rx = Number(f[0]), tx = Number(f[8]);
      if (Number.isFinite(rx) && Number.isFinite(tx)) stat[name] = { rx, tx };
    }
    if (!Object.keys(stat).length) return null;
    if (DEFAULT_NET_IFACE && stat[DEFAULT_NET_IFACE]) {
      return { iface: DEFAULT_NET_IFACE, ...stat[DEFAULT_NET_IFACE] };
    }
    // 取收发总量最大的网卡
    const [iface, v] = Object.entries(stat).sort((a, b) =>
      (b[1].rx + b[1].tx) - (a[1].rx + a[1].tx))[0];
    return { iface, rx: v.rx, tx: v.tx };
  } catch {
    return null;
  }
}

/** 计算实时上下行速率（字节/秒），首次采样返回 null */
function netSpeeds() {
  const cur = readNetBytes();
  if (!cur) {
    return { supported: false, iface: null, rx: null, tx: null };
  }
  const now = Date.now();
  if (!netSample || netSample.iface !== cur.iface ||
      cur.rx < netSample.rx || cur.tx < netSample.tx) {
    // 首次采样或网卡切换/计数器回绕
    netSample = { iface: cur.iface, rx: cur.rx, tx: cur.tx, ts: now };
    return { supported: true, iface: cur.iface, rx: 0, tx: 0 };
  }
  const dt = Math.max(0.2, (now - netSample.ts) / 1000);
  const out = {
    supported: true,
    iface: cur.iface,
    rx: Math.max(0, (cur.rx - netSample.rx) / dt),
    tx: Math.max(0, (cur.tx - netSample.tx) / dt)
  };
  netSample = { iface: cur.iface, rx: cur.rx, tx: cur.tx, ts: now };
  return out;
}

async function getSystemStats() {
  return {
    cpu: cpuPercent(),
    memory: (1 - os.freemem() / os.totalmem()) * 100,
    disk: diskPercent(),
    gpu: await getGpuStats(),     // null = 平台不支持
    uptimeSec: Math.floor(os.uptime()),
    platform: os.platform(),
    hostname: os.hostname(),
    net: netSpeeds()
  };
}

module.exports = { getSystemStats };
