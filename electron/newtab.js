(() => {
  const api = window.baginLauncher;
  const grid = document.getElementById('shortcuts');
  const dialog = document.getElementById('add-dialog');
  const form = document.getElementById('add-form');
  const titleInput = document.getElementById('shortcut-title');
  const urlInput = document.getElementById('shortcut-url');
  const status = document.getElementById('status');
  const language = new URLSearchParams(location.search).get('language') === 'en' ? 'en' : 'tr';
  const copy = language === 'tr'
    ? { subtitle: 'Sık kullandığınız siteler', cards: 'Site kısayolları', add: 'Kart ekle', dialog: 'Kart ekle', title: 'Başlık', cancel: 'Vazgeç', submit: 'Ekle', remove: 'kartını kaldır', loadError: 'Kısayollar yüklenemedi' }
    : { subtitle: 'Your frequently visited sites', cards: 'Site shortcuts', add: 'Add shortcut', dialog: 'Add shortcut', title: 'Title', cancel: 'Cancel', submit: 'Add', remove: 'shortcut', loadError: 'Could not load shortcuts' };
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

    if (shortcuts.length < 10) {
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

  void render().catch((error) => { status.textContent = `${copy.loadError}: ${String(error)}`; });
})();
