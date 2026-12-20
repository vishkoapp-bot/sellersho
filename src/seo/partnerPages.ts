// Only these public platform routes have a dedicated HTML preview. The
// document shared by independent shops must remain brand-neutral.
export const partnerPages = [
  {
    view: 'join', path: 'join',
    title: 'سلرشو | بدون خرید اولیه کالا، فروشگاه اینترنتی خودت رو بساز',
    description: 'از محصولات تأمین‌کننده‌ها انتخاب کن، سودت رو مشخص کن و با فروشگاه اینترنتی خودت بفروش. بسته‌بندی و ارسال با تأمین‌کننده یا انبار سلرشو انجام می‌شه.',
  },
  {
    view: 'dropshipper_landing', path: 'become-seller',
    title: 'ساخت فروشگاه رایگان و محاسبه سود فروش | سلرشو',
    description: 'فروشگاه پایه رو رایگان بساز. قیمت پایه و سود رو با مثال مقایسه کن، کالا انتخاب کن و با نام خودت بفروش.',
  },
  {
    view: 'supplier_landing', path: 'become-supplier',
    title: 'ثبت‌نام تأمین‌کننده و عرضهٔ کالا | سلرشو',
    description: 'تولیدکننده یا عمده‌فروشی؟ محصولاتت رو به فروشنده‌های سلرشو معرفی کن و قیمت، موجودی، سفارش‌ها و تسویه رو از یک پنل مدیریت کن.',
  },
] as const;

// The HTML preload and the SVG consumer share one immutable resource, even
// when the route script arrives after the image has finished downloading.
export const journeyModels = {
  shop: '/assets/seller-journey-1712ec44ac5f12cd.webp',
  lamp: '/assets/seller-journey-4ab26444c2ed1532.webp',
  clock: '/assets/seller-journey-b89363c812117e4c.webp',
  parcel: '/assets/seller-journey-8323cd26a9497989.webp',
  factory: '/assets/seller-journey-dbe1ef37a93cc9f6.webp',
  home: '/assets/seller-journey-d30140e887fc11c5.webp',
  van: '/assets/seller-journey-713d4872803fc85d.webp',
  badge: '/assets/seller-journey-1ef3030213cc42c5.webp',
} as const;
export const sellerJourneyArt = journeyModels.shop;

export const supplierImages = {
  480: '/assets/partners-shop-480-d918cce9e663c784.avif',
  720: '/assets/partners-shop-720-5948fe29937ab761.avif',
  1200: '/assets/partners-shop-1200-9ea4cbc5b3685766.avif',
} as const;
export const supplierSrcSet = Object.entries(supplierImages).map(([width,url])=>url+' '+width+'w').join(', ');

export const partnerArt = {
  src: '/storefront/campaigns/partners-shop-1536.webp',
  srcSet: '/storefront/campaigns/partners-shop-720.webp 720w, /storefront/campaigns/partners-shop-1536.webp 1536w',
  sizes: '(max-width: 760px) min(90vw, 400px), (max-width: 1300px) 53vw, 710px',
  alt: 'ویترینی با سایه‌بان سبز که از دل یک جعبهٔ پستی باز شده است',
};
