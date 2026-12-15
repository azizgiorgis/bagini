const params = new URLSearchParams(location.search);
const tabId = params.get('tabId') || '';
const language = params.get('language') === 'en' ? 'en' : 'tr';
const input = document.getElementById('query');
const count = document.getElementById('count');
const matchCase = document.getElementById('matchCase');
const labels = language === 'tr'
  ? { title: 'Bul', placeholder: 'Bul…', previous: 'Önceki sonuç', next: 'Sonraki sonuç', close: 'Bul çubuğunu kapat', noResults: 'Sonuç yok', case: 'Büyük/küçük harf' }
  : { title: 'Find', placeholder: 'Find…', previous: 'Previous result', next: 'Next result', close: 'Close find bar', noResults: 'No results', case: 'Match case' };
document.documentElement.lang = language;
document.documentElement.dataset.theme = ['dark', 'light', 'system'].includes(params.get('theme')) ? params.get('theme') : 'system';
const resolveTheme = () => {
  const theme = document.documentElement.dataset.theme;
  const light = theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.colorMode = light ? 'light' : 'dark';
};
resolveTheme();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', resolveTheme);
window.bagini.listen('settings-changed', (event) => {
  document.documentElement.dataset.theme = ['dark', 'light', 'system'].includes(event.payload.theme) ? event.payload.theme : 'system';
  resolveTheme();
});
document.title = labels.title;
input.placeholder = labels.placeholder;
input.setAttribute('aria-label', labels.title);
document.getElementById('previous').setAttribute('aria-label', labels.previous);
document.getElementById('previous').title = labels.previous;
document.getElementById('next').setAttribute('aria-label', labels.next);
document.getElementById('next').title = labels.next;
document.getElementById('close').setAttribute('aria-label', labels.close);
document.getElementById('matchCase').parentElement.title = labels.case;
let latestRequest = 0;
let timer = 0;
const call = (command, args) => window.bagini.invoke(command, args);
const search = async (findNext = false, forward = true) => {
  window.clearTimeout(timer);
  const text = input.value;
  if (!text.trim()) {
    count.textContent = '';
    latestRequest = 0;
    await call('find_in_page', { tabId, text: '' }).catch(() => undefined);
    return;
  }
  try {
    const requestId = await call('find_in_page', { tabId, text, matchCase: matchCase.checked, forward, findNext });
    if (typeof requestId === 'number') latestRequest = requestId;
  } catch { count.textContent = ''; }
};
const step = (forward) => {
  if (input.value.trim()) { input.focus(); void search(true, forward); }
};
input.addEventListener('input', () => { count.textContent = '…'; void search(); });
matchCase.addEventListener('change', () => { if (input.value.trim()) void search(); });
document.getElementById('previous').addEventListener('click', () => step(false));
document.getElementById('next').addEventListener('click', () => step(true));
document.getElementById('close').addEventListener('click', () => { void call('close_find_bar'); });
input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); void call('close_find_bar'); }
  else if (event.key === 'Enter') { event.preventDefault(); step(!event.shiftKey); }
  else if (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g')) { event.preventDefault(); step(!event.shiftKey); }
});
window.bagini.listen('find-init', (event) => {
  const selection = String(event.selection || '');
  if (selection) { input.value = selection; void search(); }
  input.focus();
  input.select();
});
window.bagini.listen('find-result', (event) => {
  if (event.requestId !== latestRequest || !input.value.trim()) return;
  const matches = Number(event.matches) || 0;
  const ordinal = Number(event.activeMatchOrdinal) || 0;
  count.textContent = matches ? `${ordinal}/${matches}` : event.finalUpdate ? labels.noResults : '…';
});
window.bagini.listen('find-step', (event) => step(event.forward !== false));
