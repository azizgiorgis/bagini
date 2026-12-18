(() => {
  const query = new URLSearchParams(window.location.search);
  const language = query.get('language') === 'en' ? 'en' : 'tr';
  const kind = query.get('kind') || 'other';
  const copy = language === 'tr' ? {
    eyebrow: 'Bağlantı hatası',
    titles: { offline: 'İnternet bağlantısı yok', dns: 'Site bulunamadı', tls: 'Bağlantınız güvenli değil', other: 'Sayfa yüklenemedi' },
    descriptions: {
      offline: 'İnternet bağlantınızı kontrol edip yeniden deneyin.',
      dns: 'Bu siteye ulaşılamadı. Alan adı bulunamadı.',
      tls: 'Güvenli bağlantı kurulamadı. Sertifika veya TLS ayarlarını kontrol edin.',
      other: 'Sayfa yüklenirken bir bağlantı hatası oluştu. Yeniden deneyebilirsiniz.',
    },
    host: 'Adres', back: 'Geri dön', retry: 'Yeniden dene', http: 'Güvenli olmayan HTTP ile devam et',
  } : {
    eyebrow: 'Connection error',
    titles: { offline: 'No internet connection', dns: 'Site not found', tls: 'Your connection isn’t secure', other: 'Page couldn’t load' },
    descriptions: {
      offline: 'Check your internet connection and try again.',
      dns: 'This site could not be reached because its domain name was not found.',
      tls: 'A secure connection could not be established. Check the certificate or TLS settings.',
      other: 'A connection error occurred while loading this page. You can try again.',
    },
    host: 'Address', back: 'Go back', retry: 'Try again', http: 'Continue over HTTP (not secure)',
  };
  const setText = (id, value) => { document.getElementById(id).textContent = value; };
  setText('eyebrow', copy.eyebrow);
  setText('title', copy.titles[kind] || copy.titles.other);
  setText('description', copy.descriptions[kind] || copy.descriptions.other);
  setText('host', `${copy.host}: ${query.get('host') || ''}`);
  setText('code', query.get('code') || 'ERR_NETWORK_ERROR');
  setText('back', copy.back);
  setText('retry', copy.retry);
  setText('http', copy.http);
  const tabId = query.get('tabId') || '';
  const invoke = (command) => window.bagini?.invoke(command, { id: tabId }).catch(() => {});
  document.getElementById('back').addEventListener('click', () => invoke('dismiss_security_warning'));
  document.getElementById('retry').addEventListener('click', () => invoke('retry_failed_navigation'));
  const httpButton = document.getElementById('http');
  httpButton.hidden = query.get('httpFallbackAllowed') !== 'true';
  httpButton.addEventListener('click', () => invoke('continue_insecure_http'));
})();
