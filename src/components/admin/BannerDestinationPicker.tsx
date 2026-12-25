import { useEffect, useState } from 'react';
import { catalogApi, type CategoryDto } from '../../services/catalogApi';
import { centralDestinations, isCentralDestination } from '../../services/bannersApi';

const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base text-slate-900 sm:text-sm';

export function BannerDestinationPicker({ value, onChange }: { value: string; onChange: (path: string) => void }) {
  const [kind, setKind] = useState(value.startsWith('/product/') ? 'product' : value.includes('?category=') ? 'category' : value);
  const [query, setQuery] = useState('');
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; title: string }>>([]);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const product = value.startsWith('/product/') ? value.slice(9) : '';
  useEffect(() => {
    if (kind !== 'category' && kind !== 'product') return;
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        if (kind === 'category') {
          const data = await catalogApi.getCategories();
          if (!signal.aborted) setCategories(data.filter(item => isCentralDestination('/?category=' + item.slug)));
        } else {
          const page = await catalogApi.getProductsPage({ search: query.trim(), suggest: true, limit: 24 }, { signal });
          if (!signal.aborted) setProducts(page.items.filter(item => isCentralDestination('/product/' + item.id)));
        }
      } catch {
        if (!signal.aborted) setError('دریافت مقصدها انجام نشد. دوباره جست‌وجو کنید.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, kind === 'product' ? 230 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [kind, query]);

  const category = kind === 'category' && isCentralDestination(value)
    ? new URLSearchParams(value.split('?')[1]).get('category') ?? '' : '';
  return <div className="space-y-2 sm:col-span-2">
    <label className="block text-xs font-bold">مقصد کلیک
      <select value={kind} className={field} onChange={event => {
        const next = event.target.value;
        setKind(next);
        setError('');
        setLoading(false);
        setSelectedProduct('');
        onChange(Object.hasOwn(centralDestinations, next) ? next : '');
      }}>
        {Object.entries(centralDestinations).map(([path, label]) => <option key={path} value={path}>{label}</option>)}
        <option value="category">یک دستهٔ کالا</option>
        <option value="product">یک کالا</option>
      </select>
    </label>
    {kind === 'category' && <label className="block text-xs font-bold">دستهٔ مقصد
      <select className={field} required value={category} onChange={event => onChange(event.target.value ? '/?category=' + event.target.value : '')}>
        <option value="">انتخاب دسته</option>
        {category && !categories.some(item => item.slug === category) && <option value={category}>{category}</option>}
        {categories.map(item => <option key={item.id} value={item.slug}>{item.title}</option>)}
      </select>
    </label>}
    {kind === 'product' && <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-bold">جست‌وجوی کالا
        <input type="search" className={field} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="text-xs font-bold">کالای مقصد
        <select required className={field} value={product} onChange={event => {
          setSelectedProduct(event.target.selectedOptions[0]?.textContent || '');
          onChange(event.target.value ? '/product/' + event.target.value : '');
        }}>
          <option value="">انتخاب کالا</option>
          {product && !products.some(item => item.id === product) && <option value={product}>{selectedProduct || product}</option>}
          {products.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
    </div>}
    {loading && <p role="status" className="text-xs text-slate-600">در حال دریافت فهرست…</p>}
    {error && <p role="alert" className="text-xs text-rose-800">{error}</p>}
  </div>;
}
