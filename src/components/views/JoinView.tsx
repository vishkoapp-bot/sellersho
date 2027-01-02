import './partner-campaign.css';
import { Suspense, useEffect, useSyncExternalStore } from 'react';
import { AuthProvider } from '../../context/AuthContext';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { headForView, setDocumentHead } from '../../seo/seo';
import { JoinContent } from './PartnerCampaignFrame';

const subscribe = () => () => {};

// The generated campaign document already contains the entire public view.
// Hydrate it without loading checkout, catalogue or panel providers.
export function JoinEntry() {
  return <AuthProvider>
    <div className="central-site"><Suspense fallback={null}><JoinView /></Suspense></div>
  </AuthProvider>;
}

export function JoinView() {
  const roles = useVerifiedCapabilities();
  // The pre-rendered HTML is always public. Personalize links once React
  // owns the existing elements, without flashing the store loading screen.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  useEffect(() => { setDocumentHead(headForView('join')); }, []);
  return <JoinContent roles={interactive ? roles : undefined}
    search={interactive ? location.search : ''} />;
}
