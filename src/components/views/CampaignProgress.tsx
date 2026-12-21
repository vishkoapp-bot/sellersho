import React, { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { Start, useCampaign } from './campaign/CampaignNav';
import { campaignEndDate, readLaunchProgress, type LaunchProgress } from '../../services/partnerCampaign';

const number = new Intl.NumberFormat('fa-IR');

export function useLaunch() {
  const [data, setData] = useState<LaunchProgress>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let loading = false;
    let boundary = Infinity;
    async function refresh() {
      if (loading || document.hidden) return;
      window.clearTimeout(timer);
      loading = true;
      // Anchor the local deadline to elapsed time, independent of the visitor's
      // time zone and clock. Never keep showing a benefit while rechecking it.
      if (performance.now() >= boundary) setData(undefined);
      const requestedAt = performance.now();
      boundary = Infinity;
      try {
        const progress = await readLaunchProgress(signal);
        if (!signal.aborted) {
          const now = Date.parse(progress.serverNow);
          const remaining = Date.parse(now < Date.parse(progress.startedAt) ? progress.startedAt : progress.endsAt) - now;
          if (remaining > 0) boundary = requestedAt + remaining;
          setData(performance.now() < boundary ? progress : undefined);
          setFailed(false);
        }
      } catch {
        if (!signal.aborted) { setData(undefined); setFailed(true); }
      } finally {
        loading = false;
        if (!signal.aborted) {
          // A rounded timeout may otherwise fire a fraction of a millisecond early.
          const delay = Math.min(60_000, Math.max(250, Math.ceil(boundary - performance.now()) + 1));
          timer = window.setTimeout(refresh, delay);
        }
      }
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    timer = window.setTimeout(refresh,0);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', restore);
    window.addEventListener('online', refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('online', refresh);
    };
  }, [retry]);

  return {data,failed,retry:()=> { setFailed(false); setData(undefined); setRetry(value => value + 1); }};
}

export function CampaignProgress({launch}:{launch:ReturnType<typeof useLaunch>}) {
  const {data,failed,retry} = launch;
  const [expanded,setExpanded] = useState(false);
  const {page} = useCampaign();
  const groups = (['seller','supplier'] as const)
    .filter(role => page==='general' || page===role)
    .map(role => ({
      role,
      state:role==='seller' ? data?.sellerState : data?.supplierState,
      benefits:role==='seller' ? data?.content.sellerBenefits : data?.content.supplierBenefits,
      remaining:data && (role==='seller' ? data.sellerRemaining : data.supplierRemaining),
    }))
    // The API deliberately withholds upcoming, expired and exhausted
    // benefits. Their status can still be shown without an active offer.
    .filter(group => group.state!=='active' || group.benefits?.length);
  const ended = data && (data.daysRemaining===0 || data.sellerState==='ended');
  const upcoming = data?.sellerState==='upcoming';
  const active = groups.filter(group => group.state==='active');
  const full = groups.filter(group => group.state==='full');
  const notice = ended ? 'مهلت این دوره از کمپین به پایان رسید.' : upcoming ? 'این دوره از کمپین هنوز شروع نشده.' :
    full.length ? 'ظرفیت این دوره برای '+ (full.length===2 ? 'هر دو گروه' : full[0].role==='seller'?'فروشنده‌ها':'تأمین‌کننده‌ها') + ' تکمیل شده.' : '';
  if (data && (!groups.length || (!active.length && !notice))) return null;
  return <section className="campaign-progress partner-wrap" aria-label="شرایط کمپین" data-observe={active.length && !ended && !upcoming ? 'campaign_viewed' : undefined}>
    {failed ? <div className="campaign-message" role="status">
      شرایط کمپین دریافت نشد.
      <button type="button" className="partner-link" onClick={retry}>تلاش دوباره</button>
    </div> : !data ? <div className="campaign-skeleton" role="status" aria-label="دریافت شرایط کمپین" /> :
      <>
        {notice && <p className="campaign-message">{notice}</p>}
        {!ended && !upcoming && active.length>0 && <>
          <h2>{data.content.title || 'مزایای این دورهٔ سلرشو'}</h2>
          <div className="campaign-benefits">
            {active.map(({role,benefits})=><div key={role}>
              <h3>{role==='seller'?'برای فروشنده‌ها':'برای تأمین‌کننده‌ها'}</h3>
              <ul>{benefits?.map(item=><li key={item}>{item}</li>)}</ul>
              <Start at="campaign" role={role} secondary>{role==='seller'?'شروع فروش':'درخواست همکاری'}</Start>
            </div>)}
          </div>
          <div className="campaign-quota">
            <button type="button" className="campaign-explainer" aria-expanded={expanded}
              aria-controls="campaign-rules" onClick={() => setExpanded(open => !open)}>
              ظرفیت چطور حساب می‌شه؟ <Info size={16} aria-hidden="true"/>
            </button>
            <dl className="campaign-numbers">
              {groups.map(({role,remaining})=><div key={role}>
                <dt>سهمیهٔ {role==='seller'?'فروشنده':'تأمین‌کننده'}</dt>
                <dd>{remaining!==undefined && number.format(remaining)}</dd>
              </div>)}
              <div><dt>تا پایان دوره</dt><dd>{number.format(data.daysRemaining)} <small>روز</small></dd></div>
            </dl>
            <p id="campaign-rules" hidden={!expanded}>این اعداد سهمیهٔ وزنی کمپین هستن و تعداد افراد یا اعتبار پولی رو نشون نمی‌دن.
              هر ثبت‌نام جدید {groups.map(({role}) => role==='seller' ? 'دراپ‌شیپر '+number.format(data.sellerUnits) : 'تأمین‌کننده '+number.format(data.supplierUnits)).join(' و ')} از سهمیهٔ همون گروه کم می‌کنه.
              ثبت‌نام تکراری سهمیه رو تغییر نمی‌ده. مهلت تا پایان {campaignEndDate(data)} به وقت تهرانه.</p>
          </div>
        </>}
      </>}
  </section>;
}
