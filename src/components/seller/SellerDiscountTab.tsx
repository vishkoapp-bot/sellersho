import { SellerCalendar } from './SellerCalendar';
import React, { useState, useEffect, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi, DiscountCode } from '../../services/storeApi';
import { isMockMode } from '../../services/apiClient';
import { Calendar } from 'lucide-react';
import { fa, inputDigits, PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

export const canDeleteDiscountCode = (code: DiscountCode): boolean => (code.usedCount ?? 0) === 0;
// Keep the usage fraction copyable in spreadsheets just like the code itself.
// The panel’s Vazirmatn numeral feature renders the digits in Persian.
const copyableCount = (n: number) => inputDigits(fa(n));
const maxUseCount = 2_147_483_647;

export const SellerDiscountTab: React.FC = () => {
  const { currentStore, formatPrice } = useStore();
  const { success, error } = useToast();
  const [codes, setCodes] = useState<DiscountCode[]>([]);
  const [codesLoading, setCodesLoading] = useState(true);
  const [codesError, setCodesError] = useState(false);
  const [code, setCode] = useState('');
  const [codeValue, setCodeValue] = useState('');
  const [codeStartsAt, setCodeStartsAt] = useState('');
  const [codeEndsAt, setCodeEndsAt] = useState('');
  const [codeMaxUses, setCodeMaxUses] = useState('');
  const [codeMaxUsesPerUser, setCodeMaxUsesPerUser] = useState('1');
  const [toggling, setToggling] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<{ id: string; maxUses: string; maxUsesPerUser: string }>();
  const [savingLimits, setSavingLimits] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const load = useCallback(() => {
    if (isMockMode() || !currentStore.slug) { setCodesLoading(false); setCodesError(true); return; }
    setCodesLoading(true);
    setCodesError(false);
    void storeApi.getDiscountCodes(currentStore.slug)
      .then(setCodes)
      .catch(() => setCodesError(true))
      .finally(() => setCodesLoading(false));
  }, [currentStore.slug]);

  useEffect(() => { setEditing(undefined); load(); }, [load]);

  const submitCode = async () => {
    if (creating) return;
    const start = codeStartsAt ? new Date(codeStartsAt) : new Date();
    const end = codeEndsAt ? new Date(codeEndsAt) : new Date(start.getTime() + 30 * 86400000);
    if (!(end > start)) { error("پایان تخفیف باید بعد از شروع باشد."); return; }
    setCreating(true);
    try {
      await storeApi.createDiscountCode(currentStore.slug, {
        code, mode: 'percent', value: Number(codeValue),
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        maxUses: codeMaxUses ? Number(codeMaxUses) : undefined,
        maxUsesPerUser: Number(codeMaxUsesPerUser),
      });
      success('کد تخفیف ساخته شد.');
      setCode('');
      load();
    } catch (e: any) {
      error(e?.message || 'ساخت کد تخفیف انجام نشد.');
    } finally {
      setCreating(false);
    }
  };

  const submitLimits = async () => {
    if (!editing || savingLimits) return;
    setSavingLimits(true);
    try {
      await storeApi.updateDiscountCodeLimits(currentStore.slug, editing.id, {
        maxUses: editing.maxUses ? Number(editing.maxUses) : null,
        maxUsesPerUser: Number(editing.maxUsesPerUser),
      });
      success('سقف استفاده ذخیره شد.');
      setEditing(undefined);
      load();
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'ذخیره سقف استفاده انجام نشد.');
    } finally {
      setSavingLimits(false);
    }
  };

  return (
    <div className="merchant-stack">
      <PanelTitle title="تخفیف در پرداخت" help="کد را برای مشتری بفرست تا هنگام پرداخت وارد کند. مبلغ تخفیف از سود تو کم می‌شود. اگر تاریخ شروع و پایان را خالی بگذاری، کد از همین لحظه تا ۳۰ روز فعال می‌شود."
        status={codesLoading || codesError ? undefined : codes.length ? `${fa(codes.length)} کد ثبت‌شده` : 'هنوز کدی نداری. یک کد و درصد تخفیف انتخاب کن.'}
        action={codes.length > 0 && <button className="merchant-link" type="button" onClick={() => document.getElementById('seller-discount-codes')?.focus()}>رفتن به کدها</button>} />
      <form onSubmit={event => { event.preventDefault(); void submitCode(); }} className="seller-code-form rounded-2xl border bg-white p-4">
        <h3>کد تخفیف</h3>
        <div className="merchant-fields">
        <div>
          <label htmlFor="seller-new-discount-code" className="merchant-line">کد قابل استفاده در پرداخت</label>
          <input id="seller-new-discount-code" className="w-full min-w-0 rounded-lg border p-2 text-base" dir="ltr" autoComplete="off" placeholder="مثلاً WELCOME" value={code} required onChange={(e) => setCode(inputDigits(e.target.value))} />
        </div>

          <div>
            <label htmlFor="discount-code-value" className="merchant-line">درصد تخفیف</label>
            <input id="discount-code-value" type="number" inputMode="decimal" placeholder="مثلاً ۱۰" min="0.01" max="100" step="0.01" required className="w-full min-w-0 rounded-lg border p-2 text-base" value={codeValue} onChange={(e) => setCodeValue(e.target.value)} />
          </div>
          <div>
            <label htmlFor="discount-code-max-uses" className="merchant-line">حداکثر دفعات استفاده در کل</label>
            <input id="discount-code-max-uses" type="number" inputMode="numeric" min="1" max={maxUseCount} className="w-full min-w-0 rounded-lg border p-2 text-base" placeholder="بدون محدودیت" value={codeMaxUses} onChange={(e) => setCodeMaxUses(e.target.value)} />
          </div>
          <div>
            <label htmlFor="discount-code-max-uses-per-user" className="merchant-line">حداکثر دفعات استفاده هر کاربر</label>
            <input id="discount-code-max-uses-per-user" type="number" inputMode="numeric" min="1" max={maxUseCount} required className="w-full min-w-0 rounded-lg border p-2 text-base" value={codeMaxUsesPerUser} onChange={(e) => setCodeMaxUsesPerUser(e.target.value)} />
          </div>
        </div>
        <div className="seller-dates">
          <div>
            <label htmlFor="discount-code-starts-at" className="merchant-line">
              <Calendar className="w-4 h-4 text-slate-400" />
              <span>تاریخ و ساعت شروع</span>
            </label>
            <input id="discount-code-starts-at" type="datetime-local" lang="fa-IR" className="w-full min-w-0 rounded-lg border p-2 text-base" value={codeStartsAt} onChange={(e) => setCodeStartsAt(e.target.value)} />
            <SellerCalendar label="شروع" value={codeStartsAt} onChange={setCodeStartsAt} />
          </div>
          <div>
            <label htmlFor="discount-code-ends-at" className="merchant-line">
              <Calendar className="w-4 h-4 text-slate-400" />
              <span>تاریخ و ساعت پایان</span>
            </label>
            <input id="discount-code-ends-at" type="datetime-local" lang="fa-IR" className="w-full min-w-0 rounded-lg border p-2 text-base" value={codeEndsAt} onChange={(e) => setCodeEndsAt(e.target.value)} />
            <SellerCalendar label="پایان" value={codeEndsAt} onChange={setCodeEndsAt} />
          </div>
        </div>
        <p aria-live="polite" className="merchant-meta">از {codeStartsAt ? new Date(codeStartsAt).toLocaleString('fa-IR') : 'اکنون'} تا {codeEndsAt ? new Date(codeEndsAt).toLocaleString('fa-IR') : '۳۰ روز پس از شروع'} · زمان دستگاه ({Intl.DateTimeFormat().resolvedOptions().timeZone})</p>
        <PanelAction type="submit" pending={creating} secondary={!!editing}>ساخت کد تخفیف</PanelAction>
      </form>
      <section className="merchant-stack" aria-labelledby="seller-discount-codes">
        <h3 id="seller-discount-codes" tabIndex={-1}>کدهای ثبت‌شده</h3>
        {codesLoading && <PanelLoading label="در حال دریافت کدهای تخفیف…" rows={2} />}
        {codesError && <PanelIssue retry={load}>دریافت کدهای تخفیف انجام نشد.</PanelIssue>}
        {!codesLoading && !codesError && codes.length === 0 &&
          <PanelEmpty title="هنوز کد تخفیفی ثبت نکرده‌ای." detail="بعد از ساخت کد، دفعات استفاده را اینجا می‌بینی."
            action={<button type="button" className="merchant-link" onClick={() => document.getElementById('seller-new-discount-code')?.focus()}>نوشتن اولین کد</button>} />}
        <div className="merchant-records">
          {codes.map((c) => (
            <div key={c.id} className="merchant-record">
              <div className="merchant-links">
                <div>
                  <h4><bdi dir="ltr">{c.code}</bdi> · {c.mode === 'percent' ? `${fa(c.value)}٪` : `${formatPrice(c.value)} تومان`}</h4>
                  <p className="merchant-meta">{c.mode === 'percent' ? <>
                    {c.isActive ? 'فعال' : 'غیرفعال'} · استفاده‌شده <bdi dir="ltr">{copyableCount(c.usedCount)}{c.maxUses ? '/' + copyableCount(c.maxUses) : ''}</bdi> · هر کاربر {copyableCount(c.maxUsesPerUser)} بار
                  </> : 'مبلغ ثابت قدیمی · غیرفعال برای خرید'}</p>
                </div>
              <span className="merchant-line flex-wrap">
                {c.mode === 'percent' && <>
                  <button type="button" className="min-h-11 rounded-lg bg-brand-soft px-2 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand" onClick={() => setEditing({ id: c.id, maxUses: String(c.maxUses ?? ''), maxUsesPerUser: String(c.maxUsesPerUser) })}>ویرایش سقف استفاده</button>
                  <PanelAction secondary pending={toggling === c.id} disabled={!!toggling || codesLoading} onClick={async () => {
                    setToggling(c.id);
                    try { await storeApi.setDiscountCodeActive(currentStore.slug, c.id, !c.isActive); load(); }
                    catch { error('تغییر وضعیت انجام نشد. دوباره تلاش کن.'); }
                    finally { setToggling(undefined); }
                  }}>{c.isActive ? 'غیرفعال کن' : 'فعال کن'}</PanelAction>
                </>}
                {canDeleteDiscountCode(c) && (
                  <PanelAction secondary pending={deleting === c.id} disabled={!!deleting} onClick={() => {
                    if (!window.confirm(`کد ${c.code} حذف شود؟ این عمل قابل بازگشت نیست.`)) return;
                    setDeleting(c.id);
                    storeApi.deleteDiscountCode(currentStore.slug, c.id)
                      .then(() => { success('کد تخفیف حذف شد.'); load(); })
                      .catch((e: any) => error(e?.message || 'حذف کد تخفیف انجام نشد.'))
                      .finally(() => setDeleting(undefined));
                  }}>حذف</PanelAction>
                )}
              </span>
              </div>
              {editing?.id === c.id && (
                <form onSubmit={event => { event.preventDefault(); void submitLimits(); }} className="mt-2 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-bold text-slate-700">
                    <span>سقف کل استفاده</span>
                    <input aria-label="سقف کل استفاده" type="number" inputMode="numeric" min="1" max={maxUseCount} placeholder="بدون محدودیت" className="w-full min-w-0 rounded-lg border p-2 text-base" value={editing.maxUses} onChange={event => setEditing({ ...editing, maxUses: event.target.value })} />
                  </label>
                  <label className="space-y-1 text-xs font-bold text-slate-700">
                    <span>سقف استفاده هر کاربر</span>
                    <input aria-label="سقف استفاده هر کاربر" type="number" inputMode="numeric" min="1" max={maxUseCount} required className="w-full min-w-0 rounded-lg border p-2 text-base" value={editing.maxUsesPerUser} onChange={event => setEditing({ ...editing, maxUsesPerUser: event.target.value })} />
                  </label>
                  <div className="flex flex-wrap gap-2 sm:col-span-2">
                    <PanelAction type="submit" pending={savingLimits}>ذخیره سقف استفاده</PanelAction>
                    <button type="button" disabled={savingLimits} onClick={() => setEditing(undefined)} className="min-h-11 rounded-lg px-3 text-xs font-bold text-slate-600">لغو</button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
