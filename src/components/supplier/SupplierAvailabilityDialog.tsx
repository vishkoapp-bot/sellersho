import { useId, useState } from 'react';
import { supplierApi, isAmendment, type SupplierProductDto } from '../../services/supplierApi';
import { PanelAction } from '../common/MerchantUI';
import { SupplierDialog } from './SupplierDialog';
import { SupplyDialogTitle } from './SupplierPanel';

export function SupplierAvailabilityDialog({ product, onClose, onQueued }: {
  product: SupplierProductDto;
  onClose: () => void;
  onQueued: () => void;
}) {
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const action = product.isActive === false ? 'فعال‌سازی فروش' : 'توقف فروش';
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await supplierApi.requestEdit(product.id, { isActive: product.isActive === false });
      if (!isAmendment(result)) throw new Error('رسید درخواست دریافت نشد. پیشنهادها را بررسی کنید.');
      onQueued();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ارسال درخواست انجام نشد.');
    } finally { setSaving(false); }
  };
  return <SupplierDialog titleId={titleId} onDismiss={saving ? undefined : onClose}>
    <SupplyDialogTitle id={titleId} title={action} detail={product.title} onClose={onClose} busy={saving} />
    <div className="supply-form">
      <p className="merchant-meta" role="status">{product.isActive === false ? 'تا تأیید سوپرادمین، فروش متوقف می‌ماند.' : 'تا تأیید سوپرادمین، فروش ادامه دارد.'}</p>
      {error && <p role="alert">{error}</p>}
      <div className="supply-between">
        <PanelAction secondary onClick={onClose} disabled={saving} title={saving ? 'در حال ارسال' : undefined}>انصراف</PanelAction>
        <PanelAction pending={saving} onClick={save}>ارسال برای تأیید سوپرادمین</PanelAction>
      </div>
    </div>
  </SupplierDialog>;
}
