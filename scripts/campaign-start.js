// Vite supplies the eager module URL and the statically known route imports
// at build time. Never look up a module from the URL or from user content.
const listeners = new AbortController();
const once = { once: true, signal: listeners.signal };

function start() {
  if (listeners.signal.aborted) return;
  listeners.abort();
  clearTimeout(deadline);
  const loading = import('__SELLERSHO_ENTRY__');
  for (const url of __SELLERSHO_IMPORTS__) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.crossOrigin = 'anonymous';
    link.fetchPriority = 'low';
    link.href = url;
    document.head.appendChild(link);
  }
  loading.catch(() => {
    // Keep the real HTML, ordinary links and contact details usable when a
    // connection drops between the document and the interactive bundle.
    const notice = document.createElement('div');
    notice.className = 'partner-wrap campaign-message';
    notice.setAttribute('role', 'alert');
    notice.append('اتصال قطع شد. برای استفاده از فرم‌ها دوباره تلاش کن. ');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'partner-link';
    retry.textContent = 'تلاش دوباره';
    retry.addEventListener('click', () => location.reload());
    notice.append(retry);
    document.querySelector('.partner-cover')?.prepend(notice);
  });
}

// Let the prerendered poster and the Persian text paint before a cold load of
// React and the app. Don't wait for slow images on a deep link or interaction.
const deadline = setTimeout(start, 650);
if (location.hash || document.hidden) {
  start();
} else {
  for (const event of ['pointerdown', 'keydown', 'focusin', 'scroll', 'hashchange']) {
    window.addEventListener(event, start, { ...once, passive: true });
  }
  // A load event can precede Persian text layout and image compositing.
  // Avoid competing with the first real paint on a cold mobile visit.
  if (window.PerformanceObserver?.supportedEntryTypes?.includes('paint')) {
    const paint = new PerformanceObserver(entries => {
      if (entries.getEntriesByName('first-contentful-paint').length) start();
    });
    listeners.signal.addEventListener('abort', () => paint.disconnect(), { once: true });
    paint.observe({ type: 'paint', buffered: true });
  } else {
    const afterPaint = () => requestAnimationFrame(() => requestAnimationFrame(start));
    if (document.readyState === 'complete') afterPaint();
    else window.addEventListener('load', afterPaint, once);
  }
}
