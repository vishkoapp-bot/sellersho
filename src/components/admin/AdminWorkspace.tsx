import { ChevronDown, Menu } from 'lucide-react';
import { createContext, type MouseEvent } from 'react';
import { adminSectionHref, type AdminSection } from './AdminNavigation';
import type { PanelNavigationGroup } from '../common/PanelNavigation';

export const SupervisorSection = createContext<AdminSection | undefined>(undefined);

type Group = PanelNavigationGroup<AdminSection>;
type Navigation = { current: AdminSection; navigate: (id: AdminSection) => void };
const shortcuts = ['overview', 'approvals', 'orders', 'catalog'] as const;
const labels = ['پیشخوان', 'تأییدها', 'سفارش‌ها', 'کالاها'];

function follow(event: MouseEvent<HTMLAnchorElement>, id: AdminSection, navigate: Navigation['navigate']) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
  event.preventDefault();
  navigate(id);
}

export function AdminDock({ groups, current, navigate, open }: Navigation & { groups: Group[]; open: () => void }) {
  const available = groups.flatMap(group => group.items);
  return (
    <nav className="admin-dock" aria-label="دسترسی سریع مدیریت">
      {shortcuts.map((id, index) => {
        const item = available.find(item => item.id === id);
        return item && <a key={id} href={adminSectionHref(id)} onClick={event => follow(event, id, navigate)}
          aria-current={current === id ? 'page' : undefined}>
          <item.icon size={20} strokeWidth={1.5} aria-hidden />{labels[index]}
        </a>;
      })}
      <button type="button" aria-label="باز کردن منوی پنل" aria-haspopup="dialog" onClick={open}
        data-current={!shortcuts.some(id => id === current) || undefined}>
        <Menu size={20} strokeWidth={1.5} aria-hidden />بیشتر
      </button>
    </nav>
  );
}

export function AdminSectionLinks({ group, current, navigate }: Navigation & { group: Group }) {
  const links = group.items.map(({ id, label }) => (
    <a key={id} aria-current={id === current ? 'page' : undefined} href={adminSectionHref(id)}
      onClick={event => follow(event, id, navigate)}>{label}</a>
  ));
  return <nav className="admin-related" aria-label={group.label}>
    <details key={current}>
      <summary><group.icon size={16} strokeWidth={1.5} aria-hidden />{group.label}<ChevronDown size={16} strokeWidth={1.5} aria-hidden /></summary>
      <div>{links}</div>
    </details>
    <div>{links}</div>
  </nav>;
}
