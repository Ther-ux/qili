export const LANDING_PATH = '/';
export const APP_PATH = '/app';
export const DEFAULT_APP_VIEW = 'welcome';

const APP_VIEWS = new Set([DEFAULT_APP_VIEW, 'training', 'import', 'endgames', 'games', 'coach', 'mistakes', 'knowledge']);

export function isAppPath(pathname) {
  return pathname === APP_PATH || pathname === `${APP_PATH}/`;
}

export function viewFromHash(hash) {
  const view = hash.slice(1);
  return APP_VIEWS.has(view) ? view : trainingPuzzleFromHash(hash) ? 'training' : null;
}

export function trainingPuzzleFromHash(hash) {
  return /^#training\/([a-z0-9-]+)$/.exec(hash)?.[1] ?? null;
}

export function mountCategoryNavigation(navigate) {
  const card = document.getElementById('category-card');
  const title = document.getElementById('category-card-title');
  const categories = Array.from(document.querySelectorAll('.category-nav [data-category]'));
  const panels = new Map(Array.from(card.querySelectorAll('[data-category-panel]'),
    panel => [panel.dataset.categoryPanel, panel]));
  const links = Array.from(card.querySelectorAll('[data-view]'));
  const shortcuts = document.getElementById('welcome-shortcuts');
  let opener = null;

  async function close(destination) {
    if (!card.open || card.dataset.closing === 'true') return;
    card.dataset.closing = 'true';
    const animations = card.getAnimations?.() ?? [];
    await Promise.allSettled(animations.map(animation => animation.finished));
    card.close();
    delete card.dataset.closing;
    const previousOpener = opener;
    opener = null;
    previousOpener.setAttribute('aria-expanded', 'false');
    if (destination) navigate(destination);
    else previousOpener.focus({ preventScroll: true });
  }

  for (const button of categories) {
    button.onclick = () => {
      if (card.open) return;
      opener = button;
      const panel = panels.get(button.dataset.category);
      for (const content of panels.values()) content.hidden = content !== panel;
      title.textContent = button.textContent.trim();
      button.setAttribute('aria-expanded', 'true');
      card.showModal();
      (panel.querySelector('[aria-current="page"]') ?? panel.querySelector('a')).focus();
    };
  }

  for (const link of links) {
    link.onclick = event => {
      if (event?.ctrlKey || event?.metaKey || event?.shiftKey || event?.altKey) return;
      event?.preventDefault();
      return card.open ? close(link.dataset.view) : navigate(link.dataset.view);
    };

    const shortcut = document.createElement('a');
    shortcut.className = 'welcome-shortcut';
    shortcut.href = link.getAttribute('href');
    const label = document.createElement('span');
    label.textContent = link.querySelector('span').textContent;
    shortcut.append(label);
    shortcut.onclick = link.onclick;
    shortcuts.append(shortcut);
  }
  card.addEventListener('cancel', event => {
    event.preventDefault();
    void close();
  });
  card.addEventListener('click', event => {
    if (event.target !== card) return;
    const bounds = card.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX >= bounds.right ||
        event.clientY < bounds.top || event.clientY >= bounds.bottom) void close();
  });
  document.getElementById('category-card-close').onclick = () => close();

  return {
    close,
    setCurrent(view) {
      const current = links.find(link => link.dataset.view === view);
      for (const link of links) {
        if (link === current) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
      const category = current?.closest('[data-category-panel]').dataset.categoryPanel;
      for (const button of categories) button.classList.toggle('active', button.dataset.category === category);
    }
  };
}
