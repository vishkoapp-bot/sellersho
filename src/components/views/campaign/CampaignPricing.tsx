import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, Eye, PackageOpen, Store } from 'lucide-react';
import { apiRequest } from '../../../services/apiClient';
import { journeyModels } from '../../../seo/partnerPages';
import { record } from './acquisition';
import { Start, useCampaign } from './CampaignNav';
import { educationalPrice, educationalSales, publicProducts, readExamplePrice, readExampleQuantity, type PartnerProduct } from './campaignModel';
import { OFFICIAL_NICHES } from '../../../data/niches';
import { DEFAULT_SELLER_MARGIN } from '../../../utils/pricingEngine';
import { productDisplayImage } from '../../../utils/productImage';

const fa = new Intl.NumberFormat('fa-IR', {maximumFractionDigits:2});
const digits = new Intl.NumberFormat('fa-IR',{useGrouping:false});
const sampleQuantities = [5, 10, 30];
function price(amount:number|undefined) {
  return amount === undefined ? '—' : <>{fa.format(amount)} <small>تومان</small></>;
}
function SampleLamp() {
  return <svg viewBox="0 0 228 242" role="img" aria-label="چراغ مطالعه، کالای مثال" className="sample-lamp">
    <image href={journeyModels.lamp} width="228" height="242"/>
  </svg>;
}

type Example = { base:number|null; percent:number; onPercent:(p:number) => void; min:number; max:number };
function Slider({example, preview=false, disabled=false}:{example:Example;preview?:boolean;disabled?:boolean}) {
  const id = preview ? 'demo-margin' : 'partner-margin';
  const {percent,onPercent,min,max} = example;
  return <div className="margin-control">
    <label htmlFor={id}>درصد سود <output htmlFor={id}>{fa.format(percent)}٪</output></label>
    <input id={id} name={id} type="range" min={min} max={max} step={Number.isInteger(min) && Number.isInteger(max) ? 1 : .01}
      value={percent} disabled={disabled || min === max} dir="rtl" aria-valuetext={fa.format(percent)+' درصد'}
      onChange={event => onPercent(event.target.valueAsNumber)} />
    <div className="margin-limits" aria-hidden="true"><span>{fa.format(min)}٪</span><span>{fa.format(max)}٪</span></div>
  </div>;
}

