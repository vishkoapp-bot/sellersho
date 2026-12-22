import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Page } from 'puppeteer';

let browser: Browser; let server: Server; let url: string;
let tokenRequests = 0; let breakRecovery = false; let loseResponse = false; let creates: any[] = []; const orders = new Map<string, any>(); const abandoned = new Set<string>();
// A durable attempt can appear in React before the fixture has seen the POST.
// Synchronize on the actual held response so the next scenario never inherits it.
let holdResponse: ((send: () => void) => void) | undefined;
async function startDelayedOrder(page: Page) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const held = new Promise<() => void>((resolve, reject) => {
      holdResponse = resolve;
      timer = setTimeout(() => reject(new Error('Fixture did not receive the order')), 10000);
    });
    const [release] = await Promise.all([held, page.evaluate(() => {
      const h = (window as any).checkoutHarness;
      h.late = h.place();
    })]);
    await page.waitForFunction(() => !!(window as any).checkoutHarness.orders.checkoutAttempt);
    return release;
  } finally {
    clearTimeout(timer);
    holdResponse = undefined;
  }
}
let loseBeforeRegistration = false;
let commitDuringReset = false;
let pendingCommit: { key: string; order: any } | null = null;
before(async () => {
  const bundle = await build({ write:false, bundle:true, platform:'browser', format:'iife', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'}, plugins:[{name:'checkout-auth',setup(b){
    b.onResolve({filter:/(?:^|\/)AuthContext$/},()=>({path:'auth',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`
      export const useAuth = () => window.checkoutAuth;
      export const adminRolesForCapabilities = () => [];
      export class AuthRequestSupersededError extends Error {}
    `}));
  }}], stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react';import{createRoot}from'react-dom/client';import{OrderProvider,useOrders}from'./src/context/OrderContext';import{tokenStore}from'./src/services/apiClient';
    import {guardedReclaimSubmit} from './src/components/CartDrawer';
    const root=createRoot(document.getElementById('root'));const h=window.checkoutHarness={};
    function Probe(){h.orders=useOrders();return <div>ready</div>}
    h.login=(id)=>{window.checkoutAuth={currentUser:{id,storeId:'central'},authToken:'synthetic-'+id,isSessionReady:true};tokenStore.setToken('synthetic-'+id);root.render(<OrderProvider><Probe/></OrderProvider>)};
    h.params={customerInfo:{fullName:'fixture',phone:'09120000000',province:'x',city:'x',address:'PRIVATE-ADDRESS',postalCode:'1234512345'},paymentMethod:'cash',cartItems:[{product:{id:'product',price:2000},quantity:1,storeId:'central'}],currentStore:{id:'central',slug:'central'}};
    h.place=()=>h.orders.placeOrder(h.params).then(o=>({id:o.id,items:o.items.map(i=>i.quantity)})).catch(e=>({error:e.message}));
    h.startFresh=()=>h.orders.startNewCheckout({
      attemptId:h.orders.checkoutAttempt?.id,
      dismissCompleted:h.orders.checkoutAttempt?.state==='completed',
    });
    h.reclaim=()=>guardedReclaimSubmit({
      quoteId:'new-quote',
      recoverCheckout:h.orders.recoverCheckout,
      abandonCheckout:()=>h.orders.startNewCheckout({attemptId:h.orders.checkoutAttempt?.id}),
      submitOrder:shippingQuoteId=>h.orders.placeOrder({...h.params,shippingQuoteId}),
    }).then((outcome)=>({id:outcome.order.id,recovered:outcome.recovered,duringReset:outcome.recoveredDuringReset}));
    h.login('A');
  `}});
  server=createServer(async(req,res)=>{
    if(req.url==='/fixture'){res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>'+bundle.outputFiles[0].text+'</script>');return;}
    res.setHeader('Content-Type','application/json'); const owner=req.headers.authorization??'';
    const dropResponse = () => {
      res.writeHead(200, { 'Content-Length': '100000' });
      res.write('{');
      setImmediate(() => res.destroy());
    };
    if(req.url==='/api/v1/orders'&&req.method==='POST'){
      let raw='';for await(const c of req)raw+=c;const payload=JSON.parse(raw);creates.push(payload);const key=owner+':'+payload.idempotencyKey;let order=orders.get(key);
      if (loseBeforeRegistration) { loseBeforeRegistration = false; dropResponse(); return; }
      if(abandoned.has(key)){res.statusCode=409;res.end('{"error":"checkout_attempt_abandoned"}');return;}
      const replay=!!order;
      if(!order){order={id:'order-'+orders.size,orderNumber:'N-'+orders.size,storeId:'central',storeName:'central',customerFullName:'fixture',customerPhone:'09120000000',customerAddress:'PRIVATE-ADDRESS',totalAmount:2000,payableAmount:2000,discountAmount:0,shippingCost:0,status:'processing',paymentStatus:'pending',createdAt:'2026-11-15',items:[{id:'line',productId:'product',quantity:payload.items[0].quantity,finalUnitPrice:2000}]};
        if (commitDuringReset) {
          commitDuringReset = false;
          pendingCommit = { key, order };
          dropResponse();
          return;
        }
        orders.set(key,order);
      }
      if(loseResponse){loseResponse=false;dropResponse();return;}const send=()=>res.end(JSON.stringify({...order,checkoutReplayed:replay}));if (holdResponse) {
        const ready = holdResponse;
        holdResponse = undefined;
        ready(send);
      } else send();;return;
    }
    if(req.url?.startsWith('/api/v1/checkout-attempts/')) {
      const id=decodeURIComponent(req.url.split('/').at(-1)!);const key=owner+':'+id;
      if (pendingCommit?.key === key) {
        if (req.method === 'GET') { res.end(JSON.stringify({ attemptId: id, state: 'open' })); return; }
        orders.set(key, pendingCommit.order);
        pendingCommit = null;
      }
      const order=orders.get(key);
      if(req.method==='POST'&&!order)abandoned.add(key);
      if(!order&&!abandoned.has(key)){res.statusCode=404;res.end('{"error":"not found"}');return;}
      res.end(JSON.stringify({attemptId:id,state:order?'completed':'abandoned',order:breakRecovery&&order?{...order,items:null}:order}));return;
    }
    if(req.url==='/api/v1/payments/shaparak/token')tokenRequests++;
    res.statusCode=503;res.end('{"error":"Synthetic unavailable payment provider"}');
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const a=server.address();assert.ok(a&&typeof a==='object');url=`http://127.0.0.1:${a.port}/fixture`;
  browser=await puppeteer.launch({headless:true,...(process.platform==='win32'?{channel:'chrome' as const}:{})});
});
after(async()=>{await browser?.close();await new Promise<void>(r=>server?.close(()=>r()));});
const ready=async(page:Page)=>{await page.goto(url);await page.waitForFunction(()=>!!(window as any).checkoutHarness?.orders);};
const place=(page:Page)=>page.evaluate(()=>(window as any).checkoutHarness.place());

