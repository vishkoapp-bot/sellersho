import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';

export const InAdminWorkspace = createContext(false);
const desktop = '(min-width: 1024px)';
function watch(resize: () => void) {
  const screen = window.matchMedia(desktop);
  screen.addEventListener('change', resize);
  return () => screen.removeEventListener('change', resize);
}

// Use the same filtered rows as the original list. The side card can open
// the existing detail dialog, but never performs a write on its own.
interface OfficeListProps<T> {
  rows: readonly T[];
  children: ReactNode;
  render: (item: T) => ReactNode;
  summary?: ReactNode;
  pinnedId?: string | null;
  action?: string;
  open?: (item: T) => void;
}

export function OfficeList<T extends { id: string }>(props: OfficeListProps<T>) {
  return useContext(InAdminWorkspace) ? <OfficePreview {...props} /> : <>{props.children}</>;
}

function OfficePreview<T extends { id: string }>({ rows, children, render, action, open, summary, pinnedId }: OfficeListProps<T>) {
  const large = useSyncExternalStore(watch, () => window.matchMedia(desktop).matches, () => false);
  const [chosen, choose] = useState('');
  const match = rows.findIndex(item => item.id === (pinnedId ?? chosen));
  const index = pinnedId ? match : Math.max(match, 0);
  const selected = rows[index];
  return <div className="office-list">
    <div className="office-results" onFocus={event => {
      const id = event.target.closest<HTMLElement>('[data-office-row]')?.dataset.officeRow;
      if (id) choose(id);
    }}>{!large && summary}{children}</div>
    {large && selected && <aside className="office-card office-record" aria-label="پیش‌نمایش فهرست">
      {summary}
      <div className="office-between">
        <b>در یک نگاه</b>
        {!pinnedId && rows.length > 1 && <div className="office-pager">
          <button type="button" disabled={!index} aria-label="مورد قبلی" onClick={() => choose(rows[index-1].id)}><ChevronRight size={18} aria-hidden /></button>
          <span>{(index+1).toLocaleString('fa-IR')} از {rows.length.toLocaleString('fa-IR')}</span>
          <button type="button" disabled={index === rows.length-1} aria-label="مورد بعدی" onClick={() => choose(rows[index+1].id)}><ChevronLeft size={18} aria-hidden /></button>
        </div>}
      </div>
      <div aria-live="polite">{render(selected)}</div>
      {open && action && <button type="button" className="office-cta" onClick={() => open(selected)}>{action}<ArrowLeft size={18} aria-hidden /></button>}
    </aside>}
  </div>;
}

export function OfficeFacts({ title, rows, image }: {
  title: ReactNode; rows: [string, ReactNode][]; image?: string;
}) {
  return <>
    <h3>{image && <img alt="" src={image} loading="lazy" />}{title}</h3>
    <dl>{rows.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? '—'}</dd>
    </div>)}</dl>
  </>;
}
