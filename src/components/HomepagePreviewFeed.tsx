import { useEffect, useState } from 'react';
import { HomeFeedSections } from './HomeFeedSections';
import type { HomepageSection } from '../services/homepageApi';

export function HomepagePreviewFeed() {
  const [sections, setSections] = useState<HomepageSection[]>([]);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      if (event.data?.type === 'sellersho:homepage-draft' && Array.isArray(event.data.sections)) setSections(event.data.sections);
      if (event.data?.type === 'sellersho:homepage-jump' && typeof event.data.id === 'string') {
        document.getElementById(`home-slot-${event.data.id}`)?.scrollIntoView({ block: 'start' });
      }
    }
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'sellersho:homepage-preview-ready' }, location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);
  return <HomeFeedSections draftSections={sections} />;
}
