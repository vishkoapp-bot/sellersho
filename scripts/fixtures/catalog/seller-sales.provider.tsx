import './composed.provider';

const originalFetch = window.fetch.bind(window);
let orderPageAttempts = 0;
let returnPageAttempts = 0;

window.fetch = async (input, options) => {
  const url = new URL(String(input), window.location.href);
  const order = {
    id: 'sale-new', orderNumber: 'ORDER-101', storeId: 'fixture-store', storeName: 'فروشگاه نمونه',
    paymentStatus: 'pending', status: 'pending', payableAmount: 150000,
    dropshipperProfit: 20000, trackingCode: 'TRK-101', customerCity: 'تهران', customerProvince: 'تهران',
    createdAt: '2026-11-20T10:00:00Z', items: [],
  };
  const older = { ...order, id: 'sale-old', orderNumber: 'ORDER-100', paymentStatus: 'paid',
    status: 'shipped', trackingCode: 'TRK-100', trackingNumber: '1234567890' };
  if (/\/stores\/[^/]+\/orders$/.test(url.pathname)) {
    if (url.searchParams.get('q') === 'order-100') return Response.json({ orders: [older], hasMore: false });
    if (url.searchParams.get('q')) return Response.json({ orders: [], hasMore: false });
    if (url.searchParams.get('cursor')) {
      if (orderPageAttempts++ === 0) return Response.json({ error: 'دریافت صفحهٔ سفارش‌ها انجام نشد.' }, { status: 503 });
      return Response.json({ orders: [older], hasMore: false });
    }
    return Response.json({ orders: [order], nextCursor: 'orders-next', hasMore: true });
  }
  if (/\/stores\/[^/]+\/returns$/.test(url.pathname)) {
    const returned = {
      id: 'return-new', orderId: 'sale-new', orderNumber: 'ORDER-101', returnCode: 'RET-101',
      status: 'shipped', trackingNumber: '987654321', createdAt: order.createdAt,
      profitLocked: true, items: [{ id: 'return-item', productTitle: 'کیف آزمایشی', qty: 1 }],
    };
    const refunded = { ...returned, id: 'return-old', orderId: 'sale-old', returnCode: 'RET-100', orderNumber: 'ORDER-100',
      status: 'refunded', profitLocked: false, profitReducedAmount: 10000, refundedAmount: 90000, walletCreditedAmount: 85000 };
    if (url.searchParams.get('q') === 'ret-100') return Response.json({ returns: [refunded], hasMore: false });
    if (url.searchParams.get('q')) return Response.json({ returns: [], hasMore: false });
    if (url.searchParams.get('cursor')) {
      if (returnPageAttempts++ === 0) return Response.json({ error: 'دریافت صفحهٔ مرجوعی‌ها انجام نشد.' }, { status: 503 });
      return Response.json({ returns: [refunded], hasMore: false });
    }
    return Response.json({ returns: [returned], nextCursor: 'returns-next', hasMore: true });
  }
  if (url.pathname.endsWith('/orders/sale-old/shipping')) {
    return Response.json({ success: true, orderId: older.id, status: older.status, carrier: 'پست نمونه', trackingNumber: older.trackingNumber });
  }
  if (url.pathname.endsWith('/seller/tickets/context') && url.searchParams.get('storeId') === 'fixture-store' &&
    url.searchParams.get('kind') === 'return' && url.searchParams.get('referenceId') === 'return-old') {
    return Response.json({ category: 'return', referenceId: 'return-old', referenceType: 'customer_return', referenceLabel: 'RET-100' });
  }
  if (url.pathname.endsWith('/seller/tickets') && options?.method === 'POST') {
    const request = JSON.parse(String(options.body));
    if (request.storeId === 'fixture-store' && request.referenceId === 'return-old' && request.kind === 'return') {
      return Response.json({ id: 'TICKET-101' }, { status: 201 });
    }
  }
  return originalFetch(input, options);
};
