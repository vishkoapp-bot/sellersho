import { parsePathname } from './routing';

type Panel = 'admin' | 'seller' | 'supplier' | 'warehouse';
const panelViews = { admin: 'admin_panel', seller: 'seller_dashboard', supplier: 'supplier_dashboard', warehouse: 'warehouse_panel' } as const;

export function pushPanelLocation(panel: Panel, href: string, state: Record<string, unknown> | null) {
  const { pathname, search } = window.location;
  const previousPanel = parsePathname(pathname, search).view === panelViews[panel] ? panel : undefined;
  const previousPanelHref = previousPanel ? pathname + search : undefined;
  window.history.pushState({ ...state, previousPanel, previousPanelHref }, '', href);
}

export function hasPreviousPanelLocation(panel: Panel) {
  return typeof window !== 'undefined' && window.history.state?.previousPanel === panel;
}

export function returnToPanelHome(href: string) {
  const state = { ...window.history.state, previousPanel: undefined, previousPanelHref: undefined, warehouseWorkflow: undefined };
  window.history.replaceState(state, '', href);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}
