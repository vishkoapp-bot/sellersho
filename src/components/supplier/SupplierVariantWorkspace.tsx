import { useId, useMemo, useState } from 'react';
import { Warehouse } from 'lucide-react';
import type { SupplierSession } from '../../types';
import { isAmendment, pendingAmendmentMessage, supplierApi } from '../../services/supplierApi';
import { loadSupplierVariantWorkspace, saveSupplierVariantWork } from '../../services/variantWorkspaceApi';
import { supplierVariantBatchRecovery } from '../../services/supplierVariantBatch';
import { VariantWorkspace, type WorkspaceRow } from '../VariantWorkspace';
import { RetiredPrintedCodesPanel } from './RetiredPrintedCodesPanel';
import { SupplierDialog } from './SupplierDialog';
import { SupplyDialogTitle, SupplierResourceState } from './SupplierPanel';
import { PanelAction } from '../common/MerchantUI';
import { useSupplierResource } from './useSupplierResource';

function OriginWarehouseDialog({ row, onClose, onSaved }: {
  row: WorkspaceRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const warehouses = useSupplierResource(supplierApi.getOriginWarehouseOptions);
  const [pending, setPending] = useState(false);
  const [choice, setChoice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const options = warehouses.data ?? [];
  const selected = choice ?? (options.some(item => item.id === row.originWarehouseId)
    ? row.originWarehouseId : options.find(item => item.isDefault)?.id) ?? '';
  const save = async () => {
    if (saving || !selected || !options.some(item => item.id === selected)) return;
    setSaving(true);
    setError('');
    try {
      if (isAmendment(await supplierApi.updateProductOrigin(row.productId, selected))) { setPending(true); return; }
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ذخیرهٔ مبدأ انجام نشد.');
    } finally {
      setSaving(false);
    }
  };
  if (pending) return <SupplierDialog titleId={id} onDismiss={onClose}>
    <p id={id} role="status">{pendingAmendmentMessage}</p>
    <button type="button" onClick={onClose}>بستن</button>
  </SupplierDialog>;
  return <SupplierDialog titleId={id} onDismiss={saving ? undefined : onClose}>
    <SupplyDialogTitle id={id} title="انبار مبدأ کالا" detail={row.title} onClose={onClose} busy={saving} />
    <SupplierResourceState loading={warehouses.loading} error={warehouses.error} retry={warehouses.reload} />
    {!warehouses.loading && !warehouses.error && (options.length > 0 ? <>
      <label className="block text-sm font-bold">انبار مبدأ
        <select value={selected} onChange={event => setChoice(event.target.value)} disabled={saving} title={saving ? 'در حال ثبت مبدأ…' : undefined}
          className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus-visible:ring-2 focus-visible:ring-brand">
          <option value="">انتخاب انبار</option>
          {options.map(item => <option value={item.id} key={item.id}>{item.name} · {item.cityName}{item.isDefault ? ' (پیش‌فرض)' : ''}</option>)}
        </select>
      </label>
      <p className="my-3 text-xs leading-6 text-slate-600">انبار مبدأ برای همهٔ تنوع‌های این کالا ذخیره می‌شود.</p>
      {error && <p role="alert" className="mb-2 text-sm text-rose-700">{error}</p>}
      <PanelAction pending={saving} onClick={() => void save()}
        reason={!selected ? 'انبار مبدأ را انتخاب کن.' : selected === row.originWarehouseId ? 'این انبار، مبدأ فعلی کالا است.' : undefined}>
        ذخیرهٔ انبار مبدأ
      </PanelAction>
    </> : <p className="text-sm leading-7 text-slate-700">انبار فعالی وجود ندارد. ابتدا یک انبار از بخش «انبارهای من» ثبت کن. <button type="button" onClick={warehouses.reload}>بررسی دوباره</button></p>)}
  </SupplierDialog>;
}

async function load(signal: AbortSignal): Promise<WorkspaceRow[]> {
  const rows = await loadSupplierVariantWorkspace(signal);
  return rows.map(row => ({
    ...row,
    stock: row.sellable,
    dimensions: row.lengthMm != null && row.widthMm != null && row.heightMm != null
      ? [row.lengthMm, row.widthMm, row.heightMm].join("×") : null,
    attention: !row.active || row.sellable <= 5 || row.pendingCost != null,
  }));
}

export function SupplierVariantWorkspace({
  session, onChanged,
}: {
  session?: Pick<SupplierSession, 'supplierId' | 'token'> | null;
  onChanged: () => void;
}) {
  const recovery = useMemo(() => supplierVariantBatchRecovery(session), [session]);
  const [origin, setOrigin] = useState<{ row: WorkspaceRow; refresh: () => void }>();
  return <><VariantWorkspace key={recovery?.scope} role="supplier" title="موجودی و قیمت پیشنهادی شما تنوع‌ها"
    load={load} save={saveSupplierVariantWork} recovery={recovery} onChanged={onChanged}
    renderOrigin={(row, refresh) => <button type="button" onClick={() => setOrigin({ row, refresh })}
      aria-label={(row.originWarehouseId && !row.stockOriginRequired ? 'تغییر' : 'تعیین') + ' انبار مبدأ ' + row.title + ' · ' + row.name}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-brand-border px-3 text-xs font-bold text-brand-deep hover:bg-brand-bg">
      <Warehouse size={16} aria-hidden="true" /> {row.originWarehouseId && !row.stockOriginRequired ? 'تغییر انبار مبدأ' : 'تعیین انبار مبدأ'}
    </button>}
    renderRetired={(codes, acknowledge) => <RetiredPrintedCodesPanel codes={codes} onAcknowledge={acknowledge} />} />
    {origin && <OriginWarehouseDialog row={origin.row} onSaved={origin.refresh} onClose={() => setOrigin(undefined)} />}
  </>;
}
