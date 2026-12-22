import { useCallback } from 'react';
import { loadSellerVariantWorkspace, saveSellerVariantWork } from '../../services/variantWorkspaceApi';
import { VariantWorkspace, type WorkspaceRow } from '../VariantWorkspace';

const issueText = {
  inactive: 'تأمین‌کننده کالا را غیرفعال کرده است. کالای موجود دیگری انتخاب کن.',
  supplier_suspended: 'عرضهٔ این تأمین‌کننده متوقف است. برای بررسی بیشتر با پشتیبانی تماس بگیر.',
  invalid_models: 'مدل قابل فروش پیدا نشد. برای بررسی مدل‌ها با پشتیبانی تماس بگیر.',
  out_of_stock: 'کالا فعلاً موجود نیست. کالای موجود دیگری انتخاب کن.',
  pricing: 'قیمت معتبر در دسترس نیست. وضعیت را با پشتیبانی بررسی کن.',
};

export function SellerVariantWorkspace({
  store, onChanged, attentionOnly, onBack,
}: {
  store: { id: string; slug: string; name?: string };
  onChanged: () => void;
  attentionOnly?: boolean;
  onBack?: () => void;
}) {
  const load = useCallback(async (signal: AbortSignal): Promise<WorkspaceRow[]> => {
    const products = await loadSellerVariantWorkspace(store.id, signal);
    return products.sort((a, b) => a.title.localeCompare(b.title, 'fa')).flatMap<WorkspaceRow>(product => {
      if (!product.variants.length) return product.needsAttention ? [{
        id: 'product:' + product.productId, productId: product.productId, title: product.title,
        name: 'وضعیت کالا', spnc: '', attention: true, available: false, active: true, summary: true,
        issue: product.issue ? issueText[product.issue] : undefined,
      }] : [];
      return product.variants.map(row => ({
        ...row, productId: product.productId, title: product.title, canEditSeller: row.active,
        issue: product.issue ? issueText[product.issue] : !row.active ? 'این مدل غیرفعال است. مدل یا کالای موجود دیگری انتخاب کن.' : undefined,
        attention: product.needsAttention && (!row.active || !row.available || !row.visible),
      }));
    });
  }, [store.id]);
  return <VariantWorkspace role="seller" title={store.name ? 'تنوع‌های ' + store.name : 'تنوع‌های فروشگاه'} load={load} initiallyOpen={attentionOnly} attentionOnly={attentionOnly}
    save={(source, row, field, _attempt, signal) => saveSellerVariantWork(store, source.productId, row, field, signal)}
    onChanged={onChanged} onBack={onBack} />;
}
