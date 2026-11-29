import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Search, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { followStoreLink } from '../../utils/followStoreLink';

const searchHash = '#fashion-search';

export function StorefrontSearch({ homePath, onNavigate, onOpen }: {
  homePath?: string;
  onNavigate?: () => void;
  onOpen?: () => void;
}) {
  const { searchQuery, setSearchQuery, catalogBrandRequest, selectedCategory } = useStore();
  const [draft, setDraft] = useState(searchQuery);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLAnchorElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setDraft(searchQuery), [catalogBrandRequest, searchQuery, selectedCategory]);
  useEffect(() => {
    const view = trigger.current?.ownerDocument.defaultView;
    if (!homePath || onNavigate || !view) return;
    const syncHash = () => setOpen(view.location.hash === searchHash);
    syncHash();
    view.addEventListener('hashchange', syncHash);
    return () => view.removeEventListener('hashchange', syncHash);
  }, [homePath, onNavigate]);
  useLayoutEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

  const replaceHash = (hash: string) => {
    const view = trigger.current?.ownerDocument.defaultView;
    if (!homePath || !view) return;
    view.history.replaceState(view.history.state, '', view.location.pathname + view.location.search + hash);
  };

  const close = () => {
    setOpen(false);
    replaceHash('');
    trigger.current?.focus({ preventScroll: true });
  };

  const activate = (event: MouseEvent<HTMLAnchorElement>) => followStoreLink(event, () => {
    if (open) {
      close();
      return;
    }
    onOpen?.();
    onNavigate?.();
    replaceHash(searchHash);
    if (onNavigate) return;
    setDraft(searchQuery);
    setOpen(true);
  });

  const submit = () => {
    setSearchQuery(draft.trim());
    setOpen(false);
    replaceHash('#products');
    const results = input.current?.ownerDocument.getElementById('products');
    results?.focus({ preventScroll: true });
    results?.scrollIntoView({ block: 'start' });
  };

  return <>
    <a ref={trigger} href={`${homePath ?? ''}${searchHash}`} onClick={activate} className="fashion-icon-button"
      aria-label="جست‌وجو در ویترین" aria-expanded={open} aria-controls="fashion-search-form">
      <Search size={21} strokeWidth={1.5} aria-hidden="true" />
    </a>
    <form id="fashion-search-form" role="search" className="fashion-search-field" hidden={!open}
      onSubmit={event => { event.preventDefault(); submit(); }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}>
      <button type="submit" aria-label="نمایش نتایج جست‌وجو"><Search size={18} aria-hidden="true" /></button>
      <input ref={input} id="fashion-search" type="search" name="q" maxLength={256} autoComplete="off" enterKeyHint="search"
        aria-label="جست‌وجو در ویترین" placeholder="نام کالا یا برند…" value={draft}
        onChange={event => {
          const value = event.target.value;
          setDraft(value);
          if (!value) setSearchQuery('');
        }} />
      {draft && <button type="button" aria-label="پاک کردن جست‌وجو" onClick={() => {
        setDraft('');
        setSearchQuery('');
        input.current?.focus({ preventScroll: true });
      }}><X size={17} aria-hidden="true" /></button>}
    </form>
  </>;
}
