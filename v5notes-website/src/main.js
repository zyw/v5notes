(function () {
  var toggle = document.getElementById('menuButton');
  var panel = document.getElementById('primary-nav');
  if (!toggle || !panel) return;

  function setOpen(open) {
    panel.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
  }

  toggle.addEventListener('click', function () {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  panel.addEventListener('click', function (event) {
    if (event.target.closest('a')) setOpen(false);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && panel.classList.contains('is-open')) {
      setOpen(false);
      toggle.focus();
    }
  });

  document.addEventListener('click', function (event) {
    if (!panel.classList.contains('is-open')) return;
    if (panel.contains(event.target) || toggle.contains(event.target)) return;
    setOpen(false);
  });

  var wide = window.matchMedia('(min-width: 861px)');
  var onViewportChange = function (event) {
    if (event.matches) setOpen(false);
  };
  if (wide.addEventListener) wide.addEventListener('change', onViewportChange);
  else wide.addListener(onViewportChange);

  var links = Array.prototype.slice.call(panel.querySelectorAll('.nav-links a'));
  var sections = {};
  links.forEach(function (link) {
    var href = link.getAttribute('href') || '';
    if (href.charAt(0) !== '#') return;
    var section = document.getElementById(href.slice(1));
    if (section) sections[section.id] = link;
  });

  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        links.forEach(function (link) { link.removeAttribute('aria-current'); });
        var link = sections[entry.target.id];
        if (link) link.setAttribute('aria-current', 'true');
      });
    }, { rootMargin: '-42% 0px -52% 0px' });
    Object.keys(sections).forEach(function (id) { observer.observe(document.getElementById(id)); });
  }
})();

(function () {
  var bars = Array.prototype.slice.call(document.querySelectorAll('.stage-bar'));
  bars.forEach(function (bar) {
    var scope = bar.parentElement;
    var tabs = Array.prototype.slice.call(bar.querySelectorAll('[data-stage]'));
    var panels = Array.prototype.slice.call(scope.querySelectorAll('[data-panel]'));
    if (!tabs.length || !panels.length) return;

    function activate(key) {
      tabs.forEach(function (tab) {
        var active = tab.dataset.stage === key;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panels.forEach(function (panel) {
        var active = panel.dataset.panel === key;
        panel.classList.toggle('is-active', active);
        panel.hidden = !active;
      });
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        activate(tab.dataset.stage);
      });
    });
  });
})();

(function () {
  var KEY = 'v5notes-site-theme';
  var button = document.getElementById('themeButton');
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  var modes = ['auto', 'light', 'dark'];
  var names = { auto: '自动', light: '浅色', dark: '深色' };
  var query = new URLSearchParams(location.search).get('theme');
  var mode = ['light', 'dark', 'auto'].indexOf(query) >= 0
    ? query
    : (localStorage.getItem(KEY) || 'auto');
  if (modes.indexOf(mode) < 0) mode = 'auto';

  function resolved(value) {
    return value === 'auto' ? (media.matches ? 'dark' : 'light') : value;
  }

  function apply() {
    var theme = resolved(mode);
    var root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeMode = mode;
    root.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e1612' : '#f6f3eb');
    if (button) button.setAttribute('aria-label', '主题：' + names[mode] + '，点击切换');
    window.dispatchEvent(new CustomEvent('kf-feedback:config', { detail: { theme: theme } }));
  }

  function setMode(value) {
    mode = value;
    try { localStorage.setItem(KEY, mode); } catch (error) {}
    apply();
  }

  if (button) {
    button.addEventListener('click', function () {
      setMode(modes[(modes.indexOf(mode) + 1) % modes.length]);
    });
  }
  var onSystemChange = function () { if (mode === 'auto') apply(); };
  if (media.addEventListener) media.addEventListener('change', onSystemChange);
  else media.addListener(onSystemChange);
  apply();
})();

