import { HelpExplainer } from '../common/HelpExplainer';
import React, { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../../services/apiClient';

const endpoint = '/admin/settings/tapin-platform';
type Settings = { shopId: string; configured: boolean; managed: boolean };
type Result = { shopId: string; tipax: boolean; boxes: number; saved: boolean };

export function PlatformTapinSettings() {
  const [current, setCurrent] = useState<Settings>();
  const [shop, setShop] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load(signal?: AbortSignal) {
    setError('');
    setBusy('load');
    try {
      const data = await apiRequest<Settings>(endpoint, { auth: true, cache: 'no-store', signal });
      if (typeof data?.configured !== 'boolean') throw new Error();
      if (!signal?.aborted) {
        setCurrent(data);
        setShop(data.shopId);
      }
    } catch {
      if (!signal?.aborted) setError('خواندن تنظیمات تاپین انجام نشد.');
    } finally {
      if (!signal?.aborted) setBusy('');
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  const savedPair = current?.configured && current.shopId === shop.trim() && !token.trim();
  const complete = !!shop.trim() && !!token.trim();
  function clearResult() {
    setError('');
    setMessage('');
  }

  async function check(save: boolean) {
    clearResult();
    setBusy(save ? 'save' : 'test');
    try {
      const data = await apiRequest<Result>(endpoint, {
        auth: true, method: save ? 'PUT' : 'POST', timeout: 20000,
        body: JSON.stringify(savedPair ? {} : { shopId: shop.trim(), token: token.trim() }),
      });
      if (data?.saved !== save || data.shopId !== shop.trim() || !(data.boxes > 0) || typeof data.tipax !== 'boolean') throw new Error();
      if (save) {
        setCurrent({ configured: true, shopId: data.shopId, managed: false });
        setShop(data.shopId);
        setToken('');
      }
      const result = save ? 'تنظیمات ذخیره شد.' : savedPair ? 'اتصال ذخیره‌شده برقرار است.' : 'اتصال برقرار است. هنوز ذخیره نشده است.';
      setMessage(result + ' پست فعال است (' + data.boxes.toLocaleString('fa-IR') + ' نوع جعبه). ' +
        (data.tipax ? 'تیپاکس فعال است.' : 'تیپاکس غیرفعال است. از پست استفاده کنید.'));
    } catch (err) {
      setError(err instanceof ApiError && err.status ? err.message : 'نتیجه تأیید نشد. وضعیت اتصال را دوباره بررسی کنید.');
    } finally {
      setBusy('');
    }
  }

  return <section aria-labelledby="central-tapin" className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h2 id="central-tapin" className="font-bold text-slate-900">اتصال تاپین انبار مرکزی</h2>
        <HelpExplainer title="اتصال تاپین" text="تست اتصال، دسترسی پست و تیپاکس را بدون ثبت سفارش بررسی می‌کند. هنگام تنظیم اتصال، توکن را کامل از پنل تاپین کپی کنید. پس از ذخیره نمایش داده نمی‌شود." />
      </div>
      {current && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">
        {current.managed ? 'مدیریت از سرور' : current.configured ? 'ذخیره‌شده' : 'تنظیم نشده'}
      </span>}
    </div>
    {current && <>
      <fieldset disabled={!!busy} className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
        <label>شناسه فروشگاه تاپین
          <input dir="ltr" className="mt-1 block min-h-11 w-full rounded-lg border px-3" readOnly={current.managed}
            value={shop} onChange={e => { setShop(e.target.value); clearResult(); }} />
        </label>
        {!current.managed && <label>توکن دسترسی
          <input dir="ltr" type="password" autoComplete="new-password" className="mt-1 block min-h-11 w-full rounded-lg border px-3"
            placeholder={current.configured ? 'برای تغییر، توکن جدید وارد کنید' : ''} value={token}
            onChange={e => { setToken(e.target.value); clearResult(); }} />
        </label>}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="button" disabled={!savedPair && !complete} className="min-h-11 rounded-lg border px-4 disabled:opacity-50" onClick={() => check(false)}>
            {busy === 'test' ? 'در حال بررسی…' : 'تست اتصال'}</button>
          {!current.managed && <button type="button" disabled={!complete} className="min-h-11 rounded-lg bg-indigo-700 px-4 text-white disabled:opacity-50" onClick={() => check(true)}>
            {busy === 'save' ? 'در حال ذخیره…' : 'بررسی و ذخیره'}</button>}
        </div>
      </fieldset>
    </>}
    {busy === 'load' && <p role="status">در حال دریافت تنظیمات…</p>}
    {message && <p role="status" className="mt-3 text-sm leading-7 text-emerald-800">{message}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error} {!current && <button onClick={() => load()}>تلاش دوباره</button>}</p>}
  </section>;
}
