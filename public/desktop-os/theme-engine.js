// CSS variable-based theme engine with Dark/Light mode, 4 window styles, background picker, and custom CSS loader
(function () {
  const THEME_KEY = 'friendbot-os-theme-v1';

  const DEFAULT_THEME = {
    mode: 'dark',
    style: 'glass',
    accent: '#3b82f6',
    bgImage: '',
    customCss: '',
    snapGrid: false,
  };

  function loadTheme() {
    try {
      const raw = localStorage.getItem(THEME_KEY);
      return raw ? { ...DEFAULT_THEME, ...JSON.parse(raw) } : { ...DEFAULT_THEME };
    } catch {
      return { ...DEFAULT_THEME };
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(theme));
    } catch {
      // ignore quota limits (e.g., large background image)
    }
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    root.setAttribute('data-mode', theme.mode);
    root.setAttribute('data-style', theme.style);
    root.style.setProperty('--accent', theme.accent);

    const desktop = document.getElementById('desktop-surface');
    if (desktop) {
      if (theme.bgImage) {
        desktop.style.backgroundImage = `url("${theme.bgImage}")`;
      } else {
        desktop.style.backgroundImage = '';
      }
    }

    const grid = document.getElementById('desktop-grid-overlay');
    if (grid) {
      grid.hidden = !theme.snapGrid;
    }

    const customStyleEl = document.getElementById('user-custom-theme');
    if (customStyleEl) {
      customStyleEl.textContent = theme.customCss || '';
    }

    // Sync active visual state in Command Center controls
    document.querySelectorAll('[data-mode-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode-pick') === theme.mode);
    });
    document.querySelectorAll('[data-style-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-style-pick') === theme.style);
    });
    document.querySelectorAll('[data-accent-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-accent-pick') === theme.accent);
    });

    const snapToggle = document.getElementById('snap-grid-toggle');
    if (snapToggle) snapToggle.checked = Boolean(theme.snapGrid);

    const cssInput = document.getElementById('custom-css-input');
    if (cssInput && document.activeElement !== cssInput) {
      cssInput.value = theme.customCss || '';
    }

    saveTheme(theme);
  }

  window.FriendBotTheme = {
    DEFAULT_THEME,
    loadTheme,
    applyTheme,
  };
})();
