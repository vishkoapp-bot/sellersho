import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { fa, PanelAction, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

type Performance = { samples: number; onTime: number; score: number; eligible: boolean };

export const SupplierSLACard: React.FC = () => {
  const [sla, setSla] = useState<Performance | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setSla(null);
    apiRequest<Performance>('/supplier/shipping-sla', { auth: true })
      .then(result => {
        if (!active) return;
        if (Number.isFinite(result?.samples) && (!result.samples || Number.isFinite(result.score))) setSla(result);
        else setError('آمار ارسال مستقیم دریافت نشد.');
      })
      .catch(cause => { if (active) setError(cause?.message || 'آمار ارسال مستقیم دریافت نشد.'); });
    return () => { active = false; };
  }, [attempt]);
  const reload = () => setAttempt(value => value + 1);
  return <section className="supply-form supply-rule">
    <PanelTitle title="مجوز خودکار ارسال مستقیم"
      help="عملکرد ارسال در ۹۰ روز اخیر بررسی می‌شود. امتیاز بالاتر از ۹۸٪ و حساب تأییدشده، مجوز خودکار ایجاد می‌کند. تصمیم صریح مدیر حفظ می‌شود. افت امتیاز، مجوز خودکار را متوقف می‌کند." />
    {error ? <PanelIssue retry={reload}>{error}</PanelIssue>
      : !sla ? <PanelLoading label="دریافت عملکرد ارسال" rows={1} />
        : sla.samples > 0 ? <div className="supply-between">
          <strong>{new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(sla.score)}٪ · {fa(sla.samples)} ارسال بررسی‌شده</strong>
          <span className="supply-tag">{sla.eligible ? 'واجد شرایط' : 'فاقد شرایط فعلی'}</span>
        </div> : <div className="supply-between">
          <p className="merchant-meta">هنوز سابقهٔ کافی نداری. پس از ارسال سفارش‌ها، عملکردت را اینجا ببین.</p>
          <PanelAction secondary onClick={reload}>بررسی دوباره</PanelAction>
        </div>}
  </section>;
};
