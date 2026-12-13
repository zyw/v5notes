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
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-stage]'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('[data-panel]'));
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
