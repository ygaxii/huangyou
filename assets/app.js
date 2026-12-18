/* ==========================================================
   ygaxii 资源站 · 新版前端脚本（无依赖）
   ========================================================== */
(function () {
  'use strict';
  /* ---------------- 封面兜底：CDN 卡住就换本地 ----------------
     jsDelivr 对新图首次回源可能几十秒不返回，图片既不 load 也不 error，
     结果就是一直空白。这里进视口后 2.5 秒还没出图，就切到本地地址。 */
  (function coverWatchdog() {
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img[data-local]'));
    if (!imgs.length) return;

    function arm(img) {
      if (img.__cw) return;
      img.__cw = true;
      var done = false;
      var swap = function () {
        if (done) return;
        done = true;
        var local = img.getAttribute('data-local');
        if (local) {
          img.removeAttribute('data-local');
          img.src = local;
        }
      };
      img.addEventListener('load', function () { if (img.naturalWidth > 0) done = true; });
      img.addEventListener('error', swap);
      setTimeout(function () { if (!done && img.naturalWidth === 0) swap(); }, 2500);
    }

    window.__coverWatch = arm;   /* 方便调试/测试 */

    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { arm(en.target); io.unobserve(en.target); }
        });
      }, { rootMargin: '200px' });
      imgs.forEach(function (img) { io.observe(img); });
    } else {
      imgs.forEach(arm);
    }
  })();


  /* ---------------- 主题 ---------------- */
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem('yg-theme'); } catch (e) {}
  if (saved === 'dark') root.setAttribute('data-theme', 'dark');
  if (saved === 'light') root.removeAttribute('data-theme');

  var themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    var paint = function () {
      var dark = root.getAttribute('data-theme') === 'dark';
      themeBtn.innerHTML = dark
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
      themeBtn.title = dark ? '切换浅色' : '切换深色';
    };
    paint();
    themeBtn.addEventListener('click', function () {
      var dark = root.getAttribute('data-theme') === 'dark';
      if (dark) { root.removeAttribute('data-theme'); } else { root.setAttribute('data-theme', 'dark'); }
      try { localStorage.setItem('yg-theme', dark ? 'light' : 'dark'); } catch (e) {}
      paint();
    });
  }

  /* ---------------- Hero 轮播 ---------------- */
  var hero = document.querySelector('.hero');
  if (hero) {
    var slides = Array.prototype.slice.call(hero.querySelectorAll('.hero-slide'));
    var dots = Array.prototype.slice.call(hero.querySelectorAll('.hero-dots button'));
    var idx = 0, timer = null;

    var show = function (n) {
      if (!slides.length) return;
      idx = (n + slides.length) % slides.length;
      slides.forEach(function (s, i) { s.classList.toggle('is-active', i === idx); });
      dots.forEach(function (d, i) { d.classList.toggle('is-active', i === idx); });
    };
    var play = function () {
      stop();
      if (slides.length > 1) timer = setInterval(function () { show(idx + 1); }, 5200);
    };
    var stop = function () { if (timer) { clearInterval(timer); timer = null; } };

    var prev = hero.querySelector('.hero-arrow.prev');
    var next = hero.querySelector('.hero-arrow.next');
    if (prev) prev.addEventListener('click', function () { show(idx - 1); play(); });
    if (next) next.addEventListener('click', function () { show(idx + 1); play(); });
    dots.forEach(function (d, i) {
      d.addEventListener('click', function () { show(i); play(); });
    });
    hero.addEventListener('mouseenter', stop);
    hero.addEventListener('mouseleave', play);
    show(0);
    play();
  }

  /* ---------------- 卡片：搜索 / 标签 / 加载更多 ---------------- */
  var grid = document.getElementById('postGrid');
  if (grid) {
    var cards = Array.prototype.slice.call(grid.querySelectorAll('.post-card'));
    var PAGE = 24;
    var shown = 0;
    var currentTab = 'all';
    var keyword = '';
    var tagFilter = '';

    var matchTab = function (card) {
      if (currentTab === 'all') return true;
      var tags = (card.getAttribute('data-tags') || '').split(/\s+/);
      if (currentTab === 'new') return card.getAttribute('data-new') === '1';
      if (currentTab === 'android') {
        var dtags = card.getAttribute('data-tags') || '';
        if (dtags.indexOf('安卓') >= 0) return true;
        var nm = card.getAttribute('data-name') || '';
        var cut = nm.length, ia = nm.indexOf(']'), ic = nm.indexOf('】');
        if (ia >= 0) cut = Math.min(cut, ia);
        if (ic >= 0) cut = Math.min(cut, ic);
        return nm.slice(0, cut).indexOf('安卓') >= 0;
      }
      return tags.indexOf(currentTab) >= 0;
    };
    /* ---------- 搜索增强：多关键词 + 全半角/标点归一 + 相关度排序 + 高亮 ---------- */
    var normText = function (s) {
      return String(s || '').toLowerCase()
        // 全角字符转半角（ＡＢＣ１２３ → abc123）
        .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
        .replace(/\u3000/g, ' ')
        // 去掉标点/符号，让「多娜多娜v1.11」和「多娜多娜 v111」能互相搜到
        .replace(/[\s.\-—–_·、,，。:：;；!！?？'"“”‘’()（）\[\]【】#\/#]+/g, '')
        .replace(/&amp;/g, '&');
    };
    var terms = function () {
      return String(keyword || '').toLowerCase().split(/\s+/).map(normText).filter(Boolean);
    };
    /* 分数：整串开头匹配 > 名字里包含 > 只在标签里出现 */
    var scoreCard = function (card) {
      var ts = terms();
      if (!ts.length) return 1;
      var name = normText(card.getAttribute('data-name') || '');
      var tags = normText(card.getAttribute('data-tags') || '');
      var joined = name + ' ' + tags;
      var q = ts.join('');
      if (name.indexOf(q) === 0 || joined.indexOf(q) === 0) return 1000;
      if (name.indexOf(q) >= 0) return 900;
      if (tags.indexOf(q) >= 0) return 500;
      var score = 0;
      for (var i = 0; i < ts.length; i++) {
        var inName = name.indexOf(ts[i]);
        var inTags = tags.indexOf(ts[i]);
        if (inName < 0 && inTags < 0) {
          /* 整段搜不到：拆成「中文块 / 英文数字块」逐个找，全部命中才算 */
          var chunks = ts[i].match(/[a-z0-9]+|[^a-z0-9]+/g) || [ts[i]];
          if (chunks.length > 1 && chunks.every(function (ch) {
            return inName >= 0 || name.indexOf(ch) >= 0 || tags.indexOf(ch) >= 0 || joined.indexOf(ch) >= 0;
          })) {
            score += 20;
            continue;
          }
          return 0;
        }
        score += inName >= 0 ? 60 : 10;
      }
      return score;
    };
    var matchKeyword = function (card) {
      if (tagFilter) {                       // 侧栏标签云：按标签精确匹配，和标签上的数字对得上
        var tags = (card.getAttribute('data-tags') || '').split(/\s+/);
        return tags.indexOf(tagFilter) >= 0;
      }
      if (!keyword) return true;
      return scoreCard(card) > 0;
    };

    var escapeHtml = function (s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
      });
    };
    /* 把命中的关键词包上 <mark>（按原文不区分大小写匹配，安全转义后再拼） */
    var highlightCard = function (card) {
      var el = card.querySelector('.post-title');
      if (!el) return;
      var plain = el.getAttribute('data-plain');
      if (plain === null) { plain = el.textContent; el.setAttribute('data-plain', plain); }
      var ts = String(keyword || '').toLowerCase()
        .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
        .replace(/\u3000/g, ' ')
        .split(/[\s.\-—–_·、,，。:：;；!！?？'"“”‘’()（）\[\]【】#\/#]+/)
        .filter(Boolean);
      if (!ts.length) { el.innerHTML = escapeHtml(plain); return; }
      var low = plain.toLowerCase();
      var marks = new Array(plain.length);
      for (var z = 0; z < plain.length; z++) marks[z] = false;
      ts.forEach(function (term) {
        var i = low.indexOf(term);
        var guard = 0;
        while (i >= 0 && guard++ < 30) {
          for (var k = i; k < i + term.length; k++) marks[k] = true;
          i = low.indexOf(term, i + term.length);
        }
      });
      var html = '', open = false;
      for (var i = 0; i < plain.length; i++) {
        if (marks[i] && !open) { html += '<mark>'; open = true; }
        if (!marks[i] && open) { html += '</mark>'; open = false; }
        html += escapeHtml(plain[i]);
      }
      if (open) html += '</mark>';
      el.innerHTML = html;
    };

    var moreWrap = document.querySelector('.load-more-wrap');
    var apply = function (reset) {
      if (reset) shown = 0;
      var visible = [];
      var scored = keyword ? [] : null;
      cards.forEach(function (c, idx) {
        var ok = matchTab(c) && matchKeyword(c);
        c.__ok = ok;
        c.classList.add('hidden');
        if (ok) {
          if (scored) scored.push({ c: c, s: scoreCard(c), i: idx });
          else visible.push(c);
        }
      });
      if (scored) {
        scored.sort(function (a, b) { return (b.s - a.s) || (a.i - b.i); });   // 分数高的在前，同分保持原顺序
        visible = scored.map(function (x) { return x.c; });
      }
      cards.forEach(function (c) {
        if (keyword) highlightCard(c);
        else { var el = c.querySelector('.post-title'); if (el && el.getAttribute('data-plain') !== null) el.innerHTML = escapeHtml(el.getAttribute('data-plain')); }
      });
      var limit = keyword ? visible.length : Math.min(visible.length, shown + PAGE);
      if (keyword) shown = visible.length;
      for (var i = 0; i < limit; i++) visible[i].classList.remove('hidden');
      shown = limit;
      if (moreWrap) moreWrap.classList.toggle('hidden', !(limit < visible.length));
      var empty = document.getElementById('emptyState');
      if (empty) {
        empty.classList.toggle('hidden', visible.length > 0);
        if (keyword) empty.textContent = '没找到「' + keyword + '」，试试少打几个字、换个关键词，或清空后按标签浏览。';
      }
    };

    var moreBtn = document.querySelector('.load-more');
    if (moreBtn) moreBtn.addEventListener('click', function () { apply(false); });

    var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab[data-tab]'));
    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        tabs.forEach(function (x) { x.classList.remove('is-active'); });
        t.classList.add('is-active');
        currentTab = t.getAttribute('data-tab');
        tagFilter = ''; keyword = ''; if (input) input.value = '';
        apply(true);
      });
    });

    /* 支持 #android / #all：从导航或外链跳进来时自动选中对应标签 */
    function activateByHash() {
      var h = (location.hash || '').replace('#', '');
      if (!h) return;
      var key = (h === 'android' || h === 'all') ? h : '';
      if (!key) return;
      tabs.forEach(function (x) { x.classList.remove('is-active'); });
      var target = document.querySelector('.tab[data-tab="' + key + '"]');
      if (target) { target.classList.add('is-active'); currentTab = key; }
      else { currentTab = key; }
      apply(true);
    }
    activateByHash();
    window.addEventListener('hashchange', function () {
      if (location.hash === '#android' || location.hash === '#all') activateByHash();
    });
    var input = document.getElementById('searchInput');
    if (input) {
      var t0 = null;
      input.addEventListener('input', function () {
        clearTimeout(t0);
        t0 = setTimeout(function () {
          tagFilter = '';                       // 手动输入就切回模糊搜索
          keyword = input.value.trim().toLowerCase();
          apply(true);
        }, 120);
      });
    }

    // 侧栏「分类云」：点一下等于按这个标签筛选（再点一次取消）
    Array.prototype.forEach.call(document.querySelectorAll('[data-q]'), function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        var q = a.getAttribute('data-q') || '';
        if (tagFilter === q) { tagFilter = ''; if (input) input.value = ''; }
        else { tagFilter = q; keyword = ''; if (input) input.value = q; }
        apply(true);
        var tabsEl = document.getElementById('all');
        if (tabsEl) tabsEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    });

    apply(true);

  }
})();


