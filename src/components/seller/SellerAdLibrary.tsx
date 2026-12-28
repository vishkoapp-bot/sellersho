import { buildProductUrl } from '../../utils/routing';
import { filterStoreProducts } from '../../utils/storeAssortment';
import React, { useMemo, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { fa, PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle, inputDigits } from '../common/MerchantUI';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { buildAdBannerLink } from '../../utils/attributionTokens';
import { topicSelectionNeedsCategories } from '../../data/sellerTopics';
import { useSellerTopics } from './useSellerTopics';
import { cardPriceVariantOf } from '../../utils/cardPrice';

const sizes = [
  { id: 'square', title: 'مربعی', width: 300, height: 300 },
  { id: 'landscape', title: 'افقی', width: 600, height: 314 },
  { id: 'story', title: 'عمودی', width: 300, height: 600 },
  { id: 'leaderboard', title: 'عریض', width: 728, height: 90 },
];
const escapeHtml = (value: string) => value.replace(/[&<>\"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

type LibraryProps = { activeBannerCampaignId?: string; onOpenCatalog?: () => void };

export const SellerAdLibrary: React.FC<LibraryProps> = ({ activeBannerCampaignId, onOpenCatalog }) => {
  const { currentStore, products, niches, formatPrice } = useStore();
  const { success, error } = useToast();
  const { topics, failed, loading, retry } = useSellerTopics(niches, topicSelectionNeedsCategories(currentStore.selectedNicheIds, niches));
  const ownNiches = useMemo(() => {
    if (currentStore.selectedNicheIds?.length) return currentStore.selectedNicheIds;
    const mapped = (currentStore.activeCategories ?? []).flatMap(category => topics.productIds({ category }));
    if (mapped.length) return [...new Set(mapped)];
    return [...new Set(products.filter(product => currentStore.activeProductIds?.includes(product.id)).flatMap(topics.productIds))];
  }, [currentStore, products, topics]);
  const taxonomy = [...topics.curated, ...topics.branches.filter(row => ownNiches.includes(row.id))];
  const [nicheFilter, setNicheFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState('all');
  const [productFilter, setProductFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const eligibleProducts = filterStoreProducts(currentStore, products).filter((product) => product.stock > 0);
  const mine = (product: (typeof products)[number]) => topics.productIds(product).some(id => ownNiches.includes(id));
  const sortedProducts = [...eligibleProducts].sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.title.localeCompare(b.title, 'fa'));
  const filteredProducts = sortedProducts.filter((product) =>
    (nicheFilter === 'all' || (nicheFilter === 'mine' ? mine(product) : topics.productIds(product).includes(nicheFilter))) &&
    (productFilter === 'all' || product.id === productFilter) &&
    product.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const selectedSizes = sizes.filter((size) => sizeFilter === 'all' || size.id === sizeFilter);
  const [limit, setLimit] = useState(12);
  const banners = filteredProducts.flatMap((product) => selectedSizes.map((size) => ({ product, size, id: `${product.id}-${size.id}` })));

  const [copying, setCopying] = useState('');
  const reset = () => { setNicheFilter('all'); setSizeFilter('all'); setProductFilter('all'); setSearch(''); setLimit(12); };
  const copy = async (product: (typeof products)[number], size: (typeof sizes)[number], id: string) => {
    const productUrl = window.location.origin + buildProductUrl(product, currentStore.slug);
    let target = buildAdBannerLink(productUrl, currentStore.slug, `ad_library_${size.id}`);
    target += `&productId=${encodeURIComponent(product.id)}`;
    if (activeBannerCampaignId) target += `&campaignId=${encodeURIComponent(activeBannerCampaignId)}`;
    let image: URL;
    try {
      image = new URL(product.image, window.location.origin);
      if (!product.image || !['http:', 'https:'].includes(image.protocol)) throw new Error();
    } catch { error('نشانی تصویر کالا معتبر نیست.'); return; }
    // B7: the embed price is the card price (default variant) — label
    // the variant it came from, escaped like every other embed value.
    const priced = cardPriceVariantOf(product);
    // The copied HTML is standalone. Resolve colour tokens before leaving the panel.
    const styles = getComputedStyle(document.querySelector('[data-merchant]') ?? document.body);
    const color = (token: string) => escapeHtml(styles.getPropertyValue('--m-' + token).trim());
    const wide = size.id === 'leaderboard';
    const code = `<a href="${escapeHtml(target)}" target="_blank" rel="noopener noreferrer" dir="rtl" aria-label="${escapeHtml(product.title)}" style="display:flex;flex-direction:${wide ? 'row' : 'column'};align-items:center;justify-content:center;gap:.5rem;inline-size:${size.width / 16}rem;max-inline-size:100%;min-block-size:${size.height / 16}rem;box-sizing:border-box;padding:.75rem;background:${color('ground')};border:.0625rem solid ${color('line')};border-radius:.75rem;text-decoration:none;color:${color('ink')};font:1rem/1.8 Vazirmatn,sans-serif;overflow-wrap:anywhere"><img src="${escapeHtml(image.href)}" alt="" style="inline-size:${wide ? '4rem' : '60%'};block-size:${wide ? '4rem' : (size.height / 32) + 'rem'};object-fit:contain"/><strong>${escapeHtml(product.title)}</strong>${priced.variant?.label ? `<span>${escapeHtml(priced.variant.label)}</span>` : ''}<span style="font-variant-numeric:tabular-nums">${escapeHtml(formatPrice(priced.triple.price))} تومان</span><span style="background:${color('forest')};color:${color('white')};padding:.5rem .75rem;border-radius:.5rem">مشاهده کالا</span></a>`;
    setCopying(id);
    setCopiedId('');
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      success('کد بنر همین کالا و اندازه کپی شد.');
    } catch { error('کپی کد بنر انجام نشد. دسترسی مرورگر به حافظهٔ موقت را بررسی کن.'); }
    finally { setCopying(''); }
  };

  return <section className="merchant-stack">
    <PanelTitle title="بنرهای آماده برای کالاها"
      help="کالا و اندازه را انتخاب کن و کد بنر را در سایت یا وبلاگت قرار بده. بنرها به صفحهٔ کالا در فروشگاه خودت می‌رسند."
      status={!loading && !failed ? `${fa(banners.length)} بنر برای ${fa(filteredProducts.length)} کالا` : undefined} />
    {loading ? <PanelLoading label="دریافت موضوع‌های فروشگاه" rows={2} media />
      : failed ? <PanelIssue retry={retry}>دریافت موضوع‌های فروشگاه انجام نشد.</PanelIssue> : <>
        <div className="merchant-fields">
        <label>موضوع بنر<select aria-label="موضوع بنر" value={nicheFilter} onChange={(event) => { setNicheFilter(event.target.value); setLimit(12); }}><option value="all">همهٔ موضوع‌ها</option><option value="mine">فقط موضوع‌های فروشگاه من</option>{taxonomy.map((niche) => <option key={niche.id} value={niche.id}>{ownNiches.includes(niche.id) ? 'موضوع من · ' : ''}{niche.title}</option>)}</select></label>
        <label>اندازه بنر<select aria-label="اندازه بنر" value={sizeFilter} onChange={(event) => { setSizeFilter(event.target.value); setLimit(12); }}><option value="all">تمام اندازه‌ها</option>{sizes.map((size) => <option key={size.id} value={size.id}>{size.title} · {fa(size.width)}×{fa(size.height)}</option>)}</select></label>
        <label>کالای بنر<select aria-label="کالای بنر" value={productFilter} onChange={(event) => { setProductFilter(event.target.value); setLimit(12); }}><option value="all">تمام کالاهای موجود</option>{sortedProducts.map((product) => <option key={product.id} value={product.id}>{product.title}</option>)}</select></label>
          <label>جست‌وجوی کالا
            <input type="search" aria-label="جست‌وجوی کالای بنر" value={search} onChange={event => {
              setSearch(inputDigits(event.target.value)); setLimit(12);
            }} />
          </label>
        </div>
        {!banners.length ? <PanelEmpty title={eligibleProducts.length ? 'بنری با این فیلترها پیدا نشد.' : 'هنوز بنری نداری'}
          detail={eligibleProducts.length ? 'فیلترها را پاک کن تا همهٔ اندازه‌ها را ببینی.' : 'برای ساخت بنر، یک کالای موجود به فروشگاهت اضافه کن.'}
          action={eligibleProducts.length ? <PanelAction secondary onClick={reset}>پاک‌کردن فیلترها</PanelAction>
            : onOpenCatalog && <PanelAction onClick={onOpenCatalog}>انتخاب کالا</PanelAction>} /> : <>
          <div className="merchant-links">
            <p className="merchant-meta">موضوع‌های فروشگاهت · {ownNiches.map(id => taxonomy.find(niche => niche.id === id)?.title).filter(Boolean).join('، ') || 'انتخاب نشده'}</p>
            <button type="button" className="merchant-link" onClick={reset}>پاک‌کردن فیلترها</button>
          </div>
          <div className="seller-banners">
            {banners.slice(0, limit).map(({ product, size, id }) => {
              const priced = cardPriceVariantOf(product);
              return <article key={id} className="merchant-stack">
                <div className="merchant-links">
                  <strong>{size.title} · <bdi dir="ltr">{fa(size.width)}×{fa(size.height)}</bdi></strong>
                  {mine(product) && <span className="merchant-tag">مناسب موضوعت</span>}
                </div>
                <div className="seller-banner-media" style={{ aspectRatio: `${size.width}/${size.height}` }}>
                  {product.image && <img loading="lazy" src={product.image} alt={product.title} onError={event => { event.currentTarget.hidden = true; }} />}
                </div>
                <div>
                  <h3>{product.title}</h3>
                  <p>{priced.variant?.label ? `${priced.variant.label} · ` : ''}{formatPrice(priced.triple.price)} تومان</p>
                </div>
                <PanelAction secondary disabled={!!copying} pending={copying === id} onClick={() => void copy(product, size, id)}>
                  {copiedId === id ? <Check size={16} /> : <Copy size={16} />}{copiedId === id ? 'کد بنر کپی شد' : 'کپی کد بنر'}
                </PanelAction>
              </article>;
            })}
          </div>
          {limit < banners.length && <PanelAction onClick={() => setLimit(limit + 12)}>نمایش بنرهای بیشتر</PanelAction>}
        </>}
      </>}
  </section>;
};
