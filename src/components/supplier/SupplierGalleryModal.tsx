import React, { useCallback, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon, Plus, Star, Trash2 } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierApi } from '../../services/supplierApi';
import { SupplierDialog } from './SupplierDialog';
import { SupplyDialogTitle, SupplierResourceState } from './SupplierPanel';
import { PanelAction, fa } from '../common/MerchantUI';
import { FallbackImage } from '../common/FallbackImage';
import { useSupplierResource } from './useSupplierResource';

const MAX_IMAGES = 8;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const imageAction = 'grid min-h-11 place-items-center rounded-lg bg-white text-slate-700 hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40';

export const SupplierGalleryModal: React.FC<{
  productId: string;
  productTitle: string;
  onClose: () => void;
  onChanged?: () => void;
}> = ({ productId, productTitle, onClose, onChanged }) => {
  const { toPersianDigits } = useStore();
  const load = useCallback(() => supplierApi.getProductImages(productId), [productId]);
  const gallery = useSupplierResource(load);
  const images = gallery.data ?? [];
  const [busy, setBusy] = useState(false);
  const [confirmImageId, setConfirmImageId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const inProgress = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const changeGallery = async (
    change: () => Promise<unknown>,
    updatedText: string,
    reviewText: string,
    failedText: string,
  ) => {
    if (inProgress.current) return;
    inProgress.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await change();
      await gallery.reload();
      const pending = typeof result === 'object' && result !== null && 'pendingReview' in result && result.pendingReview === true;
      setNotice({ text: pending ? reviewText : updatedText, error: false });
      onChanged?.();
    } catch (cause: unknown) {
      setNotice({ text: cause instanceof Error ? cause.message : failedText, error: true });
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  };

  const handleFiles = (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (fileRef.current) fileRef.current.value = '';
    if (list.length === 0) return;
    if (images.length + list.length > MAX_IMAGES) {
      setNotice({ text: `حداکثر ${toPersianDigits(MAX_IMAGES)} تصویر برای هر کالا مجاز است.`, error: true });
    } else if (list.some(file => !ALLOWED_TYPES.includes(file.type))) {
      setNotice({ text: 'فرمت تصویر باید JPG، PNG یا WEBP باشد.', error: true });
    } else if (list.some(file => file.size > 5 * 1024 * 1024)) {
      setNotice({ text: 'حجم هر تصویر باید حداکثر ۵ مگابایت باشد.', error: true });
    } else {
      void changeGallery(() => supplierApi.uploadProductImages(productId, list),
        `${toPersianDigits(list.length)} تصویر به گالری اضافه شد.`, 'تصاویر برای بازبینی ارسال شدند.', 'بارگذاری تصاویر انجام نشد.');
    }
  };

  const moveImage = (index: number, step: number) => {
    const target = index + step;
    if (target < 0 || target >= images.length) return;
    const order = images.map(image => image.id);
    [order[index], order[target]] = [order[target], order[index]];
    void changeGallery(() => supplierApi.reorderProductImages(productId, order),
      'ترتیب تصاویر ذخیره شد.', 'درخواست تغییر ترتیب تصاویر برای بازبینی ارسال شد.', 'ترتیب تصاویر ذخیره نشد.');
  };

  const selectCover = (id: string) => void changeGallery(() => supplierApi.setProductCoverImage(productId, id),
    'تصویر شاخص تغییر کرد.', 'درخواست تغییر تصویر شاخص برای بازبینی ارسال شد.', 'تصویر شاخص تغییر نکرد.');

  const removeImage = (id: string) => {
    setConfirmImageId(null);
    void changeGallery(() => supplierApi.deleteProductImage(productId, id),
      'تصویر حذف شد.', 'درخواست حذف تصویر برای بازبینی ارسال شد.', 'تصویر حذف نشد.');
  };

  const busyReason = busy ? 'در حال ذخیرهٔ تغییر گالری…' : undefined;
  return (
    <SupplierDialog titleId="supplier-gallery-title" wide onDismiss={busy ? undefined : onClose}>
      <SupplyDialogTitle id="supplier-gallery-title" help="تصویر اول در فهرست کالاها نمایش داده می‌شود. از فلش‌ها برای جابه‌جایی تصاویر استفاده کن. فرمت‌های JPG، PNG و WEBP تا ۵ مگابایت پذیرفته می‌شوند." title="گالری تصاویر" detail={productTitle} onClose={onClose} busy={busy} />
      <div className="space-y-4">
        <SupplierResourceState loading={gallery.loading && !gallery.data} error={gallery.error} retry={gallery.reload} />
        {busy && <p role="status" className="rounded-lg bg-brand-bg p-3 text-sm text-brand-deep">در حال ذخیرهٔ تغییر گالری…</p>}
        {notice && <p role={notice.error ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${notice.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>}
        {!gallery.error && gallery.data && (
          <>
            <div className="supply-between">
              <p className="merchant-meta">{fa(images.length)} از {fa(MAX_IMAGES)} تصویر</p>
              {images.length < MAX_IMAGES && <PanelAction pending={busy} secondary={!!confirmImageId} onClick={() => fileRef.current?.click()}>
                <Plus aria-hidden size={16} />افزودن تصویر
              </PanelAction>}
            </div>
            {images.length === 0 ? <div>
              <p role="status">هنوز تصویری ثبت نشده است.</p>
              <p className="merchant-meta">اولین تصویری که اضافه کنی، تصویر شاخص می‌شود.</p>
            </div> : <ul className="supply-rows" aria-label="تصاویر گالری">
              {images.map((image, index) => {
                const number = toPersianDigits(index + 1);
                return <li key={image.id} className="supply-gallery-row">
                  <div className="supply-photo">
                    <FallbackImage srcs={[image.imageUrl]} alt={`تصویر ${number} از ${productTitle}`} loading="lazy"
                      fallback={<ImageIcon size={20} aria-label="تصویر در دسترس نیست" />} />
                  </div>
                  <div className="supply-form">
                    <strong>{index === 0 ? 'تصویر شاخص' : 'تصویر ' + number}</strong>
                    <div className="merchant-line" role="group" aria-label={`عملیات تصویر ${number}`}>
                      {images.length > 1 && <>
                        <button type="button" disabled={busy || index === 0} onClick={() => moveImage(index, -1)} aria-label={`انتقال تصویر ${number} به قبل`}
                          title={busyReason || (index === 0 ? 'اولین تصویر است.' : 'انتقال به قبل')} className={imageAction}><ChevronRight size={20} aria-hidden /></button>
                        <button type="button" disabled={busy || index === images.length - 1} onClick={() => moveImage(index, 1)} aria-label={`انتقال تصویر ${number} به بعد`}
                          title={busyReason || (index === images.length - 1 ? 'آخرین تصویر است.' : 'انتقال به بعد')} className={imageAction}><ChevronLeft size={20} aria-hidden /></button>
                      </>}
                      {index > 0 && <button type="button" disabled={busy} onClick={() => selectCover(image.id)} aria-label={`انتخاب تصویر ${number} به‌عنوان شاخص`}
                        title={busyReason || 'انتخاب به‌عنوان شاخص'} className={imageAction}><Star size={20} aria-hidden /></button>}
                      <button type="button" disabled={busy || images.length === 1} onClick={() => setConfirmImageId(image.id)} aria-label={`حذف تصویر ${number}`}
                        title={busyReason || (images.length === 1 ? 'ابتدا تصویر دیگری اضافه کنید.' : 'حذف تصویر')} className={imageAction}><Trash2 size={20} aria-hidden /></button>
                    </div>
                  </div>
                </li>;
              })}
            </ul>}
          </>
        )}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={event => handleFiles(event.target.files)} />
      </div>
      {confirmImageId && (
        <SupplierDialog titleId="supplier-delete-image-title" onDismiss={() => setConfirmImageId(null)}>
          <h3 id="supplier-delete-image-title" className="text-base font-bold">تصویر حذف شود؟</h3>
          <p className="mt-2 text-sm leading-7 text-slate-700">این تصویر از گالری «{productTitle}» برداشته می‌شود.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => setConfirmImageId(null)} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-bold focus-visible:ring-2 focus-visible:ring-brand">انصراف</button>
            <PanelAction onClick={() => removeImage(confirmImageId)}>تأیید حذف تصویر</PanelAction>
          </div>
        </SupplierDialog>
      )}
    </SupplierDialog>
  );
};
