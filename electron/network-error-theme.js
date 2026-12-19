(() => {
  const theme = new URLSearchParams(location.search).get('theme') || 'system';
  const resolved = theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.colorMode = resolved;
  document.documentElement.style.colorScheme = resolved;
  if (theme === 'system') matchMedia('(prefers-color-scheme: light)').addEventListener('change', (event) => {
    const next = event.matches ? 'light' : 'dark';
    document.documentElement.dataset.colorMode = next;
    document.documentElement.style.colorScheme = next;
  });
})();
