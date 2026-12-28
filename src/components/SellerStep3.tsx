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
  return <div className="merchant-sheet mb-4">
    <div className="merchant-links">
      <h3 role="status">«{createdStore.name}» ساخته شد.</h3>
      <button type="button" onClick={onDismiss} aria-label="بستن راهنمای افتتاح فروشگاه" className="merchant-icon"><X size={20} /></button>
    </div>
    <div className="merchant-line">
      <bdi dir="ltr" className="select-all break-all text-start text-sm">{url}</bdi>
      <button type="button" aria-label="کپی نشانی فروشگاه" onClick={copyAddress} className="merchant-icon">
        {copyState === 'copied' ? <Check size={20}/> : <Copy size={20}/>}
      </button>
    </div>
    <p role="status" className="merchant-meta">
      {copyState === 'idle' && 'اولین کالاهایت را انتخاب و ذخیره کن.'}
      {copyState === 'copied' && 'نشانی فروشگاه کپی شد.'}
      {copyState === 'manual' && 'نشانی را لمس و نگه دار و «کپی» را انتخاب کن.'}
    </p>
  </div>;
};
