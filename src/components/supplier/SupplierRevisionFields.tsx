import { useState } from 'react';
import { fa, faText, GroupedInput, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { stockChanged, type PriceStockDraft, type PublishedProduct } from './supplierRevision';

export function SupplierRevisionFields({ source, prices, onChange }: {
  source: PublishedProduct;
  prices: PriceStockDraft;
  onChange: (value: PriceStockDraft) => void;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 5;
  const stockAccess = source.target.canManageStock ? {} : { disabled: true, title: 'برای تغییر موجودی، دسترسی انبار لازم است.' };
  const sku = source.target.product.schemaVersion === 2;
  const total = prices.models.reduce((sum, row) => sum + (row.active ? Number(row.stock || 0) : 0), 0);
  const visible = prices.models.map((row, index) => ({ row, index }))
    .filter(({ row, index }) => [source.models[index].variant_name, source.models[index].spnc, row.name]
      .some(text => faText(text || '').toLowerCase().includes(faText(query.trim()).toLowerCase())));
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  return <fieldset className="supply-form supply-rule">
      <legend className="merchant-line">قیمت و موجودی
        <HelpExplainer title="قیمت و موجودی" text="اگر قیمت مدل را خالی بگذارید، قیمت عمدهٔ کالا برای آن مدل استفاده می‌شود. موجودی هر مدل را با تعداد نهایی قابل فروش وارد کنید." />
      </legend>
      <div className="supply-pair">
        <label className="supply-field">قیمت عمدهٔ کالا (تومان)
          <GroupedInput className="supply-input" value={faText(prices.price)} onValueChange={price => onChange({ ...prices, price })} />
        </label>
        {!sku ? <label className="supply-field">موجودی کالا
          <GroupedInput {...stockAccess} className="supply-input" value={faText(prices.stock)} onValueChange={stock => onChange({ ...prices, stock })} />
        </label> : <p>موجودی مدل‌های فعال · {Number.isSafeInteger(total) && prices.models.length ? fa(total) : '—'}</p>}
      </div>
      {!source.target.canManageStock && <p className="merchant-meta">{stockAccess.title}</p>}
      <div className="supply-between">
        <h4>تنوع‌ها · {fa(prices.models.length)}</h4>
        <PanelAction secondary onClick={source.target.onModels}>افزودن مدل و تنظیمات بیشتر</PanelAction>
      </div>
      {prices.models.length > 5 && <input type="search" className="supply-input" aria-label="جست‌وجوی مدل" placeholder="نام یا کد مدل" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />}
      {!prices.models.length && <p className="merchant-meta">مدلی ثبت نشده است. برای ثبت رنگ یا اندازهٔ دیگر، مدل اضافه کنید.</p>}
      {!!prices.models.length && !visible.length && <button type="button" onClick={() => setQuery('')}>مدلی پیدا نشد · پاک کردن جست‌وجو</button>}
      {visible.slice(current * pageSize, (current + 1) * pageSize).map(({ row, index }) => {
        const model = source.models[index];
        const patch = (change: Partial<typeof row>) => onChange({ ...prices,
          models: prices.models.map(item => item.id === row.id ? { ...item, ...change } : item) });
        return <fieldset key={row.id} className="supply-form supply-rule">
          <legend>{faText(model.variant_name)} {model.is_default && '· پیش‌فرض'}</legend>
          <div className="supply-between">
            <bdi dir="ltr" className="merchant-meta">{model.spnc}</bdi>
            <label className="merchant-line"><input type="checkbox" checked={row.active} disabled={model.is_default}
              title={model.is_default ? 'ابتدا یک مدل دیگر را پیش‌فرض کنید.' : undefined}
              onChange={e => patch({ active: e.target.checked })} />فعال</label>
          </div>
          <label className="supply-field">نام مدل
            <input className="supply-input" maxLength={100} value={row.name} onChange={e => patch({ name: e.target.value })} />
          </label>
          <div className="supply-pair">
            <label className="supply-field">قیمت مدل (تومان)
              <GroupedInput className="supply-input" value={faText(row.price)} placeholder={'قیمت کالا · ' + faText(prices.price)}
                onValueChange={price => patch({ price })} />
            </label>
            {sku && model.inventory_mode === 'legacy' && <p className="merchant-meta">موجودی این مدل به‌صورت مستقل قابل تغییر نیست.</p>}
            {sku && model.inventory_mode !== 'legacy' && <label className="supply-field">موجودی مدل
              <GroupedInput {...stockAccess} className="supply-input" value={faText(row.stock)} onValueChange={stock => patch({ stock })} />
            </label>}
          </div>
        </fieldset>;
      })}
      {lastPage > 0 && <nav aria-label="صفحه‌های تنوع‌ها" className="supply-between">
        {current > 0 && <PanelAction secondary onClick={() => setPage(current - 1)}>مدل‌های قبلی</PanelAction>}
        <span className="merchant-meta" role="status">{fa(current + 1)} از {fa(lastPage + 1)}</span>
        {current < lastPage && <PanelAction secondary onClick={() => setPage(current + 1)}>مدل‌های بعدی</PanelAction>}
      </nav>}
      {stockChanged(source, prices) && <label className="supply-field">علت اصلاح موجودی
        <input className="supply-input" maxLength={500} value={prices.reason} onChange={e => onChange({ ...prices, reason: e.target.value })} />
      </label>}
  </fieldset>;
}