export function CampaignPricing({min=5,max=35}:{min?:number;max?:number}) {
  const [value,setValue] = useState('۱٬۰۰۰٬۰۰۰');
  const [percent,setPercent] = useState(DEFAULT_SELLER_MARGIN);
  const [quantityText,setQuantityText] = useState('۱');
  const priceInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  useLayoutEffect(() => { if (editing) priceInput.current?.select(); }, [editing]);
  const interacted = () => record('profit_calculator_used','seller','calculator');
  const base = readExamplePrice(value);
  const low = Number.isFinite(min) && min >= 0 && min <= 1000 ? +min.toFixed(2) : 5;
  const high = Number.isFinite(max) && max <= 1000 ? Math.max(low,+max.toFixed(2)) : Math.max(low,35);
  const example = {base, percent:Math.min(high,Math.max(percent,low)), min:low, max:high,
    onPercent:(p:number) => { setPercent(p); interacted(); }};
  const estimate = educationalPrice(base,example.percent);
  const quantity = readExampleQuantity(quantityText);
  const sales = educationalSales(estimate,quantity);
  const quantityError = quantity === null ? 'تعداد فروش رو با عدد صحیح بین ۱ تا ۹۹۹٬۹۹۹ بنویس.' :
    estimate && !sales ? 'جمع فروش برای این مثال خیلی بزرگه. تعداد یا قیمت پایه رو کم کن.' : '';
  function changeQuantity(text:string) {
    setQuantityText(text);
    interacted();
  }
  const {page} = useCampaign();
  return <>
    {page==='seller' && <Showcase example={example}/>}
    <section className="partner-economics campaign-band" id="profit" tabIndex={-1} aria-labelledby="profit-title">
      <div className="partner-wrap pricing-sheet">
        <div className="price-intro">
          <h2 id="profit-title">چقدر سود می‌کنی؟</h2>
          <p>سودت روی قیمت پایه حساب می‌شه. قیمت پایه یعنی قیمت عمده به‌علاوهٔ سهم سلرشو.</p>
          <div className="price-input">
            <SampleLamp/>
            <div>
              <label htmlFor="partner-base">قیمت پایه نمونه <small>(تومان)</small></label>
              <input ref={priceInput} id="partner-base" name="basePrice" inputMode="numeric" autoComplete="off" maxLength={15} dir="ltr"
                value={value} aria-invalid={!base} aria-describedby={base ? undefined : 'price-problem'}
                onChange={e=>{setValue(e.target.value);interacted();}}
                onFocus={()=>{if(base) setValue(digits.format(base)); setEditing(true);}}
                onBlur={()=>{if(base) setValue(fa.format(base));setEditing(false);}}/>
              {!base && <span id="price-problem" role="alert">مبلغ رو با عدد صحیح و بیشتر از صفر بنویس.</span>}
            </div>
          </div>
          <Slider example={example}/>
          <div className="example-quantity">
            <label htmlFor="partner-quantity">تعداد فروش</label>
            <input id="partner-quantity" name="quantity" dir="ltr" inputMode="numeric" autoComplete="off"
              value={quantityText} aria-invalid={Boolean(quantityError)} aria-describedby={quantityError ? 'quantity-problem' : undefined}
              onChange={event=>changeQuantity(event.target.value)} onBlur={()=>{ if (quantity !== null) setQuantityText(digits.format(quantity)); }}/>
            <div className="example-presets" role="group" aria-label="تعداد فروش پیشنهادی برای مثال">
              {sampleQuantities.map(count=><button key={count} type="button" aria-pressed={quantity===count}
                onClick={()=>changeQuantity(digits.format(count))}>{fa.format(count)} فروش</button>)}
            </div>
            {quantityError && <p id="quantity-problem" className="quantity-problem" role="alert">{quantityError}</p>}
          </div>
        </div>
        <div className="example-result">
          <h3>نتیجهٔ این مثال</h3>
          <dl>
            <div><dt>قیمت فروش هر کالا</dt><dd id="example-unit-price">{price(estimate?.retail)}</dd></div>
            <div hidden={quantity===1}><dt>سود ناخالص هر فروش</dt><dd id="example-gross">{price(estimate?.gross)}</dd></div>
            <div hidden={quantity===1}><dt>جمع فروش</dt><dd id="example-total-sales">{price(sales?.retail)}</dd></div>
            <div><dt>سود ناخالص کل</dt><dd id="example-total-gross" aria-live="polite" aria-atomic="true">{price(sales?.gross)}</dd></div>
          </dl>
          <Start role="seller" at="calculator"/>
        </div>
        <div className="price-disclosure">
          <p>قیمت فروش به صد تومان گرد می‌شه. سود خالص به تخفیف، تبلیغات و مرجوعی هم بستگی داره.</p>
        </div>
      </div>
    </section>
    {page!=='seller' && <Showcase example={example}/>}
  </>;
}

function ProductImage({product}:{product:PartnerProduct}) {
  const [failed,setFailed] = useState(false);
  if (failed) return <span className="unavailable-image"><PackageOpen aria-hidden="true"/>تصویر در دسترس نیست</span>;
  return <img className="product-media-surface" src={productDisplayImage(product.imageUrl)} alt={product.title} width="300" height="300"
    loading="lazy" decoding="async" onError={()=>setFailed(true)}/>;
}

