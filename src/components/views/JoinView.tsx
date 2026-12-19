import { useEffect, useSyncExternalStore } from 'react';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { headForView, setDocumentHead } from '../../seo/seo';
import { JoinContent } from './PartnerCampaignFrame';

const subscribe = () => () => {};

export function JoinView() {
  const roles = useVerifiedCapabilities();
  // The pre-rendered HTML is always public. Personalize links once React
  // owns the existing elements, without flashing the store loading screen.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  useEffect(() => { setDocumentHead(headForView('join')); }, []);
  return <JoinContent roles={interactive ? roles : undefined}
    search={interactive ? location.search : ''} />;
}
