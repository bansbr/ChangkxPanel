/**
 * cascade-test.js - 验证「单卡 > 分区 > 全局」样式级联
 * 用与前端 app.js 完全一致的判断逻辑（isSet / resolveCatConfig / cardStyleOf）
 * 通过 API 拉取真实数据后计算每张卡片最终生效的样式值。
 */
'use strict';

const BASE = 'http://127.0.0.1:3100';
let cookie = '';

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...opts
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

/* ---- 与前端 app.js 一致的判断逻辑 ---- */
const isSet = v => v !== null && v !== undefined && v !== '';

function resolveCatConfig(cat, layout) {
  const L = layout || {};
  const S = cat?.settings || {};
  const inherit = (own, up, dflt) => {
    if (isSet(own)) return own;
    if (isSet(up)) return up;
    return dflt === undefined ? null : dflt;
  };
  return {
    nameSize: inherit(S.nameSize, L.nameSize),
    nameColor: inherit(S.nameColor, L.nameColor),
    descSize: inherit(S.descSize, L.descSize),
    descColor: inherit(S.descColor, L.descColor),
    cardBg: inherit(S.cardBg, L.cardBg),
    cardBorder: inherit(S.cardBorder, L.cardBorder)
  };
}

function cardStyleOf(svc, cfg) {
  const pick = k => {
    if (isSet(svc[k])) return svc[k];
    return isSet(cfg[k]) ? cfg[k] : null;
  };
  return ['nameSize', 'nameColor', 'descSize', 'descColor', 'cardBg', 'cardBorder']
    .reduce((o, k) => (o[k] = pick(k), o), {});
}

const expect = (name, actual, want) => {
  const ok = JSON.stringify(actual) === JSON.stringify(want);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : `got=${JSON.stringify(actual)} want=${JSON.stringify(want)}`}`);
  if (!ok) process.exitCode = 1;
  return ok;
};

(async () => {
  await api('/api/setup', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'test123456' }) });

  // 1) 全局默认：白字 / 深蓝底
  const setRes = await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ layout: { nameColor: '#ffffff', cardBg: '#123456' } })
  });
  const layout = setRes.settings.layout;
  console.log('全局 layout 样式:', JSON.stringify({
    nameColor: layout.nameColor, cardBg: layout.cardBg
  }));

  const cat = (await api('/api/categories')).categories[0];

  // 2) 模拟「分区弹窗保存但没动样式字段」：6 个字段全部以 null 写入（之前会写成 ''，把全局挡住）
  const catUpd = await api('/api/categories/' + cat.id, {
    method: 'PUT',
    body: JSON.stringify({
      settings: {
        columns: 3,
        nameSize: null, nameColor: null, descSize: null, descColor: null, cardBg: null, cardBorder: null
      }
    })
  });
  console.log('分区 settings（全 null = 继承）:', JSON.stringify(catUpd.category.settings));

  // 3) 卡片 A：单卡覆盖；卡片 B：纯继承
  const svcA = (await api('/api/services', {
    method: 'POST',
    body: JSON.stringify({
      name: 'A-单卡覆盖', url: 'http://a', icon: 'play',
      nameColor: '#ffe066', cardBg: '#2b1d3a',
      nameSize: null, descSize: null, descColor: null, cardBorder: null
    })
  })).service;
  const svcB = (await api('/api/services', {
    method: 'POST',
    body: JSON.stringify({
      name: 'B-纯继承', url: 'http://b', icon: 'download',
      nameSize: null, nameColor: null, descSize: null, descColor: null, cardBg: null, cardBorder: null
    })
  })).service;
  console.log('服务A存储:', JSON.stringify({ nameColor: svcA.nameColor, cardBg: svcA.cardBg }));
  console.log('服务B存储:', JSON.stringify({ nameColor: svcB.nameColor, cardBg: svcB.cardBg }));

  const cfg = resolveCatConfig(catUpd.category, layout);
  console.log('分区合并后的 cfg:', JSON.stringify(cfg));

  // 4) 验证级联结果
  const a = cardStyleOf(svcA, cfg);
  expect('卡片A：单卡设置优先', [a.nameColor, a.cardBg], ['#ffe066', '#2b1d3a']);
  const b = cardStyleOf(svcB, cfg);
  expect('卡片B：继承到全局白字', b.nameColor, '#ffffff');
  expect('卡片B：继承到全局深蓝底', b.cardBg, '#123456');

  // 5) 分区再设一个值，验证分区 > 全局
  await api('/api/categories/' + cat.id, {
    method: 'PUT',
    body: JSON.stringify({ settings: { cardBg: '#0f2b1a', nameColor: null, nameSize: null, descSize: null, descColor: null, cardBorder: null } })
  });
  const cat2 = (await api('/api/categories')).categories[0];
  const cfg2 = resolveCatConfig(cat2, layout);
  const b2 = cardStyleOf(svcB, cfg2);
  expect('分区覆盖后 B 背景取分区值', b2.cardBg, '#0f2b1a');
  expect('分区未覆盖的字段仍取全局', b2.nameColor, '#ffffff');
  const a2 = cardStyleOf(svcA, cfg2);
  expect('分区覆盖后 A 单卡仍优先', a2.cardBg, '#2b1d3a');

  // 6) 单卡点「继承」：PUT null 后应回落到分区
  await api('/api/services/' + svcA.id, {
    method: 'PUT',
    body: JSON.stringify({ nameColor: null, cardBg: null })
  });
  const svcA2 = (await api('/api/services')).services.find(s => s.id === svcA.id);
  expect('单卡清空后存储为 null/缺省', [svcA2.nameColor, svcA2.cardBg], [null, null]);
  const a3 = cardStyleOf(svcA2, cfg2);
  expect('单卡清空后回落到分区背景', a3.cardBg, '#0f2b1a');
  expect('单卡清空后名称色回落到全局', a3.nameColor, '#ffffff');

  // 7) 全局清空后回落主题默认（null）
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ layout: { nameColor: null, cardBg: null } }) });
  const layout2 = (await api('/api/settings')).settings.layout;
  const cfg3 = resolveCatConfig(cat2, layout2);
  const b3 = cardStyleOf(svcB, cfg3);
  expect('全局清空后 B 名称色回落默认', b3.nameColor, null);
  expect('全局清空后 B 背景仍取分区值', b3.cardBg, '#0f2b1a');

  console.log(process.exitCode ? '\n== 存在失败项 ==' : '\n== 全部级联测试通过 ==');
})().catch(e => { console.error('测试脚本异常:', e.message); process.exit(1); });
