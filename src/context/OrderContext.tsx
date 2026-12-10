import React, { createContext, useCallback, useContext, useState, useEffect, useLayoutEffect, useRef, ReactNode } from 'react';
import { Order, CartItem, Store, Product } from '../types';
import { BackendOrderDto, DisputeDeliveryResponse, orderApi, type OrderRefundSummary } from '../services/orderApi';
import { stageAddressSelection, takeStagedAddressSelection } from '../services/addressApi';
import { paymentApi } from '../services/paymentApi';
import { ApiError, isMockMode, tokenStore } from '../services/apiClient';
import { computeCartPricing } from '../utils/cartPricing';
import { useAuth } from './AuthContext';
import { useOptionalCart } from './CartContext';
import type { CheckoutCartSelection } from '../utils/cartCheckout';
import { CheckoutAttempt, claimCheckoutAttempt, clearCheckoutAttempt, completeCheckoutAttempt, normalizeCheckoutPayload, readCheckoutAttempt } from '../services/checkoutAttempt';
import { matchesCustomerOrderFilter, type CustomerOrderFilter } from '../utils/orderPresentation';

export interface CreateOrderParams {
  customerInfo: Order['customerInfo'];
  paymentMethod: 'cash';
  discountCode?: string;
  shippingQuoteId?: string;
  // Merge-phase backend (Team 1 gap): see orderApi.CreateOrderPayload.
  addressId?: string;
  saveAddress?: boolean;
  cartItems: CartItem[];
  cartCheckout?: CheckoutCartSelection;
  currentStore?: { id: string; name: string; slug?: string; ownerType?: string; profitMarginPercent?: number };
  customerPhone?: string;
  referredStoreSlug?: string | null;
  stores?: Store[];
}

export interface OrderContextType {
  orders: Order[];
  currentOrder: Order | null;
  isCreatingOrder: boolean;
  trackingOrder: Order | null;
  setTrackingOrder: (order: Order | null) => void;
  isTrackingModalOpen: boolean;
  setIsTrackingModalOpen: (open: boolean) => void;
  placeOrder: (params: CreateOrderParams) => Promise<Order>;
  checkoutAttempt: CheckoutAttempt | null;
  recoverCheckout: (options?: { settleCart?: boolean }) => Promise<Order | null>;
  startNewCheckout: (options?: { attemptId?: string; dismissCompleted?: boolean }) => Promise<Order | null>;
  fetchMyOrders: () => Promise<Order[]>; // returns the fresh list so callers can check post-refetch state
  fetchMyOrdersPage: (storeId: string, filter: CustomerOrderFilter, cursor: string, signal: AbortSignal) => Promise<{ items: Order[]; nextCursor: string }>;
  // An unavailable order is null. A changed session discards the result entirely.
  cancelCustomerOrder: (order: Order) => Promise<Order | null | undefined>;
  checkCustomerOrder: (order: Order) => Promise<Order | null | undefined>;
  trackOrder: (trackingCode: string, store: Pick<Store, 'id' | 'slug'>, signal?: AbortSignal) => Promise<Order | null>;
  confirmOrderDelivery: (target: string | Order) => Promise<void>;
  disputeOrderDelivery: (target: string | Order, reason?: string) => Promise<DisputeDeliveryResponse | null>;
  busyOrderId: string | null;
  adminResolveDeliveryDispute: (
    orderId: string,
    action: 'release_to_seller' | 'refund_to_customer',
    responsibleParty?: string
  ) => void;
  getOrderById: (orderId: string) => Order | undefined;
}

const OrderContext = createContext<OrderContextType | undefined>(undefined);

const completeCheckoutOrder = (order: BackendOrderDto | undefined, requireLines = true): order is BackendOrderDto =>
  !!order && typeof order.id === 'string' && order.id.length > 0 && typeof order.orderNumber === 'string' && order.orderNumber.length > 0 &&
  Array.isArray(order.items) && (!requireLines || order.items.length > 0) && order.items.every(item =>
    typeof item.id === 'string' && !!item.id && typeof item.productId === 'string' && !!item.productId && Number.isSafeInteger(item.quantity) && item.quantity > 0);

