import React, { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { campaignEndDate, readLaunchProgress, type LaunchProgress } from '../../services/partnerCampaign';

const number = new Intl.NumberFormat('fa-IR');

export function CampaignProgress() {
  const [data, setData] = useState<LaunchProgress>();
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      window.clearTimeout(timer);
      loading = true;
      try {
        const progress = await readLaunchProgress(signal);
        if (!signal.aborted) {
          setData(progress);
          setFailed(false);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        loading = false;
        if (!signal.aborted) timer = window.setTimeout(refresh, 60_000);
      }
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    void refresh();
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

  return <section className="campaign-progress" aria-label="زمان و ظرفیت باقی‌ماندهٔ کمپین">
    {failed ? <div className="campaign-message" role="status">
      آمار کمپین دریافت نشد.
      <button type="button" className="partner-link" onClick={() => { setFailed(false); setData(undefined); setRetry(value => value + 1); }}>تلاش دوباره</button>
    </div> : !data ? <div className="campaign-skeleton" role="status" aria-label="دریافت آمار کمپین">
      <span/><span/><span/>
    </div> : data.daysRemaining === 0 ?
      <p className="campaign-message">مهلت این دوره از کمپین به پایان رسید.</p> :
      <>
        <button type="button" className="campaign-explainer" aria-expanded={expanded}
          aria-controls="campaign-rules" onClick={() => setExpanded(open => !open)}>
          ظرفیت باقی‌مانده <Info size={16} aria-hidden="true"/>
        </button>
        <p id="campaign-rules" hidden={!expanded}>با ثبت‌نام هر دراپ‌شیپر {number.format(data.sellerUnits)} واحد و هر تأمین‌کننده {number.format(data.supplierUnits)} واحد از ظرفیت همان گروه کم می‌شود.
            {' '}هر نفر در هر گروه فقط یک بار محاسبه می‌شود. مهلت کمپین تا پایان {campaignEndDate(data)} به وقت تهران است.</p>
        <dl className="campaign-numbers">
          <div><dt>دراپ‌شیپر</dt><dd>{number.format(data.sellerRemaining)} <small>واحد</small></dd></div>
          <div><dt>تأمین‌کننده</dt><dd>{number.format(data.supplierRemaining)} <small>واحد</small></dd></div>
          <div><dt>تا پایان کمپین</dt><dd>{number.format(data.daysRemaining)} <small>روز</small></dd></div>
        </dl>
      </>}
  </section>;
}
