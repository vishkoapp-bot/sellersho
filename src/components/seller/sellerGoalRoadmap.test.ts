import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sellerGoals, sellerRoadmap, suggestedNextStep, type SellerGoalSignals } from './sellerGoalRoadmap';

test('an established shop with an empty showcase keeps urgent orders first', () => {
  const signals = { hasStore: true, hasOrders: true, selectedCount: 0, publishedCount: 0, orderFollowUp: 2 };
  assert.equal(sellerRoadmap(signals).complete, true);
  assert.equal(suggestedNextStep(signals), 'orders-follow-up');
  assert.deepEqual(sellerGoals(signals).filter(g => g.state === 'next').map(g => g.id), ['orders']);
});

const base: SellerGoalSignals = { hasStore: true, selectedCount: 0 };

test('newcomer with only a store: step 1 done, adding a product is next', () => {
  const roadmap = sellerRoadmap(base);
  assert.deepEqual(roadmap.steps.map(step => step.state), ['done', 'next', 'locked', 'locked']);
  assert.equal(roadmap.doneCount, 1);
  assert.equal(roadmap.nextStep, 'product');
  assert.equal(roadmap.complete, false);
});

test('selected but unpublished product does not tick the margin step', () => {
  const roadmap = sellerRoadmap({ ...base, selectedCount: 3, publishedCount: 0 });
  assert.deepEqual(roadmap.steps.map(step => step.state), ['done', 'done', 'next', 'locked']);
  assert.equal(roadmap.nextStep, 'margin');
});

test('unknown published count is never treated as done or as zero products', () => {
  const roadmap = sellerRoadmap({ ...base, selectedCount: 3, publishedCount: undefined });
  assert.equal(roadmap.steps[2].state, 'next');
  assert.equal(roadmap.complete, false);
});

test('published product ticks margin without any margin override signal', () => {
  const roadmap = sellerRoadmap({ ...base, selectedCount: 1, publishedCount: 1 });
  assert.deepEqual(roadmap.steps.map(step => step.state), ['done', 'done', 'done', 'next']);
  assert.equal(roadmap.nextStep, 'share');
});

test('share step closes on a recorded share or on the first order', () => {
  assert.equal(sellerRoadmap({ ...base, selectedCount: 1, publishedCount: 1, linkShared: true }).complete, true);
  assert.equal(sellerRoadmap({ ...base, selectedCount: 1, publishedCount: 1, hasOrders: true }).complete, true);
  assert.equal(sellerRoadmap({ ...base, selectedCount: 1, publishedCount: 1, hasOrders: false }).complete, false);
});

test('suggested next step follows the explicit priority order', () => {
  const active: SellerGoalSignals = {
    hasStore: true, selectedCount: 6, publishedCount: 6, attentionCount: 0,
    orderFollowUp: 0, hasOrders: true, linkShared: true,
  };
  assert.equal(suggestedNextStep({ ...active, orderFollowUp: 1, attentionCount: 2 }), 'orders-follow-up');
  assert.equal(suggestedNextStep({ ...active, attentionCount: 2 }), 'catalog-attention');
  assert.equal(suggestedNextStep({ ...active, selectedCount: 0, publishedCount: 0 }), 'add-product');
  assert.equal(suggestedNextStep({ ...active, publishedCount: 0 }), 'add-product');
  assert.equal(suggestedNextStep({ ...active, linkShared: false, hasOrders: false }), 'share-link');
  assert.equal(suggestedNextStep(active), 'add-more-products');
});

test('unknown counts never trigger an urgent suggestion', () => {
  assert.equal(suggestedNextStep({
    hasStore: true, selectedCount: 6, publishedCount: undefined,
    attentionCount: undefined, orderFollowUp: undefined, hasOrders: true,
  }), 'add-more-products');
});

test('income goal is never locked, even before the first sale', () => {
  const goals = sellerGoals(base);
  assert.equal(goals.find(goal => goal.id === 'income')?.state, 'open');
  assert.equal(goals.find(goal => goal.id === 'store')?.state, 'done');
  assert.equal(goals.find(goal => goal.id === 'products')?.state, 'next');
});

test('established seller with no recent orders never falls back to setup', () => {
  // hasOrders is ever-had-an-order, not a 31-day report window: a seller
  // whose last order was months ago keeps the active home after reload.
  const roadmap = sellerRoadmap({ ...base, selectedCount: 4, publishedCount: 4, hasOrders: true, linkShared: false });
  assert.equal(roadmap.complete, true);
});

test('recorded share survives reload: server tick alone completes setup', () => {
  // After a reload there is no in-session flag; the per-store server
  // tick (linkShared from setup-signals) must close step 4 by itself.
  const afterReload = sellerRoadmap({ ...base, selectedCount: 2, publishedCount: 2, linkShared: true, hasOrders: false });
  assert.equal(afterReload.complete, true);
  const siblingStore = sellerRoadmap({ ...base, selectedCount: 2, publishedCount: 2, linkShared: false, hasOrders: false });
  assert.equal(siblingStore.nextStep, 'share');
});

test('goals page marks exactly the roadmap next step, sharing included', () => {
  const nextOf = (signals: SellerGoalSignals) =>
    sellerGoals(signals).filter(goal => goal.state === 'next').map(goal => goal.id);
  assert.deepEqual(nextOf(base), ['products']);
  assert.deepEqual(nextOf({ ...base, selectedCount: 2, publishedCount: 0 }), ['margin']);
  assert.deepEqual(nextOf({ ...base, selectedCount: 2, publishedCount: 2, linkShared: false }), ['share']);
  assert.deepEqual(nextOf({ ...base, selectedCount: 2, publishedCount: 2, linkShared: true, orderFollowUp: 1 }), ['orders']);
  assert.deepEqual(nextOf({ ...base, selectedCount: 2, publishedCount: 2, linkShared: true, orderFollowUp: 0 }), []);
});

test('share goal is done on a recorded share or first order, ready once buyable', () => {
  const shareOf = (signals: SellerGoalSignals) => sellerGoals(signals).find(goal => goal.id === 'share')?.state;
  assert.equal(shareOf({ ...base, selectedCount: 1, publishedCount: 1, linkShared: true }), 'done');
  assert.equal(shareOf({ ...base, selectedCount: 1, publishedCount: 1, hasOrders: true }), 'done');
  assert.equal(shareOf({ ...base, selectedCount: 1, publishedCount: 0, linkShared: false }), 'open');
});
