import './composed.provider';
import { catalogApi } from '../../../src/services/catalogApi';

const params = new URLSearchParams(location.search);
if (params.has('edit-catalog')) {
  catalogApi.getCategories = async () => [{ id: 'bags', slug: 'bags', title: 'کیف' }];
  catalogApi.getNiches = async () => [{ id: 'travel', slug: 'travel', title: 'سفر', categorySlug: 'bags' }];
}
const failFirst = params.has('fail-first');
const fetchFixture = window.fetch.bind(window);
const attempts = new Map<string, number>();
const longReference = 'FIXTURE-REFERENCE-' + '7'.repeat(90);
const pendingTransfers: Array<{ id: string; reference: string }> = [];
const storageRuns: number[] = [];
const productWrites: unknown[] = [];
const smsWrites: unknown[] = [];
let centralShop = '';
let warehouseReturnAddress = {
  id: 'fixture-central-warehouse', name: 'انبار مرکزی نمونه', cityName: 'قم',
  returnAddress: '', returnPostalCode: '',
};
let finishTransfer: (() => void) | undefined;
let storefrontApprovalPending = true;
let centerDecided = false;
let centerAttempts = 0;
let noticeReady = false;
let noticeRead = false;
const approvalId = 'req-e2f12b33-3954-4561-b23a-bbeb33832d00';
let adminBanners = params.has('seed-banners') ? [{
  id: 'fixture-banner', title: 'بنر نمونه برای ویرایش', subtitle: '', position: 'hero', sortOrder: 0, isActive: true,
  imageUrl: '/storefront/campaigns/selersho-editorial-digital-v1.webp', linkUrl: '/catalog',
}] : [];
Object.assign(window, { adminMobileFixture: {
  pendingTransfers, storageRuns, smsWrites, productWrites, finishTransfer: () => finishTransfer?.(),
  get warehouseReturnAddress() { return warehouseReturnAddress; },
} });

