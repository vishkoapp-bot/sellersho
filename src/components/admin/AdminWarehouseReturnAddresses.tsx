import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, type WarehouseReturnAddressDto } from '../../services/adminApi';
import { normalizePersianText } from '../../utils/routing';
import { SupplierResourceState } from '../supplier/SupplierResourceState';

function WarehouseAddressForm({ warehouse }: { warehouse: WarehouseReturnAddressDto }) {
  const [address, setAddress] = useState(warehouse.returnAddress ?? '');
  const [postalCode, setPostalCode] = useState(warehouse.returnPostalCode ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const saved = await adminApi.saveWarehouseReturnAddress(warehouse.id, address.trim(), normalizePersianText(postalCode.trim()));
      setAddress(saved.returnAddress);
      setPostalCode(saved.returnPostalCode);
      setMessage({ text: 'نشانی ارسال مرجوعی ذخیره شد.', error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'ذخیرهٔ نشانی انجام نشد.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-xl border border-slate-200 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold">{warehouse.name} · {warehouse.cityName}</summary>
      <form className="space-y-3 pb-3" onSubmit={save}>
        <label className="block space-y-1 text-sm font-medium">
          نشانی ارسال مرجوعی
          <textarea className={field} rows={2} maxLength={500} value={address} disabled={busy}
            onChange={event => setAddress(event.target.value)} />
        </label>
        <label className="block space-y-1 text-sm font-medium sm:max-w-56">
          کد پستی (اختیاری)
          <input className={`min-h-11 ${field}`} dir="ltr" inputMode="numeric" maxLength={10} value={postalCode} disabled={busy}
            onChange={event => setPostalCode(event.target.value)} />
        </label>
        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-rose-800' : 'text-sm text-emerald-800'}>{message.text}</p>}
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-brand px-4 text-sm font-bold text-white disabled:opacity-50">
          {busy ? 'در حال ذخیره…' : 'ذخیرهٔ نشانی'}
        </button>
      </form>
    </details>
  );
}

export function AdminWarehouseReturnAddresses() {
  const [warehouses, setWarehouses] = useState<WarehouseReturnAddressDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    adminApi.listWarehouseReturnAddresses(request.signal)
      .then(rows => { if (!request.signal.aborted) setWarehouses(rows); })
      .catch(() => { if (!request.signal.aborted) setError('دریافت انبارها انجام نشد.'); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [attempt]);

  return (
    <section aria-labelledby="warehouse-return-address-title" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5">
      <h3 id="warehouse-return-address-title" className="text-sm font-bold text-slate-900">نشانی دریافت مرجوعی</h3>
      <p className="text-sm leading-6 text-slate-600">مشتری پس از تأیید مرجوعی، بسته را به نشانی ثبت‌شدهٔ انبار مقصد می‌فرستد.</p>
      <SupplierResourceState loading={loading} error={error} retry={() => { setError(''); setLoading(true); setAttempt(value => value + 1); }} />
      {!loading && !error && warehouses.length === 0 && <p className="text-sm text-slate-600">انباری برای ثبت نشانی وجود ندارد.</p>}
      {warehouses.map(warehouse => <WarehouseAddressForm key={warehouse.id} warehouse={warehouse} />)}
    </section>
  );
}
