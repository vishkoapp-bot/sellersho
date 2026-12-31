import assert from 'node:assert/strict';
import { test } from 'node:test';
import { centerQuery, decideRequest, initialFilters, readCenter, type RequestSummary } from './requestCenter';
import { editReceiptMessage, pendingReceipt, supplierApi } from './supplierApi';

test('supplier edit distinguishes confirmed live, mixed and pending changes', () => {
  const live = {productId:'p', status:'applied', appliedCount:1, pendingPrices:[]};
  assert.match(editReceiptMessage(live,'p'), /اعمال شد/);
  assert.match(editReceiptMessage({...live,status:'partial',pendingPrices:['request']},'p'), /افزایش قیمت.*سایر تغییرات/);
  assert.match(editReceiptMessage({...live,status:'pending',appliedCount:0,amendmentId:'a',stockNeedsOrigin:true},'p'), /موجودی و انبار/);
  for (const bad of [null, {}, { ...live, success:false }, {...live,productId:'another'}, {...live,appliedCount:0},
    {...live,status:'pending'}, {...live,status:'partial',pendingPrices:['']}, {...live,amendmentId:'a'}]) {
    assert.throws(() => editReceiptMessage(bad,'p'));
  }
});
import { supportApi } from './supportApi';
import { adminApi } from './adminApi';

test('an acknowledgement is bound to the pending request, not a success flag', () => {
  for (const value of [null,{}, {success:true},{id:' ',status:'pending'},{id:'other',status:'pending'},
    {ok:false,id:'row',status:'pending'}, {id:'row',status:'approved'}]) assert.throws(() => pendingReceipt(value,'row'));
  assert.equal(pendingReceipt({id:'row',status:'pending'},'row').id,'row');
});

test('inclusive calendar bounds, digits and scoped filters survive serialization', () => {
  const params = centerQuery({...initialFilters,q:' id-۲٣4 ',role:'supplier',kind:'challenge',offset:25,from:'2026-12-31',until:'2026-12-31'});
  assert.equal(params.get('q'),'id-234');
  assert.equal(params.get('role'),'supplier');
  assert.equal(params.get('scope'),'center');
  assert.equal(params.get('offset'),'25');
  assert.equal(new Date(params.get('until')!).getFullYear(),2027);
  assert.equal(new Date(params.get('from')!).getHours(),0);
});

test('review endpoints require matching identifiers and statuses, never initiate transfers', async t => {
  for (const [kind,path] of Object.entries({
    settlement:'finance/settlements/request-5/approve',
    early:'finance/early-withdrawals/request-5/review',
    withdrawal:'admin/customer-withdrawals/request-5/review',
    challenge:'admin/exclusivity-challenges/request-5/review',
    store:'admin/stores/request-5/approve',
  })) await t.test(kind,async child => {
    let match = false;
    const item = {kind, id:'request-5',status:'pending'} as RequestSummary;
    const mock = child.mock.method(globalThis,'fetch', async (url:string, options:RequestInit) => {
      assert.equal(url,'/api/v1/'+path);
      assert.equal(options.method,'POST');
      const key = kind === 'store' ? 'storeId' : kind === 'settlement' ? 'requestId' : 'id';
      return Response.json({success:true,[key]:match?item.id:'other',status:kind==='store'?'active':'approved'});
    });
    await assert.rejects(decideRequest(item,'rejected',' '));
    assert.equal(mock.mock.callCount(),0);
    await assert.rejects(decideRequest(item,'approved',''));
    match=true;
    await decideRequest(item,'approved','');
    assert.equal(mock.mock.callCount(),2);
  });
});

test('lost or malformed responses cannot clear user edits or acknowledge a decision',async t => {
  const request = new AbortController();
  t.mock.method(globalThis,'fetch',async () => Response.json({success:true}));
  await assert.rejects(readCenter(initialFilters,request.signal));
  await assert.rejects(supplierApi.resubmitCatalogReview('id',{'/title':'اصلاح'}));
  await assert.rejects(supplierApi.createExclusivityChallenge({}));
  await assert.rejects(supplierApi.updateAddon('id',{}));
  await assert.rejects(adminApi.reviewPriceIncrease('id',true));
  await assert.rejects(supportApi.create('seller',{kind:'general',subject:'پیام',message:'متن'},'test'));
  await assert.rejects(supportApi.staffReply('id','متن',false,'key'));
  await assert.rejects(supportApi.staffSetStatus('id','closed'));
});
