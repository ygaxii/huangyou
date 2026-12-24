#!/usr/bin/env node
/**
 * sync-nav-cloud.js —— GitHub Actions 里用：把主站款数同步到 ygaxii/nav 的 index.html
 *   env PAT 必需（对 ygaxii/nav 有 Contents 写权限）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.PAT || process.env.GITHUB_TOKEN || '';
const API = 'https://api.github.com';
const NAV_REPO = 'ygaxii/nav';
if (!TOKEN) { console.log('没有 PAT，跳过导航页款数同步'); process.exit(0); }

function readTotal() {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', 'stats.json'), 'utf8'));
    const n = Number(s.total);
    if (Number.isFinite(n) && n > 0) return n;
  } catch (e) {}
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'collections', 'qzt.json'), 'utf8'));
    return (j.games || []).length;
  } catch (e) {}
  return 0;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function gh(method, p, body) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(API + p, {
        method,
        headers: {
          Authorization: 'Bearer ' + TOKEN,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'sync-nav-cloud',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
      const text = await res.text();
      let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) {}
      if (!res.ok) {
        const e = new Error(method + ' ' + p + ' -> ' + res.status + ' ' + (j && j.message || ''));
        e.status = res.status; last = e;
        if ([400, 401, 429, 500, 502, 503, 504].includes(res.status)) { await sleep(800 * (i + 1)); continue; }
        throw e;
      }
      return j;
    } catch (e) {
      if (e.status && ![400, 401, 429].includes(e.status) && e.status < 500) throw e;
      last = e; await sleep(800 * (i + 1));
    }
  }
  throw last;
}

(async () => {
  const total = readTotal();
  if (!total) { console.log('拿不到主站款数，跳过'); return; }
  const info = await gh('GET', '/repos/' + NAV_REPO + '/contents/index.html');
  const html = Buffer.from(info.content, 'base64').toString('utf8');
  if (html.includes(total + ' 款') && !/X/.test('')) {
    /* 注意：html.includes(total+' 款') 只是快速判断，下面还会全量替换 */
  }
  let hits = 0;
  const after = html.replace(/(\d+)(\s*款资源)/g, (m, num, tail) => { hits++; return total + tail; });
  if (!hits) { console.log('导航页里没找到「N 款资源」'); return; }
  if (after === html) { console.log('导航页已经是 ' + total + ' 款，不需要改'); return; }
  await gh('PUT', '/repos/' + NAV_REPO + '/contents/index.html', {
    message: '同步资源总数：' + total + ' 款',
    content: Buffer.from(after, 'utf8').toString('base64'),
    sha: info.sha,
    branch: info.sha ? undefined : 'main'
  });
  console.log('导航页款数已同步为 ' + total + ' 款');
})().catch(e => { console.log('导航页同步失败（不影响主站）：' + e.message); });
