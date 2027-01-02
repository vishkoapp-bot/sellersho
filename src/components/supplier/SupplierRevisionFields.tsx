import { useState, useRef, useEffect } from 'react';
import { MinusCircle, PlusCircle } from 'lucide-react';
import { ProposalSelect } from './ProposalSelect';
import { MerchantImage, fa, faText, GroupedInput, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SHIPPING_CLASS_OPTIONS, SupplierSaleFields, TAX_CLASS_OPTIONS } from './SupplierProductDefinitionEditor';
import { modelOptions, singleSKU, stockChanged, usesModelPrices, type PriceStockDraft, type PublishedProduct } from './supplierRevision';

export function ProductSection({ compact, title, summary, children, invalid }: {
  compact: boolean; title: string; summary: string; children: React.ReactNode; invalid?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (invalid && ref.current) ref.current.open = true; }, [invalid]);
  if (!compact) return <>{children}</>;
  return <details className="revision-section" ref={ref}>
    <summary><span>{title}</span><small>{summary}</small></summary>
    <div className="supply-form">{children}</div>
  </details>;
}

function StockQuantity({ label, value, previous, plain, disabled, title, onChange }: {
  label: string; value: string; previous?: number; plain?: boolean; disabled?: boolean; title?: string; onChange: (value: string) => void;
}) {
  const field = <label className="supply-field">{label}
    <GroupedInput disabled={disabled} title={title} className="supply-input" value={faText(value)} onValueChange={onChange} />
  </label>;
  if (plain || disabled) return field;
  const quantity = /^\d+$/.test(value) ? Number(value) : NaN;
  const valid = Number.isSafeInteger(quantity) && quantity <= 2147483647;
  return <div className="supplier-quantity">
    {field}
    <button type="button" aria-label={'افزایش ' + label} disabled={!valid || quantity === 2147483647}
      onClick={() => onChange(String(quantity + 1))}><PlusCircle size={22} /></button>
    <button type="button" aria-label={'کاهش ' + label} disabled={!valid || !quantity}
      onClick={() => onChange(String(quantity - 1))}><MinusCircle size={22} /></button>
    {previous != null && <small aria-live="polite">موجودی قبلی {fa(previous)} عدد
      {valid && previous !== quantity && <> · تعداد پیشنهادی {fa(quantity)} عدد</>}</small>}
  </div>;
}

// A focused view of the exact same revision draft. The wizard still handles
// validation, origin choice, final review and submission for every change.
export function QuickStock({ source, prices, onChange, onExpand }: {
  source: PublishedProduct;
  prices: PriceStockDraft;
  onChange: (value: PriceStockDraft) => void;
  onExpand: () => void;
}) {
  const sku = source.target.product.schemaVersion === 2;
  const [query, setQuery] = useState('');
  const rows = prices.models.filter(row => !row.removed && [row.name, source.models.find(model => model.id === row.id)?.spnc]
    .some(text => faText(text || '').toLowerCase().includes(faText(query.trim()).toLowerCase())));
  const [limit, setLimit] = useState(5);
  return <fieldset className="supply-form supplier-quick-stock">
    <legend>{source.target.product.title}</legend>
    {sku ? <>
      {prices.models.length > 5 && <input type="search" aria-label="جست‌وجوی مدل" placeholder="نام یا کد مدل" value={query}
        onChange={event => { setQuery(event.target.value); setLimit(5); }} />}
      {!rows.length && <p>مدلی پیدا نشد. فهرست کامل کالا را بررسی کنید.</p>}
      {rows.slice(0, limit).map(row => {
        const model = source.models.find(item => item.id === row.id);
        return <fieldset key={row.id} className="supply-form supply-rule">
          <legend>{row.name} {!row.active && '· غیرفعال'}</legend>
          <bdi dir="ltr" className="merchant-meta">{model?.spnc}</bdi>
          {model?.inventory_mode === 'legacy' ? <p>موجودی این مدل به‌صورت مستقل قابل تغییر نیست.</p> :
            <StockQuantity label={singleSKU(source) ? 'موجودی کالا' : 'موجودی مدل'} previous={model?.stock} value={row.stock}
              onChange={stock => onChange({ ...prices, models: prices.models.map(item => item.id === row.id ? { ...item, stock } : item) })} />}
        </fieldset>;
      })}
      {rows.length > limit && <PanelAction secondary onClick={() => setLimit(limit + 5)}>مدل‌های بیشتر</PanelAction>}
    </> : <StockQuantity label="موجودی کالا" previous={source.target.product.stock} value={prices.stock}
      onChange={stock => onChange({ ...prices, stock })} />}
    <p className="merchant-meta">تعداد نهایی را بنویسید. اگر از ۱۲ عدد، ۴ عدد فروخته‌اید، ۸ را وارد کنید.</p>
    <button className="merchant-link" type="button" onClick={onExpand}>ویرایش قیمت و سایر مشخصات</button>
  </fieldset>;
}

