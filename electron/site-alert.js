(() => {
  const root = document.getElementById('root');
  const params = new URLSearchParams(location.search);
  let currentPayload = null;
  let lastMeasuredHeight = 0;

  const applyTheme = (theme) => {
    const mode = ['dark', 'light', 'system'].includes(theme) ? theme : 'system';
    document.documentElement.dataset.theme = mode;
    const resolved = mode === 'system'
      ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : mode;
    document.documentElement.dataset.colorMode = resolved;
    document.documentElement.style.colorScheme = resolved;
  };

  applyTheme(params.get('theme') || 'system');
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (document.documentElement.dataset.theme === 'system') applyTheme('system');
  });

  const call = (command, args) => window.bagini.invoke(command, args);

  const iconSvg = (kind, permissions = []) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const addPath = (d) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.append(p);
    };
    const addCircle = (cx, cy, r) => {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', cx);
      c.setAttribute('cy', cy);
      c.setAttribute('r', r);
      svg.append(c);
    };
    const addRect = (x, y, width, height, rx) => {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', x);
      r.setAttribute('y', y);
      r.setAttribute('width', width);
      r.setAttribute('height', height);
      if (rx) r.setAttribute('rx', rx);
      svg.append(r);
    };

    if (kind === 'popup') {
      addRect('3', '5', '15', '12', '2');
      addPath('M3 9h15');
      addPath('M19 9h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-2');
    } else if (kind === 'permission' && permissions.includes('notifications')) {
      addPath('M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9');
      addPath('M13.73 21a2 2 0 0 1-3.46 0');
    } else if (kind === 'permission' && permissions.includes('geolocation')) {
      addPath('M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10Z');
      addCircle('12', '11', '2.5');
    } else if (kind === 'permission' && (permissions.includes('camera') || permissions.includes('display-capture'))) {
      addRect('3', '6', '13', '12', '2');
      addPath('m16 10 5-3v10l-5-3z');
    } else if (kind === 'permission' && permissions.includes('microphone')) {
      addRect('9', '3', '6', '11', '3');
      addPath('M5 10a7 7 0 0 0 14 0');
      addPath('M12 17v4M8 21h8');
    } else if (kind === 'display-source') {
      addRect('3', '4', '18', '12', '2');
      addPath('M8 20h8M12 16v4');
    } else if (kind === 'external-scheme') {
      addPath('M14 4h6v6');
      addPath('M10 14 20 4');
      addPath('M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6');
    } else {
      addPath('M10.3 3.9 2.5 17.4A2 2 0 0 0 4.2 20h15.6a2 2 0 0 0 1.7-2.6L13.7 3.9a2 2 0 0 0-3.4 0Z');
      addPath('M12 9v4M12 17h.01');
    }
    return svg;
  };

  const displayOrigin = (value) => {
    if (!value) return '';
    try {
      const parsed = new URL(value);
      return parsed.host || value;
    } catch {
      return value;
    }
  };

  const permissionText = (permission, tr) => ({
    notifications: tr('bildirim göndermek', 'send notifications'),
    geolocation: tr('konumunuzu görmek', 'access your location'),
    camera: tr('kamerayı kullanmak', 'use the camera'),
    microphone: tr('mikrofonu kullanmak', 'use the microphone'),
    'clipboard-read': tr('panoyu okumak', 'read the clipboard'),
    midi: tr('MIDI cihazlarına erişmek', 'access MIDI devices'),
    'display-capture': tr('ekranı paylaşmak', 'share your screen'),
    pointerLock: tr('fare işaretçisini kilitlemek', 'lock the mouse pointer'),
    'idle-detection': tr('etkinlik durumunuzu algılamak', 'detect your activity'),
    'window-management': tr('pencereleri yönetmek', 'manage windows'),
  }[permission] || permission);

  const reportHeight = () => {
    if (!currentPayload) return;
    const height = Math.ceil(Math.max(root.scrollHeight, root.getBoundingClientRect().height));
    if (height > 0 && height !== lastMeasuredHeight) {
      lastMeasuredHeight = height;
      void call('site_alert_measured', { height }).catch(() => undefined);
    }
  };

  const measureAndReport = () => {
    if (!currentPayload) return;
    reportHeight();
    requestAnimationFrame(reportHeight);
  };

  const dismissCurrent = () => {
    if (!currentPayload) return;
    if (currentPayload.kind === 'permission') {
      void call('respond_site_permission_prompt', { id: currentPayload.id, choice: 'dismiss' }).catch(() => undefined);
    } else if (currentPayload.kind === 'display-source') {
      void call('respond_display_source', { id: currentPayload.id, index: -1 }).catch(() => undefined);
    } else if (currentPayload.kind === 'popup') {
      void call('dismiss_site_alert', { kind: 'popup', tabId: currentPayload.tabId }).catch(() => undefined);
    } else if (currentPayload.kind === 'google-auth-recovery') {
      void call('recover_google_auth', { tabId: currentPayload.tabId, action: 'dismiss' }).catch(() => undefined);
    } else if (currentPayload.kind === 'external-scheme') {
      void call('respond_external_scheme_prompt', { id: currentPayload.id, allow: false }).catch(() => undefined);
    }
  };

  const makeButton = (label, onClick, className = 'alert-btn') => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  };

  const render = (payload) => {
    currentPayload = payload;
    lastMeasuredHeight = 0;
    if (!payload) {
      root.replaceChildren();
      return;
    }

    const lang = payload.language === 'en' ? 'en' : 'tr';
    const tr = (turkish, english) => (lang === 'tr' ? turkish : english);
    document.documentElement.lang = lang;
    if (payload.theme) applyTheme(payload.theme);
    if (payload.accentColor) document.documentElement.style.setProperty('--accent', payload.accentColor);
    if (Number.isFinite(payload.arrowLeft)) {
      document.documentElement.style.setProperty('--arrow-left', `${Math.round(payload.arrowLeft)}px`);
    }

    const card = document.createElement('section');
    card.className = 'alert-card';
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-labelledby', 'alert-title');

    const header = document.createElement('header');
    header.className = 'alert-header';

    const iconWrap = document.createElement('span');
    iconWrap.className = `alert-icon${payload.kind === 'popup' || payload.kind === 'google-auth-recovery' ? ' is-warning' : ''}`;
    iconWrap.append(iconSvg(payload.kind, payload.permissions));

    const heading = document.createElement('div');
    heading.className = 'alert-heading';
    const title = document.createElement('h1');
    title.id = 'alert-title';
    title.className = 'alert-title';
    const originEl = document.createElement('p');
    originEl.className = 'alert-origin';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'alert-close';
    closeBtn.setAttribute('aria-label', tr('Kapat', 'Close'));
    closeBtn.title = tr('Kapat', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', dismissCurrent);

    heading.append(title, originEl);
    header.append(iconWrap, heading, closeBtn);
    card.append(header);

    const actions = document.createElement('div');
    actions.className = 'alert-actions';

    if (payload.kind === 'permission') {
      const items = (payload.permissions || []).map((permission) => permissionText(permission, tr)).join(', ');
      title.textContent = displayOrigin(payload.origin) || payload.origin;
      originEl.textContent = tr('Site izni isteği', 'Site permission request');
      const body = document.createElement('p');
      body.className = 'alert-body';
      body.textContent = lang === 'tr' ? `${items} istiyor.` : `Wants to ${items}.`;
      card.append(body);

      actions.append(
        makeButton(tr('Engelle', 'Block'), () => {
          void call('respond_site_permission_prompt', { id: payload.id, choice: 'block' }).catch(() => undefined);
        }),
      );
      if (payload.allowOnce) {
        actions.append(
          makeButton(tr('Bu sefer izin ver', 'Allow this time'), () => {
            void call('respond_site_permission_prompt', { id: payload.id, choice: 'once' }).catch(() => undefined);
          }),
        );
      }
      actions.append(
        makeButton(tr('İzin ver', 'Allow'), () => {
          void call('respond_site_permission_prompt', { id: payload.id, choice: 'allow' }).catch(() => undefined);
        }, 'alert-btn is-primary'),
      );
    } else if (payload.kind === 'popup') {
      const targets = Array.isArray(payload.targets) ? payload.targets : [];
      title.textContent = targets.length > 1
        ? tr(`${targets.length} açılır pencere engellendi`, `${targets.length} pop-ups blocked`)
        : tr('Açılır pencere engellendi', 'Pop-up blocked');
      originEl.textContent = displayOrigin(payload.origin) || tr('Bu site', 'This site');

      const list = document.createElement('div');
      list.className = 'alert-list';
      for (const target of targets) {
        const row = document.createElement('div');
        row.className = 'popup-target-row';
        const urlSpan = document.createElement('span');
        urlSpan.className = 'popup-target-url';
        urlSpan.title = target;
        urlSpan.textContent = target;
        const openBtn = makeButton(tr('Bir kez aç', 'Open once'), () => {
          void call('open_blocked_popup', { tabId: payload.tabId, url: target }).catch(() => undefined);
        }, 'alert-btn is-compact');
        row.append(urlSpan, openBtn);
        list.append(row);
      }
      card.append(list);

      actions.append(
        makeButton(tr('Engelle', 'Block'), () => {
          void call('block_site_popups', { tabId: payload.tabId }).catch(() => undefined);
        }),
      );
      if (payload.canAlwaysAllow) {
        actions.append(
          makeButton(tr('Her zaman izin ver', 'Always allow'), () => {
            void call('allow_site_popups', { tabId: payload.tabId }).catch(() => undefined);
          }, 'alert-btn is-primary'),
        );
      }
    } else if (payload.kind === 'display-source') {
      title.textContent = tr('Paylaşılacak ekranı seçin', 'Choose a screen to share');
      originEl.textContent = displayOrigin(payload.origin) || payload.origin;
      const list = document.createElement('div');
      list.className = 'alert-list';
      for (const source of payload.sources || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'source-item';
        btn.title = source.name;
        btn.textContent = source.name;
        btn.addEventListener('click', () => {
          void call('respond_display_source', { id: payload.id, index: source.index }).catch(() => undefined);
        });
        list.append(btn);
      }
      card.append(list);
      actions.append(
        makeButton(tr('İptal', 'Cancel'), () => {
          void call('respond_display_source', { id: payload.id, index: -1 }).catch(() => undefined);
        }),
      );
    } else if (payload.kind === 'google-auth-recovery') {
      title.textContent = tr('Google oturum açma reddedildi', 'Google sign-in rejected');
      originEl.textContent = payload.host || 'accounts.google.com';
      const body = document.createElement('p');
      body.className = 'alert-body';
      body.textContent = tr(
        'Google kimlik doğrulama çerezlerini sıfırlayıp yeniden deneyebilir veya oturumu sistem tarayıcınızda açabilirsiniz.',
        'Reset Google auth cookies and retry, or continue in your system browser.',
      );
      card.append(body);
      actions.append(
        makeButton(tr('Sistem tarayıcısında aç', 'Open in system browser'), () => {
          void call('recover_google_auth', { tabId: payload.tabId, action: 'open-external' }).catch(() => undefined);
        }),
        makeButton(tr('Çerezleri sıfırla ve dene', 'Reset cookies & retry'), () => {
          void call('recover_google_auth', { tabId: payload.tabId, action: 'reset-retry' }).catch(() => undefined);
        }, 'alert-btn is-primary'),
      );
    } else if (payload.kind === 'external-scheme') {
      title.textContent = tr('Harici uygulama açılsın mı?', 'Open external app?');
      originEl.textContent = payload.label || '';
      const body = document.createElement('p');
      body.className = 'alert-body';
      body.textContent = tr(
        `${payload.label} bağlantısı harici bir uygulamada açılsın mı?`,
        `Open this ${payload.label} link in an external application?`,
      );
      const urlRow = document.createElement('div');
      urlRow.className = 'popup-target-row';
      const urlSpan = document.createElement('span');
      urlSpan.className = 'popup-target-url';
      urlSpan.title = payload.url || '';
      urlSpan.textContent = payload.url || '';
      urlRow.append(urlSpan);
      card.append(body, urlRow);
      actions.append(
        makeButton(tr('İptal', 'Cancel'), () => {
          void call('respond_external_scheme_prompt', { id: payload.id, allow: false }).catch(() => undefined);
        }),
        makeButton(tr('Aç', 'Open'), () => {
          void call('respond_external_scheme_prompt', { id: payload.id, allow: true }).catch(() => undefined);
        }, 'alert-btn is-primary'),
      );
    }

    if (actions.childNodes.length) card.append(actions);
    root.replaceChildren(card);
    measureAndReport();
  };

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismissCurrent();
    } else if (event.key === 'Tab') {
      const buttons = [...root.querySelectorAll('button:not(:disabled)')];
      if (!buttons.length) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  window.bagini.listen('site-alert-update', render);
  window.bagini.listen('settings-changed', (event) => {
    const settings = event?.payload ?? event;
    if (settings?.theme) applyTheme(settings.theme);
    if (settings?.accentColor) document.documentElement.style.setProperty('--accent', settings.accentColor);
    if (currentPayload && settings?.language && settings.language !== currentPayload.language) {
      render({ ...currentPayload, language: settings.language, theme: settings.theme ?? currentPayload.theme, accentColor: settings.accentColor ?? currentPayload.accentColor });
    }
  });

  new ResizeObserver(() => measureAndReport()).observe(root);
  void call('get_active_site_alert').then((payload) => {
    if (payload && !currentPayload) render(payload);
  }).catch(() => undefined);
})();
