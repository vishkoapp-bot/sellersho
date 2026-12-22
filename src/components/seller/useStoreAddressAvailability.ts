import { useEffect, useState } from 'react';
import { ApiError, isMockMode } from '../../services/apiClient';
import { storeApi } from '../../services/storeApi';
import { validateStoreSlug } from '../../utils/validators';

type AddressStatus = 'checking' | 'available' | 'taken' | 'invalid' | 'unknown';

export function useStoreAddressAvailability(value: string): AddressStatus | null {
  const slug = value.trim().toLowerCase();
  const valid = !isMockMode() && validateStoreSlug(slug).valid;
  const [result, setResult] = useState<{ slug: string; status: AddressStatus }>();

  useEffect(() => {
    if (!valid) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const available = await storeApi.getAddressAvailability(slug, request.signal);
        if (!request.signal.aborted) setResult({ slug, status: available ? 'available' : 'taken' });
      } catch (cause) {
        if (!request.signal.aborted) setResult({ slug, status: cause instanceof ApiError && cause.status === 400 ? 'invalid' : 'unknown' });
      }
    }, 350);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [slug, valid]);

  return valid ? (result?.slug === slug ? result.status : 'checking') : null;
}

export function storeAddressNotice(status: AddressStatus | null): string | undefined {
  if (status === 'checking') return 'در حال بررسی نشانی…';
  if (status === 'available') return 'این نشانی در زمان بررسی آزاد است.';
  if (status === 'unknown') return 'بررسی نشانی انجام نشد. هنگام ثبت دوباره بررسی می‌شود.';
}
