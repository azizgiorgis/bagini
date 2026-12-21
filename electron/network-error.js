(() => {
  const query = new URLSearchParams(window.location.search);
  const language = query.get('language') === 'en' ? 'en' : 'tr';
  const kind = query.get('kind') || 'other';
  const tone = query.get('tone') || (kind === 'tls' ? 'danger' : kind === 'offline' || kind === 'dns' ? 'neutral' : 'warning');
  const primaryAction = query.get('primaryAction') || (kind === 'tls' ? 'back' : 'retry');
  const host = query.get('host') || '';
  const code = query.get('code') || 'ERR_NETWORK_ERROR';
  const validatedUrl = query.get('url') || (host ? `https://${host}` : '');

  document.documentElement.lang = language;
  document.documentElement.dataset.tone = ['danger', 'warning', 'neutral'].includes(tone) ? tone : 'neutral';

  const copy = language === 'tr' ? {
    eyebrow: 'Bağlantı hatası',
    titles: { offline: 'İnternet bağlantısı yok', dns: 'Site bulunamadı', tls: 'Bağlantınız güvenli değil', other: 'Sayfa yüklenemedi' },
    descriptions: {
      offline: 'İnternet bağlantınızı kontrol edip yeniden deneyin.',
      dns: 'Bu siteye ulaşılamadı. Alan adı bulunamadı.',
      tls: 'Güvenli bağlantı kurulamadı. Sertifika veya TLS ayarlarını kontrol edin.',
      other: 'Sayfa yüklenirken bir bağlantı hatası oluştu. Yeniden deneyebilirsiniz.',
    },
    guidance: 'Bağlantı ayarlarınızı kontrol edip tekrar deneyin.',
    technical: `İstek ${code} hatasıyla tamamlanamadı.`,
    codeLabel: 'Hata kodu',
    urlLabel: 'Hedef adres',
    checksLabel: 'Önerilen kontroller',
    back: 'Geri dön',
    retry: 'Yeniden dene',
    advancedOpen: 'Gelişmiş',
    advancedClose: 'Ayrıntıları gizle',
    http: 'Güvenli olmayan HTTP ile devam et',
    httpWarning: 'Uyarı: HTTP bağlantısı şifrelenmez. Girdiğiniz bilgiler aynı ağdaki kişilerce görülebilir.',
  } : {
    eyebrow: 'Connection error',
    titles: { offline: 'No internet connection', dns: 'Site not found', tls: 'Your connection isn’t secure', other: 'Page couldn’t load' },
    descriptions: {
      offline: 'Check your internet connection and try again.',
      dns: 'This site could not be reached because its domain name was not found.',
      tls: 'A secure connection could not be established. Check the certificate or TLS settings.',
      other: 'A connection error occurred while loading this page. You can try again.',
    },
    guidance: 'Check your connection settings and try again.',
    technical: `The request failed with ${code}.`,
    codeLabel: 'Error code',
    urlLabel: 'Address',
    checksLabel: 'Suggested checks',
    back: 'Go back',
    retry: 'Try again',
    advancedOpen: 'Advanced',
    advancedClose: 'Hide details',
    http: 'Continue over HTTP (not secure)',
    httpWarning: 'Warning: HTTP is unencrypted. Information you enter may be visible to others on the same network.',
  };

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  const pageTitle = query.get('title') || copy.titles[kind] || copy.titles.other;
  if (host) document.title = host;
  setText('eyebrow', query.get('eyebrow') || copy.eyebrow);
  setText('title', pageTitle);
  setText('description', query.get('description') || copy.descriptions[kind] || copy.descriptions.other);
  setText('guidance', query.get('guidance') || copy.guidance);
  setText('technical', query.get('technical') || copy.technical);
  setText('code-label', copy.codeLabel);
  setText('code', code);
  setText('url-label', copy.urlLabel);
  setText('validated-url', validatedUrl || host);
  setText('checks-label', copy.checksLabel);

  const checksList = document.getElementById('checks');
  let parsedChecks = [];
  try {
    const raw = JSON.parse(query.get('checks') || '[]');
    if (Array.isArray(raw)) parsedChecks = raw.filter((item) => typeof item === 'string' && item.trim());
  } catch {
    parsedChecks = [];
  }
  if (checksList) {
    if (!parsedChecks.length) {
      document.getElementById('checks-label').hidden = true;
      checksList.hidden = true;
    } else {
      for (const item of parsedChecks) {
        const li = document.createElement('li');
        li.textContent = item;
        checksList.appendChild(li);
      }
    }
  }

  const backButton = document.getElementById('back');
  const retryButton = document.getElementById('retry');
  backButton.textContent = copy.back;
  retryButton.textContent = copy.retry;
  if (primaryAction === 'back') backButton.classList.add('primary');
  else retryButton.classList.add('primary');

  const advancedToggle = document.getElementById('advanced-toggle');
  const advancedPanel = document.getElementById('advanced-panel');
  advancedToggle.textContent = copy.advancedOpen;
  advancedToggle.addEventListener('click', () => {
    const open = !advancedPanel.hidden;
    advancedPanel.hidden = open;
    advancedToggle.setAttribute('aria-expanded', String(!open));
    advancedToggle.textContent = open ? copy.advancedOpen : copy.advancedClose;
  });

  const tabId = query.get('tabId') || '';
  const invoke = (command) => window.baginErrorPage?.invoke(command, { id: tabId }).catch(() => {});
  backButton.addEventListener('click', () => invoke('dismiss_security_warning'));
  retryButton.addEventListener('click', () => invoke('retry_failed_navigation'));

  const httpBox = document.getElementById('http-fallback-box');
  const httpButton = document.getElementById('http');
  setText('http-warning', copy.httpWarning);
  httpButton.textContent = copy.http;
  const httpAllowed = query.get('httpFallbackAllowed') === 'true';
  httpBox.hidden = !httpAllowed;
  httpButton.addEventListener('click', () => invoke('continue_insecure_http'));
})();
