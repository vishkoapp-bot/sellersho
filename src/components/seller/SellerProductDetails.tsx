import { comingSoon } from './candidateAvailability';
import { useEffect, useId, useState } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { isMockMode } from '../../services/apiClient';
import { catalogApi, type ProductDto } from '../../services/catalogApi';
import type { Product } from '../../types';
import { MerchantImage, PanelIssue, PanelLoading, fa, faText } from '../common/MerchantUI';
import { SupplierDialog } from '../supplier/SupplierDialog';

type Detail = ProductDto | Product;
type Selection = {
  id: string; title: string; saved?: boolean; unavailable?: boolean; base?: number; sale?: number;
  models?: readonly { variantId: string; referenceCost: number; finalPrice: number }[];
  chosen?: string[];
  choose?: (ids: string[]) => void;
};

export function useSellerProductDetails() {
  const { currentStore, products } = useStore();
  const [picked, setPicked] = useState<{ store: string; item: Selection }>();
  const store = currentStore?.id;
  useEffect(() => { setPicked(undefined); }, [store]);
  return {
    open: (item: Selection) => setPicked({ store, item }),
    link: (item: Selection) => (
      <button type="button" className="seller-inspect" aria-haspopup="dialog"
        aria-label={`مشاهدهٔ جزئیات ${item.title}`} onClick={() => setPicked({ store, item })}>
        <span>{item.title}</span><ChevronLeft size={16} strokeWidth={1.5} aria-hidden />
      </button>
    ),
    dialog: picked && picked.store === store ? (
      <ProductDetails key={picked.item.id} item={picked.item} close={() => setPicked(undefined)}
        slug={picked.item.saved ? currentStore.slug : undefined}
        fixture={isMockMode() ? products?.find(p => p.id === picked.item.id) : undefined} />
    ) : null,
  };
}

