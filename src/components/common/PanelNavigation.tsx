import { useState, type MouseEvent } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

interface PanelNavigationItem<Section extends string> {
  readonly id: Section;
  readonly label: string;
  readonly icon: LucideIcon;
}

export interface PanelNavigationGroup<Section extends string> extends PanelNavigationItem<string> {
  readonly items: readonly PanelNavigationItem<Section>[];
}

export function PanelNavigation<Section extends string>({ groups, current, href, onNavigate, label }: {
  groups: readonly PanelNavigationGroup<Section>[];
  current?: Section;
  href: (section: Section) => string;
  onNavigate: (section: Section) => void;
  label: string;
}) {
  const [query, setQuery] = useState('');
  const normalize = (value: string) => value.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]/g, '');
  const term = normalize(query);
  const items = groups.flatMap(group => group.items.filter(item => normalize(group.label + ' ' + item.label).includes(term)));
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
    <nav aria-label={label}>
      {(query || items.length > 6) && <input type="search" aria-label="جست‌وجو در منو" placeholder="جست‌وجو در منو" value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); }
        }} className="mb-2 min-h-11 w-full rounded-xl border border-brand-border bg-white px-3 text-base focus-visible:outline-2 focus-visible:outline-brand" />}
      {term && !items.length && <p role="status" className="p-3 text-sm">بخشی پیدا نشد. عبارت کوتاه‌تری بنویسید.</p>}
      <ul className="space-y-0.5">
        {term ? items.map(renderItem) : groups.map(({ id, label, items, icon: Icon }) => {
          if (items.length === 1) return renderItem(items[0]);
          const isCurrent = items.some(item => item.id === current);
          return (
            <li key={id}>
              <details key={String(isCurrent)} open={isCurrent} className="group rounded-xl">
                <summary className={`panel-nav-control flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm font-semibold hover:bg-brand-bg [&::-webkit-details-marker]:hidden ${isCurrent ? 'text-brand-deep' : 'text-slate-800'}`}>
                  <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">{label}</span>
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
