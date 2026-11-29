import { useEffect, useRef, useState } from 'react';
import { ApiError, API_ERROR_MESSAGE_FA, tokenStore } from '../services/apiClient';
import { storeApi } from '../services/storeApi';
import type { CartItem } from '../types';

type CouponQuote = { code: string; amount: number; merchandisePayable: number };

export function isCheckoutCouponError(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof ApiError && typeof cause.body?.code === 'string' && cause.body.code.startsWith('coupon_');
}

export function useCheckoutCoupon(storeSlug: string | undefined, items: CartItem[], customer: string) {
  const [value, setValue] = useState('');
  const [session, setSession] = useState(tokenStore.getGeneration);
  const [result, setResult] = useState<{ key: string; loading?: boolean; quote?: CouponQuote; error?: string }>();
  const pending = useRef<AbortController>(null);
  const code = value.trim().toUpperCase();
  const key = JSON.stringify([storeSlug, customer, session, code, items.map(item => [item.storeId, item.product.id, item.selectedVariantId, item.quantity, item.selectedAddonIds])]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    const onSessionChange = () => setSession(tokenStore.getGeneration());
    window.addEventListener('drup-session-changed', onSessionChange);
    window.addEventListener('drup-session-expired', onSessionChange);
    return () => {
      window.removeEventListener('drup-session-changed', onSessionChange);
      window.removeEventListener('drup-session-expired', onSessionChange);
    };
  }, []);

  useEffect(() => {
    setResult(undefined);
    return () => pending.current?.abort();
  }, [key]);
  useEffect(() => {
    if (!storeSlug) setValue('');
  }, [storeSlug]);

  const apply = async () => {
    if (!storeSlug || !customer || !code || current?.loading) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const generation = tokenStore.getGeneration();
    setResult({ key, loading: true });
    try {
      const quote = await storeApi.quoteDiscount(storeSlug, {
        discountCode: code,
        items: items.map(item => ({ productId: item.product.id, variantId: item.selectedVariantId, quantity: item.quantity })),
      }, controller.signal);
      if (controller.signal.aborted || generation !== tokenStore.getGeneration()) return;
      if (!quote.discountCodeValid || !(quote.couponDiscount > 0)) {
        setResult({ key, error: API_ERROR_MESSAGE_FA[quote.discountCodeError ?? ''] ?? 'این کد برای کالاهای سبد قابل استفاده نیست.' });
        return;
      }
      setResult({ key, quote: { code, amount: quote.couponDiscount, merchandisePayable: quote.payableAmount } });
    } catch (cause) {
      if (!controller.signal.aborted && generation === tokenStore.getGeneration()) {
        setResult({ key, error: cause instanceof Error ? cause.message : 'بررسی کد تخفیف انجام نشد.' });
      }
    }
  };

  const invalidate = () => { pending.current?.abort(); setResult(undefined); };
  return { value, setValue, apply, invalidate, code, quote: current?.quote, error: current?.error, loading: current?.loading };
}
