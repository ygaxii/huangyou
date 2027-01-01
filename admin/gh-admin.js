/* ==========================================================
   gh-admin.js —— 站内后台的「假后端」
   把 /api/* 请求直接在浏览器里用 GitHub API 实现：
     - 数据读写：仓库 main 分支的 data/collections/*.json
     - 图片上传：仓库 gh-pages 分支的 thumbs/
     - 发布：提交到 main 后由 GitHub Actions 自动构建并部署
   必须在本页其它脚本之前加载。
   ========================================================== */
(function () {
  'use strict';

  var REPO = 'ygaxii/huangyou';
  var API = 'https://api.github.com';
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ---------- 小工具 ---------- */
  function b64encodeUtf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64decodeUtf8(b64) {
    var bin = atob(String(b64 || '').replace(/\s+/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function norm(s) {
    return String(s || '').replace(/\uFF0F/g, '/').replace(/[\s\/、,，·\-—_]+/g, '').toLowerCase();
  }
  function safeName(s) {
    var kept = String(s || '')
      .replace(/[^\u4e00-\u9fa5\u3400-\u4dbfA-Za-z0-9 ]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    return kept || ('img-' + Date.now());
  }
  function today() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  async function sha1Hex(buf) {
    var h = await crypto.subtle.digest('SHA-1', buf);
    return Array.prototype.map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  var lastCommit = '';

  function tokenFrom(init) {
    if (init && init.headers && init.headers['X-Token']) return init.headers['X-Token'];
    return sessionStorage.getItem('admin-token') || localStorage.getItem('gh-admin-token') || '';
  }

  /* ---------- GitHub API（带重试） ---------- */
  async function gh(method, path, token, body, tries) {
    tries = tries == null ? 5 : tries;
    var attempt = 0;
    while (true) {
      try {
        var headers = { 'Accept': 'application/vnd.github+json' };
        if (token) headers['Authorization'] = 'Bearer ' + token;
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        var res = await realFetch(API + path, {
          method: method, headers: headers,
          body: body === undefined ? undefined : JSON.stringify(body)
        });
        var text = await res.text();
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) {
          var err = new Error(method + ' ' + path + ' -> HTTP ' + res.status + ' ' + ((json && json.message) || text.slice(0, 140)));
          err.status = res.status;
          err.detail = (json && json.message) || text.slice(0, 200);
          var retryable = res.status === 400 || res.status === 401 || res.status === 429 || res.status >= 500;
          if (retryable && attempt < tries) { attempt++; await sleep(Math.min(8000, 700 * attempt)); continue; }
          throw err;
        }
        return { json: json, text: text, res: res };
      } catch (e) {
        if (e && e.status) throw e;
        if (attempt < tries) { attempt++; await sleep(Math.min(8000, 700 * attempt)); continue; }
        throw e;
      }
    }
  }

  /* ---------- 数据缓存（main 分支） ---------- */
  var data = null;
  var loadingPromise = null;

  async function ensureData(token) {
    if (data) return data;
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async function () {
      var ref = await gh('GET', '/repos/' + REPO + '/git/ref/heads/main', token);
      var headSha = ref.json.object.sha;
      var cm = await gh('GET', '/repos/' + REPO + '/git/commits/' + headSha, token);
      var treeSha = cm.json.tree.sha;
      var tr = await gh('GET', '/repos/' + REPO + '/git/trees/' + treeSha + '?recursive=1', token);
      var paths = [];
      (tr.json.tree || []).forEach(function (e) {
        if (e.type === 'blob' && /^data\/collections\/[^\/]+\.json$/.test(e.path)) paths.push(e);
      });
      var files = {};
      var idx = 0;
      var worker = async function () {
        while (idx < paths.length) {
          var it = paths[idx++];
          var b = await gh('GET', '/repos/' + REPO + '/git/blobs/' + it.sha, token);
          files[it.path.replace(/^data\/collections\//, '')] = {
            sha: it.sha,
            data: JSON.parse(b64decodeUtf8(b.json.content))
          };
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      data = { files: files, headSha: headSha, treeSha: treeSha };
      return data;
    })();
    try { return await loadingPromise; }
    finally { loadingPromise = null; }
  }

  function findCollByName(slug) {
    if (!data) return null;
    for (var f in data.files) {
      var j = data.files[f].data;
      if ((j.slug || f.replace(/\.json$/, '')) === slug) return f;
    }
    return null;
  }

  function todayCollectionSlug() { return today().replace(/-/g, '') + '-pc'; }

  /* ---------- 提交数据文件到 main（一个 commit） ---------- */
  async function commitFiles(changes, token, message) {
    var st = await ensureData(token);
    var entries = [];
    for (var i = 0; i < changes.length; i++) {
      var ch = changes[i];
      var text = JSON.stringify(ch.data, null, 2);
      var blob = await gh('POST', '/repos/' + REPO + '/git/blobs', token, {
        content: b64encodeUtf8(text), encoding: 'base64'
      });
      entries.push({ path: 'data/collections/' + ch.name, mode: '100644', type: 'blob', sha: blob.json.sha });
      if (st.files[ch.name]) st.files[ch.name].sha = blob.json.sha;
    }
    var tree = await gh('POST', '/repos/' + REPO + '/git/trees', token, {
      base_tree: st.treeSha, tree: entries
    });
    var cmt = await gh('POST', '/repos/' + REPO + '/git/commits', token, {
      message: message, tree: tree.json.sha, parents: [st.headSha]
    });
    await gh('PATCH', '/repos/' + REPO + '/git/refs/heads/main', token, {
      sha: cmt.json.sha, force: true
    });
    st.headSha = cmt.json.sha;
    st.treeSha = tree.json.sha;
    lastCommit = cmt.json.sha;
    return cmt.json.sha;
  }

  /* ---------- 图片 / GIF / 视频：上传到 gh-pages 分支 thumbs/ ---------- */
  var MEDIA_EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-m4v': '.m4v' };
  async function saveImage(base64, label, prefix, token) {
    var raw = String(base64 || '');
    var mm = /^data:([\w.\/+-]+);base64,([\s\S]*)$/.exec(raw);
    var mime = mm ? mm[1].toLowerCase() : 'image/jpeg';
    var b64 = (mm ? mm[2] : raw).replace(/\s+/g, '');
    if (!b64) throw new Error('图片数据为空');
    var ext = MEDIA_EXT[mime] || '.jpg';
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (mime.indexOf('video/') === 0) { if (bytes.length > 15 * 1024 * 1024) throw new Error('站内后台上传的视频不能超过 15MB（大视频请用电脑上的本地后台，会自动压缩）'); }
    else if (mime === 'image/gif') { if (bytes.length > 8 * 1024 * 1024) throw new Error('GIF 太大（>8MB）'); }
    else if (bytes.length > 4 * 1024 * 1024) throw new Error('图片太大（>4MB）');
    var hash = (await sha1Hex(bytes.buffer)).slice(0, 8);
    var fname = (prefix || '') + (label ? safeName(label) + '-' : '') + hash + ext;
    var path = 'thumbs/' + fname;
    var url = '/repos/' + REPO + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
    var exists = false;
    try {
      var cur = await gh('GET', url + '?ref=gh-pages', token, undefined, 1);
      exists = !!(cur.json && cur.json.sha);
    } catch (e) { exists = false; }
    if (!exists) {
      await gh('PUT', url, token, { message: 'upload ' + path, content: b64, branch: 'gh-pages' }, 6);
    }
    return path;
  }

  /* ---------- 各接口 ---------- */
  function okResp(obj) {
    return new Response(JSON.stringify(Object.assign({ ok: true }, obj)), {
      status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
  function errResp(status, error) {
    return new Response(JSON.stringify({ ok: false, error: error }), {
      status: status, headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  function collectionsFromData() {
    var cols = [];
    for (var f in data.files) {
      var j = data.files[f].data;
      cols.push({
        slug: j.slug || f.replace(/\.json$/, ''),
        title: j.title || j.slug || f,
        date: j.date || '',
        count: (j.games || []).length,
        file: f
      });
    }
    cols.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    return cols;
  }

  async function handleState(token) {
    if (!token) {
      /* 还没登录：先返回空数据，页面能显示登录框 */
      return okResp({
        total: 0, collections: [], latest: '',
        today: today(), todayCollection: todayCollectionSlug()
      });
    }
    await ensureData(token);
    var cols = collectionsFromData();
    return okResp({
      total: (cols.find(function (c) { return c.slug === 'qzt'; }) || {}).count || 0,
      collections: cols,
      latest: (cols[0] || {}).date || '',
      today: today(),
      todayCollection: todayCollectionSlug()
    });
  }

  async function handlePing(token) {
    if (!token) return errResp(401, '缺少 GitHub Token');
    try {
      var u = await gh('GET', '/user', token, undefined, 2);
      var r = await gh('GET', '/repos/' + REPO, token, undefined, 2);
      if (!(r.json && r.json.permissions && r.json.permissions.push)) return errResp(403, '这个 Token 没有 huangyou 仓库的写权限');
      return okResp({ login: u.json && u.json.login });
    } catch (e) {
      return errResp(401, 'Token 不对或没权限：' + e.message);
    }
  }

  async function handleCollection(url, token) {
    await ensureData(token);
    var slug = String(url.searchParams.get('slug') || '');
    var q = String(url.searchParams.get('q') || '').trim();
    var key = norm(q);
    var offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    var limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 60)));
    var f = findCollByName(slug);
    if (!f) return errResp(404, '合集不存在');
    var j = data.files[f].data;
    var items = [];
    (j.games || []).forEach(function (g, i) {
      if (key && norm(g.name).indexOf(key) < 0) return;
      items.push({ slug: j.slug, index: i, name: g.name, cover: g.cover || '' });
    });
    items.reverse();
    return okResp({
      slug: j.slug, title: j.title, date: j.date,
      total: items.length, items: items.slice(offset, offset + limit)
    });
  }

  async function handleItem(url, token) {
    await ensureData(token);
    var slug = String(url.searchParams.get('slug') || '');
    var idx = Number(url.searchParams.get('index'));
    var f = findCollByName(slug);
    if (!f) return errResp(404, '合集不存在');
    var j = data.files[f].data;
    var g = (j.games || [])[idx];
    if (!g) return errResp(404, '资源不存在');
    var key = norm(g.name);
    var inCollections = [];
    for (var ff in data.files) {
      var cj = data.files[ff].data;
      if ((cj.games || []).some(function (x) { return norm(x.name) === key; })) {
        inCollections.push({ slug: cj.slug, title: cj.title, date: cj.date, count: (cj.games || []).length });
      }
    }
    return okResp({ item: g, slug: slug, index: idx, collTitle: j.title, date: j.date, inCollections: inCollections });
  }

  async function handleAddBatch(body, token) {
    await ensureData(token);
    var items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) return errResp(400, '没有要保存的资源');
    var qztName = findCollByName('qzt');
    if (!qztName) return errResp(500, '找不到总合集 qzt.json');
    var qzt = data.files[qztName].data;
    qzt.games = qzt.games || [];
    var extras = (Array.isArray(body.extras) ? body.extras : []).map(String).filter(Boolean).map(function (slug) {
      var f = findCollByName(slug);
      return f ? { slug: slug, name: f, data: data.files[f].data } : null;
    }).filter(Boolean);
    extras.forEach(function (x) { x.data.games = x.data.games || []; });

    var changed = {};
    var added = [], skipped = [], detail = [];

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var name = String(it.name || '').trim();
      if (!name) continue;
      var key = norm(name);
      var links = (it.links || []).map(function (l) {
        return { label: String(l.label || '').trim(), url: String(l.url || '').trim() };
      }).filter(function (l) { return l.url; });
      if (!links.length) { skipped.push(name + '（没有下载链接）'); continue; }

      var cover = String(it.coverPath || '').trim();
      if (!cover && it.coverBase64) cover = await saveImage(it.coverBase64, name, '', token);

      var game = { name: name, desc: String(it.desc || '').trim() };
      if (cover) game.cover = cover;
      game.links = links;

      var to = [];
      if (!qzt.games.some(function (g) { return norm(g.name) === key; })) {
        qzt.games.push(game);
        to.push('qzt');
        changed[qztName] = true;
      }
      extras.forEach(function (x) {
        if (x.data.games.some(function (g) { return norm(g.name) === key; })) return;
        var copy = JSON.parse(JSON.stringify(game));
        copy.addedAt = new Date().toISOString();
        x.data.games.push(copy);
        to.push(x.slug);
        changed[x.name] = true;
      });

      if (to.length) { added.push(name); detail.push({ name: name, to: to }); }
      else skipped.push(name + '（这些合集里都已经有了）');
    }

    qzt.count = qzt.games.length;
    extras.forEach(function (x) { x.data.count = x.data.games.length; });
    var changes = Object.keys(changed).map(function (f) { return { name: f, data: data.files[f].data }; });
    if (changes.length) await commitFiles(changes, token, '后台发布：' + added.length + ' 条资源');

    return okResp({
      added: added, skipped: skipped, detail: detail,
      qztCount: qzt.count,
      extras: extras.map(function (x) { return { slug: x.slug, count: x.data.count }; })
    });
  }

  async function handleCollectionCreate(body, token) {
    await ensureData(token);
    var dateStr = String(body.date || today());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return errResp(400, '日期格式不对');
    var slug = dateStr.replace(/-/g, '') + '-pc';
    if (findCollByName(slug)) return errResp(409, '这个合集已经存在了');
    var d = new Date(dateStr + 'T00:00:00');
    var title = String(body.title || '').trim() || ((d.getMonth() + 1) + '月' + d.getDate() + '号分享');
    var j = { slug: slug, title: title, date: dateStr, platform: 'PC', pinned: false, intro: '', games: [], count: 0 };
    var fname = slug + '.json';
    await commitFiles([{ name: fname, data: j }], token, '新建合集：' + title);
    data.files[fname] = { sha: '', data: j };
    return okResp({ slug: slug, title: title, date: dateStr });
  }

  async function handleItemUpdate(body, token) {
    await ensureData(token);
    var slug = String(body.slug || '');
    var idx = Number(body.index);
    var f = findCollByName(slug);
    if (!f) return errResp(404, '合集不存在');
    var j = data.files[f].data;
    var old = (j.games || [])[idx];
    if (!old) return errResp(404, '资源不存在');

    var oldName = old.name;
    var name = String(body.name || '').trim() || oldName;
    var desc = String(body.desc == null ? old.desc : body.desc);
    var links = (body.links || []).map(function (l) {
      return { label: String(l.label || '').trim(), url: String(l.url || '').trim() };
    }).filter(function (l) { return l.url; });
    if (!links.length) return errResp(400, '至少要有一个下载链接');

    var key = norm(name);
    if (key !== norm(oldName) && (j.games || []).some(function (g, i) { return i !== idx && norm(g.name) === key; })) {
      return errResp(409, '这个合集里已经有同名资源了');
    }

    var cover = old.cover || '';
    if (body.coverBase64) cover = await saveImage(body.coverBase64, name, '', token);

    var oldKey = norm(oldName);
    var changed = {};
    for (var ff in data.files) {
      var cj = data.files[ff].data;
      var touched = false;
      (cj.games || []).forEach(function (g) {
        if (norm(g.name) !== oldKey) return;
        g.name = name; g.desc = desc; g.links = links;
        if (cover) g.cover = cover;
        touched = true;
      });
      if (touched) { cj.count = (cj.games || []).length; changed[ff] = true; }
    }

    var extraAdded = [];
    var extras = (Array.isArray(body.extras) ? body.extras : []).map(String).filter(Boolean);
    for (var k = 0; k < extras.length; k++) {
      var ef = findCollByName(extras[k]);
      if (!ef) continue;
      var ej = data.files[ef].data;
      ej.games = ej.games || [];
      if (ej.games.some(function (g) { return norm(g.name) === key; })) continue;
      var copy = JSON.parse(JSON.stringify(j.games[idx] || { name: name, desc: desc, links: links, cover: cover }));
      copy.name = name; copy.desc = desc; copy.links = links;
      if (cover) copy.cover = cover;
      copy.addedAt = new Date().toISOString();
      ej.games.push(copy);
      ej.count = ej.games.length;
      changed[ef] = true;
      extraAdded.push({ slug: ej.slug, count: ej.count });
    }

    var changes = Object.keys(changed).map(function (ff2) { return { name: ff2, data: data.files[ff2].data }; });
    if (changes.length) await commitFiles(changes, token, '后台修改：' + name);

    return okResp({
      updated: name, oldName: oldName,
      collections: Object.keys(changed).length,
      cover: cover, extras: extraAdded
    });
  }

  async function handleItemDelete(body, token) {
    await ensureData(token);
    var slug = String(body.slug || '');
    var idx = Number(body.index);
    var f = findCollByName(slug);
    if (!f) return errResp(404, '合集不存在');
    var g0 = (data.files[f].data.games || [])[idx];
    if (!g0) return errResp(404, '资源不存在');
    var name = String(body.name || g0.name);
    var key = norm(name);
    var cover = g0.cover || '';
    var changed = {}, removed = [];
    for (var ff in data.files) {
      var cj = data.files[ff].data;
      var before = (cj.games || []).length;
      if (!before) continue;
      var kept = (cj.games || []).filter(function (x) { return norm(x.name) !== key; });
      if (kept.length !== before) {
        cj.games = kept; cj.count = kept.length;
        changed[ff] = true;
        removed.push({ slug: cj.slug, title: cj.title, left: kept.length });
      }
    }
    var changes = Object.keys(changed).map(function (ff2) { return { name: ff2, data: data.files[ff2].data }; });
    if (changes.length) await commitFiles(changes, token, '后台删除：' + name);
    /* 封面若没被其它资源引用，也顺手从 gh-pages 删掉（失败不影响删除） */
    var coverDeleted = '';
    if (cover && /^thumbs\//.test(cover)) {
      var used = false;
      for (var f3 in data.files) {
        var cj3 = data.files[f3].data;
        if ((cj3.games || []).some(function (x) { return x.cover === cover || String(x.desc || '').indexOf(cover) >= 0; })) { used = true; break; }
      }
      if (!used) {
        try {
          var enc = cover.split('/').map(encodeURIComponent).join('/');
          var cur = await gh('GET', '/repos/' + REPO + '/contents/' + enc + '?ref=gh-pages', token, undefined, 1);
          if (cur.json && cur.json.sha) {
            await gh('DELETE', '/repos/' + REPO + '/contents/' + enc, token, { message: 'delete ' + cover, sha: cur.json.sha, branch: 'gh-pages' }, 2);
            coverDeleted = cover;
          }
        } catch (e) { coverDeleted = ''; }
      }
    }
    return okResp({ deleted: name, removed: removed, coverDeleted: coverDeleted });
  }

  /* ---------- 发布：轮询 GitHub Actions ---------- */
  var jobs = {};

  async function fetchRun(sha, token) {
    var r = await gh('GET', '/repos/' + REPO + '/actions/runs?head_sha=' + sha + '&per_page=5', token, undefined, 2);
    var runs = (r.json && r.json.workflow_runs) || [];
    if (!runs.length) return null;
    runs.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
    return runs[0];
  }

  async function pollJob(job, token) {
    var started = Date.now();
    var dispatched = false;
    var finished = false;
    while (!finished) {
      await sleep(4000);
      try {
        var run = await fetchRun(job.sha, token);
        if (!run) {
          if (!dispatched && Date.now() - started > 25000) {
            dispatched = true;
            job.lines.push('没等到自动构建，手动触发 workflow…');
            await gh('POST', '/repos/' + REPO + '/actions/workflows/publish.yml/dispatches', token, { ref: 'main' }, 2);
          } else if (!dispatched) {
            job.lines = ['等待 GitHub Actions 启动…'];
          }
          continue;
        }
        var lines = ['==== GitHub Actions 构建 ===='];
        lines.push('状态：' + run.status + (run.conclusion ? '（' + run.conclusion + '）' : ''));
        lines.push('提交：' + String(run.head_sha || '').slice(0, 8) + '  ' + (run.display_title || ''));
        try {
          var jr = await gh('GET', '/repos/' + REPO + '/actions/runs/' + run.id + '/jobs', token, undefined, 2);
          (jr.json.jobs || []).forEach(function (jb) {
            lines.push('任务：' + jb.name + ' — ' + jb.status + (jb.conclusion ? '（' + jb.conclusion + '）' : ''));
            (jb.steps || []).forEach(function (s) {
              var mark = s.conclusion === 'success' ? '✅' : (s.conclusion === 'failure' ? '❌' : (s.status === 'in_progress' ? '⏳' : '·'));
              lines.push('  ' + mark + ' ' + s.name + (s.conclusion ? ' · ' + s.conclusion : ''));
            });
          });
        } catch (e) { /* 步骤明细拿不到也不影响 */ }
        if (run.status === 'completed') {
          if (run.conclusion === 'success') {
            lines.push('');
            lines.push('✅ 全部完成，线上已更新');
            lines.push('  https://ygaxii.github.io/huangyou/');
            job.done = true; job.code = 0;
          } else {
            lines.push('');
            lines.push('❌ 构建失败：' + run.conclusion);
            lines.push('  详情：' + (run.html_url || ''));
            job.done = true; job.code = 1;
          }
          finished = true;
        }
        job.lines = lines;
        if (Date.now() - started > 15 * 60 * 1000) {
          job.lines.push('（超过 15 分钟没等到结果，请到 GitHub Actions 页面查看）');
          job.done = true; job.code = 2; finished = true;
        }
      } catch (e) {
        job.lines.push('（查询构建状态出错，继续等：' + e.message + '）');
      }
    }
  }

  async function handlePublish(token) {
    await ensureData(token);
    var sha = lastCommit || data.headSha;
    var id = 'j' + Date.now();
    var job = { id: id, sha: sha, lines: ['准备构建：' + sha.slice(0, 8)], done: false, code: null };
    jobs[id] = job;
    pollJob(job, token);
    return okResp({ job: id });
  }

  /* ---------- fetch 拦截 ---------- */
  window.fetch = async function (input, init) {
    var urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    var u;
    try { u = new URL(urlStr, location.href); } catch (e) { return realFetch(input, init); }
    var p = u.pathname;
    var apiIdx = p.indexOf('/api/');
    if (apiIdx < 0) return realFetch(input, init);

    var path = p.slice(apiIdx);   // '/api/state' 之类
    var token = tokenFrom(init);
    var method = ((init && init.method) || 'GET').toUpperCase();

    var readBody = function () {
      if (!init || !init.body) return {};
      try { return typeof init.body === 'string' ? JSON.parse(init.body) : JSON.parse(String(init.body)); }
      catch (e) { return {}; }
    };

    try {
      if (path === '/api/state') return await handleState(token);
      if (path === '/api/ping') return await handlePing(token);
      if (path === '/api/upload') {
        var b = readBody();
        var kind = b.kind === 'cover' ? 'cover' : 'desc';
        var saved = await saveImage(b.base64, b.label || '', kind === 'cover' ? '' : 'desc-', token);
        return okResp({ path: saved });
      }
      if (path === '/api/add-batch') return await handleAddBatch(readBody(), token);
      if (path === '/api/collection-create') return await handleCollectionCreate(readBody(), token);
      if (path === '/api/collection') return await handleCollection(u, token);
      if (path === '/api/item') return await handleItem(u, token);
      if (path === '/api/item-update') return await handleItemUpdate(readBody(), token);
      if (path === '/api/item-delete') return await handleItemDelete(readBody(), token);
      if (path === '/api/publish') return await handlePublish(token);
      if (path === '/api/log') {
        var job = jobs[u.searchParams.get('job')];
        if (!job) return errResp(404, '任务不存在');
        return okResp({ done: job.done, code: job.code, lines: job.lines });
      }
      if (path === '/api/list' || path === '/api/search') return okResp({ total: 0, items: [] });
      return errResp(404, 'not found');
    } catch (e) {
      return errResp(500, e && e.message ? e.message : String(e));
    }
  };

  window.__ghAdmin = { get data() { return data; }, lastCommit: function () { return lastCommit; } };
})();
/* trigger cf-pages 2027-01-02 */
/* trigger cf-pages 2 2027-01-02 */