function ProductDetails({ item, slug, fixture, close }: {
  item: Selection; slug?: string; fixture?: Product; close: () => void;
}) {
  const titleId = useId();
  const [detail, setDetail] = useState<Detail>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    setDetail(undefined);
    const request = isMockMode() ? Promise.resolve(fixture) : catalogApi.getProductById(item.id, slug);
    void request.then(result => {
      if (!current) return;
      if (result?.id === item.id && result.title?.trim()) setDetail(result);
      else setFailed(true);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [attempt, item.id, slug, fixture]);
  return (
    <SupplierDialog titleId={titleId} wide onDismiss={close} header={
      <header className="seller-detail-head">
        <h2 id={titleId}>جزئیات کالا</h2>
        <button type="button" onClick={close} aria-label="بستن جزئیات کالا"><X size={20} strokeWidth={1.5} aria-hidden /></button>
      </header>
    }>
      {failed ? <PanelIssue retry={() => retry(n => n + 1)}>جزئیات این کالا دریافت نشد.</PanelIssue> :
        detail ? <ProductFacts product={detail} item={item} close={close} /> :
          <PanelLoading label="دریافت جزئیات کالا" media rows={3} showLabel />}
    </SupplierDialog>
  );
}

function ProductFacts({ product: p, item, close }: { product: Detail; item: Selection; close: () => void }) {
  const { categories } = useStore();
  const variants = (p.variants ?? []).filter(v => v.isActive !== false);
  const [checked, setChecked] = useState(() => variants.filter(v => !item.chosen || item.chosen.includes(v.id)).map(v => v.id));
  const noAvailableChoice = !!item.models?.length && !item.models.some(v => checked.includes(v.variantId));
  const [model, setModel] = useState('');
  const [photo, setPhoto] = useState('');
  const selected = variants.find(v => v.id === model);
  const images = [...new Set([selected?.imageUrl, ...selected?.images ?? [], p.image, ...p.images ?? []]
    .filter((src): src is string => !!src?.trim()))];
  const current = photo || images[0];
  const unavailableText = item.saved ? 'ناموجود' : comingSoon;
  const stock = selected ? selected.stock : p.stock;
  const weight = selected?.weightGrams ?? p.weightGrams;
  const dims = [selected?.lengthMm ?? p.lengthMm, selected?.widthMm ?? p.widthMm, selected?.heightMm ?? p.heightMm];
  const rootTitle = categories?.find(c => c.id === p.category || c.slug === p.category)?.title;
  const [branch, setBranch] = useState<{ slug: string; title: string }>();
  useEffect(() => {
    const slug = p.category;
    if (!slug || rootTitle || isMockMode()) return;
    let active = true;
    void catalogApi.getCategories().then(rows => {
      const match = rows.find(row => row.slug === slug || row.id === slug);
      if (active && match) setBranch({ slug, title: match.title });
    }).catch(() => { /* Keep the rest of the product available. */ });
    return () => { active = false; };
  }, [p.category, rootTitle]);
  const category = rootTitle ?? (branch && branch.slug === p.category ? branch.title : undefined);
  const facts = new Map<string,string>();
  function add(label: string, value: unknown) {
    if (typeof value === 'string' && value.trim()) facts.set(label, faText(value.trim()));
    if (typeof value === 'number' && Number.isFinite(value)) facts.set(label, fa(value));
    if (typeof value === 'boolean') facts.set(label, value ? 'بله' : 'خیر');
  }
  add('دسته‌بندی', category);
  add('برند', p.brand);
  if (typeof p.isOriginal === 'boolean') add('اصالت کالا', p.isOriginal ? 'اصل' : 'غیراصل');
  add('گارانتی', p.supplierWarranty);
  add('تأمین‌کننده', p.supplierName);
  if (p.spnNumber) add('شناسهٔ کالا', String(p.spnNumber));
  if (selected) {
    add('کد تنوع', selected.spnc);
    if (selected.minCartQty > 0) add('حداقل تعداد سفارش', selected.minCartQty);
    if (selected.maxCartQty && selected.maxCartQty > 0) add('حداکثر تعداد سفارش', selected.maxCartQty);
  }
  if (weight && weight > 0) add('وزن', fa(weight) + ' گرم');
  if (dims.every(n => n != null && n > 0)) add('طول × عرض × ارتفاع', dims.map(n => fa(Number(n))).join(' × ') + ' میلی‌متر');
  for (const attr of p.productSchema?.attributes ?? []) {
    const values = attr.values.filter(v => !selected?.selection?.[attr.id] || selected.selection[attr.id] === v.id);
    add(attr.name, values.map(v => v.label).join('، '));
  }
  for (const [label, value] of Object.entries(p.specs ?? {})) if (!facts.has(label)) add(label, value);
  const variantSale = selected && item.saved ? p.variantPrices?.[selected.id]?.price : undefined;
  const pricing = item.models?.find(row => row.variantId === selected?.id);
  const base = selected ? pricing?.referenceCost : item.base;
  const price = selected ? variantSale ?? pricing?.finalPrice : item.sale ?? (item.saved ? p.priceMin ?? p.price : undefined);
  return (
    <article className="seller-detail">
      <div className="seller-detail-media">
        <MerchantImage src={current} alt={p.title} />
        {images.length > 1 && <div className="seller-detail-options" aria-label="تصاویر کالا">
          {images.map((url,i) => <button key={url} type="button" aria-label={`تصویر ${fa(i+1)}`}
            aria-pressed={url === current} onClick={() => setPhoto(url)}>
            <MerchantImage src={url} alt="" loading="lazy" />
          </button>)}
        </div>}
      </div>
      <div className="seller-detail-summary">
        <h3>{p.title}</h3>
        <p role="status">{item.unavailable ? comingSoon : p.isActive === false ? 'غیرفعال' :
          stock == null ? 'موجودی مشخص نیست' : stock > 0 ? `موجودی ${fa(stock)} عدد` : unavailableText}</p>
        {base != null && base > 0 && <p>قیمت پایه <b>{fa(base)} تومان</b></p>}
        {price != null && price > 0 && <p>{item.saved ? 'قیمت فروش' : 'فروش پیشنهادی'} {variants.length && !selected ? 'از ' : ''}<b>{fa(price)} تومان</b></p>}
        {(!price || price <= 0) && (!base || base <= 0) && <p>قیمت در دسترس نیست.</p>}
        {variants.length > 0 && <label>{item.choose ? 'مشاهدهٔ مشخصات هر تنوع' : 'تنوع کالا'}
          <select value={model} onChange={event => { setPhoto(''); setModel(event.target.value); }}>
            <option value="">همهٔ تنوع‌ها ({fa(variants.length)})</option>
            {variants.map(v => <option key={v.id} value={v.id}>
              {faText(v.variantName || v.name || v.spnc)}{v.stock === 0 ? ' · ' + unavailableText : ''}
            </option>)}
          </select>
        </label>}
        {item.choose && item.models?.length && !variants.length ?
          <p role="alert">تنوع‌ها در دسترس نیستند. پنجره را ببند و دوباره تلاش کن.</p> : null}
        {item.choose && variants.length > 0 && <fieldset className="seller-variant-pick">
          <legend>تنوع‌های ویترین من</legend>
          <div>
            <span aria-live="polite">{fa(checked.length)} از {fa(variants.length)} تنوع</span>
            <button type="button" onClick={() => {
              setChecked(checked.length === variants.length ? [] : variants.map(v => v.id));
              setModel('');
              setPhoto('');
            }}>
              {checked.length === variants.length ? 'لغو همه' : 'انتخاب همه'}
            </button>
          </div>
          <div className="seller-variant-list">
            {variants.map(v => <label key={v.id}>
              <input type="checkbox" checked={checked.includes(v.id)} onChange={event => {
                const on = event.currentTarget.checked;
                setChecked(prev => on ? [...prev, v.id] : prev.filter(id => id !== v.id));
                setModel(on ? v.id : checked.find(id => id !== v.id) ?? '');
                setPhoto('');
              }} />
              <span>{faText(v.variantName || v.name || v.spnc)}</span>
              {v.stock != null && <small>{v.stock > 0 ? fa(v.stock) + ' عدد' : unavailableText}</small>}
            </label>)}
          </div>
          <p>{noAvailableChoice ? 'حداقل یک تنوع قابل فروش انتخاب کن.' : checked.length ? 'فقط تنوع‌های تیک‌خورده پس از ذخیره وارد ویترین می‌شوند.' : 'حداقل یک تنوع انتخاب کن.'}</p>
          <button type="button" disabled={!checked.length || noAvailableChoice} onClick={() => {
            item.choose?.(checked);
            close();
          }}>انتخاب برای ویترین ({fa(checked.length)} تنوع)</button>
        </fieldset>}
      </div>
      {p.description?.trim() && <section><h4>معرفی کالا</h4><p dir="auto">{faText(p.description.trim())}</p></section>}
      <section>
        <h4>مشخصات کالا</h4>
        {facts.size ? <dl>{Array.from(facts, ([k,v]) => <div key={k}><dt>{faText(k)}</dt><dd>{v}</dd></div>)}</dl> :
          <p>مشخصات بیشتری برای این کالا ثبت نشده است.</p>}
      </section>
    </article>
  );
}
