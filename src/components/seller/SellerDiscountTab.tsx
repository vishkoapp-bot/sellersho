import { SellerCalendar } from './SellerCalendar';
import React, { useState, useEffect, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi, DiscountCode } from '../../services/storeApi';
import { isMockMode } from '../../services/apiClient';
import { Calendar, Tag } from 'lucide-react';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';

export const canDeleteDiscountCode = (code: DiscountCode): boolean => (code.usedCount ?? 0) === 0;

const maxUseCount = 2_147_483_647;

export const SellerDiscountTab: React.FC = () => {
  const { currentStore, formatPrice } = useStore();
  const { success, error } = useToast();
  const [codes, setCodes] = useState<DiscountCode[]>([]);
  const [codesLoading, setCodesLoading] = useState(false);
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

  const load = useCallback(() => {
    if (isMockMode() || !currentStore.slug) return;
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
    <div className="space-y-4">
      <SupplierSectionHeading title="کدهای تخفیف" description="کدی بساز که مشتری در پرداخت وارد کند. مبلغ تخفیف از حاشیه سودت کم می‌شود." icon={<Tag />} help="کدی می‌سازی که مشتری هنگام پرداخت وارد می‌کند. مبلغ تخفیف از سود خودت کم می‌شود." />
      <form onSubmit={event => { event.preventDefault(); void submitCode(); }} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="text-base font-extrabold text-slate-900">کد تخفیف</h3>
        <div>
          <label htmlFor="seller-new-discount-code" className="mb-1.5 block text-xs font-bold text-slate-700">کد قابل استفاده در پرداخت</label>
          <input id="seller-new-discount-code" className="min-h-11 w-full rounded-xl border border-slate-200 p-2 text-sm focus-visible:ring-2 focus-visible:ring-brand" dir="ltr" autoComplete="off" placeholder="مثلاً WELCOME" value={code} required onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label htmlFor="discount-code-value" className="mb-1.5 block text-[11px] font-bold text-slate-700">درصد تخفیف</label>
            <input id="discount-code-value" type="number" placeholder="مثلاً ۱۰" min="0.01" max="100" step="0.01" required className="w-full min-w-0 border rounded-xl p-2 text-xs" value={codeValue} onChange={(e) => setCodeValue(e.target.value)} />
          </div>
          <div>
            <label htmlFor="discount-code-max-uses" className="mb-1.5 block text-[11px] font-bold text-slate-700">حداکثر دفعات استفاده در کل</label>
            <input id="discount-code-max-uses" type="number" min="1" max={maxUseCount} className="w-full min-w-0 border rounded-xl p-2 text-xs" placeholder="بدون محدودیت" value={codeMaxUses} onChange={(e) => setCodeMaxUses(e.target.value)} />
          </div>
          <div>
            <label htmlFor="discount-code-max-uses-per-user" className="mb-1.5 block text-[11px] font-bold text-slate-700">حداکثر دفعات استفاده هر کاربر</label>
            <input id="discount-code-max-uses-per-user" type="number" min="1" max={maxUseCount} required className="w-full min-w-0 border rounded-xl p-2 text-xs" value={codeMaxUsesPerUser} onChange={(e) => setCodeMaxUsesPerUser(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label htmlFor="discount-code-starts-at" className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>تاریخ و ساعت شروع</span>
            </label>
            <input id="discount-code-starts-at" type="datetime-local" lang="fa-IR" className="min-h-11 w-full min-w-0 border rounded-xl p-2 text-xs" value={codeStartsAt} onChange={(e) => setCodeStartsAt(e.target.value)} />
            <SellerCalendar label="شروع" value={codeStartsAt} onChange={setCodeStartsAt} />
            {codeStartsAt && <p className="mt-1 text-[11px] text-slate-600">شروع: {new Date(codeStartsAt).toLocaleString('fa-IR')}</p>}
          </div>
          <div>
            <label htmlFor="discount-code-ends-at" className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>تاریخ و ساعت پایان</span>
            </label>
            <input id="discount-code-ends-at" type="datetime-local" lang="fa-IR" className="min-h-11 w-full min-w-0 border rounded-xl p-2 text-xs" value={codeEndsAt} onChange={(e) => setCodeEndsAt(e.target.value)} />
            <SellerCalendar label="پایان" value={codeEndsAt} onChange={setCodeEndsAt} />
            {codeEndsAt && <p className="mt-1 text-[11px] text-slate-600">پایان: {new Date(codeEndsAt).toLocaleString('fa-IR')}</p>}
          </div>
        </div>
        <p className="text-xs leading-5 text-slate-600">با تاریخ‌های خالی، کد از همین لحظه تا ۳۰ روز فعال است.</p>
        <p aria-live="polite" className="text-sm leading-7 text-brand-deep">زمان دستگاه ({Intl.DateTimeFormat().resolvedOptions().timeZone}) · {codeStartsAt ? new Date(codeStartsAt).toLocaleString("fa-IR") : "اکنون"} تا {codeEndsAt ? new Date(codeEndsAt).toLocaleString("fa-IR") : "۳۰ روز پس از شروع"}{Number(codeValue) > 0 && Number(codeValue) <= 100 && <> · برای خرید ۱۰۰٬۰۰۰ تومانی، مبلغ پس از تخفیف {Math.round(100000 - Number(codeValue) * 1000).toLocaleString("fa-IR")} تومان</>}</p>
        <button type="submit" disabled={creating} className="min-h-11 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">{creating ? 'در حال ساخت…' : 'ساخت کد تخفیف'}</button>
      </form>
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="seller-discount-codes">
        <h3 id="seller-discount-codes" className="text-base font-extrabold text-slate-900">کدهای ثبت‌شده</h3>
        {codesLoading && <p role="status" className="text-sm text-slate-600">در حال دریافت کدهای تخفیف…</p>}
        {codesError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-rose-700">دریافت کدهای تخفیف انجام نشد.</p>
            <button type="button" onClick={load} className="min-h-11 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">تلاش دوباره</button>
          </div>
        )}
        {!codesLoading && !codesError && codes.length === 0 && <p className="text-sm leading-6 text-slate-600">هنوز کد تخفیفی ثبت نکرده‌ای.</p>}
        <div className="space-y-2">
          {codes.map((c) => (
            <div key={c.id} className="rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words"><strong><bdi>{c.code}</bdi></strong> · {c.mode === 'percent'
                ? `${c.value}٪ · استفاده‌شده ${c.usedCount}${c.maxUses ? `/${c.maxUses}` : ''} · هر کاربر ${c.maxUsesPerUser} بار · ${c.isActive ? 'فعال' : 'غیرفعال'}`
                : `${formatPrice(c.value)} تومان · مبلغ ثابت قدیمی · غیرفعال برای خرید`}</span>
              <span className="flex flex-wrap items-center gap-2">
                {c.mode === 'percent' && <>
                  <button type="button" className="min-h-11 rounded-xl bg-brand-soft px-2 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand" onClick={() => setEditing({ id: c.id, maxUses: String(c.maxUses ?? ''), maxUsesPerUser: String(c.maxUsesPerUser) })}>ویرایش سقف استفاده</button>
                  <button type="button" className="min-h-11 rounded-xl bg-brand-soft px-2 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand" disabled={!!toggling || codesLoading} onClick={async () => {
                    setToggling(c.id);
                    try { await storeApi.setDiscountCodeActive(currentStore.slug, c.id, !c.isActive); load(); }
                    catch { error('تغییر وضعیت انجام نشد. دوباره تلاش کن.'); }
                    finally { setToggling(undefined); }
                  }}>{c.isActive ? 'غیرفعال کن' : 'فعال کن'}</button>
                </>}
                {canDeleteDiscountCode(c) && (
                  <button type="button" className="min-h-11 rounded-xl px-2 text-xs font-bold text-rose-700 hover:bg-rose-50 focus-visible:ring-2 focus-visible:ring-rose-600" onClick={() => {
                    if (!window.confirm(`کد ${c.code} حذف شود؟ این عمل قابل بازگشت نیست.`)) return;
                    storeApi.deleteDiscountCode(currentStore.slug, c.id)
                      .then(() => { success('کد تخفیف حذف شد.'); load(); })
                      .catch((e: any) => error(e?.message || 'حذف کد تخفیف انجام نشد.'));
                  }}>حذف</button>
                )}
              </span>
              </div>
              {editing?.id === c.id && (
                <form onSubmit={event => { event.preventDefault(); void submitLimits(); }} className="mt-2 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-bold text-slate-700">
                    <span>سقف کل استفاده</span>
                    <input aria-label="سقف کل استفاده" type="number" min="1" max={maxUseCount} placeholder="بدون محدودیت" className="block w-full rounded-xl border bg-white p-2" value={editing.maxUses} onChange={event => setEditing({ ...editing, maxUses: event.target.value })} />
                  </label>
                  <label className="space-y-1 text-xs font-bold text-slate-700">
                    <span>سقف استفاده هر کاربر</span>
                    <input aria-label="سقف استفاده هر کاربر" type="number" min="1" max={maxUseCount} required className="block w-full rounded-xl border bg-white p-2" value={editing.maxUsesPerUser} onChange={event => setEditing({ ...editing, maxUsesPerUser: event.target.value })} />
                  </label>
                  <div className="flex flex-wrap gap-2 sm:col-span-2">
                    <button type="submit" disabled={savingLimits} className="min-h-11 rounded-xl bg-brand-deep px-3 text-xs font-bold text-white disabled:opacity-50">ذخیره سقف استفاده</button>
                    <button type="button" disabled={savingLimits} onClick={() => setEditing(undefined)} className="min-h-11 rounded-xl px-3 text-xs font-bold text-slate-600">لغو</button>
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
