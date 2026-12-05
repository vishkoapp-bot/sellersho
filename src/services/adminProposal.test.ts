import {test} from 'node:test';import assert from 'node:assert/strict';import {mapAdminProposal} from './adminProposal';
test('maps server pending product instead of browser-only proposals',()=>{const p=mapAdminProposal({id:'prop-real',title:'Real product',status:'pending',supplierId:'s-1',supplierBaseCost:420000,categorySlug:'women-tee-shirts',imageUrl:'/static/x.png',variants:[{variant_name:'blue',stock:3,supplier_base_cost:420000}],requestedAttributes:{material:'cotton'}});assert.equal(p.proposedCost,420000);assert.equal(p.category,'women-tee-shirts');assert.equal(p.supplierName,'s-1');assert.equal(p.status,'pending');assert.equal(p.variants.length,1);assert.deepEqual(p.requestedAttributes,{material:'cotton'});});

test('maps the published product ID independently of the proposal ID and title', () => {
  const proposal = mapAdminProposal({ id: 'proposal-1', title: 'Identical title', status: 'approved', product_id: 'published-1' });
  assert.equal(proposal.id, 'proposal-1');
  assert.equal(proposal.productId, 'published-1');
});
