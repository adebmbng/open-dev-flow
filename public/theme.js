(() => {
  const root = document.documentElement;
  const key = 'open-dev-flow-theme';
  let preference;
  try {
    preference = localStorage.getItem(key);
  } catch {}
  root.dataset.theme =
    preference || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'theme-toggle secondary';
    function label() {
      toggle.textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode';
    }
    label();
    toggle.onclick = () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(key, root.dataset.theme);
      } catch {}
      label();
    };
    document.querySelector('.app-header')?.append(toggle);
  });
})();
