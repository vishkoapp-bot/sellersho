import React, { useEffect, useState } from 'react';
import { ArrowUp, Mail, Phone, Send, ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { apiRequest } from '../services/apiClient';
import { siteContentApi } from '../services/siteContentApi';
import { normalizePersianText, pathForView } from '../utils/routing';
import type { StaticPageKey } from '../context/storeContextTypes';
import { CENTRAL_SHOP_PATH } from '../utils/platformHost';
import { followStoreLink } from '../utils/followStoreLink';

export const Footer: React.FC = () => {
  const { openStaticPage, setActiveView, toPersianDigits } = useStore();
  const [returnWindowDays, setReturnWindowDays] = useState<number | null>(null);
  const [content, setContent] = useState<Record<string, unknown>>({});
  const [publishedPageKeys, setPublishedPageKeys] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ days?: unknown }>('/public/return-window-days').then(response => {
      const days = Number(response?.days);
      if (!cancelled && Number.isFinite(days) && days >= 1 && days <= 365) setReturnWindowDays(Math.round(days));
    }).catch(() => {});
    siteContentApi.getContent()
      .then(response => { if (!cancelled) setContent(response); })
      .catch(() => {});
    siteContentApi.getStaticPages()
      .then(pages => { if (!cancelled) setPublishedPageKeys(pages.map(page => page.key)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const text = (key: string, fallback: string) => {
    const value = content[key];
    return typeof value === 'string' && value.trim() ? value : fallback;
  };

  const infoLinks: Array<[StaticPageKey, string]> = [
    ['about', text('footer.link_about', 'درباره سلرشو')],
    ['faq', text('footer.link_faq', 'پرسش‌های متداول')],
    ['terms', text('footer.link_terms', returnWindowDays ? `قوانین و مهلت تست ${toPersianDigits(returnWindowDays)} روزه` : 'قوانین و مهلت تست')],
    ['privacy', text('footer.link_privacy', 'حریم خصوصی')],
    ['license', text('footer.link_license', 'مجوزها و نمادها')],
  ];
  const publicLinks = infoLinks.filter(([key]) => publishedPageKeys === null || publishedPageKeys.includes(key));
  const phone = text('footer.phone', '021-9100-8080');
  const dialNumber = normalizePersianText(phone).replace(/[\s().-]/g, '');
  const phoneHref = /^0[1-9]\d{9}$/.test(dialNumber) ? `+98${dialNumber.slice(1)}` : dialNumber;
  const telegramPhone = '09331796649';
  const telegramDisplayPhone = toPersianDigits(telegramPhone);
  const email = text('footer.email', 'support@selersho.ir').trim();

  return (
    <footer className="central-footer">
      <div className="central-wrap">
        <div className="central-footer-grid">
          <div className="central-footer-about">
            <a href={CENTRAL_SHOP_PATH} className="central-wordmark" onClick={event => followStoreLink(event, () => setActiveView('customer'))}>
              <span className="central-mark"><ShoppingBag size={22} aria-hidden="true" /></span><span>سلرشو</span>
            </a>
            <p>{text('footer.about_text', 'خرید آنلاین انواع کالای دیجیتال، مد و لوازم خانگی با مهلت تست و مرجوعی و ارسال به سراسر کشور.')}</p>
          </div>
          {publicLinks.length > 0 && <nav aria-label="راهنمای خرید">
            <h2>راهنمای خرید</h2>
            {publicLinks.map(([key, label]) => (
              <a key={key} href={pathForView('static_page', { staticPageKey: key })}
                onClick={event => followStoreLink(event, () => openStaticPage(key))}>{label}</a>
            ))}
          </nav>}
          <nav aria-label="همکاری با سلرشو">
            <h2>همکاری با سلرشو</h2>
            <a href="/join">شروع همکاری با سلرشو</a>
            <a href={pathForView('supplier_landing')} onClick={event => followStoreLink(event, () => setActiveView('supplier_landing'))}>{text('footer.link_supplier', 'همکاری تأمین‌کننده')}</a>
            <a href={pathForView('dropshipper_landing')} onClick={event => followStoreLink(event, () => setActiveView('dropshipper_landing'))}>{text('footer.link_dropship', 'راه‌اندازی ویترین دراپ‌شیپینگ')}</a>
            <a href={pathForView('warehouse_panel')} onClick={event => followStoreLink(event, () => setActiveView('warehouse_panel'))}>{text('footer.link_warehouse', 'ورود عملیات انبار')}</a>
          </nav>
          <div className="central-footer-contact">
            <h2>ارتباط با ما</h2>
            {/^(\+)?[0-9]{3,15}$/.test(dialNumber)
              ? <a href={`tel:${phoneHref}`}><Phone size={16} aria-hidden="true" /><bdi>{phone}</bdi></a>
              : <bdi>{phone}</bdi>}
            <a href={`https://t.me/+98${telegramPhone.slice(1)}`} target="_blank" rel="noopener noreferrer">
              <Send size={16} aria-hidden="true" /><bdi dir="ltr">{telegramDisplayPhone}</bdi><span>پشتیبانی تلگرام</span>
            </a>
            {/^[^\s@?#&]+@[^\s@?#&]+\.[^\s@?#&]+$/.test(email)
              ? <a href={`mailto:${encodeURIComponent(email).replace('%40', '@')}`}><Mail size={16} aria-hidden="true" /><bdi>{email}</bdi></a>
              : <bdi>{email}</bdi>}
          </div>
        </div>

        <div className="central-footer-bottom">
          <p>{text('footer.copyright', '© سلرشو. کلیه حقوق محفوظ است.')}</p>
          <button type="button" onClick={() => window.scrollTo({ top: 0 })}>بازگشت به بالا <ArrowUp size={17} aria-hidden="true" /></button>
        </div>
      </div>
    </footer>
  );
};
