import React, { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { AdCampaignStatsModal } from '../common/AdCampaignStatsModal';
import { SellerCentralDeals } from './SellerCentralDeals';
import { SellerAdLibrary } from './SellerAdLibrary';
import { SellerCampaign, storeApi } from '../../services/storeApi';
import { resolvePricing } from '../../utils/pricingEngine';
import type { Product } from '../../types';
import { isMockMode } from '../../services/apiClient';
import { useContentLimits, isContentTextValid } from '../../services/contentPolicy';
import { ContentCounter } from '../common/ContentCounter';
import { MerchantImage, PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle, inputDigits } from '../common/MerchantUI';
import { matchesPromotionProduct, useSellerPromotionProducts } from './useSellerPromotionProducts';
import { Search } from 'lucide-react';

const panels = [['seller-deal', 'پیشنهاد ویژه'], ['seller-banners', 'بنر آماده'], ['seller-campaigns', 'برنامه‌ها و آمار']] as const;

export const SellerAdsWidgetTab: React.FC<{ onOpenCatalog?: () => void }> = ({ onOpenCatalog }) => {
  const [panel, setPanel] = useState<typeof panels[number][0]>('seller-deal');
  const [request, setRequest] = useState(0);
  const [changing, setChanging] = useState<string>();
  const {
    products,
    currentStore,
    platformSettings,
    updateStoreBuilderConfig,
    updateSellerDealsWidgetConfig,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error } = useToast();
  const limits = useContentLimits();
  const [productSearch, setProductSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showStatsModal, setShowStatsModal] = useState(false);
  const [analytics, setAnalytics] = useState<Awaited<ReturnType<typeof storeApi.getSellerCampaignAnalytics>>>();
  const [campaigns, setCampaigns] = useState<SellerCampaign[]>([]);
  const [campaignError, setCampaignError] = useState('');
  const [campaignLoading, setCampaignLoading] = useState(true);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignType, setNewCampaignType] = useState<'banner'|'link'>('banner');
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setCampaignError('');
    setAnalytics(undefined);
    if (isMockMode() || !currentStore.slug) {
      setCampaignLoading(false);
      setCampaignError('گزارش برنامه‌های تبلیغاتی در دسترس نیست.');
      return;
    }
    setCampaignLoading(true);
    void storeApi.getSellerCampaigns(currentStore.slug).then(async loaded => {
      if (cancelled) return;
      setCampaigns(loaded);
      const widget = loaded.find(campaign => campaign.type === 'widget');
      if (!widget) return;
      const result = await storeApi.getSellerCampaignAnalytics(currentStore.slug, widget.id);
      if (![result.impressions, result.clicks, result.ctr].every(Number.isFinite)) throw new Error();
      if (!cancelled) setAnalytics(result);
    }).catch(() => {
      if (!cancelled) setCampaignError('دریافت برنامه‌ها و آمار تبلیغات انجام نشد.');
    }).finally(() => { if (!cancelled) setCampaignLoading(false); });
    return () => { cancelled = true; };
  }, [currentStore.slug, request]);

  const widgets = currentStore.builderConfig?.widgets || {
    heroBanner: true,
    dealsSlider: true,
    categoriesGrid: true,
    storeDealsWidget: true,
    trustBar: true,
    contactInfo: true,
  };

  const isCentralDealsActive = widgets.dealsSlider;
  const isSellerDealsActive = widgets.storeDealsWidget;


  const sellerDealsConfig = currentStore.sellerDealsWidgetConfig || {
    title: 'پیشنهاد شگفت‌انگیز ویژه فروشگاه ما',
    productIds: [],
    countdownHours: 24,
    endsAt: '۲۳:۵۹:۵۹',
  };

  const [customDealsHours, setCustomDealsHours] = useState(sellerDealsConfig.countdownHours.toString());
  const [selectedDealsProducts, setSelectedDealsProducts] = useState<string[]>(sellerDealsConfig.productIds);
  const [dealTitle, setDealTitle] = useState(sellerDealsConfig.title);
  const [dealDiscounts, setDealDiscounts] = useState<Record<string, number>>(sellerDealsConfig.discounts || {});
  const { products: selectableProducts, loading: loadingProducts, incomplete: incompleteProducts, reload: reloadProducts } = useSellerPromotionProducts(currentStore.slug, products, currentStore.activeProductIds);
  const visibleProducts = selectableProducts.filter(product => matchesPromotionProduct(product, productSearch) && (!selectedOnly || selectedDealsProducts.includes(product.id)));
  const previewProduct = selectableProducts.find(product => selectedDealsProducts.includes(product.id));
  const eligibleSelectedIds = selectedDealsProducts.filter(id => selectableProducts.some(product => product.id === id));
  const widgetProductIDs = currentStore.sellerDealsWidgetConfig?.productIds;
  const widgetEndsAt = Date.parse(currentStore.sellerDealsWidgetConfig?.endsAt || '');
  useEffect(() => {
    setCustomDealsHours(sellerDealsConfig.countdownHours.toString());
    setSelectedDealsProducts(sellerDealsConfig.productIds);
    setDealTitle(sellerDealsConfig.title);
    setDealDiscounts(sellerDealsConfig.discounts || {});
    setProductSearch('');
    setSelectedOnly(false);
  }, [currentStore.id]);
  const backendDealCap = (product: Product): number | undefined => {
    if (!(product.supplierBaseCost > 0) || !(product.price > 0) || isMockMode()) return undefined;
    const referenceCost = product.supplierBaseCost + (product.platformMargin || 0);
    if (!(referenceCost > 0)) return undefined;
    const activeDiscount = widgetEndsAt > Date.now() && widgetProductIDs?.includes(product.id) && currentStore.sellerDealsWidgetConfig?.discounts?.[product.id];
    // During an active offer the catalogue shows its discounted price.
    // The compare-at price retains the regular pre-widget price.
    const regular = activeDiscount ? Math.max(product.originalPrice, product.price) : product.price;
    return Math.max(0, Math.floor((regular - referenceCost) * 100 / referenceCost));
  };
  const dealMarginCap = (product: Product): number => backendDealCap(product) ?? Math.max(0, Math.floor(resolvePricing(product, currentStore, platformSettings).marginPercent || 0));
  // Admin store lock: the backend resolver marks this store's
  // resolutions AdminLocked and refuses the widget discount entirely,
  // so the panel must not promise one. The scoped DTO carries no
  // per-product lock/tier signal, so this store-level flag is the lock
  // detection that exists. A saved discount value stays displayed
  // (disabled) and is still sent on save: the backend ignores it while
  // locked and applies it if the lock is lifted.
  const storeMarginLocked = !!currentStore.isMarginLockedByAdmin;
  const setDealDiscount = (product: Product, raw: number) => {
    const cap = dealMarginCap(product);
    const value = Number.isFinite(raw) ? Math.min(cap, Math.max(0, Math.floor(raw))) : 0;
    setDealDiscounts((prev) => ({ ...prev, [product.id]: value }));
  };

  const [savingWidget, setSavingWidget] = useState(false);


  const toggleWidget = async (key: 'dealsSlider' | 'storeDealsWidget') => {
    if (savingWidget) return;
    setSavingWidget(true);
    try {
      await updateStoreBuilderConfig({
        ...currentStore.builderConfig,
        selectedTheme: currentStore.builderConfig?.selectedTheme || 'general',
        accentColor: currentStore.builderConfig?.accentColor || '',
        widgets: { ...widgets, [key]: !widgets[key] },
      }, true);
    } catch {
      error('ذخیرهٔ وضعیت نمایش پیشنهادها تأیید نشد. دوباره تلاش کن.');
    } finally {
      setSavingWidget(false);
    }
  };

  const handleSaveSellerDeals = async () => {
    if (!isContentTextValid(dealTitle, limits.bannerTitle)) { error('عنوان بخش پیشنهاد ویژه را در محدودهٔ مجاز و بدون پیوند یا کد وارد کنید.'); return; }
    if (!dealTitle.trim() || !Number.isInteger(Number(customDealsHours)) || Number(customDealsHours) < 1 || Number(customDealsHours) > 168) { error('عنوان و زمان معتبر بین ۱ تا ۱۶۸ ساعت وارد کنید.'); return; }
    if (eligibleSelectedIds.length === 0) { error('حداقل یک کالا انتخاب کنید.'); return; }
    // Discounts ship only for currently-selected products, re-clamped
    // to each product's current margin cap; zero entries are omitted.
    const discounts: Record<string, number> = {};
    eligibleSelectedIds.forEach((id) => {
      const product = selectableProducts.find((item) => item.id === id);
      if (!product) return;
      const value = Math.min(dealMarginCap(product), Math.max(0, Math.floor(dealDiscounts[id] || 0)));
      if (value > 0) discounts[id] = value;
    });
    const config = {
      title: dealTitle.trim(),
      productIds: eligibleSelectedIds,
      countdownHours: Number(customDealsHours) || 24,
      endsAt: new Date(Date.now() + Number(customDealsHours) * 3600000).toISOString(),
      discounts,
    };
    if (saving) return;
    setSaving(true);
    try {
      const saved = isMockMode() ? config : await storeApi.saveAdWidget(currentStore.slug, config);
      if (saved?.title !== config.title || saved.countdownHours !== config.countdownHours
        || !Array.isArray(saved.productIds) || saved.productIds.length !== config.productIds.length
        || config.productIds.some((id, index) => id !== saved.productIds[index] || saved.discounts?.[id] !== discounts[id])) {
        throw new Error('ذخیرهٔ تنظیمات پیشنهاد ویژه تأیید نشد.');
      }
      updateSellerDealsWidgetConfig(saved);
      if (!isMockMode()) setRequest(value => value + 1);
      success('تنظیمات بخش پیشنهاد ویژه شگفت‌انگیز اختصاصی فروشگاه ذخیره شد.');
    } catch (err: unknown) { error((err as any)?.status === 400 ? 'برخی از کالاهای انتخاب‌شده در کاتالوگ فروشگاه نیستند؛ اول از تب «انتخاب کالا» آن‌ها را به فروشگاه اضافه کنید.' : err instanceof Error ? err.message : 'ذخیره بخش پیشنهاد ویژه انجام نشد.'); }
    finally { setSaving(false); }
  };

  const createCampaign = async () => {
    if (!isContentTextValid(newCampaignName, limits.bannerTitle)) { error('عنوان برنامه را در محدودهٔ مجاز و بدون پیوند یا کد وارد کنید.'); return; }
    if (!newCampaignName.trim() || creatingCampaign) { error('اول اسم برنامه تبلیغاتی را بنویس.'); return; }
    setCreatingCampaign(true);
    try {
      const campaign = await storeApi.createSellerCampaign(currentStore.slug, {
        name: newCampaignName.trim(),
        type: newCampaignType,
        productIds: selectedDealsProducts,
        status: 'active',
      });
      setCampaigns((items) => [campaign, ...items]); setNewCampaignName(''); success('برنامه تبلیغاتی ساخته و فعال شد.');
    } catch (cause: any) { error(cause.message || 'ساختن برنامه انجام نشد. دوباره تلاش کن.'); } finally { setCreatingCampaign(false); }
  };

  const savedDeal = currentStore.sellerDealsWidgetConfig;
  const filtered = productSearch.trim() || selectedOnly;
  return (
    <div className="merchant-stack">
      <PanelTitle title="تبلیغات فروشگاه" subtitle="کالاهای منتخب را در ویترین برجسته کن." />
      <nav aria-label="بخش‌های تبلیغات" className="merchant-tabs">
        {panels.map(([id, label]) => <button key={id} type="button" aria-pressed={panel === id}
          aria-controls={id} onClick={() => setPanel(id)}>{label}</button>)}
      </nav>
      <div hidden={panel !== 'seller-deal'} id="seller-deal">
        <aside className="merchant-sheet merchant-stack seller-ad-preview" data-empty={!previewProduct || undefined}>
          <h3>پیش‌نمایش پیشنهاد ویژه</h3>
          <div className="seller-illustrated">
            <div><strong>{dealTitle}</strong>
              <p>{previewProduct?.title || 'برای پیش‌نمایش یک کالا انتخاب کن.'}</p>
            </div>
            {previewProduct?.image && <MerchantImage src={previewProduct.image} alt="" />}
          </div>
          <p className="merchant-meta">{toPersianDigits(eligibleSelectedIds.length)} کالای انتخاب‌شده</p>
        </aside>
        <section className="merchant-stack merchant-sheet">
          <PanelTitle title="پیشنهاد ویژهٔ فروشگاه"
            status={savedDeal ? <>{toPersianDigits(savedDeal.productIds.length)} کالا · {Number.isNaN(widgetEndsAt)
              ? 'زمان پایان مشخص نیست' : widgetEndsAt <= Date.now() ? 'پایان‌یافته' : 'تا ' + new Date(widgetEndsAt).toLocaleString('fa-IR')}</> : 'هنوز پیشنهادی ذخیره نشده است.'}
            help="پیشنهاد در قالب‌های مدرن، الکترونیک و دیجی‌استایل نمایش داده می‌شود. زمان از لحظهٔ ذخیره شروع می‌شود و با ذخیرهٔ دوباره از نو آغاز می‌شود. برای هر کالای فعال فروشگاهت، می‌توانی بخشی از سود همان کالا را در این بازه تخفیف بدهی." />
          {savedDeal && <p className="merchant-meta">تنظیمات ذخیره‌شده: <strong>{savedDeal.title}</strong></p>}
          <div className="merchant-links">
            <label className="merchant-search">
              <Search size={20} aria-hidden="true" />
              <input type="search" aria-label="جست‌وجوی کالاهای بخش پیشنهاد ویژه" placeholder="جست‌وجوی نام کالا"
                value={productSearch} onChange={event => setProductSearch(inputDigits(event.target.value))} />
            </label>
            <label className="merchant-line">
              <input type="checkbox" checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)} />
              فقط انتخاب‌شده‌ها · {toPersianDigits(eligibleSelectedIds.length)} کالا
            </label>
          </div>
          {loadingProducts && <PanelLoading label="در حال دریافت کالاهای فروشگاه…" media rows={2} />}
          {incompleteProducts && <PanelIssue retry={reloadProducts}>فهرست کامل کالاها دریافت نشد.</PanelIssue>}
          {visibleProducts.length > 0 && <div className="seller-targets">
            {visibleProducts.map(product => {
              const isSelected = selectedDealsProducts.includes(product.id);
              const cap = dealMarginCap(product);
              return <div key={product.id} className="merchant-links" data-selected={isSelected || undefined}>
                <label className="seller-choose">
                  <input aria-label={`انتخاب ${product.title}`} type="checkbox" checked={isSelected}
                    onChange={event => setSelectedDealsProducts(ids => event.target.checked ? [...ids, product.id] : ids.filter(id => id !== product.id))} />
                  {product.image && <MerchantImage loading="lazy" src={product.image} alt="" />}
                  <span><strong>{product.title}</strong><span className="merchant-meta block">{formatPrice(product.price)} تومان</span></span>
                </label>
                {isSelected && <label className="merchant-line flex-wrap">
                  <span>درصد تخفیف</span>
                  <input className="w-24 border bg-white" aria-label={`درصد تخفیف ${product.title}`} type="number" inputMode="numeric"
                    min={0} max={cap} step={1} disabled={cap <= 0 || storeMarginLocked} value={dealDiscounts[product.id] ?? 0}
                    onChange={event => setDealDiscount(product, Number(event.target.value))} />
                  <span className="merchant-meta">{storeMarginLocked ? 'قیمت این کالا قفل ادمین است و تخفیف کمپین روی آن اعمال نمی‌شود'
                    : cap <= 0 ? 'این کالا ظرفیت تخفیف ندارد.' : `از سود تو تا ${toPersianDigits(cap)}٪`}</span>
                </label>}
              </div>;
            })}
          </div>}
          {!loadingProducts && !incompleteProducts && !visibleProducts.length && <PanelEmpty
            title={filtered ? 'کالایی با این فیلتر پیدا نشد.' : 'هنوز کالایی برای پیشنهاد ویژه نداری'}
            detail={filtered ? 'برای دیدن همهٔ کالاها فیلترها را پاک کن.' : 'اول یک کالا به فروشگاهت اضافه کن.'}
            action={filtered ? <button type="button" className="merchant-link" onClick={() => { setProductSearch(''); setSelectedOnly(false); }}>پاک کردن فیلترها</button>
              : onOpenCatalog && <PanelAction onClick={onOpenCatalog}>انتخاب کالا</PanelAction>} />}
          <div className="merchant-fields">
            <label>عنوان بخش پیشنهاد ویژه
              <input aria-label="عنوان بخش پیشنهاد ویژه" value={dealTitle} onChange={event => setDealTitle(event.target.value)} />
              <ContentCounter value={dealTitle} limit={limits.bannerTitle} />
            </label>
            <label>مدت پیشنهاد (ساعت)
              <input aria-label="مدت پیشنهاد (ساعت)" type="number" inputMode="numeric" min="1" max="168"
                value={customDealsHours} onChange={event => setCustomDealsHours(event.target.value)} />
            </label>
          </div>
          <label className="merchant-line">
            <input aria-label="نمایش شگفت‌انگیز اختصاصی در پیش‌نمایش پنل" type="checkbox" checked={isSellerDealsActive}
              disabled={savingWidget} onChange={() => void toggleWidget('storeDealsWidget')} />
            نمایش در پیش‌نمایش همین بخش
          </label>
          {(loadingProducts || incompleteProducts || selectableProducts.length > 0) && <div>
            <PanelAction pending={saving} disabled={loadingProducts || incompleteProducts} onClick={handleSaveSellerDeals}
              reason={!loadingProducts && !incompleteProducts && !eligibleSelectedIds.length ? 'برای ذخیره، حداقل یک کالا انتخاب کن.' : undefined}>
              ذخیره پیشنهاد ویژه
            </PanelAction>
          </div>}
          <div className="merchant-links border-t pt-4">
            <h3>پیشنهادهای سراسری</h3>
            <label className="merchant-line">
              <input type="checkbox" aria-label="پیشنهادهای ویژه همه فروشگاه‌ها" checked={isCentralDealsActive}
                disabled={savingWidget} onChange={() => void toggleWidget('dealsSlider')} />نمایش در فروشگاه
            </label>
          </div>
          {savingWidget && <span role="status">در حال ذخیرهٔ وضعیت نمایش…</span>}
          {isCentralDealsActive && <SellerCentralDeals key={currentStore.id} />}
          <div className="merchant-links"><h3>پرفروش‌ترین‌ها</h3><span className="merchant-tag">خودکار</span></div>
        </section>
      </div>
      <div id="seller-banners" hidden={panel !== 'seller-banners'}>
        <SellerAdLibrary activeBannerCampaignId={campaigns.find(c => c.type === 'banner' && c.status === 'active')?.id} onOpenCatalog={onOpenCatalog} />
      </div>
      <div id="seller-campaigns" hidden={panel !== 'seller-campaigns'}>
        <section className="merchant-stack">
          <PanelTitle title="برنامه‌های تبلیغاتی تو"
            help="نام برنامه را برای گزارش خودت انتخاب کن. برنامه برای کالاهایی ساخته می‌شود که در بخش پیشنهاد ویژه انتخاب کرده‌ای."
            status={!campaignLoading && !campaignError ? campaigns.length ? `${toPersianDigits(campaigns.length)} برنامه` : 'هنوز برنامه‌ای نساخته‌ای. نام و نوع اولین تبلیغ را انتخاب کن.' : undefined} />
          {campaignLoading ? <PanelLoading label="دریافت برنامه‌های تبلیغاتی" />
            : campaignError ? <PanelIssue retry={() => setRequest(value => value + 1)}>{campaignError}</PanelIssue>
            : <div>
              <div className="merchant-fields">
                <label>نام برنامه
                  <input aria-label="نام برنامه تبلیغاتی" value={newCampaignName} onChange={event => setNewCampaignName(event.target.value)} />
                  <ContentCounter value={newCampaignName} limit={limits.bannerTitle} />
                </label>
                <label>نوع برنامه
                  <select aria-label="نوع برنامه تبلیغاتی" value={newCampaignType} onChange={event => setNewCampaignType(event.target.value as 'banner'|'link')}>
                    <option value="banner">بنر</option><option value="link">لینک</option>
                  </select>
                </label>
              </div>
              <PanelAction pending={creatingCampaign} onClick={createCampaign}
                reason={!newCampaignName.trim() ? 'نام برنامه را بنویس.' : undefined}>ساخت برنامه</PanelAction>
            </div>}
          {campaigns.map(campaign => {
            const kind = { banner: 'بنر', link: 'لینک', widget: 'پیشنهاد ویژه' }[campaign.type];
            const expired = campaign.type === 'widget' && widgetEndsAt <= Date.now();
            const status = expired ? 'پایان‌یافته' : { active: 'فعال', paused: 'متوقف', archived: 'بایگانی‌شده', draft: 'پیش‌نویس' }[campaign.status];
            const canChangeStatus = campaign.type !== 'widget' && (campaign.status === 'active' || campaign.status === 'paused');
            const nextStatus = campaign.status === 'active' ? 'paused' : 'active';
            return <div key={campaign.id} className="merchant-links border-t py-2">
              <div><strong>{campaign.name}</strong><p className="merchant-meta">{kind} · {status}</p></div>
              {canChangeStatus && <PanelAction secondary pending={changing === campaign.id} disabled={!!changing} onClick={() => {
                setChanging(campaign.id);
                void storeApi.setSellerCampaignStatus(currentStore.slug, campaign.id, nextStatus)
                  .then(() => setCampaigns(items => items.map(item => item.id === campaign.id ? { ...item, status: nextStatus } : item)))
                  .catch(cause => error(cause instanceof Error ? cause.message : 'تغییر وضعیت برنامه انجام نشد.'))
                  .finally(() => setChanging(undefined));
              }}>{nextStatus === 'paused' ? 'متوقف کن' : 'دوباره فعال کن'}</PanelAction>}
            </div>;
          })}
          {!campaignLoading && !campaignError && <>
            <h3>عملکرد پیشنهاد ویژه</h3>
            {analytics ? <div className="merchant-links">
              <strong>{toPersianDigits(analytics.clicks)} کلیک</strong>
              <PanelAction secondary onClick={() => setShowStatsModal(true)}>دیدن گزارش کامل کلیک‌ها</PanelAction>
            </div> : <PanelEmpty title="هنوز گزارشی در دسترس نیست" detail="برای ثبت آمار، یک پیشنهاد ویژه در فروشگاهت فعال کن."
              action={<button type="button" className="merchant-link" onClick={() => setPanel('seller-deal')}>پیشنهاد ویژه</button>} />}
          </>}
        </section>
      </div>
      <AdCampaignStatsModal isOpen={showStatsModal} campaign={analytics} onClose={() => setShowStatsModal(false)} />
    </div>
  );
};
