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
    const header = document.querySelector('.app-header');
    const navigation = header.querySelector('.app-nav');
    const menu = document.createElement('button');
    menu.type = 'button';
    menu.className = 'secondary mobile-menu';
    navigation.id = 'app-navigation';
    menu.setAttribute('aria-controls', navigation.id);
    function setOpen(open) {
      header.classList.toggle('menu-open', open);
      menu.setAttribute('aria-expanded', String(open));
      menu.textContent = open ? 'Close' : 'Menu';
    }
    setOpen(false);
    menu.onclick = () => setOpen(!header.classList.contains('menu-open'));
    header.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && header.classList.contains('menu-open')) {
        setOpen(false);
        menu.focus();
      }
    });
    navigation.before(menu);
    header.append(toggle);
  });
})();
