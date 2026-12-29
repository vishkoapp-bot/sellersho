import { catalogApi } from '../../services/catalogApi';
import { supplierApi, type SupplierDetails, type SupplierProductDto, type SupplierProposalDto } from '../../services/supplierApi';

export interface EditTarget {
  product: SupplierProductDto;
  correction?: SupplierProposalDto;
  canManageStock: boolean;
  onGallery: () => void;
  onModels: () => void;
}

export type RevisionLine = { operation: string; changes: Record<string, unknown> };
export type PublishedProduct = Awaited<ReturnType<typeof loadPublishedProduct>>;

export async function loadPublishedProduct(target: EditTarget) {
  const { product, correction } = target;
  const [current, categories, models, photos] = await Promise.all([
    supplierApi.getProductDetails(product.id), catalogApi.getCategories(),
    supplierApi.getVariants(product.id), supplierApi.getProductImages(product.id),
  ]);
  const details = { ...current };
  const proposed = { ...product };
  const proposedModels = models.map(model => ({ ...model }));
  let reason = '';
  // Match each rejected change to the published value it originally replaced.
  // Keep newer values, even if another request changed the same model.
  if (correction?.previous && typeof correction.previous === 'object' && correction.changes) {
    const previous = correction.previous as Record<string, unknown>;
    const before = Array.isArray(previous.edits) ? previous.edits : [];
    const edits: RevisionLine[] = Array.isArray(correction.changes.edits) ? correction.changes.edits
      : [{ operation: 'details', changes: correction.changes }];
    edits.forEach(({ operation, changes }, index) => {
      const original = correction.operation === 'details' ? previous : before[index]?.changes;
      if (operation === 'details' && original) {
        for (const [key, value] of Object.entries(current)) {
          if (Object.hasOwn(changes, key) && JSON.stringify(original[key]) === JSON.stringify(value)) {
            Object.assign(details, { [key]: changes[key] });
          }
        }
      } else if (operation === 'stock' && target.canManageStock) {
        const row = changes.variantId ? proposedModels.find(m => m.id === changes.variantId) : proposed;
        if (row && original?.stock === row.stock && typeof changes.new_stock === 'number') {
          row.stock = changes.new_stock;
          reason = String(changes.reason ?? '');
        }
      } else if (operation === 'pricing' && original === product.supplierBaseCost) {
        proposed.supplierBaseCost = Number(changes.new_supplier_base_cost);
      } else if (operation === 'origin' && (original ?? '') === (product.originSupplierWarehouseId ?? '')) {
        proposed.originSupplierWarehouseId = String(changes.supplierWarehouseId);
      } else if (operation === 'supply-option' && original === product.supplyOption) {
        proposed.supplyOption = changes.supply_option as SupplierProductDto['supplyOption'];
      } else if (operation.startsWith('variants/') && original) {
        const [, id, field] = operation.split('/');
        const row = proposedModels.find(m => m.id === id);
        if (!row) return;
        if (field === 'pricing' && original.price === (row.supplier_base_cost ?? null)) {
          row.supplier_base_cost = changes.clear ? null : Number(changes.supplierBaseCost);
        }
        if (field === 'model') {
          if (original.name === row.variant_name) row.variant_name = String(changes.name);
          if (original.active === row.is_active && !row.is_default) row.is_active = !!changes.active;
        }
      }
    });
  }
  const path = [];
  let node = categories.find(c => c.slug === details.categorySlug);
  while (node && path.length < categories.length) {
    const { id, title, slug, parentId } = node;
    path.unshift({ id, title, slug });
    node = parentId ? categories.find(c => c.id === parentId) : undefined;
  }
  const leaf = path.at(-1);
  const category = leaf ? { ...leaf, path, pathDisplay: path.map(item => item.title).join(' / '),
    isLeaf: !categories.some(c => c.parentId === leaf.id) } : null;
  const images: string[] = photos.map(p => p.imageUrl).filter(Boolean);
  if (!images.length && product.imageUrl) images.push(product.imageUrl);
  // The proposal form shows centimetres. A single decimal preserves every stored millimetre.
  const cm = (value: number) => value ? String(value / 10) : '';
  const draft = {
    title: details.title, brand: details.brand, noBrand: !details.brand, warranty: details.warranty,
    category, selectedNicheIds: details.nicheIds, description: details.description,
    prepDays: String(details.preparationDays), fulfillment: details.fulfillmentMethod,
    warehouseId: proposed.originSupplierWarehouseId ?? '', isOriginal: details.isOriginal,
    weightGrams: String(details.weightGrams || ''), lengthCm: cm(details.lengthMm), widthCm: cm(details.widthMm),
    heightCm: cm(details.heightMm), packLengthCm: cm(details.packagingLengthMm),
    packWidthCm: cm(details.packagingWidthMm), packHeightCm: cm(details.packagingHeightMm), images,
  };
  return { target, current, details, draft, models, proposed, proposedModels, reason };
}

