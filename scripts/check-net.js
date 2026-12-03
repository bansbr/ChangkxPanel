/**
 * 用合成的 /proc/net/dev 样本验证网速解析逻辑（Linux 环境下的解析正确性）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const sample = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000       10    0    0    0     0          0         0     1000       10    0    0    0     0       0          0
  eth0: 50000000   5000    0    0    0     0          0         0  12000000   3000    0    0    0     0       0          0
`;

const tmp = path.join(os.tmpdir(), 'changkx-panel-fakenet-' + Date.now());
fs.writeFileSync(tmp, sample);
process.env.CHANGKX_PANEL_NET_DEV = tmp;

const status = require(path.join(__dirname, '..', 'src', 'status.js'));

const first = status.getSystemStats().net;
console.log('首次采样 :', JSON.stringify(first));

// 模拟 1 秒后计数增长：rx +2MB, tx +512KB
const grown = sample.replace('50000000', String(50000000 + 2 * 1024 * 1024))
  .replace('12000000', String(12000000 + 512 * 1024));
fs.writeFileSync(tmp, grown);

setTimeout(() => {
  const second = status.getSystemStats().net;
  console.log('二次采样 :', JSON.stringify(second));
  console.log('下载速率 :', (second.rx / 1024 / 1024).toFixed(2), 'MB/s');
  console.log('上传速率 :', Math.round(second.tx / 1024), 'KB/s');
  fs.unlinkSync(tmp);
  const ok = second.supported && second.iface === 'eth0' && second.rx > 0 && second.tx > 0;
  console.log(ok ? '✅ 网速解析正确（选取 eth0，已忽略 lo）' : '❌ 解析异常');
}, 1000);
