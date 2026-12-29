import { Niche } from '../types/index';

export const OFFICIAL_NICHES: Niche[] = [
  {
    id: 'niche-smartwatch',
    title: 'ساعت هوشمند و گجت‌های پوشیدنی',
    slug: 'smartwatch',
    categorySlug: 'digital',
    badge: 'پرفروش‌ترین نیچ دیجیتال',
    description: 'انواع ساعت‌های هوشمند اولترا، بندهای متنوع و گجت‌های پایش سلامت',
  },
  {
    id: 'niche-powerbank',
    title: 'پاوربانک و تجهیزات شارژ سریع',
    slug: 'powerbank',
    categorySlug: 'digital',
    badge: 'تقاضای مداوم بازار',
    description: 'پاوربانک‌های ظرفیت بالا، کابل‌های فست و آداپتورهای استاندارد',
  },
  {
    id: 'niche-audio',
    title: 'هدفون، هندزفری و اسپیکر بلوتوثی',
    slug: 'audio',
    categorySlug: 'digital',
    badge: 'حاشیه سود بالا',
    description: 'انواع هندزفری‌های نویزکنسلینگ و اسپیکرهای پرتابل باکیفیت',
  },
  {
    id: 'niche-gold',
    title: 'طلا و زیورآلات ۱۸ عیار استاندارد',
    slug: 'gold-jewelry',
    categorySlug: 'gold',
    badge: 'ارزش سبد بالا (AOV)',
    description: 'پلاک‌های طلای رسمی ون‌کلیف، دستبند و آویزهای با فاکتور معتبر اتحادیه',
  },
  {
    id: 'niche-leather',
    title: 'کیف و اکسسوری چرم طبیعی',
    slug: 'leather-fashion',
    categorySlug: 'fashion',
    badge: 'لوکس و ترند',
    description: 'کیف‌های دوشی، کمربند و دستبندهای چرم طبیعی دست‌دوز',
  },
  {
    id: 'niche-appliances',
    title: 'لوازم برقی و پخت‌وپز خانه',
    slug: 'home-appliances',
    categorySlug: 'appliances',
    badge: 'مشتریان خانگی',
    description: 'سرخ‌کن‌های بدون روغن، خردکن و ملزومات مدرن آشپزخانه',
  },
  {
    id: 'niche-beauty',
    title: 'مراقبت پوست، مو و زیبایی',
    slug: 'beauty-care',
    categorySlug: 'beauty',
    badge: 'خرید تکرارشونده',
    description: 'سرم‌های تقویت‌کننده، ماسک و لوازم مراقبت شخصی با ضمانت اصالت',
  },
  {
    id: 'niche-culture',
    title: 'کتاب کنکور، رمان و نوشت‌افزار',
    slug: 'books-stationery',
    categorySlug: 'culture',
    badge: 'فصل تحصیلی و آموزشی',
    description: 'کتاب‌های جامع کنکور، رمان‌های پرفروش و ملزومات لوکس تحریر',
  },
  {
    id: 'niche-car',
    title: 'لوازم فنی، نظم‌دهنده و نگهداری خودرو',
    slug: 'car-accessories',
    categorySlug: 'car',
    badge: 'بازار تخصصی',
    description: 'پمپ باد دیجیتال، جامپ‌استارتر و گجت‌های سفر و خودرو',
  },
];

// Category ancestry is resolved against the live tree. Never turn a
// generic product category into every specialist topic in that category.
export const getProductNicheIds = (product: { nicheIds?: string[]; category?: string }): string[] =>
  Array.isArray(product.nicheIds) ? product.nicheIds : [];