function Showcase({example}:{example:Example}) {
  const root = useRef<HTMLElement>(null);
  const [near,setNear] = useState(false);
  const [attempt, retry] = useState(0);
  const [products,setProducts] = useState<PartnerProduct[]|null>(null);
  const [failed,setFailed] = useState(false);
  const [niche,setNiche] = useState('');
  const [offset,setOffset] = useState(0);
  const [preview,setPreview] = useState<PartnerProduct>();
  const [sampleLayout,setSampleLayout] = useState<'phone'|'desktop'>('phone');
  const estimate = educationalPrice(example.base,example.percent);
  useEffect(()=>{
    if (!root.current || !('IntersectionObserver' in window)) {setNear(true);return;}
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {setNear(true);observer.disconnect();}
    // The seller catalogue is just below the fold. A large prefetch margin
    // competes with its opening illustration on slow mobile connections.
    },{rootMargin:'64px 0px'});
    observer.observe(root.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if (!near) return;
    const controller = new AbortController();
    const {signal} = controller;
    setFailed(false);
    void apiRequest<{products:unknown}>('/public/partner-products',{signal,timeout:7500})
      .then(data=>{
        if (!Array.isArray(data?.products)) throw new Error('invalid catalogue');
        if (!signal.aborted) setProducts(publicProducts(data.products));
      }).catch(()=> { if(!signal.aborted) setFailed(true); });
    return ()=>controller.abort();
  },[near,attempt]);
  const niches = new Map<string,string>();
  products?.forEach(product => product.nicheIds.forEach((id,index) => {
    const title = OFFICIAL_NICHES.find(item => item.id === id)?.title || product.nicheTitles[index];
    if (title) niches.set(id, title);
  }));
  const filtered = products?.filter(p=>!niche || p.nicheIds.includes(niche)) || [];
  const sampleProduct = preview ?? filtered[0];
  const loadingExample = !products && !failed;
  const changeNiche = (id:string) => {
    setNiche(id);
    setOffset(0);
    setPreview(undefined);
  };
  const previewRef = useRef<HTMLDivElement>(null);
  const exampleRef = useRef<HTMLDetailsElement>(null);
  const previewButton = useRef<HTMLButtonElement | null>(null);
  const showPreview = () => {
    if (exampleRef.current) exampleRef.current.open = true;
    previewRef.current?.focus({preventScroll:true});
    previewRef.current?.scrollIntoView({block:'center'});
  };
  useLayoutEffect(() => { if (preview) showPreview(); }, [preview]);
  const sample = (product:PartnerProduct) => {
    record('product_demo_viewed','seller','showcase');
    if (preview === product) showPreview();
    else setPreview(product);
  };

  return <section className="partner-wrap campaign-band partner-products" ref={root} id="catalog" tabIndex={-1}
    data-observe="product_showcase_viewed" aria-labelledby="catalog-heading">
    <h2 id="catalog-heading">چه کالاهایی می‌تونی بفروشی؟</h2>
    <a className="partner-link" href="/?category=all">مشاهده همه کالاهای فروشگاه</a>
    {failed ? <div className="campaign-message" role="status">
      فهرست محصولات دریافت نشد. <button id="retry-products" className="partner-link" onClick={()=>retry(n=>n+1)}>تلاش دوباره</button>
    </div> : products?.length === 0 ? <p className="campaign-message">فعلاً محصولی برای نمایش عمومی موجود نیست. فهرست به‌روز کالاها رو در پنل فروشنده ببین.</p> :
      <>
        <p className="catalog-caption">با زدن <Eye aria-label="پیش‌نمایش" role="img" size={18}/> کالا رو در ویترین نمونه ببین. قیمت واقعی در پنل فروشنده است.</p>
        {!products ? <div role="status" aria-label="دریافت محصولات قابل عرضه" className="catalog-loading" /> :
          niches.size > 3 ? <label className="group-select">حوزهٔ فروش
            <select aria-label="فیلتر بر اساس حوزهٔ فروش" name="niche" value={niche} onChange={event=>changeNiche(event.target.value)}>
              <option value="">همهٔ حوزه‌ها</option>
              {Array.from(niches,([id,title])=><option value={id} key={id}>{title}</option>)}
            </select>
            <span role="status">{fa.format(filtered.length)} کالا</span>
          </label> : <div className="campaign-filter" role="group" aria-label="فیلتر حوزهٔ فروش">
            {Array.from(new Map([['','همهٔ حوزه‌ها'],...niches])).map(([id,title])=>
              <button key={id} type="button" aria-pressed={id===niche} data-niche={id}
                onClick={()=>changeNiche(id)}>{title}</button>)}
          </div>}
        <details className="catalog-sample">
          <summary>مثال آموزشی قیمت و سود <ChevronDown size={17} aria-hidden="true"/></summary>
          <div>
            {example.base ? <dl>
              <div><dt>قیمت پایه</dt><dd>{price(example.base)}</dd></div>
              <div><dt>قیمت فروش</dt><dd>{price(estimate?.retail)}</dd></div>
              <div><dt>سود ناخالص</dt><dd>{price(estimate?.gross)}</dd></div>
            </dl> : <span>یک مبلغ معتبر وارد کن.</span>}
            <a href="#profit" className="partner-link">تغییر مثال</a>
          </div>
        </details>
        <div className="partner-shelf" aria-busy={!products}>
          {!products && [0,1,2,3].map(i=><div key={i} className="catalog-stub" aria-hidden="true">
            <div className="showcase-photo"/>
            <span className="product-meta"/><span className="stub-title"/>
            <span className="stub-cta"/>
          </div>)}
          {filtered.slice(offset,offset+4).map(product=><article key={product.id}>
            <div className="showcase-photo product-media-surface"><ProductImage product={product}/></div>
            <div className="product-meta">{product.categoryTitle}</div>
            <h3>{product.title}</h3>
            <div className="product-actions">
              <Start role="seller" at="product" product={product}>فروش این کالا<span className="sr-only">، {product.title}</span></Start>
              <button type="button" onClick={event=>{previewButton.current=event.currentTarget;sample(product);}} aria-controls="shop-example"
                title="پیش‌نمایش در ویترین" aria-label={'پیش‌نمایش در ویترین، '+product.title}>
                <Eye aria-hidden="true" size={19}/>
              </button>
            </div>
          </article>)}
        </div>
        {!products && <div className="catalog-nav-slot" aria-hidden="true"/>}
        {filtered.length>4 && <div className="page-products">
          <button aria-label="محصولات پیشین" disabled={!offset} onClick={()=>{setOffset(n=>n-4);setPreview(undefined);}}><ArrowRight aria-hidden="true"/></button>
          <span role="status">صفحه {fa.format(offset/4+1)} از {fa.format(Math.ceil(filtered.length/4))}</span>
          <button aria-label="محصولات بعدی" disabled={offset+4>=filtered.length} onClick={()=>{setOffset(n=>n+4);setPreview(undefined);}}><ArrowLeft aria-hidden="true"/></button>
        </div>}
      </>}
    <details id="shop-example" ref={exampleRef} className="campaign-shop-example" aria-busy={loadingExample}
      onKeyDown={event=>{
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        const origin = previewButton.current;
        if (origin?.isConnected) origin.focus();
        else event.currentTarget.querySelector('summary')?.focus();
      }}
      onToggle={event=>{if (!event.currentTarget.open) previewButton.current=null;}}>
      <summary><Store aria-hidden="true" size={19}/>پیش‌نمایش ویترین با قیمت نمونه<ChevronDown size={18} aria-hidden="true"/></summary>
      {sampleProduct || loadingExample ? <>
        <div className="partner-heading">
          <h3>نمایش برای مشتری</h3>
          <div className="audience-tabs" role="group" aria-label="اندازهٔ ویترین نمونه">
            <button type="button" disabled={loadingExample} aria-pressed={sampleLayout==='phone'} onClick={()=>setSampleLayout('phone')}>موبایل</button>
            <button type="button" disabled={loadingExample} aria-pressed={sampleLayout==='desktop'} onClick={()=>setSampleLayout('desktop')}>دسکتاپ</button>
          </div>
        </div>
        <div ref={previewRef} tabIndex={-1} id="demo-shop" data-layout={sampleLayout}>
          <div className="sample-preview">
            {sampleProduct ? <ProductImage product={sampleProduct} key={sampleProduct.id}/> : <span aria-hidden="true" className="sample-image-placeholder"/>}
            <div><h3>{sampleProduct?.title || 'در حال دریافت کالا'}</h3>
              <p aria-live="polite">قیمت نمونه {price(estimate?.retail)}</p></div>
          </div>
          <div>
            <p>با تغییر درصد سود، قیمت نمونه عوض می‌شه. چیزی در فروشگاهت ثبت نمی‌شه.</p>
            <Slider example={example} preview disabled={loadingExample}/>
            {example.base ? <p>سود ناخالص نمونه {price(estimate?.gross)}</p> : <a className="partner-link" href="#profit">قیمت پایه رو اصلاح کن</a>}
            {sampleProduct ? <Start at="example_shop" role="seller" product={{ ...sampleProduct, samplePercent: example.percent }}>انتخاب این کالا</Start> :
              <button type="button" className="partner-cta" disabled>انتخاب این کالا<ArrowLeft aria-hidden="true" size={18}/></button>}
          </div>
        </div>
      </> : products?.length === 0 || failed ? <p className="campaign-message">وقتی کالای قابل عرضه برای نمایش باشه، می‌تونی همین‌جا ویترین نمونه رو امتحان کنی.</p> : null}
      {!failed && products?.length !== 0 && <p className="continue-product">بعد از ورود، موجودی دوباره بررسی می‌شه. افزودن کالا با تأیید توئه.</p>}
    </details>
  </section>;
}
