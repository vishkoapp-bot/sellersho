import { sellerShareUrl } from '../utils/routing';
import React, { useState } from 'react';
import { Store as StoreType } from '../types';
import { Check, Copy, X } from 'lucide-react';

interface SellerStep3Props {
  createdStore: StoreType;
  onDismiss: () => void;
}

export const SellerStep3: React.FC<SellerStep3Props> = ({ createdStore, onDismiss }) => {
  const url = sellerShareUrl(createdStore);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }
  return (
    <div className="mb-3 grid min-w-0 gap-2 rounded-xl border border-brand-border bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
      <div className="flex items-start gap-2">
        <button type="button" onClick={onDismiss} aria-label="بستن راهنمای افتتاح فروشگاه" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-brand-deep hover:bg-brand-soft"><X size={17} /></button>
        <div className="min-w-0">
      <h4 role="status" className="break-words text-base font-extrabold leading-8 text-[var(--shop-ink,#172d26)]">
        «{createdStore.name}» ساخته شد.
      </h4>
      <p className="text-sm leading-7 text-[var(--shop-muted,#4f6359)]">
        اولین کالاهایت را انتخاب و ذخیره کن.
      </p></div></div>
      <div className="flex items-center gap-2 rounded-xl border border-[var(--shop-line,#dde2d7)] bg-[var(--shop-bg,#f8f6ef)] p-1.5 ps-3 text-[var(--shop-forest,#164638)]" dir="ltr">
        <bdi dir="ltr" className="min-w-0 flex-1 select-all break-all text-left text-sm leading-6">{url}</bdi>
        <button type="button" aria-label="کپی نشانی فروشگاه" onClick={copyAddress}
          className="grid size-11 shrink-0 place-items-center rounded-lg border border-[var(--shop-line,#dde2d7)] bg-white">
          {copyState === 'copied' ? <Check size={18}/> : <Copy size={18}/>}
        </button>
      </div>
      <p role="status" className="text-xs leading-6 text-[var(--shop-forest,#164638)]">
        {copyState === 'copied' && 'نشانی فروشگاه کپی شد.'}
        {copyState === 'manual' && 'نشانی را لمس و نگه دار و «کپی» را انتخاب کن.'}
      </p>
    </div>
  );
};
