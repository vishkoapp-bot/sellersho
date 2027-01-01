import { useContext, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import type { Product, Store } from '../../../types';
import { toPersianDigits } from '../../../utils/formatters';
import { FallbackImage } from '../../common/FallbackImage';
import { StorefrontLink, StorefrontLinkContext } from '../StorefrontLinks';
import { publicStoreText, slideInterval, storeDisplayName } from './templateContent';
import { TECH_MOBILE_IMAGE, MODERN_MOBILE_IMAGE, customText, heroSlidesOf, templateCustom, type TemplateConfig } from './templateTypes';

export function StorefrontHero({ store, config, products, aside, modern }: {
  store: Store;
  config: TemplateConfig;
  products: Product[];
  aside?: ReactNode;
  modern?: boolean;
}) {
  const custom = templateCustom(config);
  const slides = heroSlidesOf(config);
  const previewSlide = useContext(StorefrontLinkContext)?.previewSlide;
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [reduced, setReduced] = useState(false);
  const count = slides.length;
  useEffect(() => { setIndex(previewSlide?.index ?? 0); }, [count, previewSlide]);
  const active = count > 0 ? index % count : 0;
  const slide = slides[active];
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    if (!custom.heroAutoplay || count < 2 || reduced || stopped || hovered || focused) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % count), slideInterval(custom.heroIntervalSeconds) * 1000);
    return () => window.clearInterval(timer);
  }, [count, custom.heroAutoplay, custom.heroIntervalSeconds, focused, hovered, reduced, stopped, previewSlide]);

  const title = slide?.title || customText(config, 'heroTitle', storeDisplayName(store));
  const subtitle = slide?.subtitle || custom.heroSubtitle || publicStoreText(store.tagline);
  const image = slide?.image || custom.heroImage;
  const mobileDefault = image === '/templates/tech/hero.webp' ? TECH_MOBILE_IMAGE
    : image === '/templates/modern/hero.webp' ? MODERN_MOBILE_IMAGE : undefined;
  const mobile = modern && (slide?.mobileImage || (!slide?.image && (custom.heroMobileImage ?? mobileDefault)));
  const samples = image ? [] : [...new Set(products.map(product => product.image || product.images?.[0]).filter(Boolean))].slice(0, 3);
  const media = image ? [image] : samples;
  return (
    <section id="hero" className="showcase-hero" data-testid="store-hero-slider" data-media={media.length > 0} data-custom-image={Boolean(image)} data-upload={image?.startsWith("/static/")}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      aria-label={count > 1 ? 'بنرهای فروشگاه' : undefined}>
      <div className="showcase-hero-copy">
        <h1><StorefrontLink to={!image ? slide?.link : undefined}>{image === '/templates/tech/hero.webp' && title === 'بازی را جدی بگیر' ? <>بازی را <strong>جدی بگیر</strong></> : title}</StorefrontLink></h1>
        {subtitle && <p>{subtitle}</p>}
        <div className="showcase-hero-actions">
          <StorefrontLink to={custom.heroCtaLink} className="showcase-hero-cta" inactive="hide">{custom.heroCtaText || 'مشاهده کالاها'}<ArrowLeft size={19} aria-hidden="true" /></StorefrontLink>
        </div>
        {count > 1 && <div className="showcase-hero-controls">
          <button type="button" aria-label="اسلاید قبلی" onClick={() => setIndex((active - 1 + count) % count)}><ChevronRight size={18} aria-hidden="true" /></button>
          {modern && slides.map((_,i) => <button className="nava-dot" type="button" key={i} aria-label={'اسلاید ' + toPersianDigits(i+1)} aria-pressed={i===active} onClick={() => setIndex(i)}/>)}
          <span aria-live={stopped || focused || hovered ? 'polite' : 'off'}>{toPersianDigits(active + 1)} از {toPersianDigits(count)}</span>
          <button type="button" aria-label="اسلاید بعدی" onClick={() => setIndex((active + 1) % count)}><ChevronLeft size={18} aria-hidden="true" /></button>
          {custom.heroAutoplay && !reduced && <button type="button" aria-label={stopped ? 'پخش خودکار اسلایدها' : 'توقف پخش خودکار'} onClick={() => setStopped(value => !value)}>
            {stopped ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>}
        </div>}
      </div>
      {media.length > 0 && <div className="showcase-hero-media" data-count={media.length}>
        <StorefrontLink to={image ? slide?.link : undefined} label={title} className="block min-h-0 min-w-0">
          {mobile && image ? <picture><source media="(max-width: 639px)" srcSet={mobile}/><img src={image} alt="" fetchPriority="high" /></picture> : media.map((src, position) => <FallbackImage key={src} productMedia={!image} srcs={[src]} alt="" width={720} height={540}
            className={image ? undefined : 'product-media-surface'}
            fetchPriority={position === 0 ? 'high' : 'auto'} loading={position === 0 ? 'eager' : 'lazy'} fallback={null} />)}
        </StorefrontLink>
      </div>}
      {aside}
    </section>
  );
}
