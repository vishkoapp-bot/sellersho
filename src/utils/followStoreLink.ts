import type { MouseEvent } from 'react';

export function followStoreLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate();
}

export function followStoreSection(event: MouseEvent<HTMLAnchorElement>) {
  const { hash, ownerDocument } = event.currentTarget;
  const destination = ownerDocument.getElementById(hash.slice(1));
  if (!destination || destination.closest('[hidden]')) return;
  followStoreLink(event, () => {
    if (ownerDocument === document) window.history.replaceState(window.history.state, '', hash);
    destination.scrollIntoView({ block: 'start' });
  });
}
