import React, { useState } from 'react';
import type { ProductSchema } from '../../types/productSchema';
import type { DraftProductSKU } from '../../services/productModel';
import { buildStructuralCorrection, correctionPermissions, proposalDraftRows } from '../../utils/productReview';
import { SupplierProductDefinitionEditor } from './SupplierProductDefinitionEditor';
import { HelpExplainer } from '../common/HelpExplainer';

interface Props {
  proposal: any;
  fields: { field_key: string; decision: string }[];
  busy?: boolean;
  reviewer?: boolean;
  onPatch: (patch: Record<string, any>, error: string) => void;
}

export function SupplierProductStructuralCorrection({ proposal, fields, reviewer = false, busy = false, onPatch }: Props) {
  const [schema, setSchema] = useState<ProductSchema>(() => structuredClone(proposal.productSchema));
  const [rows, setRows] = useState<DraftProductSKU[]>(() => proposalDraftRows(proposal));
  const [failure, setFailure] = useState('');
  // In review mode only the two structural groups can be replaced here.
  // Existing quantities and prices have their own inline decision controls.
  const permissions = correctionPermissions(proposal, fields, reviewer);
  const commit = (nextSchema: ProductSchema, nextRows: DraftProductSKU[]) => {
    setSchema(nextSchema);
    setRows(nextRows);
    try {
      const patch = buildStructuralCorrection(proposal, fields, nextSchema, nextRows, reviewer);
      setFailure('');
      onPatch(patch, '');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'اصلاحات ساختاری معتبر نیست.';
      setFailure(message);
      onPatch({}, message);
    }
  };
  return <fieldset disabled={busy} title={busy ? 'در حال ثبت اصلاحات…' : undefined} className="supply-form" aria-label="اصلاح ساختار و ترکیب‌های محصول">
    <legend className="merchant-line">اصلاح ساختار و مدل‌ها
      <HelpExplainer title="اصلاح ساختار و مدل‌ها" text={reviewer ? "پس از ذخیره، موارد تغییرکرده را دوباره بررسی کنید." : "فقط موارد ردشده قابل تغییرند. قیمت و موجودی تأییدشدهٔ مدل‌های قبلی حفظ می‌شود. برای مدل‌های جدید، قیمت و موجودی را وارد کنید."} />
    </legend>
    {permissions.attributeListEditable && <label className="supply-field">نوع محصول
      <select aria-label="اصلاح نوع محصول" value={schema.type}
        onChange={event => {
          const type = event.target.value as 'simple' | 'variable';
          commit({ ...schema, type }, rows);
        }}><option value="simple">تکی</option><option value="variable">متغیر</option></select>
    </label>}
    <SupplierProductDefinitionEditor categorySlug={proposal.categorySlug ?? proposal.category ?? null}
      productType={schema.type} schema={schema} rows={rows}
      onSchema={next => commit(next, rows)} onRows={next => commit(schema, next)}
      brand={proposal.brand ?? ''} noBrand={!!proposal.noBrand} onBrand={() => {}} onNoBrand={() => {}}
      hideBrand schemaEditable={permissions.schemaEditable}
      attributeListEditable={permissions.attributeListEditable} canEditAttribute={permissions.attributeEditable}
      skuStructureEditable={permissions.variantsEditable} canEditSKUValue={permissions.canEditSKUValue} canEditSKUSelection={permissions.canEditSKUSelection} />
    {!permissions.variantsEditable && <p className="merchant-meta">ساختار ترکیب‌ها در این مرحله قفل است.</p>}
    {failure && <p role="alert">{failure}</p>}
  </fieldset>;
}
