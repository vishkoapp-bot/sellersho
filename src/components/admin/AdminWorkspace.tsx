import { ChevronDown, Ellipsis, House, Wallet } from 'lucide-react';
import { createContext, useEffect, useRef, type MouseEvent } from 'react';
import { adminSectionHref, type AdminSection } from './AdminNavigation';
import type { PanelNavigationGroup } from '../common/PanelNavigation';

export const SupervisorSection = createContext<AdminSection | undefined>(undefined);

type Group = PanelNavigationGroup<AdminSection>;
type Navigation = { current: AdminSection; navigate: (id: AdminSection) => void };
const shortcuts = ['overview', 'approvals', 'orders', 'finance-overview'] as const;
const labels = ['خانه', 'تأییدها', 'سفارش‌ها', 'مالی'];

function follow(event: MouseEvent<HTMLAnchorElement>, id: AdminSection, navigate: Navigation['navigate']) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
  event.preventDefault();
  navigate(id);
}

export function AdminDock({ groups, current, navigate, open }: Navigation & { groups: Group[]; open: () => void }) {
  const available = groups.flatMap(group => group.items);
  const quick = shortcuts.flatMap((id, index) => {
    const item = available.find(item => item.id === id);
    return item ? [{ ...item, label: labels[index], icon: index === 0 ? House : index === 3 ? Wallet : item.icon }] : [];
  });
  const links = [...quick, ...available.filter(item => !quick.some(link => link.id === item.id))].slice(0, 4);
  return (
    <nav className="admin-dock" style={{ gridTemplateColumns: `repeat(${links.length + 1}, minmax(0,1fr))` }} aria-label="دسترسی سریع مدیریت">
      {links.map(item => {
        const { id } = item;
        return <a key={id} href={adminSectionHref(id)} onClick={event => follow(event, id, navigate)}
          aria-current={current === id ? 'page' : undefined}>
          <item.icon size={20} strokeWidth={1.5} aria-hidden />{item.label}
        </a>;
      })}
      <button type="button" aria-label="همه بخش‌ها" aria-haspopup="dialog" onClick={open}
        data-current={!links.some(item => item.id === current) || undefined}>
        <Ellipsis size={20} strokeWidth={1.5} aria-hidden />بیشتر
      </button>
    </nav>
  );
}

export function AdminSectionLinks({ group, current, navigate }: Navigation & { group: Group }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = disclosure.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  const links = group.items.map(({ id, label }) => (
    <a key={id} aria-current={id === current ? 'page' : undefined} href={adminSectionHref(id)}
      onClick={event => {
        if (disclosure.current) disclosure.current.open = false;
        follow(event, id, navigate);
      }}>{label}</a>
  ));
  return <nav className="admin-related" aria-label={group.label}>
    <details key={current} ref={disclosure} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary aria-label={`بخش‌های مرتبط با ${group.label}`}><group.icon size={16} strokeWidth={1.5} aria-hidden />{group.label}<ChevronDown size={16} strokeWidth={1.5} aria-hidden /></summary>
      <div>{links}</div>
    </details>
  </nav>;
}
