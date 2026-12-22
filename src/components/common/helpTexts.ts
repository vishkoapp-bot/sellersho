export const shippingExplainer = 'مبلغ دقیق ارسال هنگام ثبت سفارش، بر اساس وزن مرسوله و مقصد محاسبه و به فاکتور اضافه می‌شود.';
export const checkoutPaymentTitle = 'پرداخت پس از ثبت سفارش';

export function checkoutPaymentNotice(baleAvailable: boolean | null): string {
  const orderNotice = 'با ثبت سفارش مبلغی کسر نمی‌شود. وضعیت پرداخت را در «سفارش‌های من» ببینید.';
  if (baleAvailable === true) return `پس از ثبت سفارش، صورتحساب را در بله پرداخت کنید. ${orderNotice}`;
  if (baleAvailable === false) return `درگاه پرداخت آنلاین فعلاً در دسترس نیست. ${orderNotice} برای پرسش دربارهٔ پرداخت، شمارهٔ سفارش را به پشتیبانی بدهید.`;
  return orderNotice;
}
