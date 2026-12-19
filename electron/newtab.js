(() => {
  const api = window.baginLauncher;
  const grid = document.getElementById('shortcuts');
  const dialog = document.getElementById('add-dialog');
  const form = document.getElementById('add-form');
  const titleInput = document.getElementById('shortcut-title');
  const urlInput = document.getElementById('shortcut-url');
  const status = document.getElementById('status');
  const launcher = document.getElementById('launcher');
  const wallpaperStage = document.getElementById('wallpaper-stage');
  const wallpaperCredit = document.getElementById('wallpaper-credit');
  const scenicControls = document.getElementById('scenic-controls');
  const showSceneryButton = document.getElementById('show-scenery');
  const returnToSitesButton = document.getElementById('return-to-sites');
  const nextWallpaperButton = document.getElementById('next-wallpaper');
  const wallpapers = Array.isArray(window.baginWallpapers) ? window.baginWallpapers : [];
  const wallpaperStorageKey = 'bagin.wallpaper.state.v1';
  const wallpaperLayers = [document.getElementById('wallpaper-layer-a'), document.getElementById('wallpaper-layer-b')];
  let activeWallpaperLayer = null;
  let wallpaperState = null;
  let scenicMode = false;
  const dormant = new URLSearchParams(location.search).get('dormant') === '1';
  const language = new URLSearchParams(location.search).get('language') === 'en' ? 'en' : 'tr';
  const setTheme = (theme) => { document.documentElement.dataset.theme = theme; const resolved = theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme; document.documentElement.dataset.colorMode = resolved; document.documentElement.style.colorScheme = resolved; };
  const initialTheme = new URLSearchParams(location.search).get('theme');
  setTheme(['dark', 'light', 'system'].includes(initialTheme) ? initialTheme : 'system');
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (document.documentElement.dataset.theme === 'system') setTheme('system'); });
  api.onSettingsChanged?.((settings) => setTheme(settings.theme));
  const copy = language === 'tr'
    ? { subtitle: 'Sık kullandığınız siteler', cards: 'Site kısayolları', add: 'Kart ekle', dialog: 'Kart ekle', title: 'Başlık', cancel: 'Vazgeç', submit: 'Ekle', remove: 'kartını kaldır', loadError: 'Kısayollar yüklenemedi', viewScenery: 'Manzarayı gör', returnSites: 'Sitelere dön', nextWallpaper: 'Sonraki fotoğraf' }
    : { subtitle: 'Your frequently visited sites', cards: 'Site shortcuts', add: 'Add shortcut', dialog: 'Add shortcut', title: 'Title', cancel: 'Cancel', submit: 'Add', remove: 'shortcut', loadError: 'Could not load shortcuts', viewScenery: 'View scenery', returnSites: 'Back to sites', nextWallpaper: 'Next photo' };

  const shuffleWallpaperDeck = (lastIndex) => {
    const deck = wallpapers.map((_, index) => index);
    for (let index = deck.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
    }
    if (deck.length > 1 && deck[0] === lastIndex) [deck[0], deck[1]] = [deck[1], deck[0]];
    return deck;
  };

  const loadWallpaperState = () => {
    if (wallpaperState) return wallpaperState;
    try {
      const saved = JSON.parse(localStorage.getItem(wallpaperStorageKey) || 'null');
      const deck = saved?.deck;
      const isDeckValid = Array.isArray(deck) && deck.length === wallpapers.length &&
        new Set(deck).size === wallpapers.length && deck.every((index) => Number.isInteger(index) && index >= 0 && index < wallpapers.length);
      if (isDeckValid && Number.isInteger(saved.next) && saved.next >= 0 && saved.next <= deck.length) {
        wallpaperState = { deck, next: saved.next, lastIndex: Number.isInteger(saved.lastIndex) ? saved.lastIndex : -1 };
        return wallpaperState;
      }
    } catch { /* Local storage can be unavailable for file pages. */ }
    wallpaperState = { deck: shuffleWallpaperDeck(-1), next: 0, lastIndex: -1 };
    return wallpaperState;
  };

  const nextWallpaperIndex = () => {
    if (!wallpapers.length) return -1;
    const state = loadWallpaperState();
    if (state.next >= state.deck.length) {
      state.deck = shuffleWallpaperDeck(state.lastIndex);
      state.next = 0;
    }
    const index = state.deck[state.next++];
    state.lastIndex = index;
    try { localStorage.setItem(wallpaperStorageKey, JSON.stringify(state)); } catch { /* Keep the in-memory deck. */ }
    return index;
  };

  const showWallpaper = (index) => {
    const wallpaper = wallpapers[index];
    if (!wallpaper) return;
    const targetLayer = activeWallpaperLayer === wallpaperLayers[0] ? wallpaperLayers[1] : wallpaperLayers[0];
    const imageUrl = new URL(`../src/assets/wallpapers/${encodeURIComponent(wallpaper.file)}`, location.href).toString();
    const image = new Image();
    nextWallpaperButton.disabled = true;
    image.onload = () => {
      targetLayer.style.backgroundImage = `url("${imageUrl}")`;
      requestAnimationFrame(() => {
        targetLayer.classList.add('active');
        activeWallpaperLayer?.classList.remove('active');
        activeWallpaperLayer = targetLayer;
        wallpaperCredit.textContent = `${wallpaper.location} fotoğrafı: ${wallpaper.name} / ${wallpaper.source}`;
        nextWallpaperButton.disabled = false;
      });
    };
    image.onerror = () => { nextWallpaperButton.disabled = false; };
    image.src = imageUrl;
  };

  const enterScenicMode = () => {
    if (scenicMode) return;
    scenicMode = true;
    document.body.classList.add('scenic-view');
    launcher.inert = true;
    launcher.setAttribute('aria-hidden', 'true');
    scenicControls.hidden = false;
    requestAnimationFrame(() => returnToSitesButton.focus({ preventScroll: true }));
  };

  const exitScenicMode = () => {
    if (!scenicMode) return;
    scenicMode = false;
    document.body.classList.remove('scenic-view');
    launcher.inert = false;
    launcher.removeAttribute('aria-hidden');
    scenicControls.hidden = true;
    showSceneryButton.focus({ preventScroll: true });
  };

  document.getElementById('show-scenery-label').textContent = copy.viewScenery;
  showSceneryButton.setAttribute('aria-label', copy.viewScenery);
  document.getElementById('return-to-sites-label').textContent = copy.returnSites;
  returnToSitesButton.setAttribute('aria-label', copy.returnSites);
  document.getElementById('next-wallpaper-label').textContent = copy.nextWallpaper;
  nextWallpaperButton.setAttribute('aria-label', copy.nextWallpaper);
  showSceneryButton.addEventListener('click', enterScenicMode);
  returnToSitesButton.addEventListener('click', exitScenicMode);
  nextWallpaperButton.addEventListener('click', () => showWallpaper(nextWallpaperIndex()));
  wallpaperStage.addEventListener('click', () => { if (scenicMode) exitScenicMode(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && scenicMode) {
      event.preventDefault();
      exitScenicMode();
    }
  });
  showWallpaper(nextWallpaperIndex());
  document.documentElement.lang = language;
  document.title = language === 'tr' ? 'Başlatıcı — Bagin' : 'Launcher — Bagin';
  document.getElementById('launcher-subtitle').textContent = copy.subtitle;
  grid.setAttribute('aria-label', copy.cards);
  document.getElementById('dialog-title').textContent = copy.dialog;
  document.getElementById('title-label').textContent = copy.title;
  document.getElementById('cancel-add').textContent = copy.cancel;
  document.getElementById('submit-add').textContent = copy.submit;

  const makeFallback = (title) => {
    const icon = document.createElement('span');
    icon.className = 'favicon-fallback';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = (title.trim()[0] || '?').toLocaleUpperCase('tr');
    return icon;
  };

  const render = async () => {
    grid.replaceChildren();
    const shortcuts = await api.list();
    shortcuts.forEach((shortcut) => {
      const card = document.createElement('article');
      card.className = 'shortcut';
      const link = document.createElement('a');
      link.className = 'shortcut-link';
      link.href = shortcut.url;
      link.title = `${shortcut.title} · ${shortcut.url}`;
      const icon = document.createElement('img');
      icon.className = 'favicon';
      icon.alt = '';
      icon.loading = 'lazy';
      icon.src = new URL('/favicon.ico', shortcut.url).toString();
      icon.addEventListener('error', () => icon.replaceWith(makeFallback(shortcut.title)), { once: true });
      const info = document.createElement('span');
      info.className = 'site-info';
      const name = document.createElement('span');
      name.className = 'site-title';
      name.textContent = shortcut.title;
      const address = document.createElement('span');
      address.className = 'site-url';
      try { address.textContent = new URL(shortcut.url).hostname.replace(/^www\./, ''); } catch { address.textContent = shortcut.url; }
      info.append(name, address);
      link.append(icon, info);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-shortcut';
      remove.textContent = '×';
      remove.title = `${shortcut.title} ${copy.remove}`;
      remove.setAttribute('aria-label', `${shortcut.title} ${copy.remove}`);
      remove.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try { await api.remove(shortcut.id); await render(); } catch (error) { status.textContent = String(error); }
      });
      card.append(link, remove);
      grid.append(card);
    });

    if (shortcuts.length < 12) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'add-shortcut';
      const plus = document.createElement('span');
      plus.setAttribute('aria-hidden', 'true');
      plus.textContent = '+';
      add.append(plus, document.createTextNode(` ${copy.add}`));
      add.addEventListener('click', () => {
        status.textContent = '';
        form.reset();
        dialog.showModal();
        titleInput.focus();
      });
      grid.append(add);
    }
  };

  document.getElementById('cancel-add').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    status.textContent = '';
    try {
      await api.add(titleInput.value, urlInput.value.trim());
      dialog.close();
      await render();
    } catch (error) {
      status.textContent = String(error).replace(/^Error: /, '');
    }
  });

  if (!dormant) void render().catch((error) => { status.textContent = `${copy.loadError}: ${String(error)}`; });
})();