export function SupplierRevisionFields({ source, prices, uploading, upload, onChange }: {
  uploading: boolean;
  upload: (files: File[], id: string) => void;
  source: PublishedProduct;
  prices: PriceStockDraft;
  onChange: (value: PriceStockDraft) => void;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 5;
  const stockAccess = source.target.canManageStock ? {} : { disabled: true, title: 'برای تغییر موجودی، دسترسی انبار لازم است.' };
  const sku = source.target.product.schemaVersion === 2;
  const simple = !source.target.admin && singleSKU(source);
  const byModel = usesModelPrices(source, prices);
  const axes = source.target.product.productSchema?.attributes?.filter(axis => axis.role === 'axis') ?? [];
  const total = prices.models.reduce((sum, row) => sum + (row.active && !row.removed ? Number(row.stock || NaN) : 0), 0);
  const visible = prices.models.map((row, index) => ({ row, index }))
    .filter(({ row, index }) => [source.models[index]?.variant_name, source.models[index]?.spnc, row.name]
      .some(text => faText(text || '').toLowerCase().includes(faText(query.trim()).toLowerCase())));
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  return <fieldset className="supply-form supply-rule">
      <legend className="merchant-line">{byModel && !simple ? 'قیمت و موجودی تنوع‌ها' : 'قیمت و موجودی'}
        {source.target.admin && <HelpExplainer title="قیمت و موجودی" text="اگر قیمت مدل را خالی بگذارید، قیمت پیشنهادی شما برای آن مدل استفاده می‌شود. موجودی هر مدل را با تعداد نهایی قابل فروش وارد کنید." />}
      </legend>
      {!source.target.admin && source.target.canManageStock && <p className="supplier-notice">
        تعداد نهایی قابل فروش را بنویسید. موجودی با ذخیره تغییر می‌کند.
      </p>}
      {!simple && <div className="supply-pair revision-prices">
        {!byModel && <label className="supply-field">قیمت پیشنهادی شما (تومان)
          <GroupedInput className="supply-input" value={faText(prices.price)} onValueChange={price => onChange({ ...prices, price })} />
        </label>}
        {!sku ? <StockQuantity plain={!!source.target.admin} {...stockAccess} label="موجودی کالا" value={prices.stock}
          previous={source.target.product.stock} onChange={stock => onChange({ ...prices, stock })} /> : <p>موجودی مدل‌های فعال · {Number.isSafeInteger(total) && prices.models.length ? fa(total) : '—'}</p>}
      </div>}
      {source.target.admin && stockChanged(source, prices) && <label className="supply-field">علت اصلاح موجودی
        <input className="supply-input" maxLength={500} value={prices.reason} onChange={e => onChange({ ...prices, reason: e.target.value })} />
      </label>}
      {!source.target.canManageStock && <p className="merchant-meta">{stockAccess.title}</p>}
      {!simple && <div className="supply-between">
        <h4>تنوع‌ها · {fa(prices.models.filter(row => !row.removed).length)}</h4>
        {(!sku || axes.length > 0) && <PanelAction secondary
          onClick={() => {
            setQuery('');
            setPage(Math.floor(prices.models.length / pageSize));
            onChange({ ...prices, models: [...prices.models, {
              id: crypto.randomUUID(), isDefault: false, name: '', options: modelOptions({ id: '', stock: 0, variant_name: '', spnc: '' }), selection: {}, price: sku || source.target.admin ? '' : prices.price, stock: '0', active: true, images: [], removed: false,
            }] });
          }}>افزودن تنوع</PanelAction>}
      </div>}
      {prices.models.length > 5 && <input type="search" className="supply-input" aria-label="جست‌وجوی مدل" placeholder="نام یا کد مدل" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />}
      {!prices.models.length && <p className="merchant-meta">مدلی ثبت نشده است. برای ثبت رنگ یا اندازهٔ دیگر، مدل اضافه کنید.</p>}
      {!!prices.models.length && !visible.length && <button type="button" onClick={() => setQuery('')}>مدلی پیدا نشد · پاک کردن جست‌وجو</button>}
      {visible.slice(current * pageSize, (current + 1) * pageSize).map(({ row, index }) => {
        const model = source.models[index];
        const patch = (change: Partial<typeof row>) => onChange({ ...prices,
          models: prices.models.map(item => item.id === row.id ? { ...item, ...change } : item) });
        const discard = () => onChange({ ...prices, models: prices.models.filter(item => item.id !== row.id) });
        if (row.removed) return <div key={row.id} className="supply-between">
          <span>{faText(model.variant_name)} · در انتظار حذف</span>
          <PanelAction secondary onClick={() => patch({ removed: false })}>لغو حذف</PanelAction>
        </div>;
        return <fieldset key={row.id} className="supply-form supply-rule">
          {!simple && <legend>{model ? faText(row.name || model.variant_name) : 'تنوع جدید'} {row.isDefault && '· پیش‌فرض'} {!row.active && '· غیرفعال'}</legend>}
          {model && !simple && <bdi dir="ltr" className="merchant-meta">{model.spnc}</bdi>}
          <div className="supply-pair revision-prices">
            <label className="supply-field">{simple ? 'قیمت پیشنهادی شما (تومان)' : 'قیمت مدل (تومان)'}
              <GroupedInput className="supply-input" value={faText(row.price)} placeholder={byModel ? undefined : 'قیمت کالا · ' + faText(prices.price)}
                onValueChange={price => patch({ price })} />
            </label>
            {sku && model?.inventory_mode === 'legacy' && <p className="merchant-meta">موجودی این مدل به‌صورت مستقل قابل تغییر نیست.</p>}
            {sku && model?.inventory_mode !== 'legacy' && <StockQuantity plain={!!source.target.admin} {...stockAccess}
              label={simple ? 'موجودی کالا' : 'موجودی مدل'} previous={model?.stock} value={row.stock} onChange={stock => patch({ stock })} />}
          </div>
          {model && !source.target.admin && <SupplierSaleFields storedDates sale={row.options} model={simple ? undefined : row.name}
            onChange={sale => patch({ options: { ...row.options, ...sale } })} />}
          <ProductSection compact={!!model && !source.target.admin} title={simple ? 'جزئیات بیشتر' : 'جزئیات مدل'} summary={fa(row.images.length) + ' تصویر'} invalid={!row.name.trim()}>
            {model ? <div className="supply-between">
              <label className="merchant-line"><input type="checkbox" checked={row.active}
                onChange={e => patch({ active: e.target.checked })} />فعال</label>
              {!simple && <label className="merchant-line">
                <input type="radio" name="default-model" checked={row.isDefault} disabled={!row.active}
                  title={!row.active ? 'ابتدا مدل را فعال کنید.' : undefined}
                  onChange={() => onChange({ ...prices, models: prices.models.map(item => ({ ...item, isDefault: item.id === row.id })) })} />
                مدل پیش‌فرض
              </label>}
            </div> : axes.map(axis => <div key={axis.id} className="supply-field">
              {axis.name}
              <ProposalSelect aria-label={axis.name} value={row.selection[axis.id] ?? ''}
                onPick={value => patch({ selection: { ...row.selection, [axis.id]: value } })}>
                <option value="">انتخاب کنید</option>
                {axis.values.map(value => <option key={value.id} value={value.id}>{value.label}</option>)}
              </ProposalSelect>
            </div>)}
            {(!simple || !row.name.trim()) && <label className="supply-field">نام مدل
              <input className="supply-input" maxLength={100} value={row.name} onChange={e => patch({ name: e.target.value })} />
            </label>}
            {model && <ModelOptions admin={!!source.target.admin} options={row.options} change={options => patch({ options })} />}
            <details>
              <summary className="min-h-11 cursor-pointer">تصاویر مدل · {fa(row.images.length)}</summary>
              {row.images.map((url, i) => <div className="supply-between" key={url}>
                <MerchantImage src={url} className="size-16 object-contain" alt={'تصویر مدل ' + fa(i + 1)} />
                {i > 0 && <PanelAction secondary onClick={() => patch({ images: [url, ...row.images.filter(u => u !== url)] })}>شاخص شود</PanelAction>}
                <PanelAction secondary onClick={() => patch({ images: row.images.filter(u => u !== url) })}>حذف عکس</PanelAction>
              </div>)}
              {row.images.length < 4 && <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-brand-border px-3 font-bold text-brand-deep hover:bg-brand-soft focus-within:outline-2 focus-within:outline-brand">
                {uploading ? 'در حال بارگذاری…' : 'افزودن تصویر مدل'}
                <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading}
                  onChange={e => { upload(Array.from(e.target.files ?? []), row.id); e.target.value = ''; }} />
              </label>}
            </details>
            {!simple && <PanelAction secondary reason={row.isDefault || model?.is_default ? 'مدل پیش‌فرض قابل حذف نیست.' : model?.stock ? 'برای حذف، ابتدا موجودی مدل را تعیین تکلیف کنید.' : undefined}
              onClick={() => model ? patch({ removed: true }) : discard()}>{model ? 'حذف تنوع' : 'حذف تنوع جدید'}</PanelAction>}
          </ProductSection>
        </fieldset>;
      })}
      {lastPage > 0 && <nav aria-label="صفحه‌های تنوع‌ها" className="supply-between">
        {current > 0 && <PanelAction secondary onClick={() => setPage(current - 1)}>مدل‌های قبلی</PanelAction>}
        <span className="merchant-meta" role="status">{fa(current + 1)} از {fa(lastPage + 1)}</span>
        {current < lastPage && <PanelAction secondary onClick={() => setPage(current + 1)}>مدل‌های بعدی</PanelAction>}
      </nav>}
  </fieldset>;
}

