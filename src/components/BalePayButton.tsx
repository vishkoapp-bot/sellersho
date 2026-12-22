import { useEffect, useRef, useState } from 'react';
import { isMockMode } from '../services/apiClient';
import { paymentApi } from '../services/paymentApi';

export function useBaleAvailability(check: boolean): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!check || isMockMode()) return;
    const request = new AbortController();
    paymentApi.getBaleAvailability(request.signal)
      .then(result => { if (!request.signal.aborted) setAvailable(result.available === true); })
      .catch(() => { if (!request.signal.aborted) setAvailable(false); });
    return () => request.abort();
  }, [check]);
  return check && !isMockMode() ? available : false;
}

export function BalePayButton({ orderId, className }: { orderId: string; className: string }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const pay = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { paymentUrl } = await paymentApi.startBalePayment(orderId);
      const url = new URL(paymentUrl);
      if (url.origin !== 'https://ble.ir' || !/^\/[A-Za-z0-9_]+$/.test(url.pathname)
          || !url.searchParams.get('start')?.startsWith('bale_')) {
        throw new Error('پیوند پرداخت بله معتبر نیست.');
      }
      window.location.assign(url.href);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'آغاز پرداخت با بله ممکن نشد.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="no-print">
      <button type="button" onClick={() => void pay()} disabled={busy} className={className}>
        {busy ? 'در حال آماده‌سازی پرداخت…' : 'پرداخت با بله'}
      </button>
      {error && <p role="alert" className="mt-1 text-sm text-rose-800">{error}</p>}
    </div>
  );
}
