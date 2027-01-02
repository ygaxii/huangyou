#!/usr/bin/env node
/**
 * build.js —— 「新版 UI」本地生成器（只读原站数据，不动原站）
 *
 * 数据来源（只读）：
 *   ../site/data/collections/*.json   每日合集 + qzt 总合集
 *   ../site/public/thumbs/*.jpg       封面
 *
 * 输出去向：
 *   ./dist                       纯静态站（发布时 push-api.js 会整包推上去）
 *
 * 用法：
 *   node build.js            生成到 dist/
 *   node build.js --no-copy  不重新拷封面（封面已拷过时更快）
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const ROOT = __dirname;
const WEEKLY_FILE = path.join(ROOT, 'data', 'weekly.json');
const COLLECTIONS = path.join(ROOT, 'data', 'collections');
const PUB = path.join(ROOT, 'public');
const THUMBS = path.join(ROOT, 'public', 'thumbs');
const DIST = path.join(ROOT, 'dist');
const SRC = path.join(ROOT, 'src');
const cfg = require('./config.json');

const COPY_THUMBS = !process.argv.includes('--no-copy');

/* ---------------- 小工具 ---------------- */
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const shortName = (n, max) => (n.length > max ? n.slice(0, max) + '…' : n);

function readJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

/* 从标题里抽标签：[PC+安卓/SLG/动态] xxx */
function extractTags(name) {
  const m = String(name).match(/[【\[]([^】\]]{2,80})[】\]]/);
  let toks = [];
  if (m) toks = m[1].split(/[\/+、,，\s]+/).filter(Boolean);
  const out = [];
  for (const t of toks) {
    const v = t.trim();
    if (!v || v.length > 8) continue;
    if (/^\d+([.\d]*)?$/.test(v)) continue;
    if (out.indexOf(v) < 0) out.push(v);
    if (out.length >= 4) break;
  }
  return out;
}

function dayDiff(a, b) {
  const pa = String(a).split('-').map(Number), pb = String(b).split('-').map(Number);
  const da = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const db = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((db - da) / 86400000);
}

/* 标题归一化：空格 / 半角斜杠 / 全角斜杠 / 顿号都视为同一个分隔，用来判重 */
function normKey(s) {
  return String(s || '')
    .replace(/[／]/g, '/')
    .replace(/[\s\/、,，·\-—_]+/g, '')
    .toLowerCase();
}

/* 封面：数据里偶尔出现 thumbs/.jpg（文件名丢了）或文件不存在，给一张渐变占位图，别让卡片开天窗 */
function placeholderCover(name) {
  const raw = String(name || '').replace(/^[【\[][^\]】]*[\]】]\s*/, '').trim();
  const label = (raw || '暂无封面').slice(0, 6)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#ede9fe"/><stop offset="1" stop-color="#fbcfe8"/>' +
    '</linearGradient></defs>' +
    '<rect width="400" height="300" fill="url(#g)"/>' +
    '<text x="200" y="152" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#7c3aed">' + label + '</text>' +
    '<text x="200" y="192" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#a78bfa">暂无封面</text>' +
    '</svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function coverFor(cover, name) {
  const c = String(cover || '').replace(/^\.?\//, '');
  const base = path.basename(c);
  if (c && base && base !== '.jpg' && fs.existsSync(path.join(THUMBS, base))) return c;
  return placeholderCover(name);
}

