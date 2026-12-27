// Goal-based dropshipper dashboard: pure roadmap / next-step logic.
//
// Every signal here comes from a real read (catalog counts, work queue,
// seller profile, sales report). `undefined` means "not loaded yet or the
// read failed" and is never treated as zero: an unknown signal keeps its
// step in the "next" position instead of claiming it is done.

export interface SellerGoalSignals {
  /** The current store exists (name + slug registered). */
  hasStore: boolean;
  /** Products selected for this store (activeProductIds length). */
  selectedCount: number;
  /** Products actually published and buyable; undefined = unknown. */
  publishedCount?: number;
  /** Products needing attention (price/stock/display problem). */
  attentionCount?: number;
  /** Orders needing follow-up; undefined = unknown. */
  orderFollowUp?: number;
  /** This store has received at least one order, ever (not a report
   * window — an established seller must never fall back to setup). */
  hasOrders?: boolean;
  /** This store's link was shared (per-store server tick or just shared). */
  linkShared?: boolean;
  /** A newer seller contract still needs acceptance (step zero banner). */
  contractPending?: boolean;
}

export type RoadmapStepId = 'store' | 'product' | 'margin' | 'share';
export type RoadmapStepState = 'done' | 'next' | 'locked';

export interface RoadmapStep {
  id: RoadmapStepId;
  state: RoadmapStepState;
}

export interface Roadmap {
  steps: RoadmapStep[];
  doneCount: number;
  /** First unfinished step, or undefined when setup is complete. */
  nextStep?: RoadmapStepId;
  /** Setup complete: the home switches to the active-seller view. */
  complete: boolean;
}

/**
 * The four setup steps, in order:
 * 1. create the store
 * 2. add the first product (selected for the store)
 * 3. margin is set inside the add-product flow, so this step is done once
 *    at least one product is published and buyable — a seller who is happy
 *    with the maximum margin never gets stuck here
 * 4. share the store link (recorded share, or the first order already
 *    proves customers found the store)
 */
export function sellerRoadmap(signals: SellerGoalSignals): Roadmap {
  const done: Record<RoadmapStepId, boolean> = {
    store: signals.hasStore,
    product: signals.selectedCount > 0 || signals.hasOrders === true,
    // An existing order also proves a product was published and buyable,
    // so a failed counts read cannot push a selling store back to setup.
    margin: (signals.publishedCount ?? 0) > 0 || signals.hasOrders === true,
    share: signals.linkShared === true || signals.hasOrders === true,
  };
  const order: RoadmapStepId[] = ['store', 'product', 'margin', 'share'];
  const nextStep = order.find(id => !done[id]);
  const steps = order.map(id => ({
    id,
    state: (done[id] ? 'done' : id === nextStep ? 'next' : 'locked') as RoadmapStepState,
  }));
  return {
    steps,
    doneCount: order.filter(id => done[id]).length,
    nextStep,
    complete: nextStep === undefined,
  };
}

export type SuggestedNextStep =
  | 'orders-follow-up'
  | 'catalog-attention'
  | 'add-product'
  | 'share-link'
  | 'add-more-products';

/**
 * One suggested next step for the active home, in explicit priority order:
 * orders needing follow-up, products needing attention, an empty showcase,
 * sharing the link (only until the first order), then adding more products.
 * Unknown counts never trigger a suggestion on their own.
 */
export function suggestedNextStep(signals: SellerGoalSignals): SuggestedNextStep {
  if ((signals.orderFollowUp ?? 0) > 0) return 'orders-follow-up';
  if ((signals.attentionCount ?? 0) > 0) return 'catalog-attention';
  if (signals.selectedCount === 0 || signals.publishedCount === 0) return 'add-product';
  if (!signals.linkShared && signals.hasOrders !== true) return 'share-link';
  return 'add-more-products';
}

export type GoalId = 'store' | 'products' | 'margin' | 'share' | 'orders' | 'income' | 'growth';
export type GoalState = 'done' | 'next' | 'ready' | 'open';

export interface SellerGoal {
  id: GoalId;
  state: GoalState;
}

/**
 * The goals view, in the seller's language. Income is never locked behind
 * the first sale: the wallet is always enterable with its real balance.
 * Exactly one goal carries the «قدم بعدی» tag: while setup is unfinished
 * it is the roadmap's next step (sharing the link included); once setup
 * is complete, orders needing follow-up take that place.
 */
export function sellerGoals(signals: SellerGoalSignals): SellerGoal[] {
  const roadmap = sellerRoadmap(signals);
  const nextGoal: GoalId | undefined = (signals.orderFollowUp ?? 0) > 0 ? 'orders'
    : roadmap.nextStep === 'product' ? 'products' : roadmap.nextStep;
  const state = (id: GoalId, done: boolean, ready: boolean): GoalState =>
    done ? 'done' : id === nextGoal ? 'next' : ready ? 'ready' : 'open';
  return [
    { id: 'store', state: state('store', signals.hasStore, false) },
    { id: 'products', state: state('products', false, signals.selectedCount > 0) },
    { id: 'margin', state: state('margin', false, signals.selectedCount > 0) },
    {
      id: 'share',
      state: state('share',
        signals.linkShared === true || signals.hasOrders === true,
        (signals.publishedCount ?? 0) > 0),
    },
    { id: 'orders', state: state('orders', false, (signals.orderFollowUp ?? 0) > 0) },
    { id: 'income', state: 'open' },
    { id: 'growth', state: 'open' },
  ];
}
