import { useEffect, useState } from 'react';
import { HomeFeedSections } from './HomeFeedSections';
import type { HomepageSection } from '../services/homepageApi';

function showSection(id: string) {
  const section = document.getElementById(`home-slot-${id}`);
  if (!section?.getClientRects().length || !section.firstElementChild) return false;
  const header = document.querySelector('.central-header');
  window.scrollBy({ top: section.getBoundingClientRect().top - (header?.getBoundingClientRect().height ?? 0) - 12, behavior: 'instant' });
  return true;
}

export function HomepagePreviewFeed() {
  const [sections, setSections] = useState<HomepageSection[]>([]);
  const [focusSection, setFocusSection] = useState<string | null>(null);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      if (event.data?.type === 'sellersho:homepage-draft' && Array.isArray(event.data.sections)) {
        setSections(event.data.sections);
        setFocusSection(typeof event.data.focusSection === 'string' ? event.data.focusSection : null);
      }
      if (event.data?.type === 'sellersho:homepage-jump' && typeof event.data.id === 'string') {
        showSection(event.data.id);
      }
    }
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'sellersho:homepage-preview-ready' }, location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    if (!focusSection || showSection(focusSection)) return;
    const observer = new MutationObserver(() => {
      if (showSection(focusSection)) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [focusSection]);
  return <HomeFeedSections draftSections={sections} />;
}
