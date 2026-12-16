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
    var matchKeyword = function (card) {
      if (tagFilter) {                       // 侧栏标签云：按标签精确匹配，和标签上的数字对得上
        var tags = (card.getAttribute('data-tags') || '').split(/\s+/);
        return tags.indexOf(tagFilter) >= 0;
      }
      if (!keyword) return true;             // 搜索框：按名字模糊匹配
      var hay = (card.getAttribute('data-name') || '') + ' ' + (card.getAttribute('data-tags') || '');
      return hay.toLowerCase().indexOf(keyword) >= 0;
    };

    var moreWrap = document.querySelector('.load-more-wrap');
    var apply = function (reset) {
      if (reset) shown = 0;
      var visible = [];
      cards.forEach(function (c) {
        var ok = matchTab(c) && matchKeyword(c);
        c.__ok = ok;
        c.classList.add('hidden');
        if (ok) visible.push(c);
      });
      var limit = keyword ? visible.length : Math.min(visible.length, shown + PAGE);
      if (keyword) shown = visible.length;
      for (var i = 0; i < limit; i++) visible[i].classList.remove('hidden');
      shown = limit;
      if (moreWrap) moreWrap.classList.toggle('hidden', !(limit < visible.length));
      var empty = document.getElementById('emptyState');
      if (empty) empty.classList.toggle('hidden', visible.length > 0);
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
  })();
