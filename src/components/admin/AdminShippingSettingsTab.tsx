import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { adminApi, type ShippingSettingsDto } from '../../services/adminApi';
import { formatPrice } from '../../utils/formatters';
import { normalizePersianText } from '../../utils/routing';

const parseField = (raw: string): number | null => {
  const digits = normalizePersianText(raw.trim()).replace(/[,٬]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : null;
};

export const AdminShippingSettingsTab: React.FC = () => {
  const [charge, setCharge] = useState('');
  const [weight, setWeight] = useState('');
  const [savedWeight, setSavedWeight] = useState<number>();
  const [savedCharge, setSavedCharge] = useState<number | null>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);

  const applySettings = useCallback((settings: ShippingSettingsDto) => {
    const { supplierReturnPostalCharge, defaultItemWeightGrams } = settings ?? {};
    if ((supplierReturnPostalCharge !== null && (!Number.isSafeInteger(supplierReturnPostalCharge) || supplierReturnPostalCharge < 0)) ||
        !Number.isSafeInteger(defaultItemWeightGrams) || defaultItemWeightGrams < 1) {
      throw new Error('پاسخ تنظیمات حمل‌ونقل کامل دریافت نشد.');
    }
    setSavedCharge(supplierReturnPostalCharge);
    setCharge(supplierReturnPostalCharge === null ? '' : formatPrice(supplierReturnPostalCharge));
    setSavedWeight(defaultItemWeightGrams);
    setWeight(String(defaultItemWeightGrams));
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      applySettings(await adminApi.getShippingSettings());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'دریافت تنظیمات حمل‌ونقل انجام نشد.');
    } finally {
      setBusy(false);
    }
  }, [applySettings]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (payload: Parameters<typeof adminApi.saveShippingSettings>[0]) => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      applySettings(await adminApi.saveShippingSettings(payload));
      setNotice('تنظیمات حمل‌ونقل ذخیره شد.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ذخیره تنظیمات ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || savedCharge === undefined) return;
    setError('');
    setNotice('');

    const chargeValue = parseField(charge);
    if (charge.trim() !== '' && chargeValue === null) {
      setError('هزینه مرجوعی پستی باید عدد صحیح نامنفی (تومان) باشد.');
      return;
    }
    const weightValue = parseField(weight);
    if (weightValue === null || weightValue < 1) {
      setError('وزن پیش‌فرض هر قلم باید عدد صحیح حداقل ۱ گرم باشد.');
      return;
    }
    void save({ supplierReturnPostalCharge: chargeValue, defaultItemWeightGrams: weightValue });
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold">تعرفهٔ مرجوعی و وزن پیش‌فرض</h2>
        <button type="button" onClick={() => { setNotice(''); void load(); }} disabled={busy} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-bold disabled:opacity-50">
          <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
          به‌روزرسانی
        </button>
      </div>
      {busy && <p role="status" className="text-sm text-slate-600">{savedCharge === undefined ? 'در حال دریافت تنظیمات…' : 'در حال پردازش تنظیمات…'}</p>}
      {notice && <div role="status" className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-700">{notice}</div>}
      <form onSubmit={handleSubmit} className="rounded-xl border bg-white p-4">
        <fieldset disabled={busy || savedCharge === undefined} className="space-y-3">
          <div className="space-y-1">
            <label className="block text-xs font-semibold">
              هزینه مرجوعی پستی تأمین‌کننده (تومان)
              <input
                type="text"
                value={charge}
                onChange={(event) => setCharge(event.target.value)}
                inputMode="numeric"
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-2.5 text-base"
                aria-describedby="shipping-postal-charge-help"
                dir="ltr"
              />
            </label>
            <p id="shipping-postal-charge-help" className="text-xs text-slate-500">
              برای هر درخواست مرجوعی پستی همین مبلغ ثبت می‌شود. صفر یعنی مرجوعی پستی رایگان است. خالی یعنی هنوز تعیین نشده و گزینهٔ پست برای تأمین‌کننده‌ها غیرفعال می‌ماند.
            </p>
            {savedCharge === null && (
              <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                هنوز تعیین نشده است — تا وقتی تعیین نشود، تأمین‌کننده‌ها نمی‌توانند کالا را با پست برگردانند.
              </p>
            )}
            {savedCharge === 0 && <p role="status" className="text-xs text-slate-600">مرجوعی پستی رایگان است.</p>}
          </div>
          <label className="block text-xs font-semibold">
            وزن پیش‌فرض هر قلم (گرم)
            <input
              type="text"
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
              inputMode="numeric"
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-2.5 text-base"
              dir="ltr"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50">
              ذخیره تنظیمات
            </button>
            <button
              type="button"
              disabled={charge === ''}
              onClick={() => { setCharge(''); setNotice(''); }}
              className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-bold disabled:opacity-50"
            >
              خالی کردن هزینهٔ مرجوعی
            </button>
          </div>
        </fieldset>
      </form>
      {savedWeight !== undefined && <aside className="office-card office-record">
        <h3>تنظیمات فعلی</h3>
        <dl>
          <div><dt>مرجوعی پستی</dt><dd>{savedCharge == null ? 'غیرفعال' : 'فعال'}</dd></div>
          <div><dt>هزینهٔ مرجوعی</dt><dd>{savedCharge == null ? 'تعیین نشده' : formatPrice(savedCharge) + ' تومان'}</dd></div>
          <div><dt>وزن پیش‌فرض</dt><dd>{savedWeight.toLocaleString('fa-IR')} گرم</dd></div>
        </dl>
      </aside>}
      {error && <div role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
    </section>
  );
};