let priceDecision = 'pending';
let windowRule = {scope:'',days:30,capBps:1000};
window.fetch = async (input, options) => {
  const { pathname, searchParams } = new URL(String(input), location.href);
  if (pathname === '/api/v1/admin/price-windows') {
    if (options?.method === 'PUT') {
      windowRule = JSON.parse(String(options.body));
      return Response.json({saved:true,scope:windowRule.scope});
    }
    return Response.json({rules:[windowRule],categories:[{id:'cat-test',title:'لوازم خانه'}]});
  }
  if (pathname === '/api/v1/admin/supplier-prices') {
    const row = {id:'PIN-test',product:'محصول آزمایشی',variant:'سبز',supplier:'نمونه',before:10600,after:11200,
      base:10000,days:30,capBps:1000,status:priceDecision,auto:false,createdAt:'2026-12-01T00:00:00Z'};
    return Response.json({items:[row],total:1,pending:priceDecision==='pending'?1:0});
  }
  if (pathname === '/api/v1/admin/price-increases/PIN-test/review') {
    priceDecision=JSON.parse(String(options?.body)).approved?'approved':'rejected';
    return Response.json({id:'PIN-test',success:true,status:priceDecision});
  }
  if (pathname === '/api/v1/admin/approvals' && searchParams.get('scope') === 'center') {
    const waiting = !centerDecided;
    const created = '2026-11-22T12:00:00Z';
    const items = [
      {kind:'challenge',id:'challenge-31',role:'supplier',title:'بررسی مدل تازهٔ هدفون بی‌سیم با قابلیت حذف صدای محیط',name:'تأمین‌کنندهٔ آزمایشی',status:waiting?'pending':'rejected',waiting,created,detail:{variant:'مشکی'}},
      {kind:'withdrawal',id:'withdraw-7',role:'customer',title:'درخواست آزمایشی',status:'pending',waiting:true,created},
      {kind:'early',id:'early-9',role:'dropshipper',title:'فروشگاه آزمایشی',status:'pending',waiting:true,created},
    ].filter(row => (searchParams.get('status') === 'all' || row.waiting) && (!searchParams.has('q') || row.id.includes(searchParams.get('q')!)));
    return Response.json({items,total:items.length,pending:waiting?3:2,kinds:['challenge','withdrawal','early'],roles:['supplier','customer','dropshipper'],statuses:['pending','rejected']});
  }
  if (pathname === '/api/v1/admin/exclusivity-challenges/challenge-31/review' && options?.method === 'POST') {
    const {decision, reason} = JSON.parse(String(options.body));
    if (++centerAttempts === 1) return Response.json({success:true,id:'wrong',status:decision});
    if (reason !== 'نیاز به اصلاح' || decision !== 'rejected') return Response.json({}, {status:400});
    centerDecided = true;
    return Response.json({success:true,id:'challenge-31',status:decision});
  }
  const attempt = (attempts.get(pathname) ?? 0) + 1;
  attempts.set(pathname, attempt);
  const failure = (error: string) => Response.json({ error }, { status: 503 });
  if (params.has('live-notice') && pathname === '/api/v1/admin/notifications') {
    if (searchParams.has('after')) noticeReady = true;
    return Response.json({ unreadCount: noticeReady && !noticeRead ? 1 : 0, notifications: !noticeReady ? [] : [{
      id: 'notice-1', kind: 'store_change_requested', title: 'درخواست جدید تغییر نشانی',
      body: 'مشاهده درخواست فروشگاه', status: noticeRead ? 'read' : 'pending',
      payload: { approval_id: 'address' }, createdAt: '2026-11-22T12:00:00Z',
    }] });
  }
  if (params.has('live-notice') && pathname === '/api/v1/admin/notifications/read') {
    noticeRead = JSON.parse(String(options?.body)).ids?.[0] === 'notice-1';
    return Response.json({ success: true, updated: Number(noticeRead) });
  }
  if (pathname === '/api/v1/admin/user-directory' && options?.method === 'POST') {
    const { search, role, status } = JSON.parse(String(options.body));
    const createdAt = '2026-11-22T00:00:00Z';
    const seller = { id: 'seller', fullName: 'مینا کیان', mobile: '09010000001', role: 'customer', isActive: true, createdAt, capabilities: ['customer', 'seller'] };
    const supplier = { id: 'supplier', fullName: 'آوا رضایی', mobile: '09010000002', role: 'supplier', isActive: false, createdAt, capabilities: ['supplier'] };
    if (search && search !== 'شرکت کیان') return Response.json({ items: [], total: 0 });
    if (role === 'supplier' || status === 'inactive' || search) return Response.json({ items: [supplier], total: 1 });
    if (searchParams.get('cursor') === 'fixture-cursor') return Response.json({ items: [supplier] });
    return Response.json({ items: [seller], total: 2, nextCursor: 'fixture-cursor' });
  }
  if (pathname === '/api/v1/admin/user-directory/supplier') {
    const createdAt = '2026-11-22T00:00:00Z';
    return Response.json({
      id: 'supplier', fullName: 'آوا رضایی', mobile: '09010000002', role: 'supplier', isActive: false,
      createdAt, capabilities: ['supplier'], username: '', email: 'directory-fixture@example.invalid', stores: [],
      memberships: [{ capability: 'supplier', status: 'active', source: 'supplier_registration', grantedAt: createdAt }],
      suppliers: [{ id: 'supplier-record', name: 'شرکت کیان', city: 'قم', description: 'تأمین کالای دیجیتال', productCount: 3, directShipping: true, createdAt, status: 'suspended', contractVersion: 4 }],
    });
  }
  if (pathname === '/api/v1/admin/user-directory/seller') {
    const createdAt = '2026-11-22T00:00:00Z';
    return Response.json({
      id: 'seller', fullName: 'مینا کیان', mobile: '09010000001', role: 'customer', isActive: true,
      createdAt, capabilities: ['customer', 'seller'], username: '', email: '', suppliers: [],
      memberships: [{ capability: 'seller', status: 'active', source: 'store_ownership', grantedAt: createdAt }],
      stores: [{ id: 'seller-store', name: 'ویترین کیان', slug: 'kian-shop', ownerName: 'مینا کیان', ownerPhone: '09010000001', description: 'پیشنهادهای منتخب', plan: 'trial', productCount: 3, createdAt, status: 'active', contractVersion: 4 }],
    });
  }
  if (params.has('seed-banners') && pathname === '/api/v1/admin/banners/upload-image') {
    if (!(options?.body instanceof FormData) || !options.body.get('image')) return failure('تصویر دریافت نشد');
    return Response.json({ success: true, imageUrl: '/storefront/campaigns/selersho-editorial-digital-v1.webp' });
  }
  if (params.has('seed-banners') && pathname === '/api/v1/admin/banners') {
    return Response.json({ banners: adminBanners });
  }
  if (params.has('seed-banners') && pathname === '/api/v1/admin/banners/fixture-banner' && options?.method === 'PATCH') {
    const changes = JSON.parse(String(options.body));
    if ('imageUrl' in changes) return failure('تصویر تغییر نکرده است');
    adminBanners = [{ ...adminBanners[0], ...changes }];
    return Response.json({ success: true, id: 'fixture-banner' });
  }

  if (pathname === '/api/v1/admin/audit-logs') {
    if (params.has('fail-audit') && attempt === 1) return failure('خطای نمونه هنگام دریافت سوابق');
    return Response.json(searchParams.get('category') === 'catalog' ? [] : [{
      id: longReference, operator: 'مدیر نمونه', timestamp: '2026-11-22T00:00:00Z',
      action: 'ثبت نمونه از سرور', category: 'finance', details: 'سابقهٔ مالی نمونه',
    }]);
  }
  if (pathname === '/api/v1/admin/ippanel/settings') {
    if (options?.method === 'PUT') {
      smsWrites.push(JSON.parse(String(options.body)));
      return Response.json({ success: true });
    }
    if (params.has('fail-sms') && attempt === 1) return failure('خطای نمونه هنگام دریافت تنظیمات پیامک');
    return Response.json({ enabled: true, baseUrl: 'https://provider.example', apiKeyMasked: 'configured', sender: '+983000505', patternCode: 'fixture-pattern' });
  }
  if (pathname === '/api/v1/admin/sms/logs') return Response.json([]);
  if (pathname === '/api/v1/admin/sms/credit') return failure('اعتبار در دسترس نیست');

  if (pathname === '/api/v1/admin/callback-retries') {
    if (failFirst && attempt === 1) return failure('خطای نمونه هنگام دریافت پرداخت‌های ناموفق');
    return Response.json({ retries: [{
      id: 'callback', orderNumber: longReference, status: 'waiting',
      attemptCount: 1, maxAttempts: 3, eventStatus: 'pending',
      lastError: 'https://gateway.example/' + longReference, createdAt: '2026-11-01',
    }] });
  }
  if (pathname === '/api/v1/admin/settings/tapin-platform') {
    if (!options?.body) return Response.json({ shopId: centralShop, configured: !!centralShop, managed: false });
    const { shopId, token } = JSON.parse(String(options.body));
    if (shopId && token !== 'mock-value') return failure('اتصال ناموفق بود');
    const saved = options.method === 'PUT';
    if (saved) centralShop = shopId;
    return Response.json({ shopId: shopId || centralShop, saved, boxes: 2, tipax: false });
  }
  if (pathname === '/api/v1/admin/warehouses') {
    if (options?.method === 'PATCH') {
      const { id, returnAddress, returnPostalCode } = JSON.parse(String(options.body));
      if (id !== warehouseReturnAddress.id || !/^[0-9]{10}$/.test(returnPostalCode)) return failure('درخواست ذخیره نامعتبر است');
      warehouseReturnAddress = { ...warehouseReturnAddress, returnAddress, returnPostalCode };
      return Response.json(warehouseReturnAddress);
    }
    return Response.json({ warehouses: [warehouseReturnAddress] });
  }
  if (pathname === '/api/v1/warehouse/bins') {
    if (failFirst && attempt === 1) return failure('خطای نمونه هنگام دریافت جایگاه‌ها');
    return Response.json([{
      binCode: 'MOBILE-BIN-01', hallName: 'سالن نمونه', capacityStatus: 'verified',
      capacityVolumeCm3: 123456789, occupiedVolumeCm3: 1234567, reservedVolumeCm3: 20000,
      remainingVolumeCm3: 122202222, maxWeightGrams: 130000,
    }]);
  }
  if (pathname === '/api/v1/warehouse/bins/MOBILE-BIN-01/capacity') {
    return failure('خطای نمونه هنگام ذخیره ظرفیت');
  }
  if (pathname === '/api/v1/admin/settings/tapin-boxes') {
    if (params.has('fail-tapin') && attempt === 1) return failure('خطای نمونه هنگام دریافت کاتالوگ جعبه‌ها');
    return Response.json({
      success: true, defaultBoxId: '4',
      boxes: [{ id: '4', title: 'جعبه نمونه', lengthCm: 30, widthCm: 20, heightCm: 12, maxWeightGrams: 1500, isActive: true, sort: 0 }],
    });
  }
  if (pathname === '/api/v1/admin/settings/storage-fees') {
    if (failFirst && attempt === 1) return failure('خطای نمونه هنگام دریافت تعرفه‌ها');
    return Response.json({
      storageFeeEnabled: true, storageFeeFreeDays: 30, storageFeePerKgDay: 2500, storageFeePerM3Day: 8000,
    });
  }
  if (pathname === '/api/v1/admin/storage-fees/run') {
    storageRuns.push(attempt);
    return Response.json({
      positionsCharged: 1, chargesCreated: 1, positionsSkippedNoMeasurement: 0,
      totalCharged: 2500, moreWork: false, verifiedReceiptHistoryOnly: true,
    });
  }
  if (pathname === '/api/v1/finance/settlements/approved') {
    if (failFirst && attempt === 1) return failure('خطای نمونه هنگام دریافت تسویه‌ها');
    return Response.json({ settlements: [
      { id: 'first-settlement', recipientName: 'گیرنده یک', shaba: 'IR620170000001234567890123', bankName: 'بانک نمونه', amount: 100000 },
      { id: 'second-settlement', recipientName: 'گیرنده دو', shaba: 'IR880120000000987654321001', bankName: 'بانک نمونه', amount: 200000 },
    ] });
  }
  if (pathname.startsWith('/api/v1/admin/payouts/') && pathname.endsWith('/confirm-manual-transfer')) {
    const id = pathname.split('/')[5];
    const { transfer_reference: reference } = JSON.parse(String(options?.body));
    pendingTransfers.push({ id, reference });
    await new Promise<void>(resolve => { finishTransfer = resolve; });
    if (params.has('truncated-transfer')) return Response.json({ success: true, requestId: 'wrong-settlement' });
    return failure('خطای نمونه هنگام ثبت واریز');
  }
  if (pathname === '/api/v1/admin/orders/pending-payment') {
    return Response.json({ success: true, orders: [{
      id: 'fixture-unpaid', orderNumber: longReference, customerName: 'مشتری نمونه',
      amountToman: 25000, createdAt: '2026-11-22', ageHours: 12, paymentStatus: 'pending', status: 'pending',
    }], hasMore: false });
  }
  if (pathname === '/api/v1/admin/support/tickets') return Response.json({ tickets: [] });
  if (pathname === '/api/v1/warehouse/inventory/reconciliation-report') {
    return Response.json({ readOnly: true, rows: [], total: 0, limit: 50, nextCursor: '', hasMore: false, view: 'summary' });
  }
  if (params.has('mixed-inbox') && pathname === '/api/v1/admin/overview/alerts') {
    if (params.has('failed-alerts')) return failure('خطای شمارش');
    return Response.json({ data: [{ id: 'pendingStoreChanges', tab: 'approvals', severity: 'medium',
      title: 'بررسی تغییر نام و نشانی', count: storefrontApprovalPending ? 4 : 3 }] });
  }
  if (params.has('edit-catalog')) {
    const product = { id: 'catalog-id', title: 'کیف چرمی دستی', supplierId: params.has('central') ? '' : 'owner',
      isActive: true, supplierBaseCost: 12000, stock: 3, schemaVersion: 1, supplyOption: '1day' };
    if (pathname === '/api/v1/admin/products/proposals') return Response.json([]);
    if (pathname === '/api/v1/admin/products/active-catalog') return Response.json([product]);
    if (pathname.endsWith('/product-attributes')) return Response.json({ brands: [], attributes: [] });
    if (pathname === '/api/v1/admin/product-editor/catalog-id') {
      if (options?.method === 'PUT') {
        productWrites.push(JSON.parse(String(options.body)));
        return Response.json({ saved: true, id: 'catalog-id' });
      }
      return Response.json({ warehouses: [], warranties: [], snapshot: { product, version: 'snapshot1', models: params.has('central') ? [] : [
          { id: '261cadac-0f73-4cf7-b391-c03ccdaf849f', variant_name: 'سبز', spnc: 'SKU1', stock: 0,
            supplier_base_cost: 14800, weight_grams: 320, is_active: true, min_cart_qty: 1 },
        ],
        photos: [{ imageUrl: '/static/uploads/stores/fixture-upload.webp' }],
        details: { title: product.title, brand: '', warranty: '', barcode: '', categorySlug: 'bags', nicheIds: ['travel'],
          description: 'یک کیف چرمی دستی مناسب برای سفر و استفادهٔ روزمره', isOriginal: true, preparationDays: 2,
          weightGrams: 450, lengthMm: 320, widthMm: 240, heightMm: 55, packagingWidthMm: 0, packagingLengthMm: 0,
          packagingHeightMm: 0, fulfillmentMethod: 'warehouse', specs: {} },
      } });
    }
  }
  if (params.has('supplier-edit') && pathname === '/api/v1/admin/approvals') {
    return Response.json(storefrontApprovalPending ? [{
      id: approvalId, entityType: 'product_amendment', targetId: 'product-one', title: 'ویرایش مشخصات کالا',
      requestedBy: 'supplier-one', status: 'pending', createdAt: '2026-11-22T00:00:00Z',
      requestedData: params.has('photos') ? { operation: 'revision',
        previous: { edits: [
          { changes: { title: 'قبل', brand: 'مشترک', specs: { جنس: 'کتان' } } },
          { changes: { images: ['http://batch8.test/templates/fashion/hero.webp'] } },
          { changes: { name: 'مدل سبز', images: ['http://batch8.test/templates/fashion/categories.webp'], stock: 0 } },
          { changes: null },
        ] },
        changes: { edits: [
          { operation: 'details', changes: { title: 'بعد', brand: 'مشترک', specs: { جنس: 'چرم' } } },
          { operation: 'gallery', changes: { images: ['http://batch8.test/templates/fashion/knitwear.webp'] } },
          { operation: 'variants/green/remove', changes: { remove: true } },
          { operation: 'variants/black/add', changes: { name: 'مدل مشکی', stock: 4, images: ['http://batch8.test/templates/fashion/knitwear.webp'] } },
        ] },
      } : params.has('revision') ? { operation: 'revision',
        previous: { edits: [{ operation: 'stock', changes: { name: 'کیف آبی', stock: 2 } }, { operation: 'pricing', changes: 11000 }] },
        changes: { edits: [{ operation: 'stock', changes: { new_stock: 0, reason: 'شمارش' } }, { operation: 'pricing', changes: { new_supplier_base_cost: 12000 } }] },
      } : { action: 'مشخصات کالا', operation: 'details', previous: { title: 'نام قبلی کالا' },
        changes: { title: 'نام پیشنهادی کالا', isOriginal: true } },
    }] : []);
  }
  if (params.has('mixed-inbox') && pathname === '/api/v1/admin/approvals') {
    const row = { status: 'pending', targetId: 'fixture-store', requestedBy: 'فروشنده نمونه',
      storeName: 'فروشگاه کوهستان', createdAt: '2026-11-22T00:00:00Z' };
    return Response.json([
      { ...row, id: 'product-only', entityType: 'proposed_product', title: 'پیشنهاد کالای جداگانه' },
      ...(storefrontApprovalPending ? [{ ...row, id: approvalId, entityType: 'store_name', currentValue: row.storeName,
        title: 'تغییر نام اول', requestedData: { value: 'عنوان جدید' } }] : []),
      { ...row, id: 'other-name', entityType: 'store_name', currentValue: row.storeName, createdAt: '2026-11-21T10:45:00Z',
        title: 'تغییر نام دوم', requestedData: { value: 'نام دوم' } },
      { ...row, id: 'address', entityType: 'store_slug', currentValue: 'old-shop',
        title: 'تغییر نشانی نمونه', requestedData: { value: params.has('long-address') ? 'mountain-shop-' + 'a'.repeat(48) : 'mountain-shop' } },
      { ...row, id: 'domain', entityType: 'custom_domain', title: 'دامنهٔ نمونه',
        requestedData: { value: 'shop.example.invalid' } },
    ]);
  }
  if (pathname === '/api/v1/admin/approvals') {
    return Response.json(storefrontApprovalPending ? [{
      id: approvalId, entityType: 'store_name', targetId: 'fixture-store',
      title: 'درخواست تغییر نام ویترین نمونه', requestedBy: 'فروشنده نمونه',
      requestedData: { previousValue: 'نام پیشین', value: 'ویترین تازه' }, status: 'pending', createdAt: '2026-11-22T00:00:00Z',
    }] : []);
  }
  if (pathname === `/api/v1/admin/approvals/${approvalId}/review` && options?.method === 'POST') {
    const { status, rejectionReason } = JSON.parse(String(options.body));
    if (params.has('test-rejection') && status === 'rejected' && rejectionReason === 'نام تکراری است') {
      storefrontApprovalPending = false;
      return Response.json({ success: true, id: approvalId, status });
    }
    if (status !== 'approved') return Response.json({ error: 'تأیید درخواست ثبت نشد.' }, { status: 400 });
    if (params.has('wrong-receipt') && attempt === 1) return Response.json({ success: true, id: 'other', status });
    storefrontApprovalPending = false;
    return Response.json({ success: true, id: approvalId, status });
  }
  if (pathname === '/api/v1/admin/operations') {
    return Response.json({ jobs: [], overdueQC: [], supplierSLA: [], jobHealth: [] });
  }
  if (pathname === '/api/v1/admin/inventory/reconciliation') {
    return Response.json({ generated_at: '2026-11-22T00:00:00Z', checks: [], held_lots: [], coverage_gaps: [], failed_captures: [] });
  }
  if (pathname === '/api/v1/admin/spncx/backfill/status') {
    return Response.json({
      running: false, products: [],
      summary: { pending: 0, completed: 0, failed: 0, excluded: 0, total_units_minted: 0 },
    });
  }
  if (pathname === '/api/v1/admin/ad-network/report') {
    const date = '2026-11-22T00:00:00Z';
    return Response.json({
      windowDays: Number(searchParams.get('days')), from: date, to: date, limit: 50,
      summary: {
        acceptedClicks: 10, acceptedImpressions: 60, rejectedClicks: 1, rejectedImpressions: 0,
        rejectedChallenges: 0, otherRejectedEvents: 0, totalRejectedEvents: 1,
      },
      reasons: [{ reason: 'too_fast', eventType: 'click', count: 1 }],
      incidents: [{ id: 'incident-1', campaignId: 'fixture', campaignName: 'کمپین نمونه', storeName: 'فروشگاه نمونه',
        eventType: 'click', reason: 'too_fast', occurredAt: date }],
    });
  }
  return fetchFixture(input, options);
};
