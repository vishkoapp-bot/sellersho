import React, { useCallback, useEffect, useRef } from 'react';
import { apiRequest } from '../../services/apiClient';
import type { EditTarget } from '../supplier/supplierRevision';
import { SupplierProposeForm } from '../supplier/SupplierProposeForm';
import { useSupplierResource } from '../supplier/useSupplierResource';
import { PanelAction, PanelLoading, PanelIssue } from '../common/MerchantUI';

type AdminData = NonNullable<EditTarget['admin']>;
type Response = {
  snapshot: Pick<AdminData, 'details' | 'models' | 'photos'> & { product: EditTarget['product']; version: string };
  warehouses: Awaited<ReturnType<AdminData['warehouses']>>;
  warranties: { id: string; name: string }[];
};

export default function AdminProductEditor({ id, cancel, saved }: {
  id: string; cancel: () => void; saved: () => void;
}) {
  const url = '/admin/product-editor/' + encodeURIComponent(id);
  const read = useCallback(() => apiRequest<Response>(url, { auth: true }), [url]);
  const { data, loading, error, reload } = useSupplierResource(read);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.scrollIntoView({ block: 'start' }); }, [id]);
  const back = <PanelAction secondary onClick={cancel}>بازگشت به کاتالوگ</PanelAction>;
  return <div data-merchant="" ref={top} className="admin-product-editor supply-products min-w-0 scroll-mt-24">
    {loading ? <PanelLoading rows={5} label="دریافت نسخهٔ فعلی کالا" /> :
      !data || error ? <>{back}<PanelIssue retry={reload}>{error || 'اطلاعات کالا دریافت نشد.'}</PanelIssue></> :
      <SupplierProposeForm warranties={data.warranties} returnAction={back} onSubmitted={saved} onChallengeSubmitted={cancel}
        edit={{
          product: data.snapshot.product, canManageStock: !!data.snapshot.product.supplierId,
          admin: {
            ...data.snapshot, warehouses: async () => data.warehouses,
            publish: async (edits, isActive) => {
              const result = await apiRequest<{ id: string; saved: boolean }>(url, {
                auth: true, method: 'PUT', body: JSON.stringify({ edits, isActive, version: data.snapshot.version }),
              });
              if (result.id !== id || result.saved !== true) throw new Error('ذخیرهٔ تغییرات تأیید نشد. نسخهٔ فعلی را دوباره بررسی کنید.');
              saved();
            },
          },
        }} />}
  </div>;
}
