/**
 * icons.js - 圆润线性图标集（24x24 矢量描边，适配新拟物界面）
 * 保持原有 API：render / svgMarkup / toDataUri / names，图标名与调用方式不变
 */
(function () {
  'use strict';

  const ICONS = {
    monitor: [
      '<rect x="2.5" y="3.5" width="19" height="14" rx="2.5"/>',
      '<path d="M9 21h6M12 17.5V21"/>'
    ],
    photo: [
      '<rect x="3" y="4" width="18" height="16" rx="2.5"/>',
      '<circle cx="8.5" cy="9" r="1.6"/>',
      '<path d="M4 17l4.5-4.5 3.5 3.5 4-5 4 6"/>'
    ],
    film: [
      '<rect x="3" y="4" width="18" height="16" rx="2.5"/>',
      '<path d="M3 9h18M3 15h18M8 4v16M16 4v16"/>'
    ],
    download: [
      '<path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5"/>',
      '<path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17"/>'
    ],
    server: [
      '<rect x="3" y="3" width="18" height="7" rx="2"/>',
      '<rect x="3" y="14" width="18" height="7" rx="2"/>',
      '<path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6"/>'
    ],
    boxes: [
      '<rect x="3" y="3" width="8" height="8" rx="2"/>',
      '<rect x="13" y="3" width="8" height="8" rx="2"/>',
      '<rect x="3" y="13" width="8" height="8" rx="2"/>',
      '<rect x="13" y="13" width="8" height="8" rx="2"/>'
    ],
    chart: [
      '<path d="M3 21h18"/>',
      '<rect x="4.5" y="12" width="3.5" height="7" rx="1.2"/>',
      '<rect x="10.2" y="7" width="3.5" height="12" rx="1.2"/>',
      '<rect x="16" y="4" width="3.5" height="15" rx="1.2"/>'
    ],
    backup: [
      '<path d="M20 11a8 8 0 1 0-2.3 5.7"/>',
      '<path d="M20 5v6h-6"/>',
      '<path d="M8 12h8M8 15.5h5"/>'
    ],
    music: [
      '<path d="M9 18V6l11-2v12"/>',
      '<circle cx="6" cy="18" r="3"/>',
      '<circle cx="17" cy="16" r="3"/>'
    ],
    note: [
      '<path d="M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/>',
      '<path d="M14 3v4h4M8 12h8M8 16h8"/>'
    ],
    database: [
      '<ellipse cx="12" cy="5.5" rx="8" ry="3"/>',
      '<path d="M4 5.5v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>',
      '<path d="M4 11.5v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>'
    ],
    terminal: [
      '<rect x="3" y="4" width="18" height="16" rx="2.5"/>',
      '<path d="m7 9 3 3-3 3M13 15h4"/>'
    ],
    link: [
      '<path d="M10 13.5a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 0 0-5.7-5.7L11 7"/>',
      '<path d="M14 10.5a4 4 0 0 0-5.7 0L6 12.8a4 4 0 0 0 5.7 5.7L13 17"/>'
    ],
    user: [
      '<circle cx="12" cy="8" r="4"/>',
      '<path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>'
    ],
    gear: [
      '<path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.6 1.6 0 0 0 15 19.4a1.6 1.6 0 0 0-1 .6 1.6 1.6 0 0 0-.36 1.6V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 8.6 19.4a1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-.6-1 1.6 1.6 0 0 0-1.6-.36H2a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 8.6a1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 1-.6 1.6 1.6 0 0 0 .36-1.6V2a2 2 0 1 1 4 0v.1A1.6 1.6 0 0 0 15.4 4.6a1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 19.4 9c.2.4.6.7 1 .8h.1a2 2 0 1 1 0 4H21a1.6 1.6 0 0 0-1.6 1.2Z"/>',
      '<circle cx="12" cy="12" r="3"/>'
    ],
    search: [
      '<circle cx="10.5" cy="10.5" r="6.5"/>',
      '<path d="m15.5 15.5 5.5 5.5"/>'
    ],
    globe: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="M3 12h18"/>',
      '<path d="M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3Z"/>'
    ],
    folder: [
      '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>'
    ],
    plus: [
      '<path d="M12 4v16M4 12h16"/>'
    ],
    shield: [
      '<path d="M12 2.5 20 5.5v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6l8-3Z"/>',
      '<path d="m9 12 2 2 4-4"/>'
    ],
    home: [
      '<path d="M3 10.5 12 3l9 7.5"/>',
      '<path d="M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5"/>',
      '<path d="M9.5 21v-6h5v6"/>'
    ],

    /* 系统心情三档：轻松 / 繁忙 / 过热 */
    face_ok: [
      '<circle cx="12" cy="12" r="9"/>',
      '<circle cx="9" cy="9.5" r="1" fill="currentColor" stroke="none"/>',
      '<circle cx="15" cy="9.5" r="1" fill="currentColor" stroke="none"/>',
      '<path d="M8 14.2c1 1.5 2.4 2.3 4 2.3s3-.8 4-2.3"/>'
    ],
    face_busy: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="M7.8 9.5h2.4M13.8 9.5h2.4M9 16h6"/>'
    ],
    face_hot: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="M7.8 10h2.4M13.8 10h2.4"/>',
      '<path d="M8.5 14.8c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2"/>',
      '<path d="M11 16.8c0 1.2.5 1.8 1 1.8s1-.6 1-1.8"/>'
    ],

    /* ---- 天气图标（WMO 天气码映射） ---- */
    w_sun: [
      '<circle cx="12" cy="12" r="4"/>',
      '<path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>'
    ],
    w_moon: [
      '<path d="M20.5 14.8A8.6 8.6 0 0 1 9.2 3.5a8.6 8.6 0 1 0 11.3 11.3Z"/>'
    ],
    w_partly: [
      '<circle cx="7.5" cy="7" r="2.8"/>',
      '<path d="M7.5 2v1.2M2.5 7h1.2M11.3 7h1.2M4 3.5l.9.9"/>',
      '<path d="M18 20H10a6 6 0 1 1 5.76-7.7h2.24a3.5 3.5 0 1 1 0 7.7Z"/>'
    ],
    w_cloud: [
      '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>'
    ],
    w_fog: [
      '<path d="M17.5 15H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      '<path d="M4 18h16M7 21h10"/>'
    ],
    w_rain: [
      '<path d="M17.5 15H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      '<path d="m8 18-1 2M12 18l-1 2M16 18l-1 2"/>'
    ],
    w_snow: [
      '<path d="M17.5 15H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      '<path d="M8 18v2M7 19h2M12 18v2M11 19h2M16 18v2M15 19h2"/>'
    ],
    w_thunder: [
      '<path d="M17.5 15H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      '<path d="m13 17-3 4h3l-1 3 4-5h-3l1-2Z"/>'
    ],
    w_wind: [
      '<path d="M3 8h11a3 3 0 1 0-3-3"/>',
      '<path d="M3 12h15a3 3 0 1 1-3 3"/>',
      '<path d="M3 16h8.5a2.5 2.5 0 1 1-2.5 2.5"/>'
    ],
    w_na: [
      '<path d="M17.5 16H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      '<path d="M10 10.8a2 2 0 1 1 3 1.7c-.7.4-1 1-1 1.7v.2"/>',
      '<circle cx="12" cy="16.8" r=".9" fill="currentColor" stroke="none"/>'
    ],

    /* 圆润游戏手柄（默认网页图标） */
    gamepad: [
      '<path d="M7 8h10a4 4 0 0 1 3.9 3.1l1.2 5.2A2.6 2.6 0 0 1 19.6 19c-1 0-1.9-.6-2.4-1.5L16 16H8l-1.2 1.5A2.6 2.6 0 0 1 4.4 19a2.6 2.6 0 0 1-2.5-2.7l1.2-5.2A4 4 0 0 1 7 8Z"/>',
      '<path d="M7.5 11v3M6 12.5h3"/>',
      '<circle cx="16" cy="11.5" r="1" fill="currentColor" stroke="none"/>',
      '<circle cx="18" cy="14" r="1" fill="currentColor" stroke="none"/>'
    ]
  };

  const STROKE = '' +
    'fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round"';

  /** 内联图标：颜色由 CSS 的 currentColor 接管 */
  function render(name, size) {
    const parts = ICONS[name] || ICONS.link;
    const s = size || 28;
    return `<svg class="px-icon" width="${s}" height="${s}" viewBox="0 0 24 24" ` +
      `${STROKE} aria-hidden="true">${parts.join('')}</svg>`;
  }

  /** 生成独立 SVG（可内联为 favicon 的 data URI），带圆角背景块与描边前景 */
  function svgMarkup(name, opt) {
    const o = opt || {};
    const parts = ICONS[name] || ICONS.link;
    const fg = o.fg || '#3d4451';
    const bg = o.bg || '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ` +
      `fill="none" stroke="${fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
      (bg ? `<rect width="24" height="24" rx="5" fill="${bg}" stroke="none"/>` : '') +
      parts.join('') + `</svg>`;
  }

  function toDataUri(name, opt) {
    return 'data:image/svg+xml,' + encodeURIComponent(svgMarkup(name, opt));
  }

  window.PX_ICONS = { render, svgMarkup, toDataUri, names: Object.keys(ICONS) };
})();
