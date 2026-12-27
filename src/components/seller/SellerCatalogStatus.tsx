import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Share2 } from 'lucide-react';
import { catalogApi } from '../../services/catalogApi';
import { isMockMode } from '../../services/apiClient';
import { recordStoreLinkShared, trackingDisabled } from '../../services/storeLinkShare';
import { useStore } from '../../context/StoreContext';
import { getSellerCatalogCounts } from '../../services/variantWorkspaceApi';
import { toPersianDigits } from '../../utils/formatters';

type Counts = {
  ready?: number;
  attention?: number;
  published?: number;
  failed: boolean;
};

export function useSellerCatalogStatus(storeId: string, slug: string | undefined, revision = 0) {
  const key = JSON.stringify([storeId, slug, revision]);
  const [read, setRead] = useState<{ key: string; counts: Counts }>();
  useEffect(() => {
    if (!slug || !storeId || isMockMode()) return;
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.allSettled([
      getSellerCatalogCounts(storeId, signal),
      catalogApi.getProductsPage({ storeSlug: slug, publicStorefront: true, inStockOnly: true, limit: 1 }, { signal }),
    ]).then(([owned, published]) => {
      if (signal.aborted) return;
      setRead({ key, counts: {
        ready: owned.status === 'fulfilled' ? owned.value.ready : undefined,
        attention: owned.status === 'fulfilled' ? owned.value.attention : undefined,
        published: published.status === 'fulfilled' ? published.value.total : undefined,
        failed: owned.status === 'rejected' || published.status === 'rejected',
      } });
    });
    return () => controller.abort();
  }, [key, slug, storeId]);
  return read?.key === key ? read.counts : undefined;
}

export function SellerCatalogStatus({ selected, counts, onAttention, onRetry }: {
  selected: number;
  counts?: Counts;
  onAttention?: () => void;
  onRetry: () => void;
}) {
  const rows = [
    { label: 'در فهرست', amount: selected, description: 'کالاهای ذخیره‌شده برای این فروشگاه' },
    { label: 'آماده فروش', amount: counts?.ready, description: 'با قیمت معتبر و دست‌کم یک مدل موجود' },
    { label: 'منتشرشده و قابل خرید', amount: counts?.published, description: 'کالاهای موجود قابل مشاهده برای مهمان' },
    { label: 'نیازمند رسیدگی', amount: counts?.attention, description: 'کالاهای دارای مشکل قیمت، موجودی یا نمایش' },
  ];
  return (
    <section aria-label="وضعیت کالاهای این فروشگاه" className="panel-surface space-y-2 p-3 sm:p-4">
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {rows.map(({ label, amount, description }) => (
          <div key={label} className="rounded-xl bg-brand-bg p-2.5 text-start leading-6">
            <dt className="text-sm font-bold text-brand-deep">{label}</dt>
            <dd className="text-lg font-black text-slate-900">{amount === undefined
              ? <span aria-label="شمارنده هنوز دریافت نشده">—</span> : toPersianDigits(amount)}</dd>
            <dd className="text-xs text-slate-600">{description}</dd>
          </div>
        ))}
      </dl>
      {counts?.failed && <button className="min-h-11 px-2 text-sm font-bold text-brand-deep underline" type="button" onClick={onRetry}>
        تلاش دوباره برای دریافت وضعیت کالاها
      </button>}
      {onAttention && (counts?.attention ?? 0) > 0 && <button type="button" className="min-h-11 px-2 text-sm font-bold text-brand-deep underline"
        onClick={onAttention}>دیدن کالاهای نیازمند رسیدگی</button>}
    </section>
  );
}

export function SellerStoreShare({ href, onRecorded }: { href: string; onRecorded?: () => void }) {
  const { currentStore } = useStore();
  const [message, setMessage] = useState('');
  const url = new URL(href, window.location.origin).href;
  // Two distinct actions: «کپی لینک» only copies, «اشتراک‌گذاری» opens
  // the share sheet (falling back to a copy, labelled as such, where
  // the browser has no share sheet). Only a completed share records the roadmap tick.
  const record = async (doneMessage: string) => {
    const recorded = currentStore?.slug ? await recordStoreLinkShared(currentStore.slug) : false;
    if (recorded) {
      onRecorded?.();
      setMessage(doneMessage);
    } else {
      setMessage(trackingDisabled()
        ? `${doneMessage} به‌خاطر تنظیم حریم خصوصی مرورگرت، اشتراک در نقشهٔ راه ثبت نشد.`
        : `${doneMessage} ثبت اشتراک در نقشهٔ راه انجام نشد؛ بعداً دوباره تلاش کن.`);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setMessage('کپی لینک انجام نشد؛ نشانی را دستی بردار یا از بخش «لینک و کد QR» کپی کن.');
      return;
    }
    setMessage('نشانی فروشگاه کپی شد؛ برای مشتری بفرستش.');
  };
  const share = async () => {
    if (!navigator.share) {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        setMessage('اشتراک‌گذاری مستقیم در این مرورگر نیست و کپی هم انجام نشد؛ نشانی را دستی بردار.');
        return;
      }
      setMessage('اشتراک‌گذاری مستقیم در این مرورگر نیست؛ نشانی فروشگاه کپی شد تا خودت بفرستی.');
      return;
    }
    try {
      await navigator.share({ url });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setMessage('اشتراک‌گذاری انجام نشد؛ با «کپی لینک» نشانی را بردار و بفرست.');
      return;
    }
    await record('لینک فروشگاه به اشتراک گذاشته شد.');
  };
  const action = 'inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-brand-border px-2.5 text-xs font-bold text-brand-deep focus-visible:outline-2 focus-visible:outline-brand';
  return (
    <div className="grid min-w-0 flex-1 gap-2">
      <bdi dir="ltr" className="select-all break-all text-start text-sm font-bold text-brand-deep">{url}</bdi>
      <div className="flex flex-wrap gap-2">
        <a className={action} href={url} target="_blank" rel="noopener noreferrer" aria-label="دیدن فروشگاه عمومی در زبانهٔ جدید"><ExternalLink aria-hidden="true" size={14} /> فروشگاه عمومی</a>
        <button className={action} type="button" onClick={() => void copy()}><Copy aria-hidden="true" size={14} /> کپی لینک</button>
        <button className={action} type="button" onClick={() => void share()}><Share2 aria-hidden="true" size={14} /> اشتراک‌گذاری</button>
      </div>
      <p aria-live="polite" className="text-xs leading-5 text-brand-deep empty:hidden">{message}</p>
    </div>
  );
}
