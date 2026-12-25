import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { Product, CartItem } from '../types';
import { cartItemKey } from '../utils/cartKey';
import { cartQuantityAllowed, mergeCartPurchase, resolvePurchase } from '../utils/productPurchase';
import { computeCartPricing } from '../utils/cartPricing';
import { removePurchasedCartBatches, withCartQuantity, type CheckoutCartSelection } from '../utils/cartCheckout';
import type { DirectBuyLoginContinuation } from './storeContextTypes';


export interface CartContextType {
  cart: CartItem[];
  activeCartStoreId: string;
  cartTotal: number;
  cartDiscount: number;
  cartPayable: number;
  /** Selected addon fees (SUM feePerUnit x qty) — a row of its own, never netted into the discount. */
  cartAddonsTotal: number;
  cartItemsCount: number;
  itemCount: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  directBuyLoginContinuation: DirectBuyLoginContinuation | null;
  setDirectBuyLoginContinuation: (continuation: DirectBuyLoginContinuation | null) => void;
  setActiveCartStore: (storeId: string) => void;
  addToCart: (product: Product, quantity?: number, color?: string, currentStore?: { id: string; name: string }, variantId?: string, addonIds?: string[]) => void;
  removeFromCart: (key: string) => void;
  updateQuantity: (key: string, quantity: number) => void;
  clearCart: () => void;
  settleCartPurchase: (selection: CheckoutCartSelection, isCurrent: () => boolean) => Promise<void>;
  getCartItem: (key: string) => CartItem | undefined;
  calculateTotal: () => number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);
const CART_STORAGE_KEY = 'drup_carts';
type StoreCarts = Record<string, CartItem[]>;

function readStoreCarts(): StoreCarts | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) ?? 'null');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
  } catch {}
  try {
    const legacy = JSON.parse(localStorage.getItem('drup_cart') ?? 'null');
    if (Array.isArray(legacy)) {
      const grouped: StoreCarts = {};
      for (const item of legacy as CartItem[]) {
        (grouped[item.storeId || 'store-central'] ??= []).push(item);
      }
      return grouped;
    }
  } catch {}
  return null;
}

