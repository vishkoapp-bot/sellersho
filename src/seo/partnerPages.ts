// Only these public platform routes have a dedicated HTML preview. The
// document shared by independent shops must remain brand-neutral.
export const partnerPages = [
  {
    view: 'join', path: 'join',
    title: 'همکاری با سلرشو | ثبت‌نام دراپ‌شیپر و تأمین‌کننده',
    description: 'فروشگاه آنلاین خود را بدون خرید موجودی بسازید یا محصولاتتان را به فروشندگان سلرشو معرفی کنید.',
  },
  {
    view: 'dropshipper_landing', path: 'become-seller',
    title: 'ساخت فروشگاه و ثبت‌نام دراپ‌شیپر | سلرشو',
    description: 'کالاها را از کاتالوگ انتخاب کنید و بدون خرید عمده بفروشید. پلن‌های فروشگاه و نحوهٔ محاسبهٔ سود را ببینید.',
  },
  {
    view: 'supplier_landing', path: 'become-supplier',
    title: 'ثبت‌نام تأمین‌کننده و عرضهٔ کالا | سلرشو',
    description: 'شرایط همکاری را بخوانید، به جمع تأمین‌کنندگان سلرشو بپیوندید و محصولات خود را به فروشندگان معرفی کنید.',
  },
] as const;

// The HTML preload and the SVG consumer share one immutable resource, even
// when the route script arrives after the image has finished downloading.
export const sellerJourneyArt = '/assets/seller-journey-4e4a57e27e0864ff.webp';

export const partnerArt = {
  src: '/storefront/campaigns/partners-shop-1536.webp',
  srcSet: '/storefront/campaigns/partners-shop-720.webp 720w, /storefront/campaigns/partners-shop-1536.webp 1536w',
  sizes: '(max-width: 760px) min(90vw, 400px), (max-width: 1300px) 53vw, 710px',
  alt: 'ویترینی با سایه‌بان سبز که از دل یک جعبهٔ پستی باز شده است',
};