export function priceStockDraft({ proposed: product, proposedModels: models, reason }: PublishedProduct) {
  return {
    price: String(product.supplierBaseCost ?? ''), stock: String(product.stock ?? ''), reason,
    models: models.map(model => ({
      id: model.id, name: model.variant_name, price: String(model.supplier_base_cost ?? ''),
      stock: String(model.stock ?? ''), active: model.is_active !== false,
    })),
  };
}

export type PriceStockDraft = ReturnType<typeof priceStockDraft>;

export function revisionLines(source: PublishedProduct, details: SupplierDetails, prices: PriceStockDraft,
                              origin: string, supplyOption: string): RevisionLine[] {
  const { target: { product }, current } = source;
  const edits: RevisionLine[] = [];
  if (Object.entries(details).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(current[k as keyof SupplierDetails]))) {
    edits.push({ operation: 'details', changes: { ...details } });
  }
  if (details.fulfillmentMethod === 'supplier_direct' && origin && origin !== product.originSupplierWarehouseId) {
    edits.push({ operation: 'origin', changes: { supplierWarehouseId: origin } });
  }
  if (supplyOption && supplyOption !== product.supplyOption) {
    edits.push({ operation: 'supply-option', changes: { supply_option: supplyOption } });
  }
  if (prices.price !== String(product.supplierBaseCost ?? '')) {
    edits.push({ operation: 'pricing', changes: { new_supplier_base_cost: Number(prices.price) } });
  }
  const stockLine = (value: string, initial: number, variantId?: string) => {
    if (value !== String(initial)) edits.push({ operation: 'stock', changes: {
      new_stock: Number(value), expectedStock: initial, reason: prices.reason.trim(), ...(variantId ? { variantId } : {}),
    } });
  };
  if (source.target.canManageStock && product.schemaVersion !== 2) stockLine(prices.stock, product.stock);
  prices.models.forEach((model, i) => {
    const original = source.models[i];
    const prefix = 'variants/' + model.id + '/';
    if (source.target.canManageStock && product.schemaVersion === 2 && original.inventory_mode !== 'legacy') {
      stockLine(model.stock, original.stock, model.id);
    }
    if (model.price !== String(original.supplier_base_cost ?? '')) {
      edits.push({ operation: prefix + 'pricing', changes: model.price ? { supplierBaseCost: Number(model.price) } : { clear: true } });
    }
    if (model.name !== original.variant_name || model.active !== (original.is_active !== false)) {
      edits.push({ operation: prefix + 'model', changes: {
        name: model.name.trim(), active: model.active, isDefault: !!original.is_default,
        shippingClass: original.shipping_class ?? '', taxClass: original.tax_class ?? '',
      } });
    }
  });
  return edits;
}

export function priceStockIssue(source: PublishedProduct, prices: PriceStockDraft) {
  const sku = source.target.product.schemaVersion === 2;
  const valid = (s: string) => /^\d+$/.test(s) && Number.isSafeInteger(Number(s));
  const badStock = (s: string) => !valid(s) || Number(s) > 2147483647;
  if (!valid(prices.price) || !Number(prices.price)) return 'قیمت عمده باید بیشتر از صفر باشد.';
  if (prices.models.some(row => !row.name.trim())) return 'نام هر مدل را وارد کنید.';
  if (prices.models.some(row => row.price && (!valid(row.price) || !Number(row.price)))) return 'قیمت مدل را اصلاح کنید یا برای استفاده از قیمت کالا خالی بگذارید.';
  if (sku ? prices.models.some(row => badStock(row.stock)) : badStock(prices.stock)) return 'موجودی را با عدد صحیح از صفر تا ۲٬۱۴۷٬۴۸۳٬۶۴۷ وارد کنید.';
  if (stockChanged(source, prices) && !prices.reason.trim()) return 'علت اصلاح موجودی را وارد کنید.';
}

export function stockChanged({ target: { product }, models }: PublishedProduct, prices: PriceStockDraft) {
  return product.schemaVersion === 2 ? prices.models.some((row, i) => row.stock !== String(models[i].stock))
    : prices.stock !== String(product.stock);
}
