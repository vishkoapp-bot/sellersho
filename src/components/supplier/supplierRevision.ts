import { catalogApi } from '../../services/catalogApi';
import { supplierApi, supplierStockAuditNote, type SupplierProductVariantDto, type SupplierDetails, type SupplierProductDto, type SupplierProposalDto } from '../../services/supplierApi';

export interface EditTarget {
  product: SupplierProductDto;
  correction?: SupplierProposalDto;
  canManageStock: boolean;
  startAtStock?: boolean;
  admin?: {
    details: SupplierDetails;
    models: SupplierProductVariantDto[];
    photos: { imageUrl: string }[];
    warehouses: typeof supplierApi.getOriginWarehouseOptions;
    publish: (edits: RevisionLine[], active?: boolean) => Promise<void>;
  };

}

export type RevisionLine = { operation: string; changes: Record<string, unknown> };
export type PublishedProduct = Awaited<ReturnType<typeof loadPublishedProduct>>;

export async function loadPublishedProduct(target: EditTarget) {
  const { product, correction, admin } = target;
  const [current, categories, models, photos] = await Promise.all([
    admin ? admin.details : supplierApi.getProductDetails(product.id), catalogApi.getCategories(),
    admin ? admin.models : supplierApi.getVariants(product.id), admin ? admin.photos : supplierApi.getProductImages(product.id),
  ]);
  const details = { ...current };
  const proposed = { ...product };
  const proposedModels = models.map(model => ({ ...model }));
  const removed = new Set<string>();
  const added: typeof proposedModels = [];
  const originalImages: string[] = photos.map(p => p.imageUrl).filter(Boolean);
  if (!originalImages.length && product.imageUrl) originalImages.push(product.imageUrl);
  let images = originalImages;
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
      if (operation === 'gallery' && JSON.stringify(original?.images) === JSON.stringify(originalImages)) {
        images = changes.images as string[];
      } else if (operation === 'details' && original) {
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
      } else if (operation === 'availability' && original === product.isActive) {
        proposed.isActive = !!changes.isActive;
      } else if (operation === 'pricing' && original === product.supplierBaseCost) {
        proposed.supplierBaseCost = Number(changes.new_supplier_base_cost);
      } else if (operation === 'origin' && (original ?? '') === (product.originSupplierWarehouseId ?? '')) {
        proposed.originSupplierWarehouseId = String(changes.supplierWarehouseId);
      } else if (operation === 'supply-option' && original === product.supplyOption) {
        proposed.supplyOption = changes.supply_option as SupplierProductDto['supplyOption'];
      } else if (operation.startsWith('variants/')) {
        const [, id, field] = operation.split('/');
        const row = proposedModels.find(m => m.id === id);
        if (field === 'add' && !row) {
          added.push({ id, spnc: '', variant_name: String(changes.name), stock: Number(changes.stock),
            supplier_base_cost: changes.supplierBaseCost as number | null, selection: changes.selection as Record<string,string>,
            images: changes.images as string[] });
        }
        if (!row || !original) return;
        if (field === 'remove' && !row.is_default && !row.stock && original.name === row.variant_name) removed.add(id);
        if (field === 'gallery' && JSON.stringify(original.images) === JSON.stringify(row.images ?? [])) row.images = changes.images as string[];
        if (field === 'pricing' && original.price === (row.supplier_base_cost ?? null)) {
          row.supplier_base_cost = changes.clear ? null : Number(changes.supplierBaseCost);
        }
        if (field === 'model') {
          if (original.name === row.variant_name) row.variant_name = String(changes.name);
          if (original.active === row.is_active && !row.is_default) row.is_active = !!changes.active;
          if (original.shippingClass === (row.shipping_class ?? null)) row.shipping_class = String(changes.shippingClass ?? '');
          if (original.taxClass === (row.tax_class ?? null)) row.tax_class = String(changes.taxClass ?? '');
          if (changes.isDefault && !original.isDefault && !row.is_default && row.is_active !== false) {
            for (const item of proposedModels) item.is_default = item === row;
          }
        }
        if (field === 'physical') {
          for (const [input, stored, key] of [
            ['weightGrams', 'weight_grams', 'weight'], ['lengthMm', 'length_mm', 'length'],
            ['widthMm', 'width_mm', 'width'], ['heightMm', 'height_mm', 'height'],
          ] as const) {
            if (Object.hasOwn(changes, input) && original[key] === (row[stored] ?? null)) {
              row[stored] = changes[input] as number | null;
            }
          }
        }
        if (field === 'cart-limits' && original.min === (row.min_cart_qty ?? null) && original.max === (row.max_cart_qty ?? null)) {
          row.min_cart_qty = changes.min_cart_qty as number;
          row.max_cart_qty = changes.max_cart_qty as number | null;
        }
        if (field === 'sale' && original.sale === (row.sale_price ?? null)
            && original.from === (row.sale_from ?? null) && original.to === (row.sale_to ?? null)) {
          row.sale_price = changes.salePrice as number | null;
          row.sale_from = (changes.saleFrom ?? null) as string | null;
          row.sale_to = (changes.saleTo ?? null) as string | null;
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
  return { removed, added, originalImages, target, current, details, draft, models, proposed, proposedModels, reason };
}

export function modelOptions(model: SupplierProductVariantDto) {
  return {
    weightGrams: String(model.weight_grams ?? ''), lengthMm: String(model.length_mm ?? ''),
    widthMm: String(model.width_mm ?? ''), heightMm: String(model.height_mm ?? ''),
    min: String(model.min_cart_qty ?? 1), max: String(model.max_cart_qty ?? ''),
    shippingClass: model.shipping_class ?? '', taxClass: model.tax_class ?? '',
    saleEnabled: !!model.sale_price, salePrice: String(model.sale_price ?? ''), saleFrom: model.sale_from ?? '', saleTo: model.sale_to ?? '',
  };
}

export function priceStockDraft({ target, removed, added, proposed: product, proposedModels: models, reason }: PublishedProduct) {
  return {
    price: String(product.supplierBaseCost ?? ''), stock: String(product.stock ?? ''), reason,
    models: [...models, ...added].map(model => ({
      isDefault: !!model.is_default, options: modelOptions(model), removed: removed.has(model.id), images: model.images ?? [], selection: model.selection ?? {},
      id: model.id, name: model.variant_name,
      price: String(model.supplier_base_cost ?? (target.admin ? '' : product.supplierBaseCost ?? '')),
      stock: String(model.stock ?? ''), active: model.is_active !== false,
    })),
  };
}

export type PriceStockDraft = ReturnType<typeof priceStockDraft>;

export function singleSKU({ target: { product }, models }: PublishedProduct) {
  return product.schemaVersion === 2 && models.length === 1 && product.productType !== 'variable'
    && product.productSchema?.type !== 'variable' && !product.productSchema?.attributes?.some(axis => axis.role === 'axis');
}

export function usesModelPrices(source: PublishedProduct, prices: PriceStockDraft) {
  return !source.target.admin && prices.models.some(row => !row.removed);
}

// Match creation's minimum active cost only when the supplier edits prices
// or the active assortment. A stock-only save must never reprice old products.
function revisionBasePrice(source: PublishedProduct, prices: PriceStockDraft) {
  if (!usesModelPrices(source, prices)) return prices.price;
  const changed = prices.models.some((row, i) => {
    const before = source.models[i];
    return !before || row.removed || row.active !== (before.is_active !== false)
      || row.price !== String(before.supplier_base_cost ?? source.target.product.supplierBaseCost ?? '');
  });
  const active = prices.models.filter(row => row.active && !row.removed);
  return changed && active.length ? String(Math.min(...active.map(row => Number(row.price)))) : prices.price;
}

export function revisionLines(source: PublishedProduct, details: SupplierDetails, prices: PriceStockDraft,
                              origin: string, supplyOption: string, images: string[]): RevisionLine[] {
  const { target: { product }, current } = source;
  const edits: RevisionLine[] = [];
  if (JSON.stringify(images) !== JSON.stringify(source.originalImages)) edits.push({ operation: 'gallery', changes: { images } });
  if (Object.entries(details).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(current[k as keyof SupplierDetails]))) {
    edits.push({ operation: 'details', changes: { ...details } });
  }
  if (details.fulfillmentMethod === 'supplier_direct' && origin && origin !== product.originSupplierWarehouseId) {
    edits.push({ operation: 'origin', changes: { supplierWarehouseId: origin } });
  }
  if (supplyOption && supplyOption !== product.supplyOption) {
    edits.push({ operation: 'supply-option', changes: { supply_option: supplyOption } });
  }
  const basePrice = revisionBasePrice(source, prices);
  if (basePrice !== String(product.supplierBaseCost ?? '')) {
    edits.push({ operation: 'pricing', changes: { new_supplier_base_cost: Number(basePrice) } });
  }
  const stockLine = (value: string, initial: number, variantId?: string) => {
    if (value !== String(initial)) edits.push({ operation: 'stock', changes: {
      new_stock: Number(value), expectedStock: initial, reason: source.target.admin ? prices.reason.trim() : supplierStockAuditNote, ...(variantId ? { variantId } : {}),
    } });
  };
  if (source.target.canManageStock && product.schemaVersion !== 2) stockLine(prices.stock, product.stock);
  prices.models.forEach((model, i) => {
    const original = source.models[i];
    const prefix = 'variants/' + model.id + '/';
    if (!original) {
      edits.push({ operation: prefix + 'add', changes: { name: model.name.trim(), stock: Number(model.stock),
        supplierBaseCost: model.price ? Number(model.price) : null, selection: model.selection, images: model.images } });
      return;
    }
    if (model.removed) {
      edits.push({ operation: prefix + 'remove', changes: { remove: true } });
      return;
    }
    if (JSON.stringify(model.images) !== JSON.stringify(original.images ?? [])) {
      edits.push({ operation: prefix + 'gallery', changes: { images: model.images } });
    }
    if (source.target.canManageStock && product.schemaVersion === 2 && original.inventory_mode !== 'legacy') {
      stockLine(model.stock, original.stock, model.id);
    }
    // Keep an inherited cost implicit unless the new base would change it.
    const price = !source.target.admin && original.supplier_base_cost == null && model.price === basePrice ? '' : model.price;
    if (price !== String(original.supplier_base_cost ?? '')) {
      edits.push({ operation: prefix + 'pricing', changes: price ? { supplierBaseCost: Number(price) } : { clear: true } });
    }
    const prior = modelOptions(original);
    const options = model.options;
    const dimensions: Record<string, number | null> = {};
    for (const key of ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'] as const) {
      if (prior[key] !== options[key]) dimensions[key] = options[key] ? Number(options[key]) : null;
    }
    if (Object.keys(dimensions).length) edits.push({ operation: prefix + 'physical', changes: dimensions });
    if (prior.min !== options.min || prior.max !== options.max) {
      edits.push({ operation: prefix + 'cart-limits', changes: {
        min_cart_qty: Number(options.min), max_cart_qty: options.max ? Number(options.max) : null,
      } });
    }
    if (prior.salePrice !== options.salePrice || prior.saleFrom !== options.saleFrom || prior.saleTo !== options.saleTo) {
      edits.push({ operation: prefix + 'sale', changes: options.salePrice ? {
        salePrice: Number(options.salePrice), saleFrom: options.saleFrom || null, saleTo: options.saleTo || null,
      } : { salePrice: null } });
    }
    const promote = model.isDefault && !original.is_default;
    if (promote || model.name !== original.variant_name || model.active !== (original.is_active !== false)
        || options.taxClass !== prior.taxClass || options.shippingClass !== prior.shippingClass) {
      // The server demotes the prior default when its replacement is applied.
      const line = { operation: prefix + 'model', changes: {
        name: model.name.trim(), active: model.active, isDefault: model.isDefault,
        shippingClass: options.shippingClass, taxClass: options.taxClass,
      } };
      if (promote) edits.unshift(line);
      else edits.push(line);
    }
  });
  return edits;
}

export function priceStockIssue(source: PublishedProduct, prices: PriceStockDraft) {
  const sku = source.target.product.schemaVersion === 2;
  const valid = (s: string) => /^\d+$/.test(s) && Number.isSafeInteger(Number(s));
  const badStock = (s: string) => !valid(s) || Number(s) > 2147483647;
  if (!usesModelPrices(source, prices) && (!valid(prices.price) || !Number(prices.price))) return 'قیمت پیشنهادی شما باید بیشتر از صفر باشد.';
  const axes = source.target.product.productSchema?.attributes?.filter(a => a.role === 'axis') ?? [];
  const live = prices.models.filter(row => !row.removed);
  for (const row of prices.models.slice(source.models.length)) {
    if (axes.some(axis => !row.selection[axis.id])) return 'ویژگی‌های مدل جدید را انتخاب کنید.';
    if (live.some(other => other !== row && (other.name.trim() === row.name.trim() ||
      (sku && axes.length && axes.every(axis => other.selection[axis.id] === row.selection[axis.id]))))) return 'نام یا ترکیب مدل تکراری است.';
  }
  for (const { options: o } of live) {
    if (!valid(o.min) || Number(o.min) < 1 || (o.max && (!valid(o.max) || Number(o.max) < Number(o.min)))) return 'حداقل و حداکثر خرید مدل را بررسی کنید.';
    if ([o.weightGrams, o.lengthMm, o.widthMm, o.heightMm, o.salePrice].some(n => n && (!valid(n) || Number(n) < 1))) return 'مقدارهای مدل باید عدد مثبت باشند.';
    if (o.saleEnabled && !o.salePrice) return 'قیمت تخفیف‌دار را وارد کنید یا حراج را غیرفعال کنید.';
    if (o.salePrice && Number(o.salePrice) % 100 !== 0) return 'قیمت تخفیف‌دار باید مضرب ۱۰۰ تومان باشد.';
    if (o.salePrice && o.saleFrom && o.saleTo && Date.parse(o.saleTo) <= Date.parse(o.saleFrom)) return 'پایان تخفیف باید پس از شروع آن باشد.';
  }
  if (live.some(row => !row.name.trim())) return 'نام هر مدل را وارد کنید.';
  if (live.some(row => (row.price || (!source.target.admin && row.active)) && (!valid(row.price) || !Number(row.price)))) {
    return singleSKU(source) ? 'قیمت پیشنهادی شما باید بیشتر از صفر باشد.' : 'برای هر تنوع فعال، قیمت معتبر وارد کنید.';
  }
  if (sku ? live.some(row => badStock(row.stock)) : badStock(prices.stock)) return 'موجودی را با عدد صحیح از صفر تا ۲٬۱۴۷٬۴۸۳٬۶۴۷ وارد کنید.';
  if (source.target.admin && stockChanged(source, prices) && !prices.reason.trim()) return 'علت اصلاح موجودی را وارد کنید.';
}

export function stockChanged({ target: { product }, models }: PublishedProduct, prices: PriceStockDraft) {
  return product.schemaVersion === 2 ? prices.models.some((row, i) => !row.removed && !!models[i] && row.stock !== String(models[i].stock))
    : prices.stock !== String(product.stock);
}