(function () {
  var button = document.getElementById('copyCommand');
  var code = document.getElementById('deployCommand');
  if (!button || !code) return;
  button.addEventListener('click', function () {
    navigator.clipboard.writeText(code.textContent || '').then(function () {
      button.textContent = '已复制';
      window.setTimeout(function () { button.textContent = '复制命令'; }, 1500);
    });
  });
})();

(function () {
  var groups = Array.prototype.slice.call(document.querySelectorAll('[data-dl]'));
  var autos = Array.prototype.slice.call(document.querySelectorAll('[data-dl-auto]'));
  if (!groups.length && !autos.length) return;

  var API = 'https://kingfisher-api.v5ai.xin/v1/releases/';
  var RELEASES_URL = 'https://github.com/zyw/v5notes/releases';
  var PRODUCTS = [
    { key: 'v5notes_vault', name: 'V5Notes Vault', short: 'Vault' },
    { key: 'v5notes_cloud', name: 'V5Notes Cloud', short: 'Cloud' }
  ];
  var PLATFORMS = [
    { id: 'darwin-aarch64', label: 'macOS（Apple Silicon）', short: 'macOS' },
    { id: 'darwin-x86_64', label: 'macOS（Intel）', short: 'macOS Intel' },
    { id: 'darwin-universal', label: 'macOS（通用版）', short: 'macOS' },
    { id: 'windows-x86_64', label: 'Windows（x64）', short: 'Windows' },
    { id: 'windows-aarch64', label: 'Windows（ARM64）', short: 'Windows ARM64' },
    { id: 'linux-x86_64', label: 'Linux（x64）', short: 'Linux' },
    { id: 'linux-aarch64', label: 'Linux（ARM64）', short: 'Linux ARM64' },
    { id: 'android-universal', label: 'Android（APK）', short: 'Android' },
    { id: 'android-arm64', label: 'Android（arm64 APK）', short: 'Android arm64' },
    { id: 'android-armeabi', label: 'Android（armeabi APK）', short: 'Android armeabi' },
    { id: 'android-x86_64', label: 'Android（x86_64 APK）', short: 'Android x86_64' }
  ];

  function platformById(id) {
    for (var i = 0; i < PLATFORMS.length; i++) if (PLATFORMS[i].id === id) return PLATFORMS[i];
    return null;
  }

  function detectPlatform() {
    var done = function () {};
    var promise = new Promise(function (resolve) {
      done = resolve;
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        navigator.userAgentData.getHighEntropyValues(['platform', 'architecture']).then(function (info) {
          var p = (info.platform || '').toLowerCase();
          var a = (info.architecture || '').toLowerCase();
          if (p.indexOf('mac') >= 0) done(a === 'arm' ? 'darwin-aarch64' : 'darwin-x86_64');
          else if (p.indexOf('win') >= 0) done(a === 'arm' ? 'windows-aarch64' : 'windows-x86_64');
          else if (p.indexOf('linux') >= 0) done(a === 'arm' ? 'linux-aarch64' : 'linux-x86_64');
          else done(null);
        }, function () { done(null); });
        return;
      }
      var ua = navigator.userAgent.toLowerCase();
      if (ua.indexOf('android') >= 0) done('android-universal');
      else if (ua.indexOf('mac os x') >= 0) done('darwin-aarch64');
      else if (ua.indexOf('windows') >= 0) done('windows-x86_64');
      else if (ua.indexOf('linux') >= 0) done('linux-x86_64');
      else done(null);
    });
    return promise;
  }

  var opened = null;

  function closeMenu(inst, focusCaret) {
    if (!inst) return;
    inst.menu.hidden = true;
    inst.caret.setAttribute('aria-expanded', 'false');
    if (opened === inst) opened = null;
    if (focusCaret) inst.caret.focus();
  }

  function closeOthers(inst) {
    groups.forEach(function (group) {
      var other = group.__dl;
      if (other && other !== inst) closeMenu(other, false);
    });
  }

  groups.forEach(function (group, index) {
    var caret = group.querySelector('.dl-caret');
    var main = group.querySelector('.dl-main');
    var menu = group.querySelector('.dl-menu');
    if (!caret || !main || !menu) return;

    var menuId = 'dl-menu-' + index;
    menu.id = menuId;
    caret.setAttribute('aria-controls', menuId);

    var items = [];
    var defaultProduct = PRODUCTS[0];
    if (group.dataset.dlDefault) {
      for (var i = 0; i < PRODUCTS.length; i++) {
        if (PRODUCTS[i].name === group.dataset.dlDefault || PRODUCTS[i].short === group.dataset.dlDefault) defaultProduct = PRODUCTS[i];
      }
    }
    var list = document.createElement('div');
    list.className = 'dl-list';
    var menuProducts = group.hasAttribute('data-dl-all') ? PRODUCTS : [defaultProduct];
    menuProducts.forEach(function (product) {
      if (menuProducts.length > 1) {
        var title = document.createElement('div');
        title.className = 'dl-group-title';
        title.textContent = product.name;
        list.appendChild(title);
      }
      PLATFORMS.forEach(function (platform) {
        var item = document.createElement('a');
        item.className = 'dl-item';
        item.setAttribute('role', 'menuitem');
        item.href = API + product.key + '/download/latest/' + platform.id;
        var name = document.createElement('span');
        name.textContent = platform.label;
        item.appendChild(name);
        if (product === defaultProduct) {
          var tag = document.createElement('span');
          tag.className = 'dl-current';
          tag.hidden = true;
          tag.textContent = '当前系统';
          item.appendChild(tag);
          item.dataset.dlKey = product.key + '/' + platform.id;
        }
        item.addEventListener('click', function () { closeMenu(inst, false); });
        item.addEventListener('keydown', onItemKeydown);
        list.appendChild(item);
        items.push(item);
      });
    });
    menu.appendChild(list);

    var footer = document.createElement('div');
    footer.className = 'dl-footer';
    var allLink = document.createElement('a');
    allLink.className = 'dl-item dl-all';
    allLink.setAttribute('role', 'menuitem');
    allLink.href = RELEASES_URL;
    allLink.target = '_blank';
    allLink.rel = 'noopener noreferrer';
    allLink.textContent = '所有版本与校验文件 (GitHub Releases)';
    var extArrow = document.createElement('span');
    extArrow.className = 'dl-ext';
    extArrow.setAttribute('aria-hidden', 'true');
    extArrow.textContent = '↗';
    allLink.appendChild(extArrow);
    allLink.addEventListener('click', function () { closeMenu(inst, false); });
    allLink.addEventListener('keydown', onItemKeydown);
    footer.appendChild(allLink);
    menu.appendChild(footer);
    items.push(allLink);

    function onItemKeydown(event) {
      var pos = items.indexOf(event.currentTarget);
      if (event.key === 'ArrowDown') { event.preventDefault(); items[(pos + 1) % items.length].focus(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); items[(pos - 1 + items.length) % items.length].focus(); }
      else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
      else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
      else if (event.key === 'Escape') { event.preventDefault(); closeMenu(inst, true); }
    }

    var inst = { group: group, caret: caret, main: main, menu: menu, items: items, defaultProduct: defaultProduct };
    group.__dl = inst;

    caret.addEventListener('click', function () {
      if (menu.hidden) {
        closeOthers(inst);
        menu.hidden = false;
        caret.setAttribute('aria-expanded', 'true');
        opened = inst;
        items[0].focus();
      } else {
        closeMenu(inst, false);
      }
    });
    caret.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeMenu(inst, false);
    });
  });

  document.addEventListener('click', function (event) {
    if (!opened) return;
    if (opened.group.contains(event.target)) return;
    closeMenu(opened, false);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && opened) closeMenu(opened, true);
  });

  var carousel = document.querySelector('[data-hero-carousel]');
  if (carousel) {
    var viewport = carousel.querySelector('[data-carousel-viewport]');
    var track = carousel.querySelector('[data-carousel-track]');
    var slides = Array.prototype.slice.call(carousel.querySelectorAll('[data-carousel-slide]'));
    var indicators = Array.prototype.slice.call(carousel.querySelectorAll('[data-carousel-to]'));
    var index = 0;
    var paused = false;
    var timer = null;
    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function goTo(next) {
      index = (next + slides.length) % slides.length;
      if (track) track.style.transform = 'translateX(-' + (index * 100) + '%)';
      slides.forEach(function (slide, i) {
        var active = i === index;
        slide.classList.toggle('is-active', active);
        slide.setAttribute('aria-hidden', active ? 'false' : 'true');
        slide.inert = !active;
      });
      indicators.forEach(function (ind, i) {
        var active = i === index;
        ind.classList.toggle('is-active', active);
        ind.setAttribute('aria-selected', active ? 'true' : 'false');
        ind.tabIndex = active ? 0 : -1;
      });
      if (opened && !slides[index].contains(opened.group)) closeMenu(opened, false);
    }

    function restartTimer() {
      if (timer) window.clearInterval(timer);
      timer = window.setInterval(function () {
        if (paused || reduceMotion.matches || opened) return;
        goTo(index + 1);
      }, 6000);
    }

    indicators.forEach(function (ind, i) {
      ind.addEventListener('click', function () {
        goTo(i);
        restartTimer();
      });
      ind.addEventListener('keydown', function (event) {
        var pos = null;
        if (event.key === 'ArrowRight') pos = (i + 1) % indicators.length;
        else if (event.key === 'ArrowLeft') pos = (i - 1 + indicators.length) % indicators.length;
        if (pos === null) return;
        event.preventDefault();
        goTo(pos);
        indicators[pos].focus();
        restartTimer();
      });
    });

    if (viewport) {
      var startX = 0;
      var startY = 0;
      var tracking = false;
      viewport.addEventListener('touchstart', function (event) {
        if (event.touches.length !== 1) return;
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
        tracking = true;
      }, { passive: true });
      viewport.addEventListener('touchend', function (event) {
        if (!tracking || !event.changedTouches.length) return;
        tracking = false;
        var dx = event.changedTouches[0].clientX - startX;
        var dy = event.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          goTo(dx < 0 ? index + 1 : index - 1);
          restartTimer();
        }
      }, { passive: true });
    }

    carousel.addEventListener('pointerenter', function () { paused = true; });
    carousel.addEventListener('pointerleave', function () { paused = false; });
    carousel.addEventListener('focusin', function () { paused = true; });
    carousel.addEventListener('focusout', function (event) {
      if (!carousel.contains(event.relatedTarget)) paused = false;
    });

    goTo(0);
    restartTimer();
  }

  detectPlatform().then(function (platformId) {
    var platform = platformById(platformId);
    if (!platform) return;
    autos.forEach(function (link) {
      link.href = API + PRODUCTS[0].key + '/download/latest/' + platform.id;
      link.removeAttribute('target');
      link.textContent = '下载 ' + platform.short + ' 版';
    });
    groups.forEach(function (group) {
      var inst = group.__dl;
      if (!inst) return;
      var product = inst.defaultProduct;
      inst.main.href = API + product.key + '/download/latest/' + platform.id;
      inst.main.removeAttribute('target');
      inst.main.textContent = '下载 ' + product.short + ' · ' + platform.short;
      inst.items.forEach(function (item) {
        if (item.dataset.dlKey === product.key + '/' + platform.id) {
          item.classList.add('is-current');
          var tag = item.querySelector('.dl-current');
          if (tag) tag.hidden = false;
        }
      });
    });
  });
})();
