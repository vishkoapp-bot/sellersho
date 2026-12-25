import { useStoreManager } from '../../context/StoreContext';
import { followStoreLink } from '../../utils/followStoreLink';
import { useVerifiedCapabilities, workspaceLinks } from './WorkspaceMenu';

// Guards and blocking agreements cover the header. Keep other grants reachable
// inside the active dialog without accepting the agreement or signing out.
export function WorkspaceAlternatives({ current }: { current?: 'seller' | 'supplier' }) {
  const { setActiveView } = useStoreManager();
  const links = workspaceLinks(useVerifiedCapabilities() ?? []).filter(link => link.id !== current);
  if (!links.length) return null;
  return <nav aria-label="سایر پنل‌های من" className="mt-3 flex w-full flex-wrap gap-1 border-t border-brand-border pt-2">
    {links.map(({ id, view, href, icon: Icon, title }) =>
      <a key={id} href={href} className="workspace-option" onClick={event => followStoreLink(event, () => setActiveView(view))}>
        <Icon size={17} aria-hidden="true" />{title}
      </a>)}
  </nav>;
}
