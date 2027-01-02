import { useRef, useState, type MouseEvent } from 'react';
import { ChevronDown, Search, X, type LucideIcon } from 'lucide-react';

interface PanelNavigationItem<Section extends string> {
  readonly id: Section;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly keywords?: string;
}

export interface PanelNavigationGroup<Section extends string> extends PanelNavigationItem<string> {
  readonly items: readonly PanelNavigationItem<Section>[];
}

const normalize = (value: string) => value.toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[أإآ]/g, 'ا').replace(/[\s\u200c\u064b-\u065f]/g, '');

export function PanelNavigation<Section extends string>({ groups, current, href, onNavigate, label, expandGroups, directory }: {
  groups: readonly PanelNavigationGroup<Section>[];
  expandGroups?: boolean;
  directory?: boolean;
  current?: Section;
  href: (section: Section) => string;
  onNavigate: (section: Section) => void;
  label: string;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const term = normalize(query);
  const words = query.split(/\s+/u).map(normalize).filter(Boolean);
  const matches = term ? groups.map(group => ({
    ...group,
    items: group.items.filter(item => words.every(word =>
      [group.label, group.keywords, item.label, item.keywords].some(value => value && normalize(value).includes(word)))),
  })).filter(group => group.items.length) : groups;
  const items = matches.flatMap(group => group.items);
  const updateQuery = (value: string) => {
    setQuery(value);
    const nav = search.current?.closest('nav');
    if (!nav || !directory) return;
    const body = nav.closest('.panel-navigation-body');
    if (body) body.scrollTop += nav.getBoundingClientRect().top - body.getBoundingClientRect().top;
    else nav.scrollTop = 0;
  };
  const clear = () => { updateQuery(''); search.current?.focus(); };
  function renderItem({ id, label, icon: Icon }: PanelNavigationItem<Section>) {
    const active = id === current;
    return (
      <li key={id}>
        <a href={href(id)} data-section={id} aria-current={active ? 'page' : undefined}
          onClick={(event: MouseEvent<HTMLAnchorElement>) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            setQuery('');
            onNavigate(id);
          }}
          className={`panel-nav-control panel-nav-link flex items-center gap-2 px-3 py-1.5 text-sm leading-6 ${active ? 'bg-brand-soft font-bold text-brand-deep' : 'font-medium text-slate-700 hover:bg-brand-bg'}`}>
          <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="min-w-0 flex-1">{label}</span>
        </a>
      </li>
    );
  }

  return (
    <nav aria-label={label} className={directory ? 'panel-directory' : undefined}>
      {(query || items.length > 6) && <div className="mb-2 flex min-h-11 items-center gap-2 rounded-lg border border-brand-border bg-white ps-3 focus-within:ring-2 focus-within:ring-brand">
        <Search aria-hidden="true" size={16} className="shrink-0 text-slate-500"/>
        <input ref={search} type="search" aria-label="جست‌وجو در منو" placeholder="جست‌وجو در منو" value={query}
          autoComplete="off" enterKeyHint="go" onChange={event => updateQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); clear(); }
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && term && items.length === 1) {
              event.preventDefault();
              setQuery('');
              onNavigate(items[0].id);
            }
          }} className="min-h-11 min-w-0 flex-1 text-base outline-none [&::-webkit-search-cancel-button]:hidden" />
        {query && <button type="button" onClick={clear} aria-label="پاک کردن جست‌وجوی منو" className="grid size-11 shrink-0 place-items-center text-slate-700"><X size={17}/></button>}
      </div>}
      {term && <p role="status" className={items.length && !directory ? 'sr-only' : 'p-3 text-sm'}>
        {items.length ? items.length.toLocaleString('fa-IR') + ' بخش پیدا شد.' : 'بخشی پیدا نشد. عبارت کوتاه‌تری بنویسید.'}
      </p>}
      <ul className="space-y-0.5">
        {term && !directory ? items.map(renderItem) : matches.map(({ id, label, items, icon: Icon }) => {
          if (term) return (
            <li key={id} className="panel-search-group">
              {!(items.length === 1 && items[0].label === label) && <h4>{label}</h4>}
              <ul>{items.map(renderItem)}</ul>
            </li>
          );
          if (items.length === 1) return renderItem(items[0]);
          const isCurrent = items.some(item => item.id === current);
          return (
            <li key={id}>
              <details key={String(isCurrent)} open={expandGroups || isCurrent} className="group rounded-xl">
                <summary className={`panel-nav-control flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm font-semibold hover:bg-brand-bg [&::-webkit-details-marker]:hidden ${isCurrent ? 'text-brand-deep' : 'text-slate-800'}`}>
                  <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">{label}
                    {directory && <small aria-hidden="true" className="panel-group-preview">
                      {items.slice(0, 2).map(item => item.label).join('، ')}{items.length > 2 && '…'}
                    </small>}
                  </span>
                  {directory && <span aria-hidden="true" className="panel-group-count">{items.length.toLocaleString('fa-IR')}</span>}
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
                </summary>
                <ul className="ms-5 mt-1 space-y-0.5 border-s border-slate-200 ps-2">{items.map(renderItem)}</ul>
              </details>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
