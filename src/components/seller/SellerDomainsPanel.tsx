import { useSellerProfile } from '../../context/SellerProfileContext';
import { StoreTrustManager } from '../common/StoreTrustManager';
import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Globe } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { activeStoreDomains, fetchSellerDomains, normalizeDomainRows, type Domain } from '../../services/sellerDomains';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
export { normalizeDomainRows } from '../../services/sellerDomains';

const domainAction = 'min-h-11 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50';

function DNSRecord({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('');
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-2 text-sm">
    <div className="min-w-0 flex-1">
      <span className="text-xs text-slate-600">{label}</span>
      <code className="block select-all break-all text-start" dir="ltr">{value}</code>
    </div>
    <button type="button" className={domainAction} aria-label={'کپی ' + label} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setNotice('کپی شد'); }
      catch { setNotice('مقدار را انتخاب و دستی کپی کن.'); }
    }}>کپی</button>
    {notice && <span className="w-full text-xs" role="status">{notice}</span>}
  </div>;
}

function DNSDestination() {
  const [target, setTarget] = useState<{ a?: string; aaaa?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setTarget(undefined);
    void apiRequest<{a?: string; aaaa?: string}>('/seller/domain-target', { auth: true, signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setTarget(value ?? {});
    }).catch(() => { if (!controller.signal.aborted) setTarget({}); });
    return () => controller.abort();
  }, [attempt]);
  if (!target) return <div className="h-12 rounded-xl bg-brand-bg motion-safe:animate-pulse" role="status" aria-label="دریافت مقصد دامنه" />;
  if (!target.a && !target.aaaa) return <div className="flex flex-wrap items-center gap-2">
    <p>نشانی سرور دامنه در دسترس نیست. اگر مشکل ادامه داشت با پشتیبانی تماس بگیر.</p>
    <button type="button" className={domainAction} onClick={() => setAttempt(n => n+1)}>دریافت دوبارهٔ مقصد</button>
  </div>;
  return <div className="space-y-2">
    {target.a && <DNSRecord label="مقدار رکورد A" value={target.a} />}
    {target.aaaa && <DNSRecord label="مقدار رکورد AAAA" value={target.aaaa} />}
  </div>;
}