function verifiedRefund(summary: OrderRefundSummary | undefined): OrderRefundSummary | undefined {
  if (!summary || summary.currency !== 'TOMAN' || typeof summary.needsReview !== 'boolean') return;
  if (!['none', 'pending', 'succeeded', 'failed', 'unknown'].includes(summary.status)) return;
  if (!['none', 'original_payment', 'wallet', 'review', 'mixed'].includes(summary.destination)) return;
  const amounts = [summary.pendingToman, summary.succeededToman, summary.failedToman, summary.unknownToman];
  if (!Number.isSafeInteger(summary.amountToman) || amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0)) return;
  if (summary.amountToman !== amounts.reduce((total, amount) => total + amount, 0)) return;
  if (summary.status === 'none' && (summary.amountToman || summary.needsReview)) return;
  if (summary.status === 'succeeded' && (!summary.amountToman || summary.succeededToman !== summary.amountToman || summary.needsReview)) return;
  return summary;
}

const mapBackendOrder = (order: BackendOrderDto): Order => ({
  refund: order.refund,
  id: order.id,
  orderNumber: order.orderNumber,
  items: (order.items || []).map((item): CartItem => ({
    product: {
      id: item.productId,
      title: item.productTitle || item.productId,
      slug: item.productId,
      category: '',
      supplierId: '',
      supplierName: '',
      originalPrice: item.finalUnitPrice,
      price: item.finalUnitPrice,
      supplierBaseCost: item.wholesaleCost,
      platformMargin: item.platformFee,
      discountPercent: 0,
      cashbackPercent: 0,
      rating: 0,
      reviewsCount: 0,
      salesCount: 0,
      isOriginal: true,
      stock: 0,
      image: '',
      images: [],
      specs: {},
      description: '',
      warehouse: '',
      preparationDays: 0,
      supplierWarranty: '',
    },
    quantity: item.quantity,
    selectedVariantId: item.variantId,
    orderItemId: item.id,
    storeId: order.storeId,
    storeName: order.storeName,
  })),
  totalAmount: order.totalAmount,
  discountAmount: order.discountAmount,
  payableAmount: order.payableAmount,
  paymentMethod: 'cash', // FIX 14: backend coerces to cash; no installments exist.
  paymentStatus: order.paymentStatus,
  customerInfo: { fullName: order.customerFullName, phone: order.customerPhone, province: order.customerProvince, city: order.customerCity, address: order.customerAddress, postalCode: order.customerPostalCode },
  status: order.status,
  trackingCode: order.trackingCode,
  createdAt: order.createdAt,
  shippedAt: order.shippedAt,
  confirmedAt: order.confirmedAt,
  disputedAt: order.disputedAt,
  shippingCost: order.shippingCost,
  shippingQuoteId: order.shippingQuoteId,
  returnWindowEndsAt: order.returnWindowEndsAt,
  storeId: order.storeId,
  storeName: order.storeName,
  dropshipperProfit: order.dropshipperProfit,
  platformProfit: order.platformProfit,
  referralCommission: order.referralCommission,
  referralCommissionReleased: order.referralCommissionReleased,
  referrerSellerId: order.referrerSellerId,
  profitReleased: order.profitReleased,
  profitReleasedAt: order.profitReleasedAt,
});

// ISO-B: backend order-creation errors are English strings carrying a
// raw product id (order_handlers.go); the drawer toast would otherwise
// show them verbatim to the buyer. Map the known store/address cases
// to human Persian copy. Unknown messages pass through unchanged so a
// genuinely new backend error stays visible instead of being masked.
const mapOrderCreateError = (message: string): string => {
  if (message.includes('is not published by this store')) {
    return 'این کالا در این فروشگاه عرضه نمی‌شود؛ لطفاً آن را از سبد حذف کنید یا کالاهای همین فروشگاه را انتخاب کنید';
  }
  if (message.includes('Store catalog is unavailable')) {
    return 'کاتالوگ فروشگاه در حال حاضر در دسترس نیست؛ لطفاً چند لحظه دیگر دوباره تلاش کنید.';
  }
  if (message.includes('Address not found')) {
    return 'آدرس ذخیره‌شده انتخاب‌شده یافت نشد؛ لطفاً آدرس دیگری انتخاب کنید.';
  }
  if (message.includes('Discount code is invalid or expired')) {
    return 'کد تخفیف نامعتبر یا منقضی شده است.';
  }
  if (message.includes('Store not found')) {
    return 'فروشگاه انتخاب‌شده یافت نشد.';
  }
  if (message.includes('Missing required order information')) {
    return 'اطلاعات سفارش ناقص است؛ لطفاً اطلاعات گیرنده را کامل کنید.';
  }
  // P1-3: shipping-quote failures from the backend gate/recompute.
  // shipping_quote_required is the new fail-closed gate (no quoteId);
  // the other two already existed at the quote endpoint.
  if (message.includes('shipping_quote_required')) {
    return 'هزینه ارسال محاسبه نشده است؛ لطفاً هزینه ارسال را محاسبه کنید و دوباره تلاش کنید.';
  }
  if (message.includes('shipping_quote_changed')) {
    return 'هزینه ارسال تغییر کرده است؛ لطفاً هزینه به‌روز را بررسی و دوباره تلاش کنید.';
  }
  if (message.includes('shipping_unavailable')) {
    return 'قیمت ارسال در دسترس نیست؛ لطفاً چند لحظه دیگر دوباره تلاش کنید.';
  }
  if (message.includes('Wallet payment is not available')) {
    return 'پرداخت با کیف پول در حال حاضر فعال نیست.';
  }
  if (message.includes('Database not initialized')) {
    return 'خطای سرور؛ لطفاً چند لحظه دیگر دوباره تلاش کنید.';
  }
  return message;
};

