import { apiRequest } from '../../../services/apiClient';
import { beginPartnerSignup, newVisit, partnerAttribution, visitId } from '../../../services/partnerIntent';
import { campaignTags, campaignVariant, type CampaignPage, type PartnerRole } from './campaignModel';

type Interaction = 'landing_view'|'hero_cta_click'|'secondary_cta_click'|'role_selected'|'how_it_works_viewed'|
  'profit_calculator_used'|'product_showcase_viewed'|'product_demo_viewed'|'product_selected'|'dashboard_demo_opened'|
  'comparison_viewed'|'campaign_viewed'|'campaign_cta_clicked'|'faq_opened'|'lead_form_started'|'signup_started';

function allowed() {
  return navigator.doNotTrack !== '1' && !(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl;
}

function metadata(role: CampaignPage, ctaLocation?:string) {
  const page = location.pathname.replace(/\/$/, '') || '/';
  if (!['/','/join','/become-seller','/become-supplier'].includes(page)) return;
  if (!allowed()) return {sessionId:newVisit(), page, role};
  return {
    sessionId:visitId(), page, role, ctaLocation, variant:campaignVariant,
    device:innerWidth < 768 ? 'mobile' : innerWidth < 1100 ? 'tablet' : 'desktop',
    ...partnerAttribution(campaignTags(location.search)),
  };
}

// A view and each meaningful interaction count once per location. Only the server can
// emit confirmations, account creation or financial events. Never capture DOM text.
const observed = new Set<string>();
export function record(event:Interaction, role:CampaignPage, location?:string) {
  if (typeof window === 'undefined' || !allowed()) return;
  try {
    const data = metadata(role, location);
    if (!data) return;
    const key = [data.sessionId,data.page,role,event,location].join(':');
    if (event === 'signup_started' && role !== 'general') beginPartnerSignup({sessionId:data.sessionId,role});
    if (observed.has(key)) return;
    observed.add(key);
    void apiRequest('/public/partner-campaign/events', {
      method:'POST', keepalive:true, timeout:4500, auth:event === 'signup_started',
      body:JSON.stringify({...data,event}),
    }).catch(() => observed.delete(key));
  } catch { /* Unavailable storage or telemetry must never prevent the next step. */ }
}

export async function requestGuide(role:PartnerRole, mobile:string, businessName:string, consent:boolean, website:string) {
  const data = metadata(role, 'guide');
  if (!data || !consent || website) throw new Error('invalid request');
  const result = await apiRequest<{success:boolean}>('/public/partner-campaign/leads', {
    method:'POST', timeout:10000, cache:'no-store',
    body:JSON.stringify({...data, mobile, consent, website, businessName: role === 'supplier' ? businessName : undefined}),
  });
  if (result?.success !== true) throw new Error('missing acknowledgement');
}

export function observeSections(root:HTMLElement, page:CampaignPage) {
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(entries => {
    for (const {isIntersecting,target} of entries) {
      if (!isIntersecting) continue;
      const event = target.getAttribute('data-observe');
      if (event) record(event as Interaction, page);
      observer.unobserve(target);
    }
  }, {rootMargin:'0px 0px -10% 0px'});
  root.querySelectorAll('[data-observe]').forEach(node => observer.observe(node));
  return () => observer.disconnect();
}