export const SellerDomainsPanel: React.FC<{
  slug: string; storeId: string; onSubscription?: () => void; onDomain?: (domain?: string) => void;
}> = ({ slug, storeId, onSubscription, onDomain }) => {
  const account = useSellerProfile();
  const profile = account.profile;
  const [showDNS, setShowDNS] = useState(false);
  const [showTrust, setShowTrust] = useState(false);
  const [disabling, setDisabling] = useState<string>();
  const domainInputId = useId();
  const [domains, setDomains] = useState<Domain[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState(false);
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const mine = domains.filter(domain => domain.storeId === storeId);
  const verified = activeStoreDomains(mine, storeId);
  const selectedDomain = verified[0];
  const changed = useRef(onDomain);
  useEffect(() => { changed.current = onDomain; }, [onDomain]);
  useEffect(() => {
    if (!loading && !refreshError) changed.current?.(selectedDomain);
  }, [loading, selectedDomain, refreshError]);
  // A second shop can claim a slot after the profile loads. Use one
  // conservative count for both the capacity label and the form.
  const listedCount = domains.filter(row => row.status !== 'disabled').length;
  const reportedCount = profile?.domainCount;
  const domainCount = Math.max(reportedCount ?? 0, listedCount);
  const full = profile && (profile.expired || domainCount >= profile.allowedCustomDomains);
  const canRegister = !!profile && !full && !busy && !loading && !refreshError;
  const refreshProfile = account.refresh;

  useEffect(() => {
    if (!loading && !refreshError && reportedCount !== undefined && listedCount !== reportedCount) {
      refreshProfile();
    }
  }, [loading, refreshError, listedCount, reportedCount, refreshProfile]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetchSellerDomains(controller.signal)
      .then(rows => {
        if (controller.signal.aborted) return;
        setDomains(rows);
        setRefreshError(false);
      })
      .catch(() => { if (!controller.signal.aborted) setRefreshError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refreshAttempt, slug]);

  const refresh = () => {
    refreshProfile();
    setLoading(true);
    setRefreshAttempt(attempt => attempt + 1);
  };

  const run = async (action: () => Promise<void>, message: string) => {
    if (busy || loading) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setDisabling(undefined);
      setNotice(message);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'درخواست انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const registerDomain = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canRegister || !name.trim()) return;
    void run(async () => {
      const response = await apiRequest<Domain>('/seller/domains', { method: 'POST', auth: true, body: JSON.stringify({ slug, domain: name.trim() }) });
      const [domain] = normalizeDomainRows([response]);
      if (domain?.storeId !== storeId || !domain.verificationToken) throw new Error('پاسخ ثبت دامنه کامل نیست. فهرست دامنه‌ها را بررسی کن.');
      setDomains(previous => [domain, ...previous.filter(row => row.domain !== domain.domain)]);
      setName('');
    }, 'درخواست دامنه ثبت شد.');
  };

  const changeDomain = (domain: Domain, verify: boolean) => {
    const path = `/seller/domains/${encodeURIComponent(domain.domain)}${verify ? '/verify' : ''}`;
    void run(async () => {
      const response = await apiRequest<{ success: boolean }>(path, { method: verify ? 'POST' : 'DELETE', auth: true });
      if (!response?.success) throw new Error('پاسخ درخواست دامنه کامل نیست. فهرست دامنه‌ها را بررسی کن.');
      setDomains(previous => previous.map(row => row.domain === domain.domain ? { ...row, status: verify ? 'active' : 'disabled' } : row));
    }, verify ? 'دامنه تأیید شد. لینک و کد QR از دامنهٔ فعال استفاده می‌کنند.' : 'دامنه غیرفعال شد.');
  };

  return (
    <section className="space-y-3">
    <SupplierSectionHeading title="دامنهٔ اختصاصی" description="دامنهٔ خودت را به همین فروشگاه وصل کن؛ اتصال دامنه اختیاری است و با نشانی رایگان سلرشو هم می‌توانی فروش را شروع کنی." icon={<Globe />} help="برای اتصال، در پنل شرکتی که دامنه را خریده‌ای رکوردهای DNS را طبق راهنمای همین بخش تنظیم می‌کنی و بعد نام دامنه را این‌جا ثبت می‌کنی. پس از تأیید مدیر و بررسی DNS، دامنه به فروشگاه وصل می‌شود و HTTPS آن فعال می‌شود. هر دامنه تا وقتی غیرفعال نشود، یک جایگاه از ظرفیت مشترک فروشگاه‌هایت را می‌گیرد." />
    <details onToggle={event => setShowDNS(event.currentTarget.open)} className="group min-w-0 rounded-2xl border border-brand-border bg-white p-4 sm:p-5">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-xl text-base font-extrabold text-slate-900 focus-visible:ring-2 focus-visible:ring-brand">
        <Globe aria-hidden="true" className="size-5 shrink-0 text-brand-deep" strokeWidth={1.75} />
        دامنهٔ اختصاصی و HTTPS
        <ChevronDown aria-hidden="true" className="ms-auto size-5 shrink-0 text-brand-deep group-open:rotate-180" />
      </summary>
      <div className="mt-3 space-y-4 border-t border-slate-100 pt-4">
        <div className="space-y-2 text-sm leading-7 text-slate-700">
          <p>اتصال دامنه اختیاری است. با نشانی رایگان سلرشو می‌توانی فروش را شروع کنی.</p>
          {profile && <p className="font-bold">دامنه‌های حساب · {domainCount.toLocaleString('fa-IR')} از {profile.allowedCustomDomains.toLocaleString('fa-IR')}</p>}
          {profile && profile.allowedCustomDomains > 0 && <p className="text-xs leading-6 text-slate-600">هر دامنه تا وقتی غیرفعال نشود، یک جایگاه از ظرفیت مشترک فروشگاه‌هایت را می‌گیرد.</p>}
          {full && <div className="flex flex-wrap items-center gap-3">
            <p>{profile.expired ? (showPaidSellerPlans ? 'برای اتصال دامنه، اشتراک را تمدید کن.' : 'اعتبار اتصال دامنه در این حساب تمام شده است.')
              : !profile.allowedCustomDomains ? (showPaidSellerPlans ? 'اتصال دامنهٔ شخصی از طرح برنز در دسترس است.' : 'اتصال دامنهٔ شخصی برای این حساب در دسترس نیست.')
              : 'ظرفیت دامنه‌های حساب تکمیل شده است.'}</p>
            {onSubscription && <button className={domainAction} type="button" onClick={onSubscription}>{showPaidSellerPlans ? 'مقایسهٔ طرح‌ها' : 'دیدن ظرفیت حساب'}</button>}
          </div>}
          {(!full || mine.some(d => d.status !== 'disabled')) && <>
            <p>۱. در پنل شرکتی که دامنه را خریده‌ای، تنظیمات DNS را باز کن. برای دامنهٔ اصلی نام رکورد را @ و برای زیردامنه، نام همان زیردامنه را وارد کن. فقط رکوردهای همان نشانی را تغییر بده.</p>
            {showDNS && <DNSDestination />}
            <p>۲. نام کامل دامنه را بدون https یا مسیر وارد کن. پس از ثبت، رکورد TXT مخصوص همان دامنه را هم در تنظیمات DNS اضافه کن.</p>
            <p>۳. پس از تأیید مدیر و بررسی DNS، دامنه به همین فروشگاه وصل می‌شود. اگر رکوردها هنوز به‌روز نشده‌اند، بعداً «بررسی DNS» را بزن.</p>
          </>}
        </div>
        {account.error && <p role="alert" className="text-sm leading-6 text-rose-700">دریافت ظرفیت حساب انجام نشد. برای تلاش دوباره «به‌روزرسانی دامنه‌ها» را بزن.</p>}
        {!full && !account.error && <form onSubmit={registerDomain} className="max-w-xl space-y-1.5">
          <label htmlFor={domainInputId} className="block text-sm font-bold text-slate-800">نام دامنه</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id={domainInputId} dir="ltr" placeholder="shop.example.com" value={name} onChange={e => setName(e.target.value)} disabled={!canRegister} required autoComplete="off" className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus-visible:ring-2 focus-visible:ring-brand" />
            <button type="submit" disabled={!canRegister || !name.trim()} className="min-h-11 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">ثبت دامنه</button>
          </div>
        </form>}
        <button type="button" className={domainAction} onClick={refresh} disabled={loading || busy}>به‌روزرسانی دامنه‌ها</button>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
        {loading && <p role="status" className="text-sm text-slate-600">در حال بارگذاری دامنه‌ها…</p>}
        {refreshError && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="alert" className="text-rose-700">به‌روزرسانی فهرست دامنه‌ها انجام نشد.</p>
            <button type="button" onClick={refresh} disabled={loading || busy} className="min-h-11 rounded-xl px-3 font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40">تلاش مجدد</button>
          </div>
        )}
        {mine.map(domain => (
          <div key={domain.domain} className="space-y-3 rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong><bdi dir="ltr" className="break-all">{domain.domain}</bdi></strong>
              <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">
                {domain.status === 'disabled' ? 'غیرفعال' : domain.rejected ? 'رد شده' : domain.status === 'active' && domain.approved ? 'متصل' : domain.approved ? 'منتظر تأیید DNS' : 'منتظر تأیید مدیر'}
              </span>
            </div>
            {domain.status !== 'disabled' && (
              <>
                {domain.rejected ? <p>برای بررسی علت با پشتیبانی تماس بگیر. برای ثبت درخواست جدید، ابتدا دامنهٔ ردشده را غیرفعال کن.</p> :
                  domain.status === 'active' && domain.approved ? <p>{domain.domain === selectedDomain ? 'نشانی اصلی برای اشتراک‌گذاری و کد QR' : 'دامنهٔ جایگزین فروشگاه'}</p> :
                  <div className="space-y-2 text-sm leading-6">
                    <p>برای تأیید مالکیت، این رکورد TXT را در پنل دامنه اضافه کن.</p>
                    <DNSRecord label="نام رکورد TXT" value={'_sellersho-verification.' + domain.domain} />
                    <DNSRecord label="مقدار رکورد TXT" value={domain.verificationToken} />
                  </div>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy || loading || !domain.approved} onClick={() => changeDomain(domain, true)} className="min-h-11 rounded-xl border border-brand-border px-3 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40">بررسی DNS</button>
                  <button type="button" disabled={busy || loading} onClick={() => setDisabling(domain.domain)} className="min-h-11 rounded-xl px-3 text-xs font-bold text-rose-700 hover:bg-rose-50 focus-visible:ring-2 focus-visible:ring-rose-600 disabled:opacity-40">غیرفعال‌کردن</button>
                </div>
                {disabling === domain.domain && <div className="space-y-2">
                  <p>اتصال این دامنه قطع می‌شود و اینماد وابسته به آن هم حذف می‌شود. ادامه می‌دهی؟</p>
                  <div className="flex flex-wrap gap-2">
                    <button className={domainAction} type="button" disabled={busy} onClick={() => changeDomain(domain, false)}>تأیید قطع اتصال</button>
                    <button className={domainAction} type="button" disabled={busy} onClick={() => setDisabling(undefined)}>انصراف</button>
                  </div>
                </div>}
              </>
            )}
          </div>
        ))}
      </div>
    </details>
    <details onToggle={event => setShowTrust(event.currentTarget.open)} className="group rounded-2xl border border-brand-border bg-white p-4 sm:p-5">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-bold">
        نشان سلرشو و اینماد
        <ChevronDown aria-hidden className="ms-auto size-5 group-open:rotate-180" />
      </summary>
      {showTrust && <StoreTrustManager key={storeId + ':' + verified.join(',')} role="seller" storeId={storeId} domains={verified} />}
    </details>
    </section>
  );
};
