import type { PendingApprovalItem } from '../../types';
import { fa } from '../common/MerchantUI';
import { reviewImageSource } from '../supplier/SupplierReviewImages';

type Fields = Record<string, unknown>;
type Row = { field: string; before: unknown; after: unknown; caption?: string };
type Group = { title: string; rows: Row[]; reason?: string; variant?: string };
const object = (v: unknown): Fields => v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {};
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const has = (o: Fields, key: string) => Object.hasOwn(o, key);
const names: Record<string, string> = {
  details: 'مشخصات کالا', pricing: 'قیمت عمده', availability: 'وضعیت فروش', stock: 'موجودی',
  origin: 'مبدأ ارسال', 'supply-option': 'زمان تأمین', model: 'مشخصات تنوع', add: 'افزودن تنوع',
  remove: 'حذف تنوع', gallery: 'تصاویر', physical: 'وزن و ابعاد تنوع', sale: 'تخفیف تنوع',
  'cart-limits': 'محدودیت خرید', variants: 'افزودن تنوع',
};
const keys: Record<string, string> = {
  price: 'supplierBaseCost', new_supplier_base_cost: 'supplierBaseCost', supplier_base_cost: 'supplierBaseCost',
  new_stock: 'stock', variant_name: 'name', supply_option: 'supplyOption', min_cart_qty: 'min',
  max_cart_qty: 'max', salePrice: 'sale', saleFrom: 'from', saleTo: 'to', sale_price: 'sale', sale_from: 'from', sale_to: 'to',
  weight: 'weightGrams', length: 'lengthMm', width: 'widthMm', height: 'heightMm',
  weight_grams: 'weightGrams', length_mm: 'lengthMm', width_mm: 'widthMm', height_mm: 'heightMm',
};
const captions: Record<string, string> = {
  min: 'حداقل خرید', max: 'حداکثر خرید', sale: 'قیمت تخفیف‌دار (تومان)', from: 'شروع تخفیف', to: 'پایان تخفیف',
  images: 'تصاویر', supplierWarehouseId: 'انبار مبدأ', supplierBaseCost: 'قیمت عمده (تومان)', productIds: 'کالاها',
  packagingLengthMm: 'طول بسته (میلی‌متر)', packagingWidthMm: 'عرض بسته (میلی‌متر)', packagingHeightMm: 'ارتفاع بسته (میلی‌متر)',
};
const normalized = (value: unknown) => Object.fromEntries(Object.entries(object(value))
  .map(([k, v]) => [has(keys, k) ? keys[k] : k, v]));

function gallery(previous: unknown, changes: Fields, path: string[], method: unknown) {
  const prior = array(previous).map(object);
  const id = path[path.indexOf('images') + 1];
  const urls = prior.map(v => v.imageUrl);
  if (method === 'POST' || changes.imageUrls) return [...urls, ...array(changes.imageUrls)];
  if (id === 'reorder') return array(changes.orderedIds).map(key => prior.find(v => v.id === key)?.imageUrl);
  const rest = prior.filter(v => v.id !== id).map(v => v.imageUrl);
  return path.at(-1) === 'cover' ? [prior.find(v => v.id === id)?.imageUrl, ...rest] : rest;
}

export function amendmentGroups(request: Fields): Group[] {
  const baseline = array(object(request.previous).edits);
  const edits = request.operation === 'revision' ? array(object(request.changes).edits) : [request];
  return edits.flatMap((entry, i) => {
    const line = object(entry);
    const previous = request.operation === 'revision' ? object(baseline[i]).changes : request.previous;
    const path = String(line.operation ?? '').split('/');
    const kind = path.at(-1) ?? '';
    const before = normalized(previous);
    const after = normalized(line.changes);
    const variant = String((path[0] === 'variants' && path.length > 2 ? path[1] : after.variantId) || '');
    const model = before.name ?? after.name;
    const group: Group = {
      title: (path.includes('images') ? 'تصاویر' : has(names, kind) ? names[kind] : String(request.action || 'تغییر کالا')) +
        (model ? ' · ' + model : ''), rows: [],
      reason: typeof after.reason === 'string' ? after.reason : undefined, variant,
    };
    if (path.includes('images')) {
      before.images = array(previous).map(v => object(v).imageUrl);
      return [{ ...group, rows: [{ field: 'images', before: before.images, after: gallery(previous, after, path, request.method) }] }];
    }
    if (line.operation === 'variants/bulk') {
      return array(after.variants).flatMap(v => amendmentGroups({ operation: 'variants', changes: v }));
    }
    if (kind === 'pricing' && !variant) before.supplierBaseCost = previous;
    if (kind === 'origin') before.supplierWarehouseId = previous;
    if (kind === 'availability') before.isActive = previous;
    if (kind === 'supply-option') before.supplyOption = previous;
    if (after.clear) after.supplierBaseCost = null;
    if (kind === 'sale' && after.sale === null) {
      after.from = null;
      after.to = null;
    }
    const compare = (field: string, left: unknown, right: unknown, caption?: string) => {
      if (JSON.stringify(left) !== JSON.stringify(right) && !(left == null && (right === '' || right == null))) {
        group.rows.push({ field, before: left, after: right, caption });
      }
    };
    const removed = kind === 'remove';
    for (const key of Object.keys(removed ? before : after)) {
      if (['expectedStock', 'expected_stock', 'variantId', 'reason', 'clear'].includes(key)) continue;
      const left = before[key];
      const right = removed ? undefined : after[key];
      if (['specs','selection','attributes'].includes(key)) {
        const a = object(left), b = object(right);
        for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
          compare(key, a[name], b[name], (key === 'specs' ? 'ویژگی' : 'تنوع') + ' · ' + name);
        }
      } else compare(key, left, right);
    }
    return group.rows.length || group.reason ? [group] : [];
  });
}

