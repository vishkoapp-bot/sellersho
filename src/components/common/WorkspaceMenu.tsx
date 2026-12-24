import React, { useEffect, useRef } from 'react';
import { Building2, ChevronDown, Plus, ShieldCheck, Store, Warehouse } from 'lucide-react';
import { panelsForCapabilities, useAuth, type AuthenticatedPanel } from '../../context/AuthContext';
import { followStoreLink } from '../../utils/followStoreLink';
import { pathForView } from '../../utils/routing';

type Workspace = Exclude<AuthenticatedPanel, 'customer'>;
const destinations = {
  seller_dashboard: { id: 'seller', title: 'پنل دراپ‌شیپر', icon: Store },
  supplier_dashboard: { id: 'supplier', title: 'پنل تأمین‌کننده', icon: Building2 },
  warehouse_panel: { id: 'warehouse', title: 'پنل انبار', icon: Warehouse },
  admin_panel: { id: 'admin', title: 'پنل مدیریت', icon: ShieldCheck },
} as const;

// A cached base role can differ from the live grants, even for an administrator.
export function useVerifiedCapabilities() {
  const { currentUser, isSessionReady, isAuthenticated } = useAuth();
  return isSessionReady && isAuthenticated && currentUser ? currentUser.capabilities ?? [] : undefined;
}

export function workspaceLinks(capabilities: readonly string[]) {
  return panelsForCapabilities(capabilities).filter(view => view !== 'customer').map(view => ({
    ...destinations[view], view, href: pathForView(view),
    title: view === 'admin_panel' && capabilities.includes('super_admin') ? 'پنل سوپر ادمین' : destinations[view].title,
  }));
}

type MenuProps = {
  capabilities?: readonly string[];
  campaign?: boolean;
  current?: typeof destinations[Workspace]['id'];
  onNavigate?: (view: Workspace) => void;
};

export function WorkspaceMenu({ capabilities, campaign, current, onNavigate }: MenuProps) {
  const guest = campaign && capabilities === undefined;
  const activeCapabilities = guest ? ['seller', 'supplier'] : capabilities ?? [];
  const links = workspaceLinks(activeCapabilities);
  const addRoleLinks = !guest && current && (current === 'seller' || current === 'supplier')
    ? [
        !activeCapabilities.includes('seller') ? { href: '/become-seller#start', label: 'افزودن نقش دراپ‌شیپر' } : null,
        !activeCapabilities.includes('supplier') ? { href: '/become-supplier#supplier-form', label: 'افزودن نقش تأمین‌کننده' } : null,
      ].filter((link): link is { href: string; label: string } => link !== null)
    : [];
  const menu = useRef<HTMLDetailsElement>(null);
  const multiple = links.length > 1;
  const showPicker = multiple || addRoleLinks.length > 0;
  useEffect(() => {
    if (!showPicker) return;
    const closeOutside = (event: Event) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [showPicker]);

  if (!links.length) return campaign ? <a className="workspace-shortcut" href="/account">حساب من</a> : null;
  if (current && !multiple && addRoleLinks.length > 0) {
    const [{ href }] = addRoleLinks;
    return <a href={href} className="workspace-shortcut" aria-label="افزودن نقش">
      <Plus aria-hidden="true" size={17} /> <span>افزودن نقش</span>
    </a>;
  }
  if (current && !showPicker) return null;
  const link = ({ id, view, href, icon: Icon, title }: typeof links[number]) => {
    const label = campaign && id === 'seller' ? 'پنل فروشنده' : title;
    return (
    <a key={id} href={href} className={showPicker ? 'workspace-option' : 'workspace-shortcut'}
      aria-current={current === id ? 'page' : undefined}
      aria-label={label} onClick={event => {
        if (menu.current) menu.current.open = false;
        if (onNavigate) followStoreLink(event, () => {
          if (current !== id) onNavigate(view);
        });
      }}>
      <Icon aria-hidden="true" size={17} />
      <span>{label}</span>
    </a>
    );
  };
  return <details className="workspace-picker" ref={menu} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary className="workspace-shortcut">
      {guest ? 'ورود به پنل' : <span>پنل‌ها<span className="workspace-possessive">ی من</span></span>}
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
    <div>
      {links.map(link)}
      {addRoleLinks.length > 0 && <div className="border-t border-brand-border pt-1">
        {addRoleLinks.map(({ href, label }) => <a key={href} href={href} className="workspace-option">
          <Plus aria-hidden="true" size={17} /> <span>{label}</span>
        </a>)}
      </div>}
    </div>
  </details>;
}