/* 封面 URL：data: 开头的是占位图，不能再拼 base */
function coverUrl(base, cover) {
  // 可选：封面走第三方 CDN（config.json 的 imgCdn），留空或填本站域名就用本站
  const raw = String(cover || '');
  if (raw.startsWith('data:')) return raw;
  const cdn = (cfg.imgCdn || '').replace(/\/+$/, '');
  if (cdn && cdn.indexOf('ygaxii.github.io') < 0) {
    const enc = raw.replace(/^\.?\//, '').split('/').map(encodeURIComponent).join('/');
    return cdn + '/' + enc;
  }
  // 本地路径逐段编码：# % 空格等字符直接放进 URL 会坏掉
  const encLocal = raw.replace(/^\.?\//, '').split('/').map(encodeURIComponent).join('/');
  return base + encLocal;
}

/* 图片属性：CDN 加载失败自动换回本站，别让卡片变成空白 */
function imgAttrs(base, cover) {
  const raw = String(cover || '');
  const src = coverUrl(base, raw);
  if (src.startsWith('data:')) return 'src="' + src + '"';
  const local = base + raw.replace(/^\.?\//, '').split('/').map(encodeURIComponent).join('/');
  if (src === local) {
    return 'src="' + src + '" onerror="this.style.display=\'none\'"';
  }
  return 'src="' + src + '" data-local="' + local + '"' +
    ' onerror="if(this.dataset.local){this.src=this.dataset.local;this.removeAttribute(&quot;data-local&quot;)}else{this.style.display=\'none\'}"';
}

/* 封面 / 详情图支持：jpg png webp gif（按图片放）和 mp4 webm mov（按 video 放） */
function isVideoPath(p) {
  return /\.(mp4|webm|mov|m4v)$/i.test(String(p || ''));
}
/* 封面用：图片返回 <img>，视频返回静音自动循环播放的 <video> */
function coverTag(base, cover, opts) {
  opts = opts || {};
  const lazy = opts.lazy === false ? '' : ' loading="lazy"';
  const alt = opts.alt != null ? ' alt="' + esc(opts.alt) + '"' : '';
  if (isVideoPath(cover)) {
    return '<video class="cover-video"' + lazy + ' muted loop autoplay playsinline preload="metadata" ' +
      imgAttrs(base, cover) + alt + '></video>';
  }
  return '<img' + lazy + ' decoding="async" ' + imgAttrs(base, cover) + alt + '>';
}

/* ---------------- 读数据 ---------------- */
function loadAll() {
  const files = fs.readdirSync(COLLECTIONS).filter(f => /\.json$/i.test(f));
  const collections = [];
  for (const f of files) {
    const j = readJSON(path.join(COLLECTIONS, f));
    if (!j) {
      // 以前这里静默跳过：一个逗号写错，整份 qzt.json 就消失，总数从 512 掉到 293
      console.error("[错误] " + f + " 不是合法 JSON，已中止生成。修好再发布，否则线上会少掉整批资源。");
      process.exit(1);
    }
    if (!Array.isArray(j.games)) continue;
    collections.push({
      slug: j.slug || path.basename(f, '.json'),
      title: j.title || path.basename(f, '.json'),
      date: j.date || '',
      platform: j.platform || '',
      intro: j.intro || '',
      pinned: !!j.pinned,
      games: j.games
    });
  }
  collections.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const qzt = collections.find(c => c.slug === 'qzt');
  const daily = collections.filter(c => /^\d{8}/.test(c.slug));

  // 游戏名 → 首次出现的日期
  const dateOf = new Map();
  for (const c of daily) {
    for (const g of c.games) {
      if (!dateOf.has(g.name)) dateOf.set(g.name, c.date);
    }
  }

  const latestDate = daily.length ? daily[daily.length - 1].date : '';
  const master = [];
  const seen = new Set();
  // 同一款游戏在不同合集里可能写法不同（空格 / 斜杠 / 全角斜杠），
  // 归一化后去重，否则「夏日魔女」这种会被算成两款，页面上的总数就虚高
  const normKey = s => String(s)
    .replace(/[／]/g, '/')
    .replace(/[\s\/、,，·\-—_]+/g, '')
    .toLowerCase();
  const pushGame = (g, date, coll) => {
    if (!g || !g.name) return;
    const key = normKey(g.name);
    if (seen.has(key)) return;
    seen.add(key);
    master.push({
      name: g.name,
      desc: String(g.desc || "").trim(),
      cover: coverFor(g.cover, g.name),
      links: Array.isArray(g.links) ? g.links.filter(l => l && l.url) : [],
      date: date || '',
      collSlug: coll ? coll.slug : '',
      collTitle: coll ? coll.title : '',
      tags: extractTags(g.name)
    });
  };

  // qzt 为总表；每日合集里多出来的也补进去
  if (qzt) qzt.games.forEach(g => pushGame(g, dateOf.get(g.name) || qzt.date, qzt));
  for (const c of daily) c.games.forEach(g => pushGame(g, c.date, c));


  /* 上传时间：每日合集里的 addedAt 优先；没有 addedAt 的老资源按 qzt 里的先后顺序 */
  const addedAtOf = new Map();
  /* 所有合集都算（含求游戏 qiuyou）：只要带 addedAt 就参与「越后上传越靠前」 */
  for (const c of collections) for (const gm of (c.games || [])) {
    if (gm && gm.addedAt) { const k = normKey(gm.name); const prev = addedAtOf.get(k); if (!prev || gm.addedAt > prev) addedAtOf.set(k, gm.addedAt); }
  }
  master.forEach((g, i) => {
    g._seq = i;                                  // 原始追加顺序（越大越后上传）
    const at = addedAtOf.get(normKey(g.name));
    if (at) g.addedAt = at;
  });

  /* 越后上传的排越前面：有 addedAt 的按时间倒序，其余按 qzt 追加顺序倒序 */
  master.sort((a, b) => {
    const ta = a.addedAt ? Date.parse(a.addedAt) : 0;
    const tb = b.addedAt ? Date.parse(b.addedAt) : 0;
    if (ta && tb && ta !== tb) return tb - ta;
    if (ta && !tb) return -1;
    if (tb && !ta) return 1;
    return (b._seq || 0) - (a._seq || 0);
  });

  master.forEach((g, i) => {
    /* 稳定 id：按标题哈希，不再用序号 —— 否则每加一条资源所有详情页地址都会变，旧链接就会打开别的内容 */
    g.id = 'p' + crypto.createHash('sha1').update(normKey(g.name)).digest('hex').slice(0, 12);
    g.isNew = latestDate && g.date ? dayDiff(g.date, latestDate) <= 6 : false;
  });

  return { collections, daily, qzt, master, latestDate };
}

/* 样式/脚本指纹：内容一变就换 URL，避免浏览器/CDN 缓存住旧文件 */
const ASSET_VER = (function () {
  try {
    const h = crypto.createHash('sha1');
    h.update(fs.readFileSync(path.join(SRC, 'style.css')));
    h.update(fs.readFileSync(path.join(SRC, 'app.js')));
    return h.digest('hex').slice(0, 8);
  } catch (e) {
    return String(Date.now());
  }
})();
/* 访问统计：GoatCounter（config.analytics.goatcounter 为站点代码，留空则关闭） */
function analyticsTag() {
  const a = cfg.analytics || {};
  const code = String(a.goatcounter || '').trim();
  if (!code) return '';
  return '<script data-goatcounter="https://' + esc(code) + '.goatcounter.com/count"' +
    ' data-goatcounter-settings=\'{"allow_local": false}\'' +
    ' async src="https://gc.zgo.at/count.js"><' + '/script>';
}

/* 顶部工具入口：config.tools 里配 {label, url, icon}，url 以 http 开头就新窗口打开 */
function toolBar(base) {
  const list = Array.isArray(cfg.tools) ? cfg.tools.filter(x => x && x.label && x.url) : [];
  if (!list.length) return '';
  const items = list.map(function (x) {
    const url = String(x.url);
    const external = /^https?:\/\//i.test(url);
    const href = external ? url : base + url.replace(/^\.?\//, '');
    const attrs = external ? ' target="_blank" rel="noopener"' : '';
    return '<a class="tool-chip" href="' + esc(href) + '"' + attrs + '>' +
      '<span class="tool-ico">' + esc(x.icon || '🔗') + '</span>' +
      '<span class="tool-label">' + esc(x.label) + '</span>' +
      (x.desc ? '<span class="tool-desc">' + esc(x.desc) + '</span>' : '') +
      '</a>';
  });
  return '<nav class="tool-bar" aria-label="工具入口"><div class="container tool-bar-inner">' + items.join('') + '</div></nav>';
}

/* ---------------- 页面骨架 ---------------- */
function shell(opt) {
  const base = opt.base || '';
  const nav = [
    { t: '首页', h: base + 'index.html', k: 'home' },
    { t: '全部资源', h: base + 'index.html#all', k: 'all' },
    { t: '安卓直装', h: base + 'index.html#android', k: 'android' },
    { t: '合集', h: base + 'collection.html', k: 'collections' }
  ];
  // 配置里的工具/外链入口（工具下载、导航页、求游戏、使用说明…）
  (Array.isArray(cfg.tools) ? cfg.tools : []).forEach(function (x) {
    if (!x || !x.label || !x.url) return;
    const url = String(x.url);
    const ext = /^https?:\/\//i.test(url);
    nav.push({
      t: x.label,
      h: ext ? url : base + url.replace(/^\.?\//, ''),
      k: ext ? '' : url.replace(/^.*\//, '').replace(/\.html?$/, ''),
      ext
    });
  });
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(opt.title)}</title>
<meta name="description" content="${esc(opt.desc || cfg.tagline)}" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='24' fill='%23a855f7'/%3E%3Ctext x='50' y='68' font-size='54' text-anchor='middle' fill='white' font-family='sans-serif'%3Ey%3C/text%3E%3C/svg%3E" />
<link rel="stylesheet" href="${base}assets/style.css?v=${ASSET_VER}" />
</head>
<body>
<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="${base}index.html">
      <span class="brand-logo">y</span>
      <span class="brand-name">${esc(cfg.siteName)}</span>
    </a>
    <nav class="main-nav">
      ${nav.map(n => `<a href="${n.h}" class="${opt.active === n.k ? 'active' : ''}"${n.ext ? ' target="_blank" rel="noopener"' : ''}>${esc(n.t)}</a>`).join('')}
    </nav>
    <div class="header-tools">
      <div class="search-box">
        <input id="searchInput" type="search" placeholder="搜索资源…" autocomplete="off" />
        <span class="icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></span>
      </div>
      <button class="icon-btn" id="themeToggle" title="切换主题"></button>
      <a class="btn-grad" href="${esc(cfg.siteUrl)}">主站</a>
    </div>
  </div>
</header>
${opt.body}
<footer class="site-footer">
  <div class="container footer-inner">
    <span>© ${new Date().getFullYear()} ${esc(cfg.siteName)}</span>
    <span>${esc(cfg.tagline)}</span>
  </div>
</footer>
${adFloat(base)}
<script src="${base}assets/app.js?v=${ASSET_VER}"></script>
${analyticsTag()}

</body>
</html>`;
}

/* ---------------- 组件 ---------------- */
/* 从标题里扒发售/更新日期：兼容【2026年11月18日 发售】【2026-11-18】（11月18日 更新）等写法 */
function releaseDate(name) {
  const s = String(name || '');
  let m, y, mo, d, label = '';
  // 2026年11月18日 / 2026年11月18日23点 发售
  m = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日([^】\]\)]*)/.exec(s);
  if (m) {
    y = +m[1]; mo = +m[2]; d = +m[3];
    const tail = m[4] || '';
    if (/发售|发行|release/i.test(tail)) label = '发售';
    else if (/更新|update/i.test(tail)) label = '更新';
  } else {
    // 2026-11-18 / 2026/11/18 / 2026.11.18
    m = /(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      // 11月18日（没年份，按今年算）
      m = /(\d{1,2})\s*月\s*(\d{1,2})\s*日([^】\]\)]*)/.exec(s);
      if (m) {
        y = new Date().getFullYear(); mo = +m[1]; d = +m[2];
        const tail = m[3] || '';
        if (/发售|发行|release/i.test(tail)) label = '发售';
      }
    }
  }
  if (!y || !mo || !d || mo > 12 || d > 31) return null;
  return { y, m: mo, d, label, iso: y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0') };
}

/* 封面右下角的日期徽章 */

function dateBadge(g) {
  const r = releaseDate(g.name);
  if (!r) return '';
  const txt = r.y + '.' + String(r.m).padStart(2, '0') + '.' + String(r.d).padStart(2, '0');
  const cls = r.label === '发售' ? ' is-release' : '';
  return '<span class="post-date' + cls + '" title="' + esc(r.iso + (r.label ? ' ' + r.label : '')) + '">' +
    '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>' +
    '<span>' + txt + (r.label ? ' ' + r.label : '') + '</span></span>';
}

function postCard(g, base, opts) {
  const stable = !!(opts && opts.stable);   // 详情页的相关推荐：不随最新日期变动
  const isNew = g.isNew && !stable;
  const tags = g.tags.slice(0, 2).map((t, i) =>
    `<span class="tag${i === 0 && isNew ? ' hot' : ''}">${esc(t)}</span>`).join('');
  const href = `${base}post/${g.id}.html`;
  const dataTags = g.tags.join(' ');
  return `<a class="post-card" href="${href}"
     data-name="${esc(g.name.toLowerCase())}"
     data-tags="${esc(dataTags)}"
     data-new="${isNew ? 1 : 0}">
    <span class="post-cover">
      ${coverTag(base, g.cover, { alt: shortName(g.name, 30) })}
      <span class="post-tagline">${tags}</span>
      ${dateBadge(g)}
    </span>
    <span class="post-body">
      <span class="post-title">${esc(g.name)}</span>
      <span class="post-foot">
        <span class="avatar">y</span>
        ${(opts && opts.noDate) ? "" : "<span>" + esc(g.date.slice(5) || "合集") + "</span>"}
        ${(opts && opts.noDate) ? "" : '<span class="dot"></span>'}
        <span class="m">${g.links.length} 个下载口</span>
      </span>
    </span>
  </a>`;
}

/* 站长每周推荐：读 data/weekly.json，按标题匹配资源，匹配不到就跳过并提示 */
function buildWeekly(ctx, base) {
  const w = readJSON(WEEKLY_FILE);
  const empty = function (msg) { return { week: '', html: '<div class="rank-empty">' + msg + '</div>' }; };
  if (!w || !Array.isArray(w.picks) || !w.picks.length) return empty('本周还没挑，稍后补上～');
  const items = [];
  w.picks.forEach(function (p) {
    const raw = (p && (p.name || p.title)) ? (p.name || p.title) : p;
    const key = normKey(raw);
    const g = ctx.master.find(function (m) { return normKey(m.name) === key; });
    if (!g) {
      console.warn('[每周推荐] 找不到资源，已跳过：' + String(raw).slice(0, 50));
      return;
    }
    const comment = (p && p.comment) ? String(p.comment).trim() : '';
    items.push(
      '<a class="rank-item" href="' + base + 'post/' + g.id + '.html">' +
        '<span class="rank-thumb">' + coverTag(base, g.cover, { alt: '' }) + '</span>' +
        '<span class="rank-main">' +
          '<span class="rank-title">' + esc(g.name) + '</span>' +
          '<span class="rank-meta"><span>' + esc(g.tags.slice(0, 2).join(' · ') || '资源') + '</span></span>' +
          (comment ? '<span class="rank-comment">' + esc(comment) + '</span>' : '') +
        '</span>' +
      '</a>'
    );
  });
  if (!items.length) return empty('本周推荐没匹配上资源，检查下名字');
  return { week: w.week || '', html: items.join('') };
}

function sidebar(ctx, base) {
  const weekly = buildWeekly(ctx, base);
  const { master, daily, latestDate } = ctx;
  // 标签云
  const tagCount = new Map();
  for (const g of master) {
    for (const t of g.tags) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  }
  const cloud = [...tagCount.entries()]
    .filter(e => e[1] >= 8)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14);

  const cloudHtml = cloud.map(([t, n]) =>
    `<a href="${base}index.html#all" data-q="${esc(t)}">${esc(t)} <span class="n">${n}</span></a>`).join('');

  return `<aside class="page-side">
  <div class="side-card">
    <div class="side-head">
      <span class="side-title"><span class="ico">📊</span>资源统计</span>
      <a class="side-link" href="${base}index.html#all">全部</a>
    </div>
    <div class="stat-grid">
      <div class="stat-cell"><div class="stat-num">${master.length}</div><div class="stat-label">款资源</div></div>
      <div class="stat-cell"><div class="stat-num">${daily.length}</div><div class="stat-label">个合集</div></div>
      <div class="stat-cell"><div class="stat-num">${esc((latestDate || '').slice(5))}</div><div class="stat-label">最近更新</div></div>
    </div>
  </div>

  <div class="side-card">
    <div class="side-head">
      <span class="side-title"><span class="ico">⭐</span>每周推荐</span>
    </div>
    <div class="rank-list">${weekly.html}</div>
  </div>

  <div class="side-card">
    <div class="side-head">
      <span class="side-title"><span class="ico">🕒</span>最近合集</span>
      <a class="side-link" href="${base}collection.html">全部</a>
    </div>
    <div class="rank-list">
      ${daily.slice(-4).reverse().map(c => `
        <a class="rank-item" href="${base}collection/${esc(c.slug)}.html">
          <span class="rank-main">
            <span class="rank-title">${esc(c.title)}</span>
            <span class="rank-meta"><span>${esc(c.date)}</span><span>·</span><span>${c.games.length} 款</span></span>
          </span>
        </a>`).join('')}
    </div>
  </div>
</aside>`;
}

function heroBlock(ctx, base) {
  const picks = ctx.master.slice(0, 5);
  if (!picks.length) return '';
  const slides = picks.map((g, i) => `
    <div class="hero-slide${i === 0 ? ' is-active' : ''}">
      ${coverTag(base, g.cover, { alt: '', lazy: false })}
      <div class="hero-caption">
        <span class="hero-badge">本期精选</span>
        <h2 class="hero-title">${esc(g.name)}</h2>
        <div class="hero-meta">${esc(g.date)} · ${esc(g.tags.join(' / ') || '资源')} · ${g.links.length} 个下载口${(function(){const r=releaseDate(g.name);return r?` · <span class="hero-date">📅 ${esc(r.iso)}${r.label?' '+esc(r.label):''}</span>`:'';})()}</div>
        <a class="hero-cta" href="${base}post/${g.id}.html">立即查看 →</a>
      </div>
    </div>`).join('');

  const dots = picks.map((_, i) =>
    `<button type="button" class="${i === 0 ? 'is-active' : ''}" aria-label="第 ${i + 1} 张"></button>`).join('');

  return `<section class="hero">
  <div class="hero-viewport">${slides}</div>
  <button class="hero-arrow prev" type="button" aria-label="上一张">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>
  </button>
  <button class="hero-arrow next" type="button" aria-label="下一张">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m9 18 6-6-6-6"/></svg>
  </button>
  <div class="hero-dots">${dots}</div>
</section>`;
}

function quickLinks(base, ctx) {
  // 快捷入口里的数字统一从总数来，别在 config 里手写（写死就会跟页面上的数字打架）
  const total = String((ctx && ctx.master && ctx.master.length) || 0);
  return `<div class="quick-grid">
    ${cfg.quickLinks.map(q => `
      <a class="quick-card" href="${q.to === '#all' ? base + 'index.html#all' : q.to}">
        <span class="quick-icon ${esc(q.tone)}">${q.icon}</span>
        <span>
          <span class="quick-label">${esc(q.label)}</span>
          ${q.desc ? '<span class="quick-desc">' + esc(String(q.desc).replace(/\{total\}/g, total)) + '</span>' : ''}
        </span>
      </a>`).join('')}
  </div>`;
}

function noticeBlock() {
  const a = cfg.announcement;
  return `<section class="notice">
    <div class="notice-head">
      <span class="notice-badge">${esc(a.badge)}</span>
      <span class="notice-title">${esc(a.title)}</span>
    </div>
    <div class="notice-body">
      ${a.lines.map((l, i) => `<div class="notice-line ${i === 0 ? 'blue' : i === 2 ? 'pink' : ''}">${esc(l)}</div>`).join('')}
    </div>
  </section>`;
}

/* 介绍正文：有「•」就拆成项目符号列表，否则按换行分段 */
function descHtml(desc, base) {
  base = base || '';
  // 换行约定（三种都认）：
  //   1) JSON 里写 "\n"（真换行）  2) 字面写 \n（两个字符，命令行录入常用）  3) 写 <br>
  // 项目符号：• ◆ ■ ● 开头的段落会变成 <li>；开头的 ★ / ☆ 当装饰去掉
  let s = String(desc || '')
    .replace(/\\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .trim();
  if (!s) return '';
  s = s.replace(/^[★☆]\s*/, '');

  const para = t => '<p>' + esc(t) + '</p>';
  const imgLine = t => '<figure class="desc-figure"><img loading="lazy" decoding="async" ' +
    imgAttrs(base, t.trim()) + ' alt=""></figure>';
  const IMG_RE = /^\[\[img:(.+?)\]\]$/;
  const VIDEO_RE = /^\[\[video:(.+?)\]\]$/;
  const list = arr => '<ul class="desc-list">' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';

  // 有换行就按行分段（最直观，也最可控）
  if (/\n/.test(s)) {
    return s.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(x => {
      const m = x.match(IMG_RE);
      if (m) return imgLine(m[1]);
      const v = x.match(VIDEO_RE);
      if (v) return '<figure class="desc-figure"><video muted loop autoplay playsinline controls preload="metadata" ' + imgAttrs(base, v[1].trim()) + '></video></figure>';
      return para(x);
    }).join('');
  }

  // 整段就是一个图片标记
  {
    const m = s.match(IMG_RE);
    if (m) return imgLine(m[1]);
  }

  // 没有换行但有项目符号：拆成列表
  if (/[•◆■●]/.test(s)) {
    const parts = s.split(/[•◆■●]/).map(x => x.trim()).filter(Boolean);
    let lead = '';
    if (parts.length && !/^(新增|修复|优化|调整|更新|改)/.test(parts[0])) lead = parts.shift();
    return (lead ? para(lead) : '') + (parts.length ? list(parts) : '');
  }

  return para(s);
}

/* ---------------- 留言区（Twikoo，沿用旧线程，老评论不丢） ---------------- */
function commentBlock() {
  const tw = cfg.twikoo || {};
  const envId = String(tw.envId || '').trim();
  if (!envId) return '';
  const opts = JSON.stringify({
    envId: envId,
    el: '#tcomment',
    path: tw.path || 'comments',
    url: tw.url || '',
    lang: 'zh-CN'
  });
  return `<section class="comments-card" id="comments">
  <div class="comments-head">
    <span class="section-title" style="margin:0">留言区</span>
    <span class="comments-sub">想要什么 / 打不开 / 报错，都写这儿</span>
  </div>
  <div id="tcomment" class="twikoo-box"></div>
</section>
<script>
(function () {
  var box = document.getElementById('tcomment');
  if (!box) return;
  var opts = ${opts};
  function start() {
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/twikoo@2.0.15/dist/twikoo.all.min.js';
    s.async = true;
    s.onload = function () {
      try { twikoo.init(opts); }
      catch (e) { box.innerHTML = '<div class="c-empty">评论区初始化失败，刷新试试。</div>'; }
    };
    s.onerror = function () {
      box.innerHTML = '<div class="c-empty">评论区加载失败：连不上评论服务，开个加速器再刷新。</div>';
    };
    document.head.appendChild(s);
  }
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      for (var i = 0; i < es.length; i++) { if (es[i].isIntersecting) { io.disconnect(); start(); return; } }
    }, { rootMargin: '300px' });
    io.observe(box);
  } else { start(); }
})();
</script>`;
}

/* ---------------- 广告位：右下角官方 Q 群浮窗 ---------------- */
function adFloat() {
  const q = cfg.qqGroup || {};
  const num = String(q.number || '').trim();
  if (!num) return '';
  return `<div class="ad-float" id="qqFloat" data-qq="${esc(num)}" title="点击复制群号">
  <span class="ad-float-icon">💬</span>
  <span class="ad-float-text">Q群 <b>${esc(num)}</b></span>
  <button class="ad-float-close" type="button" aria-label="关闭">×</button>
</div>`;
}

/* ---------------- 页面：首页 ---------------- */
function buildIndex(ctx) {
  const base = '';
  /* 判断是不是「安卓」资源：标题前缀（【】或 [] 里）含安卓，或标签里含安卓 */
  function isAndroidGame(g) {
    const hasTag = (g.tags || []).some(t => String(t).indexOf('安卓') >= 0);
    if (hasTag) return true;
    const n = String(g.name || '');
    let cut = n.length;
    const a = n.indexOf(']'), c = n.indexOf('】');
    if (a >= 0) cut = Math.min(cut, a);
    if (c >= 0) cut = Math.min(cut, c);
    return n.slice(0, cut).indexOf('安卓') >= 0;
  }
  const tabs = [
    { k: 'all', t: '全部', n: ctx.master.length },
    { k: 'android', t: '安卓直装', n: ctx.master.filter(isAndroidGame).length }
  ];

  const cards = ctx.master.map(g => postCard(g, base)).join('\n');

  const body = `<div class="container page">
  <div class="page-main">
    ${heroBlock(ctx, base)}

    ${noticeBlock()}

    <div class="tabs" id="all">
      ${tabs.map((t, i) => `<button class="tab${i === 0 ? ' is-active' : ''}" data-tab="${esc(t.k)}" type="button">${t.t}<span class="count">${t.n}</span></button>`).join('')}
      <a class="tab" href="collection.html">全部合集</a>
    </div>

    <div class="grid-posts" id="postGrid">
      ${cards}
    </div>
    <div class="empty hidden" id="emptyState">没找到匹配的资源，换个关键词试试。</div>
    <div class="load-more-wrap"><button class="load-more" type="button">加载更多</button></div>
  </div>
  ${sidebar(ctx, base)}
</div>
<script type="application/json" id="gameIndex">${JSON.stringify(ctx.master.slice(0, 120).map(g => ({
    n: esc(shortName(g.name, 42)),
    c: esc(g.cover),
    u: 'post/' + g.id + '.html',
    t: esc(g.tags[0] || '资源')
  })))}</script>`;

  return shell({ title: `${cfg.siteName} · ${cfg.tagline}`, desc: cfg.tagline, body, active: 'home', base });
}

/* ---------------- 页面：合集列表 ---------------- */
function buildCollectionList(ctx) {
  const base = '';
  const rows = ctx.daily.slice().reverse().map(c => `
    <a class="post-card" href="collection/${esc(c.slug)}.html">
      <span class="post-cover">
        ${coverTag('', coverFor((c.games[0] && c.games[0].cover) || '', (c.games[0] && c.games[0].name) || c.title), { alt: '' })}
        <span class="post-tagline"><span class="tag hot">${c.games.length} 款</span></span>
      </span>
      <span class="post-body">
        <span class="post-title">${esc(c.title)}</span>
        <span class="post-foot"><span class="avatar">y</span><span>${esc(c.date)}</span></span>
      </span>
    </a>`).join('');

  const body = `<div class="container page">
  <div class="page-main">
    <div class="breadcrumb"><a href="index.html">首页</a><span>/</span><span>合集</span></div>
    <div class="section-head"><h1 class="section-title" style="margin:0">全部合集</h1>
      <span class="pill">${ctx.daily.length} 个合集 · ${ctx.master.length} 款</span></div>

    <div class="grid-posts">${rows}</div>

    ${commentBlock()}
  </div>
  ${sidebar(ctx, base)}
</div>`;
  return shell({ title: `全部合集 · ${cfg.siteName}`, body, active: 'collections', base });
}

/* ---------------- 页面：单个合集 ---------------- */
function buildCollectionPage(ctx, c) {
  const base = '../';
  /* 越后上传的排越前：有 addedAt 的按时间倒序，没有的按文件里的先后倒序 */
  const ordered = c.games.map((g, i) => ({ g, i })).sort((x, y) => {
    const ta = x.g.addedAt ? Date.parse(x.g.addedAt) : 0;
    const tb = y.g.addedAt ? Date.parse(y.g.addedAt) : 0;
    if (ta && tb && ta !== tb) return tb - ta;
    if (ta && !tb) return -1;
    if (tb && !ta) return 1;
    return y.i - x.i;
  }).map(x => x.g);
  const games = ordered.map(g => {
    const key = normKey(g.name);
    return ctx.master.find(m => normKey(m.name) === key);
  }).filter(Boolean);
  const cards = games.map(g => postCard(g, base)).join('');

  const body = `<div class="container page">
  <div class="page-main">
    <div class="breadcrumb"><a href="${base}index.html">首页</a><span>/</span><a href="${base}collection.html">合集</a><span>/</span><span>${esc(c.title)}</span></div>
    <div class="section-head">
      <h1 class="section-title" style="margin:0">${esc(c.title)}</h1>
      <span class="pill">${esc(c.date)} · ${games.length} 款</span>
    </div>

    <div class="grid-posts">${cards}</div>
    <div class="load-more-wrap"><a class="load-more" href="${base}index.html#all">看完 → 回全部资源</a></div>
  </div>
  ${sidebar(ctx, base)}
</div>`;
  return shell({ title: `${c.title} · ${cfg.siteName}`, body, active: 'collections', base });
}

/* 从简介里把 [[img:...]] 图片标记抽出来（返回 剩余的简介 和 图片地址数组） */
function takeDescImages(desc) {
  const media = [];
  const clean = String(desc || '')
    .replace(/\\n/g, '\n')
    .replace(/\[\[(img|video|gif):(.+?)\]\]/g, function (m, kind, src) {
      const s = String(src).trim();
      if (!s) return '';
      media.push({ type: kind === 'video' || isVideoPath(s) ? 'video' : 'img', src: s });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { desc: clean, media: media };
}

/* 顶部图片轮播：第一张是封面，后面是简介里的详情图 */
function detailGallery(cover, media, base) {
  if (!media || !media.length) return '';   // 没有详情图/视频就用原来的封面大图（不改成轮播）
  const slides = [{ type: isVideoPath(cover) ? 'video' : 'img', src: cover }].concat(media || []).filter(function (x) { return x && x.src; });
  if (!slides.length) return '';
  const many = slides.length > 1;
  return `<div class="detail-slider" id="heroSlider" data-slider>
      <div class="slider-viewport"><div class="slider-track">${slides.map(function (sl, i) {
        if (sl.type === 'video') {
          return `<div class="slider-slide slider-slide-video"><video muted loop autoplay playsinline controls preload="metadata" ${imgAttrs(base, sl.src)}></video></div>`;
        }
        return `<div class="slider-slide"><img ${imgAttrs(base, sl.src)} alt="图片 ${i + 1}" ${i === 0 ? '' : 'loading="lazy"'} decoding="async"></div>`;
      }).join('')}</div></div>
      ${many ? `<button class="slider-btn prev" type="button" aria-label="上一张">‹</button>
      <button class="slider-btn next" type="button" aria-label="下一张">›</button>
      <div class="slider-dots">${slides.map(function (_, i) {
        return `<button type="button" class="slider-dot${i === 0 ? ' is-active' : ''}" data-i="${i}" aria-label="第 ${i + 1} 张"></button>`;
      }).join('')}</div>` : ''}
    </div>`;
}

/* ---------------- 页面：单个资源 ---------------- */
function buildPostPage(ctx, g) {
  const base = '../';
  const others = ctx.master.filter(x => x.id !== g.id);
  const sameColl = others.filter(x => x.collSlug === g.collSlug);
  /* 按 id（标题哈希）排序 —— 与资源数量和顺序无关，加新资源不会牵动别人的详情页 */
  const related = (sameColl.length ? sameColl : others)
    .slice().sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 4);

  const picked = takeDescImages(g.desc);
  const gallery = detailGallery(g.cover, picked.media, base);
  const descOnly = picked.desc;
  const links = g.links.map((l, i) =>
    `<a class="dl-btn${i > 0 ? ' alt' : ''}" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label || '下载')}</a>`).join('');

  const body = `<div class="container page">
  <div class="page-main">
    <div class="breadcrumb"><a href="${base}index.html">首页</a><span>/</span><a href="${base}index.html#all">全部资源</a><span>/</span><span>${esc(shortName(g.name, 24))}</span></div>

    <article class="detail-card">
      ${gallery || `<div class="detail-hero">${coverTag(base, g.cover, { alt: '', lazy: false })}</div>`}
      <div class="detail-body">
        <h1 class="detail-title">${esc(g.name)}</h1>
        <div class="detail-meta">
          ${g.tags.map(t => `<span class="pill">${esc(t)}</span>`).join('')}
          <span class="pill">${esc(g.date || '合集')}</span>
          ${(function () {
            const r = releaseDate(g.name);
            return r ? `<span class="pill pill-date">📅 ${esc(r.iso)}${r.label ? ' ' + esc(r.label) : ''}</span>` : '';
          })()}
          ${g.collTitle ? `<a class="pill" href="${base}collection/${esc(g.collSlug)}.html">${esc(g.collTitle)}</a>` : ''}
        </div>
        <div class="detail-actions">${links || '<span class="pill">暂无下载链接</span>'}</div>
      </div>
    </article>



    ${descOnly ? `<section class="detail-desc">
      <div class="section-head" style="margin:0 0 12px"><h2 class="section-title" style="margin:0">游戏介绍</h2></div>
      <div class="desc-body">${descHtml(descOnly, base)}</div>
    </section>` : `<section class="detail-desc">
      <div class="section-head" style="margin:0 0 12px"><h2 class="section-title" style="margin:0">游戏介绍</h2></div>
      <div class="desc-body"><p class="desc-muted">这款还没写介绍。想知道内容/版本，可以拉到页面底部留言问。</p></div>
    </section>`}

    <div class="section-head"><h2 class="section-title" style="margin:0">同一合集里的其它资源</h2></div>
    <div class="grid-posts">${related.map(x => postCard(x, base, { stable: true, noDate: true })).join('')}</div>
  </div>
  <!-- 详情页不再嵌全局侧栏（数字每周推荐会变，导致每次发布全站重写） -->
</div>`;
  return shell({ title: `${shortName(g.name, 40)} · ${cfg.siteName}`, desc: g.name, body, base });
}

/* ---------------- 页面：求游戏 ---------------- */
function buildRequest(ctx) {
  const base = '';
  const reqColl = ctx.collections.find(c => c.slug === 'qiuyou');
  /* 新加的排最前：有 addedAt 的按时间倒序，其余保持原顺序排后面 */
  const reqList = (reqColl ? reqColl.games.map((g, i) => ({ g, i })) : []).sort((x, y) => {
    const a = x.g, b = y.g;
    const ta = a.addedAt || '', tb = b.addedAt || '';
    if (ta && tb && ta !== tb) return tb.localeCompare(ta);
    if (ta && !tb) return -1;
    if (tb && !ta) return 1;
    return y.i - x.i;
  }).map(x => x.g);
  const PER = 10;
  const totalReq = reqList.length;
  const reqPages = Math.max(1, Math.ceil(totalReq / PER));
  const reqCards = reqList.map(g => {
    const found = ctx.master.find(m => m.name === g.name);
    if (found) return postCard(found, base, { noDate: true });
    const href = (g.links && g.links[0] && g.links[0].url) || '#';
    return `<a class="post-card" href="${esc(href)}" target="_blank" rel="noopener" data-name="${esc(String(g.name).toLowerCase())}" data-tags="" data-new="0">
      <span class="post-cover"><img loading="lazy" src="${esc(g.cover || '')}" alt="" onerror="this.style.display='none'"><span class="post-tagline"><span class="tag hot">留言所求</span></span></span>
      <span class="post-body"><span class="post-title">${esc(g.name)}</span>
      <span class="post-foot"><span class="avatar">y</span><span>已上架</span></span></span>
    </a>`;
  });
  const games = reqCards.map((html, i) => html.replace('<a class="post-card"', '<a data-req-i="' + i + '" class="post-card"')).join('');

  const body = `<div class="container page">
  <div class="page-main">
    <div class="breadcrumb"><a href="index.html">首页</a><span>/</span><span>求游戏</span></div>
    <div class="section-head">
      <h1 class="section-title" style="margin:0">求游戏区域</h1>
      <span class="pill">共 ${(reqColl ? reqColl.games.length : 0)} 款</span>
    </div>
    <section class="notice">
      <div class="notice-head"><span class="notice-badge">说明</span><span class="notice-title">想要什么，留言告诉我</span></div>
      <div class="notice-body">
        <div class="notice-line blue">在主站评论区留下游戏名（附上版本号更好找），我会按顺序补。</div>
        <div class="notice-line">下面这些是已经按留言补上的。</div>
      </div>
    </section>

    <div class="grid-posts" id="reqGrid">${games}</div>
    <div class="req-pager" id="reqPager" style="display:none"></div>
    <style>
.req-pager{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;margin:20px 0 6px}
.req-pager a{display:inline-flex;align-items:center;justify-content:center;min-width:38px;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel);color:var(--text-2);font-size:14px;text-decoration:none}
.req-pager a:hover{border-color:var(--purple);color:var(--purple)}
.req-pager a.is-active{background:var(--purple);border-color:var(--purple);color:#fff;font-weight:600}
.req-pager a.is-disabled{opacity:.45;pointer-events:none}
.req-pager .req-dots{color:var(--faint);padding:0 2px;font-size:14px}
.req-pager .req-info{border:0;background:none;color:var(--faint);font-size:12.5px;padding:0 6px;min-width:0;height:auto}
@media (max-width:640px){.req-pager{gap:6px}.req-pager a{min-width:34px;height:34px;padding:0 9px;font-size:13px}.req-pager .req-info{width:100%;text-align:center;order:3}}
</style>
    <script>
(function () {
  var PER = 10;
  var cards = Array.prototype.slice.call(document.querySelectorAll('.grid-posts .post-card[data-req-i]'));
  if (!cards.length) return;
  var total = cards.length, pages = Math.max(1, Math.ceil(total / PER));
  var pager = document.getElementById('reqPager');
  if (!pager) return;
  function cur() {
    var m = /[?&]page=(\\d+)/.exec(location.search);
    var p = m ? parseInt(m[1], 10) : 1;
    if (!isFinite(p) || p < 1) p = 1;
    if (p > pages) p = pages;
    return p;
  }
  function render(p) {
    cards.forEach(function (c, idx) {
      c.style.display = (idx >= (p - 1) * PER && idx < p * PER) ? '' : 'none';
    });
    if (pages <= 1) { pager.style.display = 'none'; return; }
    var html = '';
    var prev = Math.max(1, p - 1), next = Math.min(pages, p + 1);
    html += '<a href="?page=' + prev + '" data-p="' + prev + '" class="' + (p <= 1 ? 'is-disabled' : '') + '" aria-label="上一页">‹ 上一页</a>';
    var nums = [], i;
    for (i = 1; i <= pages; i++) {
      if (i === 1 || i === pages || Math.abs(i - p) <= 2) nums.push(i);
    }
    var last = 0;
    nums.forEach(function (n) {
      if (n - last > 1) html += '<span class="req-dots">…</span>';
      html += '<a href="?page=' + n + '" data-p="' + n + '" class="' + (n === p ? 'is-active' : '') + '">' + n + '</a>';
      last = n;
    });
    html += '<a href="?page=' + next + '" data-p="' + next + '" class="' + (p >= pages ? 'is-disabled' : '') + '" aria-label="下一页">下一页 ›</a>';
    html += '<span class="req-info">第 ' + p + ' / ' + pages + ' 页 · 每页 10 条 · 共 ' + total + ' 条</span>';
    pager.innerHTML = html;
    pager.style.display = '';
  }
  pager.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== pager && !(el.getAttribute && el.getAttribute('data-p'))) el = el.parentNode;
    if (!el || el === pager) return;
    e.preventDefault();
    if (el.className.indexOf('is-disabled') >= 0) return;
    var np = parseInt(el.getAttribute('data-p'), 10);
    if (!np || np === cur()) return;
    if (history.replaceState) {
      try { history.replaceState(null, '', location.pathname + (np > 1 ? '?page=' + np : '') + location.hash); } catch (err) {}
    }
    render(np);
    var grid = document.getElementById('reqGrid');
    if (grid && grid.scrollIntoView) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  render(cur());
})();
</script>

    ${commentBlock()}
  </div>
  ${sidebar(ctx, base)}