test('checkout in a production build registers the unpaid order without asking for a simulator token', async () => {
  creates = [];
  orders.clear();
  tokenRequests = 0;
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await ready(page);
    const order = await place(page);
    assert.ok(order.id);
    assert.equal(creates.length, 1);
    assert.equal(tokenRequests, 0);
    assert.equal(await page.evaluate(() => (window as any).checkoutHarness.orders.currentOrder.paymentStatus), 'pending');
  } finally { await context.close(); }
});

test('checkout reclaims the original order when it commits between recovery and reset', async () => {
  creates = []; orders.clear(); tokenRequests = 0; commitDuringReset = true;
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await ready(page);
    assert.ok((await place(page)).error);
    assert.equal(orders.size, 0);
    const recovered = await page.evaluate(() => (window as any).checkoutHarness.reclaim());
    assert.deepEqual(recovered, { id: 'order-0', recovered: true, duringReset: true });
    assert.equal(creates.length, 1, 'a successful reset response must not trigger a new submit');
    assert.equal(orders.size, 1);
    assert.equal(tokenRequests, 0);
    const active = await page.evaluate(() => (window as any).checkoutHarness.orders.checkoutAttempt);
    assert.equal(active.state, 'completed');
    assert.equal(active.id, creates[0].idempotencyKey);
  } finally {
    commitDuringReset = false; pendingCommit = null;
    await context.close();
  }
});