type Options = ReturnType<typeof modelOptions>;

function ModelOptions({ admin, options, change }: { admin: boolean; options: Options; change: (next: Options) => void }) {
  const number = (key: 'weightGrams' | 'lengthMm' | 'widthMm' | 'heightMm' | 'min' | 'max', label: string) => <label className="supply-field">{label}
    <GroupedInput className="supply-input" value={faText(options[key])} onValueChange={next => change({ ...options, [key]: next })} />
  </label>;
  return <details>
    <summary className="min-h-11 cursor-pointer">{admin ? 'بسته‌بندی، محدودیت خرید و تخفیف' : 'بسته‌بندی و محدودیت خرید'}</summary>
    <div className="supply-pair">
      {number('weightGrams', 'وزن (گرم)')}
      {number('lengthMm', 'طول (میلی‌متر)')}
      {number('widthMm', 'عرض (میلی‌متر)')}
      {number('heightMm', 'ارتفاع (میلی‌متر)')}
      {number('min', 'حداقل خرید')}
      {number('max', 'حداکثر خرید')}
      {(['shippingClass', 'taxClass'] as const).map(key => {
        const shipping = key === 'shippingClass';
        const label = shipping ? 'کلاس حمل‌ونقل' : 'کلاس مالیاتی';
        return <div className="supply-field" key={key}>{label}
          <ProposalSelect aria-label={label} value={options[key]} onPick={next => change({ ...options, [key]: next })}>
            {(shipping ? SHIPPING_CLASS_OPTIONS : TAX_CLASS_OPTIONS).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </ProposalSelect>
        </div>;
      })}
      {admin && <SupplierSaleFields storedDates sale={options} onChange={sale => change({ ...options, ...sale })} />}
    </div>
  </details>;
}