const meanings: Record<string,string> = {
  warehouse: 'انبار مرکزی', supplier_direct: 'ارسال مستقیم تأمین‌کننده',
  '3hour_local': '۳ ساعت (محلی)', '1day': '۱ روز', '3day': '۳ روز',
};
function Value({ value, field, counterpart }: { value: unknown; field: string; counterpart: unknown }) {
  if (field === 'images' && Array.isArray(value) && value.length) return <div className="grid gap-3">
    {value.map((image, i) => {
      const src = reviewImageSource(image);
      const other = array(counterpart).indexOf(image);
      return <figure key={i} className="min-w-0">
        {src ? <a href={src} target="_blank" rel="noreferrer" className="block rounded-lg bg-white p-1 hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand">
          <img loading="lazy" className="aspect-square w-full object-contain" src={src} alt={'تصویر ' + fa(i + 1)} />
        </a> : <span>تصویر در دسترس نیست</span>}
        <figcaption className="mt-1 text-sm">{i === 0 ? 'شاخص' : 'تصویر ' + fa(i + 1)}
          {other < 0 ? ' · فقط این نسخه' : other !== i ? ' · جابه‌جا شده' : ''}</figcaption>
      </figure>;
    })}
  </div>;
  if (value === null && field === 'supplierBaseCost') return <>قیمت کالا</>;
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return <>—</>;
  if (typeof value === 'boolean') return <>{field === 'isOriginal' ? value ? 'اصل' : 'غیراصل' : value ? 'بله' : 'خیر'}</>;
  if (typeof value === 'number') return <bdi>{fa(value)}</bdi>;
  if (Array.isArray(value)) return <>{value.map((v,i) => <div key={i}><Value value={v} field={field} counterpart={null} /></div>)}</>;
  if (typeof value === 'object') return <>{Object.entries(value).map(([k,v]) => <div key={k}>{k} · <Value value={v} field={k} counterpart={null} /></div>)}</>;
  const text = String(value);
  return <bdi>{['supplyOption','fulfillmentMethod'].includes(field) && has(meanings,text) ? meanings[text] : text}</bdi>;
}

export function AmendmentComparison({ item, label }: { item: PendingApprovalItem; label: (key: string) => string }) {
  const groups = amendmentGroups(item.requestedData);
  const count = groups.reduce((n,g) => n + g.rows.length, 0);
  return <section className="min-w-0 space-y-4 break-words leading-8 text-brand-deep">
    <div className="text-sm">
      <p>شناسهٔ کالا · <bdi className="break-all">{item.targetId}</bdi></p>
      <p>{item.createdAt} · {fa(count)} مورد تغییر</p>
      {groups.length > 1 && <p>همهٔ تغییرات این درخواست با هم تأیید یا رد می‌شوند.</p>}
    </div>
    <div className="sticky -top-4 sm:-top-5 z-10 grid grid-cols-2 gap-2 bg-white py-2 text-center text-sm font-bold">
      <span className="py-2">پیش از تغییر</span><span className="rounded-lg bg-brand-bg py-2">درخواست تأمین‌کننده</span>
    </div>
    {!groups.length && <p role="status">تفاوتی در اطلاعات ثبت‌شده پیدا نشد.</p>}
    {groups.map((g, i) => <section key={i} className="min-w-0 border-t border-brand-border pt-3">
      <h4 className="font-bold">{g.title}</h4>
      {g.variant && <p className="break-all text-sm">شناسهٔ تنوع · <bdi>{g.variant}</bdi></p>}
      {g.rows.map(({ field, caption, before, after }, j) => <div key={j} className="mt-3">
          {g.title !== captions[field] && <h5 className="text-sm">{caption ?? (has(captions,field) ? captions[field] : label(field))}</h5>}
        <div className="grid grid-cols-2 gap-2 whitespace-pre-wrap tabular-nums">
          <div className="min-w-0 p-2"><Value field={field} value={before} counterpart={after} /></div>
          <div className="min-w-0 rounded-lg bg-brand-bg p-2 font-bold"><Value field={field} value={after} counterpart={before} /></div>
        </div>
      </div>)}
      {g.reason && <p className="mt-2 text-sm">دلیل تغییر · {g.reason}</p>}
    </section>)}
  </section>;
}