test('checkout fences a request lost before registration and can submit a fresh quote', async () => {
  creates = []; orders.clear(); tokenRequests = 0; loseBeforeRegistration = true;
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await ready(page);
    assert.ok((await place(page)).error);
    const recovered = await page.evaluate(() => (window as any).checkoutHarness.reclaim());
    assert.deepEqual(recovered, { id: 'order-0', recovered: false });
    assert.equal(creates.length, 2);
    assert.ok(abandoned.has('Bearer synthetic-A:' + creates[0].idempotencyKey));
    assert.notEqual(creates[0].idempotencyKey, creates[1].idempotencyKey);
    assert.equal(creates[1].shippingQuoteId, 'new-quote');
    assert.equal(orders.size, 1);
  } finally {
    loseBeforeRegistration = false;
    await context.close();
  }
});

test('checkout cannot reset a newer attempt from a stale tab', async () => {
  creates = []; orders.clear(); tokenRequests = 0;
  const context = await browser.createBrowserContext();
  try {
    const firstTab = await context.newPage();
    const secondTab = await context.newPage();
    await ready(firstTab);
    await ready(secondTab);
    const first = await place(firstTab);
    assert.ok(first.id);
    const reviewedId = creates[0].idempotencyKey;
    await secondTab.evaluate(async attemptId => {
      await (window as any).checkoutHarness.orders.startNewCheckout({ attemptId, dismissCompleted: true });
    }, reviewedId);
    loseBeforeRegistration = true;
    assert.ok((await place(secondTab)).error);
    const newId = creates[1].idempotencyKey;
    const result = await firstTab.evaluate(async attemptId => {
      try {
        await (window as any).checkoutHarness.orders.startNewCheckout({ attemptId, dismissCompleted: true });
        return 'reset';
      } catch (error) {
        return (error as Error).message;
      }
    }, reviewedId);
    assert.match(result, /زبانه‌ای دیگر/);
    assert.equal(abandoned.has('Bearer synthetic-A:' + newId), false);
    assert.ok((await place(secondTab)).id);
    assert.equal(creates[2].idempotencyKey, newId);
    assert.equal(orders.size, 2);
  } finally {
    loseBeforeRegistration = false;
    await context.close();
  }
});
test('committed response loss retries the same logical order instead of charging a second cart',async()=>{
  creates=[];orders.clear();tokenRequests=0;loseResponse=true;const context=await browser.createBrowserContext();
  try{const page=await context.newPage();await ready(page);const first=await place(page);assert.ok(first.error);const second=await place(page);assert.ok(second.id);assert.equal(orders.size,1,'response loss must not create a second order');assert.equal(creates[0].idempotencyKey,creates[1].idempotencyKey);assert.equal(tokenRequests,0,'recovering a lost order response must not start another payment intent');}finally{await context.close();}
});