</div>`;
  return shell({ title: `求游戏 · ${cfg.siteName}`, body, base, active: 'request' });
}

/* ---------------- 页面：使用说明 ---------------- */
function buildHelp() {
  const base = '';
  const steps = [
    ['01', '先看资源页', '点任意卡片进详情页，页面底部有百度 / 夸克两个下载口，任选一个。'],
    ['02', '保存到自己网盘', '打开链接后先「保存到我的网盘」，再在客户端里下载，不然容易文件缺失。'],
    ['03', '解压', '每个游戏里都配置了详细解压教程。'],
    ['04', '解压密码', '绝大多数资源的密码写在下载页说明里，没有就是没设密码。'],
    ['05', '运行', 'PC 端解压后找 .exe 双击；安卓解压后装 .apk。路径别带中文有时能少踩坑。']
  ];
  const body = `<div class="container page">
  <div class="page-main">
    <div class="breadcrumb"><a href="index.html">首页</a><span>/</span><span>使用说明</span></div>
    <section class="notice">
      <div class="notice-head"><span class="notice-badge">新手</span><span class="notice-title">下载 / 解压 / 安装，一次讲清</span></div>
      <div class="notice-body">
        ${steps.map(s => `<div class="notice-line"><b>${s[0]}</b> ${esc(s[1])} —— ${esc(s[2])}</div>`).join('')}
      </div>
    </section>
    <section class="notice">
      <div class="notice-head"><span class="notice-badge">常见问题</span><span class="notice-title">还是打不开？</span></div>
      <div class="notice-body">
        <div class="notice-line pink">链接失效 / 文件为空：去「求游戏」留言，我补。</div>
        <div class="notice-line">解压报错：详细看一遍解压教程，如果一个解压的软件不行就换一个。</div>
        <div class="notice-line">杀软报毒：压缩包里的破解补丁常被误报，介意就别下。</div>
      </div>
    </section>

    <div class="load-more-wrap"><a class="load-more" href="index.html#all">回全部资源</a></div>
  </div>
  ${'<aside class="page-side"></aside>'}
