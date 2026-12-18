import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../../context/AuthContext';
import { headForView, setDocumentHead } from '../../seo/seo';
import { JoinContent } from './PartnerCampaignFrame';

const subscribe = () => () => {};

export function JoinView() {
  const { currentUser, isSessionReady } = useAuth();
  // The pre-rendered HTML is always public. Personalize links once React
  // owns the existing elements, without flashing the store loading screen.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  useEffect(() => { setDocumentHead(headForView('join')); }, []);
  return <JoinContent roles={interactive && isSessionReady ? currentUser?.capabilities : undefined}
    search={interactive ? location.search : ''} />;
}