test('reload after committed response loss keeps the original checkout ID',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);loseResponse=true;assert.ok((await place(page)).error);await page.reload();await page.waitForFunction(()=>!!(window as any).checkoutHarness?.orders);assert.ok((await place(page)).id);assert.equal(orders.size,1);assert.equal(creates[0].idempotencyKey,creates[1].idempotencyKey);}finally{await context.close();}
});
for(const tabs of [false,true])test(tabs?'simultaneous tabs select the same durable checkout identity':'double submit returns one logical order',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const a=await context.newPage();await ready(a);const b=tabs?await context.newPage():a;if(tabs)await ready(b);const [one,two]=await Promise.all([place(a),place(b)]);assert.equal(one.id,two.id);assert.equal(orders.size,1);assert.equal(creates[0].idempotencyKey,creates[1].idempotencyKey);}finally{await context.close();}
});
test('changed payload is blocked until explicit resolution, and recovery uses original lines',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);loseResponse=true;await place(page);await page.evaluate(()=>(window as any).checkoutHarness.params.cartItems[0].quantity=2);assert.ok((await place(page)).error);assert.equal(creates.length,1);const recovered=await page.evaluate(async()=>{const o=await(window as any).checkoutHarness.orders.recoverCheckout();return{id:o.id,quantity:o.items[0].quantity};});assert.equal(recovered.quantity,1);assert.equal(orders.size,1);await page.evaluate(()=>(window as any).checkoutHarness.startFresh());const next=await place(page);assert.notEqual(next.id,recovered.id);assert.equal(orders.size,2);assert.notEqual(creates[0].idempotencyKey,creates[1].idempotencyKey);}finally{await context.close();}
});
test('two deliberate identical purchases get different identities',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);const first=await place(page);await page.evaluate(()=>(window as any).checkoutHarness.startFresh());const second=await place(page);assert.notEqual(first.id,second.id);assert.equal(orders.size,2);assert.notEqual(creates[0].idempotencyKey,creates[1].idempotencyKey);}finally{await context.close();}
});
test('logout and a new identity discard stale order completion without copying private data',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);const releaseResponse=await startDelayedOrder(page);assert.equal(creates.length,1);await page.evaluate(()=>(window as any).checkoutHarness.login('B'));await page.waitForFunction(()=>(window as any).checkoutAuth.currentUser.id==='B'&&(window as any).checkoutHarness.orders.currentOrder===null);releaseResponse();const late=await page.evaluate(()=>(window as any).checkoutHarness.late);assert.match(late.error,/Session changed/);const second=await place(page);assert.ok(second.id);assert.equal(orders.size,2);assert.notEqual(creates[0].idempotencyKey,creates[1].idempotencyKey);assert.equal(await page.evaluate(()=>(window as any).checkoutHarness.orders.currentOrder.id),second.id);
 const records=await page.evaluate(()=>new Promise<any[]>((resolve,reject)=>{const r=indexedDB.open('sellersho.checkout.v1',1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result;const q=db.transaction('attempts').objectStore('attempts').getAll();q.onsuccess=()=>{resolve(q.result);db.close();};};}));assert.ok(!JSON.stringify(records).includes('PRIVATE-ADDRESS'));assert.ok(!JSON.stringify(records).includes('synthetic-'));
 }finally{await context.close();}
});
test('unavailable durable browser storage fails closed before sending an order',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);await page.evaluate(()=>Object.defineProperty(window,'indexedDB',{get(){throw new Error('synthetic storage disabled')}}));assert.ok((await place(page)).error);assert.equal(creates.length,0);assert.equal(orders.size,0);}finally{await context.close();}
});
test('late old-tab completion cannot overwrite a deliberately new active attempt',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const a=await context.newPage();const b=await context.newPage();await ready(a);await ready(b);const releaseResponse=await startDelayedOrder(a);await place(b);await b.evaluate(()=>(window as any).checkoutHarness.startFresh());const fresh=await place(b);releaseResponse();await a.evaluate(()=>(window as any).checkoutHarness.late);const replay=await place(a);assert.equal(replay.id,fresh.id);assert.equal(orders.size,2);}finally{await context.close();}
});

test('incomplete recovery response remains retryable without acknowledging missing order lines',async()=>{
 creates=[];orders.clear();tokenRequests=0;const context=await browser.createBrowserContext();try{const page=await context.newPage();await ready(page);loseResponse=true;await place(page);breakRecovery=true;const result=await page.evaluate(()=>(window as any).checkoutHarness.orders.recoverCheckout().then(()=>({success:true})).catch((e:Error)=>({error:e.message})));assert.ok(result.error,'missing lines must not become acknowledged order state');assert.equal(await page.evaluate(()=>(window as any).checkoutHarness.orders.currentOrder),null);breakRecovery=false;const recovered=await page.evaluate(()=>(window as any).checkoutHarness.orders.recoverCheckout());assert.equal(recovered.items.length,1);assert.equal(orders.size,1);}finally{breakRecovery=false;await context.close();}
});