</div>`;
  return shell({ title: `使用说明 · ${cfg.siteName}`, body, base, active: 'help' });
}

/* ---------------- 页面：工具下载 ---------------- */
function buildTools() {
  const base = '';
  const data = readJSON(path.join(ROOT, 'data', 'tools.json')) || {};
  const groups = Array.isArray(data.groups) ? data.groups.filter(g => g && g.name) : [];
  const total = groups.reduce(function (n, g) { return n + ((g.items || []).filter(i => i && i.name).length); }, 0);

  const groupHtml = groups.map(function (g) {
    const items = (g.items || []).filter(function (i) { return i && i.name; });
    if (!items.length) return '';
    const cards = items.map(function (i) {
      const meta = [i.platform, i.size].filter(Boolean).join(' · ');
      return '<div class="tool-card">' +
        '<span class="tool-card-ico">' + esc(i.icon || '🔧') + '</span>' +
        '<div class="tool-card-main">' +
          '<div class="tool-card-name">' + esc(i.name) + '</div>' +
          (i.desc ? '<div class="tool-card-desc">' + esc(i.desc) + '</div>' : '') +
          (meta ? '<div class="tool-card-meta">' + esc(meta) + '</div>' : '') +
        '</div>' +
        '<a class="tool-dl" href="' + esc(i.url || '#') + '" target="_blank" rel="noopener">下载</a>' +
        '</div>';
    }).join('');
    return '<section class="tool-group">' +
      '<div class="section-head"><h2 class="section-title" style="margin:0">' + esc(g.name) + '</h2>' +
      '<span class="pill">' + items.length + ' 个</span></div>' +
      '<div class="tool-grid">' + cards + '</div>' +
      '</section>';
  }).join('');

  const body = '<div class="container page">' +
    '<div class="page-main">' +
    '<div class="breadcrumb"><a href="index.html">首页</a><span>/</span><span>工具下载</span></div>' +
    '<div class="section-head"><h1 class="section-title" style="margin:0">常用工具下载</h1>' +
      '<span class="pill">共 ' + total + ' 个</span></div>' +
    (data.intro ? '<section class="notice"><div class="notice-head"><span class="notice-badge">说明</span>' +
      '<span class="notice-title">常用工具</span></div>' +
      '<div class="notice-body"><div class="notice-line blue">' + esc(data.intro) + '</div></div></section>' : '') +
    (total ? groupHtml : '<section class="notice"><div class="notice-body"><div class="notice-line">工具还在整理，稍后补上。</div></div></section>') +
    '<div class="load-more-wrap"><a class="load-more" href="index.html#all">回全部资源</a></div>' +
    '</div>' +
    '<aside class="page-side"></aside>' +
    '</div>';
  return shell({ title: '工具下载 · ' + cfg.siteName, body, base, active: 'tools' });
}

/* ---------------- 输出 ---------------- */
function write(p, s) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, s);
}

function copyThumbs() {
  if (!COPY_THUMBS) { console.log('跳过封面拷贝'); return; }
  if (!fs.existsSync(THUMBS)) { console.log('找不到封面目录：' + THUMBS); return; }
  const dst = path.join(DIST, 'thumbs');
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const f of fs.readdirSync(THUMBS)) {
    const s = path.join(THUMBS, f), d = path.join(dst, f);
    try {
      const ss = fs.statSync(s);
      if (!ss.isFile()) continue;
      if (fs.existsSync(d) && fs.statSync(d).size === ss.size) continue;
      fs.copyFileSync(s, d);
      n++;
    } catch (e) { /* 单个文件失败不影响整体 */ }
  }
  console.log('封面拷贝：' + n + ' 个新文件');
}

/* public 下的其它静态文件（logo.png 等）跟着一起发布 */
function copyPublicMisc() {
  if (!fs.existsSync(PUB)) return;
  const walk = (src, dst) => {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (src === PUB && (e.name === 'thumbs' || e.name === 'thumbs-orig')) continue;   // 单独处理/不发布
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); walk(s, d); }
      else {
        fs.mkdirSync(path.dirname(d), { recursive: true });
        const ss = fs.statSync(s);
        if (!fs.existsSync(d) || fs.statSync(d).size !== ss.size) fs.copyFileSync(s, d);
      }
    }
  };
  walk(PUB, DIST);
}

function main() {
  const t0 = Date.now();
  console.log('读取数据…');
  const ctx = loadAll();
  console.log(`  合集 ${ctx.daily.length} 个，资源 ${ctx.master.length} 款，最近更新 ${ctx.latestDate}`);

  // 清空 dist，但保留 thumbs（400 张封面，重拷很慢）
  fs.mkdirSync(DIST, { recursive: true });
  for (const f of fs.readdirSync(DIST)) {
    if (f === 'thumbs') continue;
    fs.rmSync(path.join(DIST, f), { recursive: true, force: true });
  }

  // 静态资源
  write(path.join(DIST, 'assets', 'style.css'), fs.readFileSync(path.join(SRC, 'style.css')));
  write(path.join(DIST, 'assets', 'app.js'), fs.readFileSync(path.join(SRC, 'app.js')));

  copyThumbs();
  copyPublicMisc();

  write(path.join(DIST, 'stats.json'), JSON.stringify({
    total: ctx.master.length,
    collections: ctx.daily.length,
    latest: ctx.latestDate,
    generated: new Date().toISOString()
  }, null, 2));

  write(path.join(DIST, 'index.html'), buildIndex(ctx));
  write(path.join(DIST, 'collection.html'), buildCollectionList(ctx));
  write(path.join(DIST, 'request.html'), buildRequest(ctx));
  write(path.join(DIST, 'qiuyou.html'), buildRequest(ctx));
  write(path.join(DIST, 'help.html'), buildHelp());
  write(path.join(DIST, 'tools.html'), buildTools());

  for (const c of ctx.daily) {
    write(path.join(DIST, 'collection', c.slug + '.html'), buildCollectionPage(ctx, c));
  }
  for (const g of ctx.master) {
    write(path.join(DIST, 'post', g.id + '.html'), buildPostPage(ctx, g));
  }

  /* 站内后台（浏览器版）：输出到 /admin/，不在导航里露出 */
  try {
    const adminDir = path.join(ROOT, 'admin-site');
    for (const f of fs.readdirSync(adminDir)) {
      if (/\.(html|js|css)$/i.test(f) && !/\.bak/i.test(f)) {
        write(path.join(DIST, 'admin', f), fs.readFileSync(path.join(adminDir, f)));
      }
    }
  } catch (e) { console.warn('（跳过 admin 输出：' + e.message + '）'); }

  if (ctx.qzt && ctx.master.length < ctx.qzt.games.length) {
    console.error("[错误] 去重后资源数(" + ctx.master.length + ") 少于合集区(" + ctx.qzt.games.length + ")，数据异常，已中止。");
    process.exit(1);
  }
  console.log(`生成完成：首页 1 + 合集 ${ctx.daily.length + 1} + 资源页 ${ctx.master.length}`);
  console.log('用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's → ' + DIST);
  console.log('打开看：' + path.join(DIST, 'index.html'));
}

/* ---------------- 本地预览服务器（node build.js -s） ---------------- */
function serve() {
  const http = require('http');
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8'
  };
  const port = Number(process.env.PREVIEW_PORT || 4321);

  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const f = path.join(DIST, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 ' + p);
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });

  server.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.error('');
      console.error('[失败] 端口 ' + port + ' 已被占用 —— 可能上次的预览窗口还没关。');
      console.error('       关掉之前的黑窗口，或换个端口：set PREVIEW_PORT=4322');
    } else {
      console.error('[失败] 预览服务启动失败：' + e.message);
    }
    process.exit(1);
  });

  server.listen(port, () => {
    console.log('');
    console.log('预览已启动： http://localhost:' + port + '/');
    console.log('（这个窗口别关，关掉就停止预览）');
  });
}

if (process.argv.includes('-s') || process.argv.includes('--serve')) {
  main();
  serve();
} else {
  main();
}