export const OrderProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { currentUser, authToken, isSessionReady } = useAuth();
  // Private order, tracking, checkout/address and panel state below this boundary
  // belongs to one verified immutable account/tenant. A new key discards it before
  // children render. CartProvider is above this boundary: guest product carts are
  // deliberately retained, never order history, contacts or saved addresses.
  const scope = JSON.stringify([authToken ? currentUser?.id ?? null : null, currentUser?.storeId ?? null, isSessionReady]);
  return <OrderSessionProvider key={scope}>{children}</OrderSessionProvider>;
};

const OrderSessionProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const cart = useOptionalCart();
  const { currentUser, authToken, isSessionReady } = useAuth();
  const mounted = useRef(true);
  const captureSession = useCallback(() => {
    const generation = tokenStore.getGeneration();
    const credential = authToken;
    return () => mounted.current && generation === tokenStore.getGeneration() && credential === tokenStore.getToken();
  }, [authToken]);
  useLayoutEffect(() => {
    mounted.current = true;
    stageAddressSelection(null);
    localStorage.removeItem('drup_orders'); // discard unused legacy unscoped history
    return () => { mounted.current = false; stageAddressSelection(null); };
  }, []);
  // Demo data has no immutable customer IDs. It is never an ownership source.
  const [orders, setOrders] = useState<Order[]>([]);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [checkoutAttempt,setCheckoutAttempt] = useState<CheckoutAttempt|null>(null);
  const checkoutScope = JSON.stringify([currentUser?.id, currentUser?.storeId ?? null]);
  useEffect(() => {
    if (isMockMode() || !currentUser?.id || !authToken || !isSessionReady) return;
    const isCurrent = captureSession();
    const load = () => { readCheckoutAttempt(checkoutScope,isCurrent).then(a => {if(isCurrent()) setCheckoutAttempt(a);}).catch(() => {}); };
    load(); window.addEventListener('focus',load);
    return () => window.removeEventListener('focus',load);
  },[checkoutScope,authToken,isSessionReady]);

  const [isCreatingOrder, setIsCreatingOrder] = useState<boolean>(false);
  const [trackingOrder, setTrackingOrder] = useState<Order | null>(null);
  const [isTrackingModalOpen, setIsTrackingModalOpen] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const creatingOperations = useRef(new Set<symbol>());
  const deliveryOperations = useRef(new Map<symbol, string>());
  const beginCreation = () => {
    const operation = Symbol();
    creatingOperations.current.add(operation);
    setIsCreatingOrder(true);
    return () => {
      creatingOperations.current.delete(operation);
      // Busy state belongs to mounted operations, not credential generations.
      // A rejected replacement login invalidates data responses but keeps this
      // account mounted; every settled operation must still release its own flag.
      if (mounted.current) setIsCreatingOrder(creatingOperations.current.size > 0);
    };
  };
  const beginDelivery = (orderId: string) => {
    const operation = Symbol();
    deliveryOperations.current.set(operation, orderId);
    setBusyOrderId(orderId);
    return () => {
      deliveryOperations.current.delete(operation);
      if (mounted.current) setBusyOrderId([...deliveryOperations.current.values()].at(-1) ?? null);
    };
  };
  const ordersRef = useRef<Order[]>(orders);
  useEffect(() => { ordersRef.current = orders; }, [orders]);
  const orderListRequest = useRef(0);
  const orderObservation = useRef(0);
  const lastOrderObservation = useRef(new Map<string, number>());

  const rememberOrders = useCallback((updates: Order[], revision = ++orderObservation.current) => {
    // History and tracking fetch independently. A read already in flight
    // cannot replace an order after a newer read or action observed it.
    const accepted = updates.filter(order => {
      if ((lastOrderObservation.current.get(order.id) ?? 0) > revision) return false;
      lastOrderObservation.current.set(order.id, revision);
      return true;
    });
    if (!accepted.length) return;
    setOrders(previous => {
      const byId = new Map(previous.map(order => [order.id, order]));
      for (const order of accepted) byId.set(order.id, order);
      return [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
    });
  }, []);
  const rememberCustomerOrder = (order: Order) => {
    rememberOrders([order]);
    setTrackingOrder(previous => previous?.id === order.id ? order : previous);
  };

  const hasOrderSession = Boolean(currentUser?.id && authToken);
  const fetchMyOrders = useCallback(async (): Promise<Order[]> => {
    const isCurrent = captureSession();
    if (!isCurrent() || !isSessionReady) return [];
    if (!hasOrderSession || isMockMode()) return ordersRef.current;
    const request = ++orderListRequest.current;
    const revision = ++orderObservation.current;
    try {
      const data = await orderApi.getCustomerOrders();
      if (!isCurrent()) return [];
      if (request !== orderListRequest.current) return ordersRef.current;
      const mapped = data.map(mapBackendOrder);
      rememberOrders(mapped, revision);
      return mapped;
    } catch {
      if (!isCurrent()) return [];
      return ordersRef.current;
    }
  }, [captureSession, hasOrderSession, isSessionReady, rememberOrders]);

  const fetchMyOrdersPage = useCallback(async (storeId: string, filter: CustomerOrderFilter, cursor: string, signal: AbortSignal) => {
    const isCurrent = captureSession();
    if (!isCurrent() || !hasOrderSession || !isSessionReady) return { items: [], nextCursor: '' };
    if (isMockMode()) {
      return { items: ordersRef.current.filter(order => order.storeId === storeId && matchesCustomerOrderFilter(order, filter)), nextCursor: '' };
    }
    const revision = ++orderObservation.current;
    const page = await orderApi.getCustomerOrdersPage({ storeId, stage: filter, cursor, signal });
    if (!isCurrent() || signal.aborted) return { items: [], nextCursor: '' };
    const items = page.items.filter(order => order.storeId === storeId).map(mapBackendOrder);
    rememberOrders(items, revision);
    return { items, nextCursor: page.nextCursor };
  }, [captureSession, hasOrderSession, isSessionReady, rememberOrders]);

  const rememberRecovered = async (a: Awaited<ReturnType<typeof orderApi.getCheckoutAttempt>>, attempt: CheckoutAttempt, isCurrent: () => boolean, settleCart = false): Promise<Order|null> => {
    if (!isCurrent()) throw new Error('Session changed during order request');
    if (a.attemptId!==attempt.id || !['open','completed','abandoned'].includes(a.state)) throw new Error('نتیجه خرید قابل تأیید نیست؛ دوباره بازیابی کنید.');
    if (a.state!=='completed') return null;
    if (!completeCheckoutOrder(a.order)) throw new Error('نتیجه خرید کامل دریافت نشد؛ دوباره بازیابی کنید.');
    const active = await completeCheckoutAttempt(checkoutScope,attempt.id,a.order.id,isCurrent);
    if (settleCart && attempt.cart && attempt.cart.storeId === a.order.storeId) await cart?.settleCartPurchase(attempt.cart, isCurrent);
    if (!isCurrent()) throw new Error('Session changed during order request');
    setCheckoutAttempt(active);
    const order=mapBackendOrder(a.order);
    setOrders(prev=>[order,...prev.filter(o=>o.id!==order.id)]);setCurrentOrder(order);setTrackingOrder(order);return order;
  };
  const recoverCheckout: OrderContextType['recoverCheckout'] = async ({ settleCart } = {}) => {
    const isCurrent=captureSession();const finish=beginCreation();
    try {
      const attempt=await readCheckoutAttempt(checkoutScope,isCurrent);if(!attempt)return null;
      try {
        const result = await orderApi.getCheckoutAttempt(attempt.id);
        return await rememberRecovered(result, attempt, isCurrent, settleCart);
      } catch (error) {
        if (isCurrent() && attempt.state === 'open' && error instanceof ApiError && error.status === 404) {
          // The browser can persist an attempt before its POST reaches the server.
          return null;
        }
        throw error;
      }
    } finally {finish();}
  };
  const startNewCheckout: OrderContextType['startNewCheckout'] = async ({ attemptId, dismissCompleted } = {}) => {
    const isCurrent = captureSession();
    const finish = beginCreation();
    const changedInOtherTab = 'وضعیت خرید در زبانه‌ای دیگر تغییر کرد. نتیجه سفارش را دوباره بررسی کنید.';
    try {
      const attempt = await readCheckoutAttempt(checkoutScope, isCurrent);
      if (attemptId && attempt?.id !== attemptId) {
        setCheckoutAttempt(attempt);
        throw new Error(changedInOtherTab);
      }
      if (!attempt) return null;
      const result = await orderApi.abandonCheckoutAttempt(attempt.id);
      const recovered = await rememberRecovered(result, attempt, isCurrent);
      const explicitlyReviewed = dismissCompleted && attempt.state === 'completed' && attemptId === attempt.id;
      // The order can commit between a recovery read and this atomic reset.
      if (recovered && !explicitlyReviewed) return recovered;
      if (result.state !== 'completed' && result.state !== 'abandoned') {
        throw new Error('نتیجه خرید قبلی هنوز مشخص نیست؛ دوباره تلاش کنید.');
      }
      const cleared = await clearCheckoutAttempt(checkoutScope, attempt.id, isCurrent);
      const active = await readCheckoutAttempt(checkoutScope, isCurrent);
      if (!isCurrent()) throw new Error('Session changed during order request');
      setCheckoutAttempt(active);
      if (!cleared || active) {
        throw new Error(changedInOtherTab);
      }
      return null;
    } finally {
      finish();
    }
  };

  const placeOrder = async (params: CreateOrderParams): Promise<Order> => {
    const isCurrent = captureSession();
    const requireCurrent = () => { if (!isCurrent()) throw new Error('Session changed during order request'); };
    requireCurrent();
    const { customerInfo, paymentMethod, cartItems, cartCheckout, currentStore, customerPhone, referredStoreSlug, stores, discountCode, shippingQuoteId, addressId, saveAddress } = params;
    // ISO-B store attribution: the order belongs to the store the cart
    // lines were added under, NOT to whichever store the session
    // happens to point at when checkout is pressed (StoreDropdown
    // switches, a restored localStorage cart, or loadStores defaulting
    // to stores[0] can all move currentStore after the lines were
    // added). A mixed or storeless cart falls back to currentStore.
    // A missing slug NEVER falls back to 'central' (see the
    // fail-closed guard in the backend branch below): central skips
    // the published-only check, so a fallback would silently bypass
    // validation and misattribute the order. Direct-buy
    // lines carry directBuy.store's id, so this resolves to the same
    // store the StoreContext wrapper already resolved.
    const firstCartStoreId = cartItems[0]?.storeId;
    const cartStoreId =
      cartItems.length > 0 && cartItems.every((item) => item.storeId === firstCartStoreId)
        ? firstCartStoreId
        : undefined;
    const orderStore = (cartStoreId ? stores?.find((s) => s.id === cartStoreId) : undefined) ?? currentStore;
    const finishCreation = beginCreation();
    try {
      if (!isMockMode()) {
        // Staged cart-checkout address (CartCheckoutForm/addressApi),
        // consumed once. An explicit addressId (direct-buy modal) wins
        // outright, including over a stale staged saveAddress: the
        // modal's address was already saved by the modal itself, so
        // re-saving the order address would duplicate it.
        // Settled model (user decision): showcase lines are published
        // BY CONSTRUCTION once ISO-A's display fix lands, and the
        // published-only validation must stay. Fail closed on a
        // missing slug instead of falling back to 'central': central
        // skips the published-only check, so a slug-less order (e.g.
        // a direct-buy store without a slug, or an unresolvable cart
        // store) would silently bypass validation and misattribute
        // the order. The backend's own unknown-slug → central
        // fallback (order_handlers.go:214-216) remains a backend-side
        // hazard: the frontend can no longer trigger it with an empty
        // slug, but a stale non-empty slug still could.
        const orderSlug = orderStore?.slug;
        if (!orderSlug) {
          throw new Error('فروشگاه سفارش مشخص نیست؛ لطفاً صفحه را بازخوانی کنید و دوباره تلاش کنید.');
        }
        const stagedAddress = takeStagedAddressSelection();
        const effectiveAddressId = addressId ?? stagedAddress?.addressId;
        const effectiveSaveAddress = addressId ? saveAddress : (saveAddress ?? stagedAddress?.saveAddress);
        let backendOrder: BackendOrderDto;
        try {
          const payload = normalizeCheckoutPayload({
            storeId: orderSlug,
            customerInfo: {
              fullName: customerInfo.fullName,
              phone: customerPhone || customerInfo.phone || '09123456789',
              province: customerInfo.province,
              city: customerInfo.city,
              address: customerInfo.address,
              postalCode: customerInfo.postalCode,
            },
            paymentMethod,
            items: cartItems.map((item) => ({ productId: item.product.id, variantId: item.selectedVariantId, quantity: item.quantity, addonIds: item.selectedAddonIds })),
            discountCode,
            shippingQuoteId,
            addressId: effectiveAddressId,
            saveAddress: effectiveSaveAddress,
          });
          const attempt=await claimCheckoutAttempt(checkoutScope,payload,isCurrent,cartCheckout);
          requireCurrent();setCheckoutAttempt(attempt);
          backendOrder=await orderApi.createOrder({...payload,idempotencyKey:attempt.id});
          requireCurrent();
          if(!completeCheckoutOrder(backendOrder,cartItems.length>0)) throw new Error('پاسخ ثبت سفارش کامل دریافت نشد؛ نتیجه خرید را بازیابی کنید.');
          const active=await completeCheckoutAttempt(checkoutScope,attempt.id,backendOrder.id,isCurrent);
          if (attempt.cart && attempt.cart.storeId === backendOrder.storeId) await cart?.settleCartPurchase(attempt.cart, isCurrent);
          requireCurrent();setCheckoutAttempt(active);
        } catch (err: any) {
          // Preserve the staged selection for a retry: the form only
          // re-stages on a field change, so a bare retry would
          // otherwise silently lose the saved-address choice.
          requireCurrent();
          stageAddressSelection(stagedAddress);
          throw new Error(mapOrderCreateError(err?.message || ''), { cause: err });
        }
        requireCurrent();

        // The payment simulator is for local development. The saved order is
        // available even if the simulator fails or the checkout is replayed.
        if (import.meta.env.DEV && !backendOrder.checkoutReplayed) {
          try {
            const paymentToken = await paymentApi.getShaparakToken({
              orderId: backendOrder.id,
              orderNumber: backendOrder.orderNumber,
              amount: backendOrder.payableAmount,
              redirectUrl: `${window.location.origin}/payment/callback`,
            });
            requireCurrent();
            await paymentApi.processShaparakCallback({
              token: paymentToken.token,
              orderNumber: backendOrder.orderNumber,
            });
          } catch (tokenErr: any) {
            console.warn('Local payment simulation failed:', tokenErr?.message || tokenErr);
          }
        }
        requireCurrent();

        const order = mapBackendOrder(backendOrder);
        if (!backendOrder.checkoutReplayed) order.items = [...cartItems];

        setOrders((prev) => [order, ...prev.filter(o=>o.id!==order.id)]);
        setCurrentOrder(order);
        setTrackingOrder(order);
        return order;
      }

      const randomNum = Math.floor(100000 + Math.random() * 900000);
      const trackingCode = `TRK-${randomNum}`;
      const orderNumber = `ORD-${Date.now().toString().slice(-6)}`;

      let totalDropshipperProfit = 0;
      let totalPlatformProfit = 0;

      const referringStore =
        orderStore?.ownerType === 'central' && referredStoreSlug && stores
          ? stores.find((s) => s.slug === referredStoreSlug || s.id === referredStoreSlug)
          : null;

      cartItems.forEach((item) => {
        const baseCost = (item.product.supplierBaseCost || 0) * item.quantity;
        const platformFee = (item.product.platformMargin || 0) * item.quantity;
        const sellingPrice = item.product.price * item.quantity;

        if (orderStore?.ownerType === 'dropshipper') {
          const profit = Math.max(0, sellingPrice - (baseCost + platformFee));
          totalDropshipperProfit += profit;
          totalPlatformProfit += platformFee;
        } else if (referringStore) {
          const marginPercent = referringStore.profitMarginPercent || 10;
          const dropshipMargin = Math.round(baseCost * (marginPercent / 100));
          totalDropshipperProfit += dropshipMargin;
          totalPlatformProfit += Math.max(0, (sellingPrice - baseCost) - dropshipMargin);
        } else {
          totalPlatformProfit += sellingPrice - baseCost;
        }
      });

      const targetStoreId = cartItems[0]?.storeId || currentStore?.id || 'store-central';
      const targetStoreName =
        cartItems[0]?.storeName || (referringStore ? `${referringStore.name} (معرف)` : orderStore?.name || 'مرکزی');

      // CHECKOUT-03: the mock-local snapshot (dev-only, VITE_USE_MOCK) uses the
      // same canonical breakdown as the server: merchandise original, merchandise-
      // only discount, addons included in the payable. The old branch dropped
      // the addons from payableAmount entirely.
      const mockPricing = computeCartPricing(cartItems);
      const cartTotal = mockPricing.merchandiseOriginal;
      const cartPayable = mockPricing.goodsPayable;

      const newOrder: Order = {
        id: `ord-${Date.now()}`,
        orderNumber,
        customerInfo: {
          fullName: customerInfo.fullName || 'مشتری گرامی',
          phone: customerPhone || '09123456789',
          province: customerInfo.province || 'تهران',
          city: customerInfo.city || 'تهران',
          address: customerInfo.address || 'نشانی ثبت‌نشده',
          postalCode: customerInfo.postalCode || '۱۱۱۱۱۱۱۱۱۱',
        },
        items: [...cartItems],
        totalAmount: cartTotal,
        discountAmount: mockPricing.merchandiseDiscount,
        payableAmount: cartPayable,
        paymentMethod,
        status: 'processing',
        trackingCode,
        createdAt: new Date().toLocaleDateString('fa-IR'),
        shippingCost: 45000,
        storeId: targetStoreId,
        storeName: targetStoreName,
        dropshipperProfit: totalDropshipperProfit,
        platformProfit: totalPlatformProfit,
        profitReleased: false,
      };

      if (cartCheckout && cartCheckout.storeId === newOrder.storeId) await cart?.settleCartPurchase(cartCheckout, isCurrent);
      requireCurrent();
      setOrders((prev) => [newOrder, ...prev]);
      setCurrentOrder(newOrder);
      setTrackingOrder(newOrder);
      return newOrder;
    } finally {
      finishCreation();
    }
  };

  const trackOrder: OrderContextType['trackOrder'] = async (trackingCode, store, signal) => {
    const isCurrent = captureSession();
    if (!isCurrent() || !currentUser?.id || !authToken) return null;
    if (isMockMode()) {
      const code = trackingCode.toLowerCase();
      return orders.find(order => order.storeId === store.id &&
        (order.trackingCode?.toLowerCase() === code || order.orderNumber.toLowerCase() === code)) ?? null;
    }
    try {
      const found = await orderApi.trackOrder(trackingCode, store.slug, signal);
      if (!isCurrent() || signal?.aborted || found.storeId !== store.id) return null;
      return mapBackendOrder(found);
    } catch (error) {
      if (!isCurrent() || signal?.aborted || (error instanceof ApiError && error.status === 404)) return null;
      throw error;
    }
  };

  const readCustomerOrder = async (order: Order, isCurrent: () => boolean) => {
    if (!order.storeId) return undefined;
    try {
      const { items } = await orderApi.getCustomerOrdersPage({ storeId: order.storeId, orderId: order.id });
      if (!isCurrent()) return undefined;
      const result = items.find(item => item.id === order.id && item.storeId === order.storeId);
      return result ? { ...mapBackendOrder(result), refund: verifiedRefund(result.refund) } : undefined;
    } catch { return undefined; }
  };

  const checkCustomerOrder = async (order: Order) => {
    const isCurrent = captureSession();
    if (!isCurrent() || !hasOrderSession || !isSessionReady) return;
    const latest = await readCustomerOrder(order, isCurrent);
    if (!isCurrent()) return;
    if (!latest || (order.status === 'cancelled' && latest.status !== 'cancelled')) return null;
    rememberCustomerOrder(latest);
    return latest;
  };

  const cancelCustomerOrder = async (order: Order) => {
    const isCurrent = captureSession();
    if (!isCurrent() || !hasOrderSession || !isSessionReady) return;
    let acknowledgement: Order | undefined;
    try {
      const result = await orderApi.cancelOrder(order.id);
      if (!isCurrent()) return;
      if (result?.success === true && result.orderId === order.id && result.status === 'cancelled') {
        acknowledgement = { ...order, status: result.status, refund: verifiedRefund(result.refund) };
        if (acknowledgement.refund) {
          rememberCustomerOrder(acknowledgement);
          return acknowledgement;
        }
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    }

    // The order may already be cancelled even if the response was lost.
    // Read the same order within the same account and storefront before asking for another decision.
    const latest = await readCustomerOrder(order, isCurrent);
    if (!isCurrent()) return;
    const recovered = acknowledgement && latest?.status !== 'cancelled' ? acknowledgement : latest;
    if (recovered) rememberCustomerOrder(recovered);
    return recovered ?? null;
  };

  // Confirming delivery starts the return window. Only the server determines its dates.
  const confirmOrderDelivery = async (target: string | Order) => {
    const isCurrent = captureSession();
    if (!isCurrent()) return;
    const order = typeof target === 'string' ? ordersRef.current.find(o => o.id === target || o.orderNumber === target) : target;
    if (!order || [...deliveryOperations.current.values()].includes(order.id)) return;
    if (isMockMode()) {
      rememberCustomerOrder({ ...order, status: 'delivered_confirmed' });
      return;
    }
    const refresh = async () => typeof target === 'string'
      ? (await fetchMyOrders()).find(o => o.id === order.id)
      : await readCustomerOrder(order, isCurrent);
    const finishDelivery = beginDelivery(order.id);
    try {
      const result = await orderApi.confirmDelivery(order.orderNumber || order.id);
      if (!isCurrent()) return;
      const fresh = await refresh();
      if (!isCurrent()) return;
      const confirmed = fresh ?? (result?.success && result.status === 'delivered_confirmed' ? { ...order, status: result.status } : undefined);
      if (confirmed) rememberCustomerOrder(confirmed);
      if (typeof target !== 'string' && !confirmed) throw new Error('نتیجهٔ تأیید تحویل مشخص نیست. وضعیت سفارش را بررسی کنید.');
    } catch (err: any) {
      if (!isCurrent()) return;
      // Idempotent double-submit: the backend 404s a second confirm.
      // Refetch; if the order is now delivered_confirmed, the first
      // call already won and the 404 is swallowed as already-confirmed.
      const fresh = await refresh();
      if (!isCurrent()) return;
      if (fresh?.status === 'delivered_confirmed') {
        rememberCustomerOrder(fresh);
        return;
      }
      throw err; // call site shows the error toast; local state untouched
    } finally {
      finishDelivery();
    }
  };

  const disputeOrderDelivery = async (target: string | Order, reason?: string): Promise<DisputeDeliveryResponse | null> => {
    const isCurrent = captureSession();
    if (!isCurrent()) return null;
    const order = typeof target === 'string' ? ordersRef.current.find(o => o.id === target || o.orderNumber === target) : target;
    if (!order || [...deliveryOperations.current.values()].includes(order.id)) return null;
    const disputeReason = (reason ?? '').trim() || 'خریدار اعلام کرد بسته پستی هنوز به دست ایشان نرسیده است.';
    if (isMockMode()) {
      // Demo mode has no backend: mirror the server transition locally.
      // No dispute id exists in mock mode, so the toast prints none.
      rememberCustomerOrder({ ...order, status: 'delivery_disputed', disputeReason });
      return null;
    }
    const finishDelivery = beginDelivery(order.id);
    try {
      const res = await orderApi.disputeDelivery(order.orderNumber || order.id, {
        type: 'delivery_undelivered',
        claimAmount: Math.round(order.payableAmount),
        reason: disputeReason,
        ...(order.items?.[0]?.product?.title ? { productTitle: order.items[0].product.title } : {}),
      });
      if (!isCurrent()) return null;
      const fresh = typeof target === 'string'
        ? (await fetchMyOrders()).find(o => o.id === order.id)
        : await readCustomerOrder(order, isCurrent);
      if (!isCurrent()) return null;
      const disputed = fresh ?? (res?.orderId === order.id && res.status === 'pending'
        ? { ...order, status: 'delivery_disputed' as const, disputeReason } : undefined);
      if (disputed) rememberCustomerOrder(disputed);
      return res;
    } finally {
      finishDelivery();
    }
  };

  const adminResolveDeliveryDispute = (
    orderId: string,
    action: 'release_to_seller' | 'refund_to_customer',
    responsibleParty?: string
  ) => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === orderId) {
          return {
            ...o,
            status: action === 'release_to_seller' ? 'delivered' : 'cancelled',
            profitReleased: action === 'release_to_seller',
            disputeResolvedAt: new Date().toLocaleDateString('fa-IR'),
            disputeResolutionAction: action,
            disputeResponsibleParty: responsibleParty,
          };
        }
        return o;
      })
    );
  };

  const getOrderById = (orderId: string) => orders.find((o) => o.id === orderId);

  const value: OrderContextType = {
    orders,
    currentOrder,
    isCreatingOrder,
    trackingOrder,
    setTrackingOrder,
    isTrackingModalOpen,
    setIsTrackingModalOpen,
    placeOrder,
    checkoutAttempt, recoverCheckout, startNewCheckout,
    fetchMyOrders, fetchMyOrdersPage, cancelCustomerOrder, checkCustomerOrder,
    trackOrder,
    confirmOrderDelivery,
    disputeOrderDelivery,
    busyOrderId,
    adminResolveDeliveryDispute,
    getOrderById,
  };

  return <OrderContext.Provider value={value}>{children}</OrderContext.Provider>;
};

export const useOrders = (): OrderContextType => {
  const context = useContext(OrderContext);
  if (!context) {
    throw new Error('useOrders must be used within an OrderProvider');
  }
  return context;
};
