export const SETTINGS_CATEGORIES = [
  { id: 'appearance', title: 'Görünüm', keys: ['theme', 'language', 'pageZoom', 'bookmarkBarMode', 'accentColor'] },
  { id: 'startup', title: 'Başlangıç ve yeni sekme', keys: ['restoreLastTabs'] },
  { id: 'search-settings', title: 'Arama', keys: ['searchEngine', 'addSearchEngine'] },
  { id: 'privacy', title: 'Gizlilik ve güvenlik', keys: ['siteSettings', 'webauthnEnabled', 'clearDataOnClose', 'recordingPaused', 'adBlockEnabled', 'block_third_party_cookies', 'clearBrowsingData', 'clearAll'] },
  { id: 'passwords', title: 'Parolalar', keys: ['passwordManager'] },
  { id: 'downloads', title: 'İndirmeler', keys: ['downloads'] },
  { id: 'translation', title: 'Diller ve çeviri', keys: ['pageTranslationEnabled', 'translationTargetLanguage', 'translationNeverSites'] },
  { id: 'default-browser', title: 'Varsayılan tarayıcı', keys: ['defaultBrowser'] },
  { id: 'system-performance', title: 'Sistem ve performans', keys: ['checkUpdatesOnStartup', 'checkUpdatesNow'] },
  { id: 'about', title: 'Bagin Hakkında', keys: ['about', 'support'] },
];

const SETTING_CATEGORY = new Map(SETTINGS_CATEGORIES.flatMap((category) => category.keys.map((key) => [key, category.id])));

export function settingsCategoryForKey(key) {
  return SETTING_CATEGORY.get(key) ?? null;
}

export function normalizeSettingsSearch(value) {
  return String(value ?? '').normalize('NFC').replace(/[İIı]/g, 'i').toLocaleLowerCase('tr');
}

export function filterSettings(items, query) {
  const needle = normalizeSettingsSearch(query).trim();
  if (!needle) return [...items];
  return items.filter((item) => normalizeSettingsSearch(`${item.title ?? ''} ${item.description ?? ''}`).includes(needle));
}

export function safeSettingsCategory(hash, categories = SETTINGS_CATEGORIES) {
  const value = String(hash ?? '').replace(/^#/, '');
  if (!/^[a-z0-9-]+$/.test(value)) return null;
  return categories.some((category) => category.id === value) ? value : null;
}

export function parseSettingsPageUrl(value) {
  const match = /^bagini:\/\/settings(?:#([a-z0-9-]+))?$/i.exec(String(value ?? ''));
  if (!match) return null;
  if (!match[1]) return { url: 'bagini://settings', category: null };
  const category = safeSettingsCategory(match[1]);
  return category ? { url: `bagini://settings#${category}`, category } : null;
}

export function menuPageActions(tab) {
  const url = String(tab?.url ?? '');
  const webPage = /^https?:\/\//i.test(url);
  const internalPage = url.startsWith('bagini://');
  const enabled = Boolean(url) && !internalPage && tab?.errorPage !== true;
  return { pageActionsEnabled: enabled, zoomEnabled: enabled, isInternal: internalPage, isError: tab?.errorPage === true };
}

export function menuActionKeepsOpen(action) {
  return String(action ?? '').startsWith('zoom-');
}