/* ---------------- 官方 Q 群广告：点击复制群号 ---------------- */
(function () {
  var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-qq]'));
  if (!nodes.length) return;

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('copy failed'));
    });
  }

  function copyText(text) {
    // 优先用剪贴板 API（无权限时静默降级到 execCommand，保证点了就有反馈）
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }

  var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

  function selectNumber(el) {
    var num = el.querySelector('.ad-num') || el.querySelector('.ad-float-text b');
    if (!num) return;
    try {
      var range = document.createRange();
      range.selectNodeContents(num);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) {}
  }

  nodes.forEach(function (el) {
    el.addEventListener('click', function (ev) {
      if (ev.target && ev.target.className && String(ev.target.className).indexOf('ad-float-close') >= 0) return;
      var q = el.getAttribute('data-qq');
      var cta = el.querySelector('.ad-cta');
      var ft = el.querySelector('.ad-float-text');
      var oldCta = cta ? cta.textContent : '';
      var oldFt = ft ? ft.innerHTML : '';

      var show = function (ok) {
        el.classList.toggle('is-copied', ok);
        var txt = ok ? '已复制 ✓' : isTouch ? '长按群号复制' : '请按 Ctrl+C';
        if (cta) cta.textContent = txt;
        if (ft) ft.innerHTML = txt;
        if (!ok) selectNumber(el);            // 复制被拦时，直接把群号选中，Ctrl+C 就行
        setTimeout(function () {
          if (cta) cta.textContent = oldCta;
          if (ft) ft.innerHTML = oldFt;
          el.classList.remove('is-copied');
        }, 1800);
      };

      copyText(q).then(function () { show(true); }).catch(function () { show(false); });
    });
  });

  var fl = document.getElementById('qqFloat');
  if (fl) {
    try { if (localStorage.getItem('yg-qq-float') === 'off') fl.style.display = 'none'; } catch (e) {}
    var close = fl.querySelector('.ad-float-close');
    if (close) {
      var hideFloat = function (e) {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        fl.style.display = 'none';
        try { localStorage.setItem('yg-qq-float', 'off'); } catch (err) {}
      };
      close.addEventListener('click', hideFloat);
      close.addEventListener('touchend', hideFloat, { passive: false });
      // 手指按在 × 上时也不要触发底下的「复制群号」
      close.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
    }
  }

  /* ---------------- 详情页顶部图片轮播：左右箭头 + 圆点 + 自动切换 + 手指滑动 ---------------- */
  function initDetailSlider() {
    var sliders = document.querySelectorAll('[data-slider]');
    if (!sliders.length) return;
    sliders.forEach(function (root) {
      var track = root.querySelector('.slider-track');
      var slides = root.querySelectorAll('.slider-slide');
      var dots = root.querySelectorAll('.slider-dot');
      var btnPrev = root.querySelector('.slider-btn.prev');
      var btnNext = root.querySelector('.slider-btn.next');
      var total = slides.length;
      if (!track || total < 2) return;
      var cur = 0;
      var timer = null;
      var paused = false;

      function go(i) {
        cur = (i + total) % total;
        track.style.transform = 'translateX(' + (-cur * 100) + '%)';
        dots.forEach(function (d, k) { d.classList.toggle('is-active', k === cur); });
      }
      function next() { go(cur + 1); }
      function prev() { go(cur - 1); }
      function start() {
        stop();
        timer = setInterval(function () { if (!paused && !document.hidden) next(); }, 4000);
      }
      function stop() { if (timer) { clearInterval(timer); timer = null; } }

      if (btnNext) btnNext.addEventListener('click', function () { next(); start(); });
      if (btnPrev) btnPrev.addEventListener('click', function () { prev(); start(); });
      dots.forEach(function (d) {
        d.addEventListener('click', function () { go(parseInt(d.getAttribute('data-i'), 10) || 0); start(); });
      });
      root.addEventListener('mouseenter', function () { paused = true; });
      root.addEventListener('mouseleave', function () { paused = false; });

      /* 手指左右滑动 */
      var sx = null;
      root.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; paused = true; }, { passive: true });
      root.addEventListener('touchend', function (e) {
        if (sx !== null) {
          var dx = e.changedTouches[0].clientX - sx;
          if (Math.abs(dx) > 40) (dx < 0 ? next : prev)();
        }
        sx = null; paused = false; start();
      }, { passive: true });

      document.addEventListener('visibilitychange', function () {
        if (document.hidden) stop(); else start();
      });

      go(0);
      start();
    });
  }
  initDetailSlider();
  
/* ---------------- 顶部搜索框：非首页按回车跳首页搜索；首页读取 ?q= ---------------- */
(function () {
  var inputs = Array.prototype.slice.call(document.querySelectorAll('#searchInput'));
  if (!inputs.length) return;
  var onIndex = !!document.getElementById('postGrid');
  var basePrefix = onIndex ? '' : (/(?:^|\/)(post|collection)\//.test(location.pathname) ? '../' : '');
  if (!onIndex) {
    inputs.forEach(function (inp) {
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          var q = inp.value.trim();
          location.href = basePrefix + 'index.html' + (q ? '?q=' + encodeURIComponent(q) : '');
        }
      });
      /* 手机键盘可能不触发 Enter，输入后失焦也跳转 */
      inp.addEventListener('blur', function () {
        var q = inp.value.trim();
        if (q) location.href = basePrefix + 'index.html?q=' + encodeURIComponent(q);
      });
    });
    return;
  }
  var m = /[?&]q=([^&]*)/.exec(location.search);
  if (m && inputs[0]) {
    var q = '';
    try { q = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { q = m[1]; }
    if (q) {
      inputs[0].value = q;
      inputs[0].dispatchEvent(new Event('input'));
    }
  }
})();
})();
