(() => {
  const dialog = document.getElementById('screenshot-lightbox');
  if (!(dialog instanceof HTMLDialogElement)) return;

  const triggers = Array.from(document.querySelectorAll('.showcase-trigger'));
  if (!triggers.length) return;

  const imageEl = document.getElementById('lightbox-image');
  const titleEl = document.getElementById('lightbox-title');
  const captionEl = document.getElementById('lightbox-caption');
  const counterEl = document.getElementById('lightbox-counter');
  const closeBtn = document.getElementById('lightbox-close');
  const prevBtn = document.getElementById('lightbox-prev');
  const nextBtn = document.getElementById('lightbox-next');

  const items = triggers.map((trigger) => {
    const img = trigger.querySelector('img');
    const title = trigger.querySelector('.showcase-copy strong');
    const desc = trigger.querySelector('.showcase-copy span');
    return {
      trigger,
      src: img ? img.getAttribute('src') || '' : '',
      alt: img ? img.getAttribute('alt') || '' : '',
      title: title ? title.textContent.trim() : '',
      caption: desc ? desc.textContent.trim() : '',
    };
  });

  let activeIndex = 0;
  let lastTrigger = null;

  const show = (index) => {
    activeIndex = (index + items.length) % items.length;
    const item = items[activeIndex];
    if (imageEl instanceof HTMLImageElement) {
      imageEl.src = item.src;
      imageEl.alt = item.alt;
    }
    if (titleEl) titleEl.textContent = item.title;
    if (captionEl) captionEl.textContent = item.caption;
    if (counterEl) counterEl.textContent = `${activeIndex + 1} / ${items.length}`;
  };

  const openAt = (index, trigger) => {
    lastTrigger = trigger || items[index]?.trigger || null;
    show(index);
    if (!dialog.open) dialog.showModal();
  };

  triggers.forEach((trigger, index) => {
    trigger.addEventListener('click', () => openAt(index, trigger));
  });

  closeBtn?.addEventListener('click', () => dialog.close());
  prevBtn?.addEventListener('click', () => show(activeIndex - 1));
  nextBtn?.addEventListener('click', () => show(activeIndex + 1));

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      show(activeIndex - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      show(activeIndex + 1);
    }
  });

  dialog.addEventListener('close', () => {
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  });
})();
