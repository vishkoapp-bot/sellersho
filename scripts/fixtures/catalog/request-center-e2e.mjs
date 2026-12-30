// Invoked only by TestRequestCenterBrowser. All request data comes from the
// isolated Go server. Only the store shell and toasts are test scaffolding.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

let data = '';
for await (const chunk of process.stdin) data += chunk;
const input = JSON.parse(data);
const {origin,slug} = input;
assert.equal(new URL(origin).hostname, '127.0.0.1');
let browser;
let stage = 'bundle';
try {
  const bundle = await build({
    stdin: {resolveDir:process.cwd(),loader:'tsx',contents:`
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { SellerStoreSetupTab } from './src/components/seller/SellerStoreSetupTab';
      import { AdminApprovalInbox } from './src/components/admin/AdminApprovalInbox';
      import { RequestCenter } from './src/components/admin/RequestCenter';
      function Admin() {
        const [id, open] = useState('');
        return id ? <AdminApprovalInbox requestId={id}/> :
          <RequestCenter closeTarget={() => {}} openApproval={open}>{null}</RequestCenter>;
      }
      createRoot(document.querySelector('#root')).render(window.isAdmin ? <Admin/> : <SellerStoreSetupTab/>);
    `},
    write:false, bundle:true, platform:'browser', format:'iife', jsx:'automatic',loader:{'.css':'empty'},
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
    plugins:[{name:'journey-shell',setup(builder) {
      builder.onResolve({filter:/\/(StoreContext|ToastContext)$/}, args => ({path:args.path, namespace:'shell'}));
      builder.onLoad({filter:/.*/,namespace:'shell'}, () => ({contents:`
        const noop = () => {};
        const shell = {currentStore: window.shop, sellerSession:{storeId:window.shop.id,status:'active'},
          customDomainRequests:[], storeNameChangeRequests:[], storeSlugChangeRequests:[], patchStore:noop,platformSettings:{},toPersianDigits:String, unifiedPendingApprovals:[]};
        export const useStore=()=>shell;
        export const useToast=()=>({success:noop,error:noop,info:noop,warning:noop});
      `}));
    }}],
  });
  stage = 'launch';
  browser = await puppeteer.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});
  const open = async (token,isAdmin=false,name='نام قبلی') => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setRequestInterception(true);
    page.on('request', req => req.url().startsWith(origin+'/') ? req.continue() : req.abort());
    await page.setViewport({width:390,height:840});
    await page.goto(origin);
    await page.evaluate(({token,slug,isAdmin,name}) => {
      localStorage.setItem('seler_sho_jwt_token',token);
      window.shop={id:slug,slug,name,ownerType:'dropshipper'};
      window.isAdmin=isAdmin;
    }, {token,slug,isAdmin,name});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    return page;
  };
  const api = (page,path,method='GET',bearer) => page.evaluate(async (path,method,bearer)=>{
    const res=await fetch('/api/v1/'+path,{method,headers:{Authorization:'Bearer '+(bearer||localStorage.getItem('seler_sho_jwt_token'))}});
    return {status:res.status,body:await res.json().catch(()=>null)};
  },path,method,bearer);
  const click = async(page,label) => {
    await page.waitForFunction(label=>Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()===label&&!b.disabled),{},label);
    await page.evaluate(label=>Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===label&&!b.disabled).click(),label);
  };
  const path = 'stores/'+slug+'/change-requests';
  stage = 'seller session';
  const shop = await open(input.seller);
  assert.equal((await api(shop,path,'GET',input.other)).status,403);
  assert.equal((await api(shop,'admin/approvals?scope=center')).status,403);
  stage = 'seller input';
  await shop.waitForSelector('#seller-store-name');
  await shop.focus('#seller-store-name');
  await shop.keyboard.down('Control'); await shop.keyboard.press('a'); await shop.keyboard.up('Control');
  await shop.keyboard.type('نام تازه');
  stage='offline submission';
  await shop.setOfflineMode(true);
  await click(shop,'ذخیره تغییرات');
  await shop.waitForFunction(()=>document.body.innerText.includes('فرستادن اسم جدید انجام نشد'));
  await shop.setOfflineMode(false);
  assert.equal(await shop.$eval('#seller-store-name',el=>el.value),'نام تازه');
  assert.equal((await api(shop,path)).body.changes.length,0);
  stage = 'submit change';
  const receipt=shop.waitForResponse(res=>res.url().endsWith(path)&&res.request().method()==='POST');
  await click(shop,'ذخیره تغییرات');
  const change=(await (await receipt).json()).change;
  assert.ok(change.id && change.status==='pending');
  stage = 'logout';
  assert.equal((await api(shop,'session/logout','POST')).status,200);
  assert.equal((await api(shop,path)).status,401);
  await shop.browserContext().close();
  stage = 'fresh seller session';
  const session=await open(input.again);
  await session.waitForFunction(()=>document.querySelector('#seller-store-name')?.disabled);
  const waiting=(await api(session,path)).body;
  assert.equal(waiting.changes[0].id,change.id);
  assert.equal(waiting.name,'نام قبلی');
  stage='admin notifications';
  const admin=await open(input.admin,true);
  const notice=await api(admin,'admin/notifications');
  assert.equal(notice.status,200);
  assert.ok(JSON.stringify(notice.body).includes(change.id));
  stage='center';
  await click(admin,'همهٔ صف‌ها و سوابق');
  await admin.waitForFunction(()=>document.body.innerText.includes('نام تازه'));
  await admin.evaluate(()=>Array.from(document.querySelectorAll('li button')).find(b=>b.innerText.includes('نام تازه')).click());
  assert.ok(await admin.waitForFunction(id=>document.body.innerText.includes(id),{},change.id));
  await click(admin,'بررسی همین درخواست');
  stage='review';
  const review=admin.waitForResponse(res=>res.url().endsWith('/'+change.id+'/review'));
  await click(admin,'تأیید و اعمال');
  assert.equal((await (await review).json()).status,'approved');
  stage='seller result';
  await session.reload();
  await session.evaluate(slug=>{window.shop={id:slug,slug,name:'نام قبلی',ownerType:'dropshipper'};},slug);
  await session.addScriptTag({content:bundle.outputFiles[0].text});
  await session.waitForFunction(()=>document.querySelector('#seller-store-name')?.value==='نام تازه');
  const done=(await api(session,path)).body;
  assert.equal(done.changes[0].status,'approved');
  assert.equal(done.changes[0].id,change.id);
  assert.equal(done.name,'نام تازه');
  assert.ok(JSON.stringify((await api(session,'seller/notifications')).body).includes(change.id));

  stage='slug submission';
  const edit=await open(input.again,false,done.name);
  await edit.waitForSelector('#seller-store-slug');
  await edit.focus('#seller-store-slug');
  await edit.keyboard.down('Control'); await edit.keyboard.press('a'); await edit.keyboard.up('Control');
  await edit.keyboard.type('new-slug');
  const slugReceipt=edit.waitForResponse(res=>res.url().endsWith(path)&&res.request().method()==='POST');
  await click(edit,'ذخیره تغییرات');
  const slugChange=(await (await slugReceipt).json()).change;
  assert.equal(slugChange.kind,'store_slug');
  stage='slug review';
  const secondAdmin=await open(input.admin,true);
  await click(secondAdmin,'همهٔ صف‌ها و سوابق');
  await secondAdmin.waitForFunction(()=>document.body.innerText.includes('new-slug'));
  await secondAdmin.evaluate(()=>Array.from(document.querySelectorAll('li button')).find(b=>b.innerText.includes('new-slug')).click());
  await secondAdmin.waitForFunction(id=>document.body.innerText.includes(id),{},slugChange.id);
  await click(secondAdmin,'بررسی همین درخواست');
  await click(secondAdmin,'رد درخواست');
  await secondAdmin.waitForSelector('dialog textarea');
  await secondAdmin.type('dialog textarea','نشانی نیاز به اصلاح دارد');
  const rejected=secondAdmin.waitForResponse(res=>res.url().endsWith('/'+slugChange.id+'/review'));
  await click(secondAdmin,'ثبت رد درخواست');
  assert.equal((await (await rejected).json()).status,'rejected');
  stage='seller rejection';
  const after=await open(input.again,false,done.name);
  await after.waitForFunction(()=>document.body.innerText.includes('نشانی نیاز به اصلاح دارد'));
  assert.equal((await api(after,path)).body.slug,slug);
  assert.ok(JSON.stringify((await api(after,'seller/notifications')).body).includes(slugChange.id));
} catch (err) {
  const line = err.stack?.match(/request-center-e2e\.mjs:(\d+)/)?.[1];
  console.log(stage, line || 'unknown');
  process.exitCode=1;
} finally {
  await browser?.close();
}
