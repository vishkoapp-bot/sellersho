import { fa, PanelAction, PanelIssue } from '../common/MerchantUI';
import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Share2 } from 'lucide-react';
import { catalogApi } from '../../services/catalogApi';
import { isMockMode } from '../../services/apiClient';
import { recordStoreLinkShared, trackingDisabled } from '../../services/storeLinkShare';
import { useStore } from '../../context/StoreContext';
import { getSellerCatalogCounts } from '../../services/variantWorkspaceApi';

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
    { label: 'در ویترین', amount: selected },
    { label: 'آمادهٔ فروش', amount: counts?.ready },
    { label: 'قابل خرید', amount: counts?.published },
    { label: 'نیازمند رسیدگی', amount: counts?.attention },
  ];
  return (
    <section aria-label="وضعیت کالاهای این فروشگاه">
      <dl className="merchant-strip shop-catalog-counts">
        {rows.map(({ label, amount }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{amount !== undefined ? fa(amount) : counts?.failed ? 'نامشخص' :
            <span role="status" aria-label="شمارنده هنوز دریافت نشده" className="merchant-placeholder" />}</dd>
        </div>)}
      </dl>
      {counts?.failed && <PanelIssue retry={onRetry}>وضعیت فروش کامل دریافت نشد.</PanelIssue>}
      {onAttention && (counts?.attention ?? 0) > 0 &&
        <button type="button" className="merchant-link" onClick={onAttention}>دیدن کالاهای نیازمند رسیدگی</button>}
    </section>
  );
}

export function SellerStoreShare({ href, onRecorded, primary = false }: { href: string; onRecorded?: () => void; primary?: boolean }) {
  const { currentStore } = useStore();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<'copy' | 'share'>();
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
  const perform = async (kind: 'copy' | 'share') => {
    setPending(kind);
    setMessage('');
    try {
      await (kind === 'copy' ? copy() : share());
    } finally {
      setPending(undefined);
    }
  };
  return <div className="grid min-w-0 flex-1 gap-2">
    <bdi dir="ltr" className="select-all break-all text-start text-sm font-medium">{url}</bdi>
    <div className="flex flex-wrap gap-2">
      <PanelAction pending={pending === 'share'} secondary={!primary} onClick={() => void perform('share')}>
        <Share2 aria-hidden="true" size={16} />{primary ? 'اشتراک‌گذاری لینک فروشگاه' : 'اشتراک‌گذاری'}
      </PanelAction>
      <PanelAction pending={pending === 'copy'} secondary onClick={() => void perform('copy')}>
        <Copy aria-hidden="true" size={16} />کپی لینک
      </PanelAction>
      <a className="merchant-link" href={url} target="_blank" rel="noopener noreferrer" aria-label="دیدن فروشگاه عمومی در زبانهٔ جدید">
        <ExternalLink aria-hidden="true" size={16} /> فروشگاه عمومی
      </a>
    </div>
    <p aria-live="polite" className="merchant-meta empty:hidden">{message}</p>
  </div>;
}
