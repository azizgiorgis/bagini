const $ = (id) => document.getElementById(id);
const close = () => window.close();
$('close').addEventListener('click', close);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); close(); } });
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('result').textContent || '');
    $('copy').textContent = document.documentElement.lang === 'tr' ? 'Kopyalandı' : 'Copied';
  } catch { $('copy').textContent = document.documentElement.lang === 'tr' ? 'Kopyalanamadı' : 'Copy failed'; }
});
window.setTranslationState = (state) => {
  const tr = state.target === 'tr';
  document.documentElement.lang = tr ? 'tr' : 'en';
  $('eyebrow').textContent = tr ? 'SEÇİLİ METİN' : 'SELECTED TEXT';
  const languageName = (code) => code === 'tr' ? (tr ? 'Türkçe' : 'Turkish') : code === 'en' ? (tr ? 'İngilizce' : 'English') : code;
  $('pair').textContent = `${languageName(state.source)} → ${languageName(state.target)}`;
  $('message').textContent = state.message || '';
  $('message').hidden = !state.message;
  $('result').textContent = state.text || '';
  $('copy').textContent = tr ? 'Kopyala' : 'Copy';
  $('copy').hidden = state.status !== 'done';
  $('progress-wrap').hidden = !['loading', 'translating'].includes(state.status);
  $('progress').style.width = `${Math.max(0, Math.min(100, Number(state.progress) || 0))}%`;
  $('note').textContent = state.truncated ? (tr ? 'Seçim 2.000 karakterle sınırlandı.' : 'Selection limited to 2,000 characters.') : '';
};