export const CartProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [carts, setCarts] = useState<StoreCarts>(() => readStoreCarts() ?? {});
  const currentCarts = useRef(carts);
  const useMemoryOnly = useRef(false);
  const [activeStoreId, setActiveStoreId] = useState<string>('store-central');
  const cart: CartItem[] = carts[activeStoreId] ?? [];

  const [isCartOpen, setIsCartOpen] = useState(false);
  // Keep the guest's public product selection through the authenticated remount.
  const [directBuyLoginContinuation, setDirectBuyLoginContinuation] = useState<DirectBuyLoginContinuation | null>(null);

  useEffect(() => {
    const syncCarts = (event: StorageEvent) => {
      if (useMemoryOnly.current || (event.key !== CART_STORAGE_KEY && event.key !== null)) return;
      currentCarts.current = readStoreCarts() ?? {};
      setCarts(currentCarts.current);
    };
    window.addEventListener('storage', syncCarts);
    return () => window.removeEventListener('storage', syncCarts);
  }, []);

  const mutateCarts = async (update: (previous: StoreCarts) => StoreCarts) => {
    const apply = () => {
      const previous = (!useMemoryOnly.current && readStoreCarts()) || currentCarts.current;
      const next = update(previous);
      if (!useMemoryOnly.current && next !== previous) {
        try {
          localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next));
          localStorage.removeItem('drup_cart');
        } catch { useMemoryOnly.current = true; }
      }
      currentCarts.current = next;
      setCarts(next);
    };
    // Merge each mutation with the latest document and serialize writers across tabs.
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(CART_STORAGE_KEY, apply).catch(apply);
    } else {
      apply();
    }
  };

  const setActiveCartStore = (storeId: string) => {
    if (storeId) setActiveStoreId(storeId);
  };

  const addToCart = (
    product: Product,
    quantity = 1,
    color?: string,
    currentStore?: { id: string; name: string },
    variantId?: string,
    addonIds?: string[]
  ) => {
    const purchase = resolvePurchase(product, variantId);
    if (!purchase || !Number.isSafeInteger(quantity) || quantity <= 0) return;

    // Live parity: the item joins its own store's cart, and that
    // store becomes the visible cart. No conflict modal, no replace:
    // other stores' carts are untouched.
    const storeId = currentStore?.id || activeStoreId || 'store-central';
    // The stamped label must name the bucket's OWN store. With no
    // store object passed, recover the name already stamped on this
    // bucket's lines (ignoring a stale central stamp on a non-central
    // bucket); only the central bucket may carry the central name,
    // and a genuinely unknown store gets a neutral label.
    setActiveStoreId(storeId);
    void mutateCarts((prev) => {
      const storeCart = prev[storeId] ?? [];
      const storeName = currentStore?.name || storeCart.find(item =>
        item.storeName && (storeId === 'store-central' || item.storeName !== 'فروشگاه مرکزی')
      )?.storeName || (storeId === 'store-central' ? 'فروشگاه مرکزی' : 'فروشگاه');
      const nextStoreCart = mergeCartPurchase(storeCart, purchase, quantity, { selectedColor: color, selectedAddonIds: addonIds, storeId, storeName });
      if (nextStoreCart === storeCart) return prev;
      const trackedCart = nextStoreCart.map((item, index) => {
        const previous = storeCart[index];
        return previous === item ? item : withCartQuantity(previous ?? { ...item, quantity: 0 }, item.quantity);
      });
      return { ...prev, [storeId]: trackedCart };
    });
    setIsCartOpen(true);
  };

  // Callers pass a cart key (product::variant); a bare product id
  // still matches the first line of that product, for legacy callers.
  const matchesKey = (item: CartItem, key: string) =>
    cartItemKey(item) === key || item.product.id === key;

  const removeFromCart = (key: string) => {
    void mutateCarts((prev) => ({
      ...prev,
      [activeStoreId]: (prev[activeStoreId] ?? []).filter((item) => !matchesKey(item, key)),
    }));
  };

  const updateQuantity = (key: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(key);
      return;
    }
    void mutateCarts((prev) => {
      const storeCart = prev[activeStoreId] ?? [];
      const target = storeCart.find((item) => matchesKey(item, key));
      if (!target) return prev;
      const purchase = resolvePurchase(target.product, target.selectedVariantId);
      if (!purchase || !cartQuantityAllowed(storeCart.filter((item) => item !== target), purchase, quantity)) return prev;
      return { ...prev, [activeStoreId]: storeCart.map((item) => item === target ? withCartQuantity(item, quantity) : item) };
    });
  };

  const clearCart = () => {
    // Fix72: clears ONLY the visible (active) store's cart; other
    // stores' carts are preserved.
    void mutateCarts((prev) => ({ ...prev, [activeStoreId]: [] }));
  };

  const settleCartPurchase = (selection: CheckoutCartSelection, isCurrent: () => boolean) => mutateCarts(prev => {
    if (!isCurrent()) return prev;
    const selectedCart = prev[selection.storeId] ?? [];
    const remaining = removePurchasedCartBatches(selectedCart, selection);
    return remaining === selectedCart ? prev : { ...prev, [selection.storeId]: remaining };
  });

  const getCartItem = (key: string) => cart.find((item) => matchesKey(item, key));

  // CHECKOUT-03: one canonical breakdown (src/utils/cartPricing.ts), shared
  // with the drawer (cart + direct), success screen and order detail.
  //   cartTotal    = merchandise original (list price, NO addons)
  //   cartPayable  = merchandise net + addons (== goodsPayable)
  //   cartDiscount = merchandise-ONLY discount, max(0, original - net).
  // The old formula subtracted a payable that INCLUDED addons from the
  // original, so the discount was swallowed whenever addons were present
  // (original 100 / sale 90 / addons 50 reported discount 0, not 10).
  const cartPricing = computeCartPricing(cart);
  const cartTotal = cartPricing.merchandiseOriginal;
  const cartPayable = cartPricing.goodsPayable;
  const cartDiscount = cartPricing.merchandiseDiscount;
  const cartAddonsTotal = cartPricing.addonsTotal;
  const cartItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const calculateTotal = () => cartPayable;

  const value: CartContextType = {
    cart,
    activeCartStoreId: activeStoreId,
    cartTotal,
    cartDiscount,
    cartPayable,
    cartAddonsTotal,
    cartItemsCount,
    itemCount: cartItemsCount,
    isCartOpen,
    setIsCartOpen,
    directBuyLoginContinuation,
    setDirectBuyLoginContinuation,
    setActiveCartStore,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    settleCartPurchase,
    getCartItem,
    calculateTotal,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};

export const useCart = (): CartContextType => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};

export const useOptionalCart = () => useContext(CartContext);
