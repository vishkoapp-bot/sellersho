// Run by TestAdminQueueBrowser with an isolated database and short-lived loopback sessions.
import {build} from 'esbuild';
import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import path from 'node:path';

let raw='';
for await (const data of process.stdin) raw+=data;
const {origin,admins,suppliers,mode,snapshot:{queue,delivery}}=JSON.parse(raw);
assert.equal(new URL(origin).hostname,'127.0.0.1');
const dir=process.env.QUEUE_UI_DIR || process.cwd();
const evidence=process.env.QUEUE_EVIDENCE_DIR;
let browser,stage='compile',current;
const errors=[];
try {
 const bundle=await build({
  stdin:{resolveDir:dir,loader:'tsx',contents:`
   import React from 'react';
   import {createRoot} from 'react-dom/client';
   import {AdminDashboardView} from './src/components/admin/AdminDashboardView';
   import {SupplierNotificationDrawer} from './src/components/supplier/SupplierNotificationDrawer';
   import {SupplierGranularFeedback} from './src/components/admin/ProductFieldReview';
   import {supplierApi} from './src/services/supplierApi';
   const noop=()=>{};
   function Supplier() {
    const [feedback,show]=React.useState();
    return feedback ? <SupplierGranularFeedback proposal={feedback.proposal} fields={feedback.fields} onClose={noop}/> :
     <SupplierNotificationDrawer isOpen={true} onClose={noop} onSelectProposal={id=>supplierApi.getCatalogReview(id).then(show)} onSelectProduct={noop}/>;
   }
   createRoot(document.getElementById('root')).render(window.reviewer ?
    <AdminDashboardView onBackToCustomerSite={noop}/> :
    <div data-panel-workspace="supplier" data-merchant="true" dir="rtl" className="panel-workspace"><Supplier/></div>);
  `}, nodePaths:[path.resolve('node_modules')],write:false,bundle:true,platform:'browser',format:'iife',jsx:'automatic',
  logLevel:'silent',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
  plugins:[{name:'session-shell',setup(b){
   b.onResolve({filter:/\/(StoreContext|AuthContext|ToastContext)$/},a=>({path:a.path,namespace:'shell'}));
   b.onLoad({filter:/.*/,namespace:'shell'},args=>({resolveDir:dir,contents:`
    export * from './src/context/${path.basename(args.path)}.tsx';
    const noop=()=>{},role=window.reviewer?'super_admin':'supplier';
    const state={adminSession:{role,roles:[role],token:localStorage.getItem('seler_sho_jwt_token')},
     currentUser:{capabilities:[role]},isSessionReady:true,isAuthenticated:true,
     setActiveView:noop,logoutAdmin:noop,unifiedPendingApprovals:[],platformSettings:{},
     toPersianDigits:n=>String(n).replace(/[0-9]/g,x=>'۰۱۲۳۴۵۶۷۸۹'[x])};
    export const useAuth=()=>state,useStore=useAuth,useStoreManager=useAuth,panelsForCapabilities=()=>['admin_panel'];
    export const useToast=()=>({success:noop,warning:noop,info:noop,error:noop});
   `}));
  }}],
 });
 stage='launch';
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
 const screenshot=async(p,name)=>{if(evidence)await p.screenshot({path:path.join(evidence,mode+'-'+name+'.png')});};
 const open=async(token,reviewer,width)=>{
  const ctx=await browser.createBrowserContext();
  const page=await ctx.newPage();
  current=page;
  await page.setViewport({width,height:width===390?844:960});
  page.setDefaultTimeout(6500);
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(origin+'/')?r.continue():r.abort());
  page.on('pageerror',e=>errors.push(e.name));
  await page.goto(origin+'/admin?section=approvals');
  if(process.env.QUEUE_CSS)await page.addStyleTag({path:process.env.QUEUE_CSS});
  await page.evaluate((token,reviewer)=>{
   localStorage.setItem('seler_sho_jwt_token',token);
   window.reviewer=reviewer;
  },token,reviewer);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  return page;
 };
 const api=(p,route,payload)=>p.evaluate(async(route,payload)=>{
  const res=await fetch('/api/v1/'+route,{method:payload?'POST':'GET',headers:{Authorization:'Bearer '+localStorage.getItem('seler_sho_jwt_token'),'Content-Type':'application/json'},body:payload?JSON.stringify(payload):null});
  return {code:res.status,body:await res.json().catch(()=>null)};
 },route,payload);
 const list='.admin-requests article';
 const bell='button[aria-label^="اعلان‌ها"]';
 const action='بررسی همین درخواست';
 const openDrawer=async page=>{
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/admin/notifications') && r.status()===200),page.click(bell)]);
 };
 const runAdmin=async(i)=>{
  const width=i?390:1440;
  stage='queue-'+width;
  const p=await open(admins[i],true,width);
  await p.waitForFunction(sel=>document.querySelectorAll(sel).length===24,{},list);
  const titles=await p.$$eval(list,els=>els.map(e=>e.getAttribute('aria-label')));
  assert.deepEqual(titles,queue.map(r=>r.title));
  const apiList=await api(p,'admin/approvals?status=pending');
  assert.deepEqual(apiList.body.map(a=>a.id),queue.map(r=>r.id));
  console.log(width,'queue DOM + API',titles.length);
  await screenshot(p,'queue-'+width);
  const links=delivery.filter(n=>n.who===i+1);
  const items=(await api(p,'admin/notifications')).body;
  const notices=items.notifications.filter(n=>n.payload?.approval_id);
  assert.equal(new Set(notices.map(n=>n.payload.approval_id)).size,notices.length);
  console.log(width,'actual linked',notices.length,'unread',items.unreadCount);
  if(mode!=='baseline'){
   assert.equal(notices.length,24);
   assert.equal(notices.filter(n=>n.pendingApproval).length,24);
  }
  let checked=0;
  for(const row of notices){
   const id=row.payload.approval_id;
   const expected=queue.find(q=>q.id===id);
   assert.ok(expected && links.some(n=>n.ref===id));
   stage='bell-'+width+'-'+checked;
   await p.waitForSelector(bell,{visible:true});
   await openDrawer(p);
   await p.waitForFunction((title,action)=>[...document.querySelectorAll('dialog button')].some(b=>b.innerText.trim()===action && b.parentElement.innerText.includes(title)),{},expected.title,action);
   if(!checked && mode!=='baseline'){
    const pending=await p.evaluateHandle(()=>[...document.querySelectorAll('dialog button')].find(b=>b.innerText.includes('درخواست‌های باز')));
    await pending.asElement().click();
    await p.waitForFunction(action=>[...document.querySelectorAll('dialog button')].filter(b=>b.innerText.trim()===action).length===24,{},action);
   }
   if(!checked)await screenshot(p,'bell-'+width);
   stage='click-'+width+'-'+checked;
   const handle=await p.evaluateHandle((title,action,whole)=>{
    const btn=[...document.querySelectorAll('dialog button')].find(b=>b.innerText.trim()===action && b.parentElement.innerText.includes(title));
    return whole?btn.parentElement.querySelector('p'):btn;
   },expected.title,action,checked%2===0);
   await handle.asElement().click();
   await handle.dispose();
   await p.waitForFunction((id,sel,title)=>new URLSearchParams(location.search).get('request')===id &&
     document.querySelectorAll(sel).length===1 && document.querySelector(sel)?.getAttribute('aria-label')===title &&
     !document.getElementById('admin-notifications-title'),{},id,list,expected.title);
   checked++;
   if(checked===1 || checked===24)await screenshot(p,'target-'+width+'-'+checked);
  }
  console.log(width,'verified clicks',checked,'of',links.length);
  if(mode==='baseline'){assert.equal(checked,links.filter(n=>n.pos<=100).length);}
  else assert.equal(checked,24);
  const updated=(await api(p,'admin/notifications')).body;
  assert.equal(updated.unreadCount,items.unreadCount-notices.filter(n=>n.status!=='read').length);
  return p;
 };
 const p=await runAdmin(0);
 const mobile=await runAdmin(1);
 if(mode!=='baseline'){
  current=p;
  const reason='اصلاح اطلاعات در محیط آزمایشی';
  let total=0,viaUI=0;
  const clickText=async(label)=>{
   await p.waitForFunction(text=>[...document.querySelectorAll('button')].some(b=>b.innerText.trim()===text&&!b.disabled),{},label);
   const button=await p.evaluateHandle(text=>[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===text&&!b.disabled),label);
   await button.asElement().click();
  };
  const uiTypes=new Set();
  let correction;
  for(const r of queue.filter(q=>q.owned)){
   stage='review-'+r.entity_type+'-'+r.owner;
   const route='admin/approvals/'+r.id+'/review';
   const payload={status:mode,rejectionReason:reason};
   let res;
   if(mode==='approved' || !uiTypes.has(r.entity_type)){
    viaUI++;
    stage='direct UI '+r.entity_type;
    await openDrawer(p);
    await p.waitForFunction((title,action)=>[...document.querySelectorAll('dialog button')].some(b=>b.innerText.trim()===action && b.parentElement.innerText.includes(title)),{},r.title,action);
    await p.evaluate((title,action)=>[...document.querySelectorAll('dialog button')].find(b=>b.innerText.trim()===action && b.parentElement.innerText.includes(title)).click(),r.title,action);
    await p.waitForFunction((id,sel,title)=>new URLSearchParams(location.search).get('request')===id && document.querySelector(sel)?.getAttribute('aria-label')===title,{},r.id,list,r.title);
    if(r.entity_type==='product_amendment')await clickText('مقایسه و بررسی تغییر');
    if(r.entity_type==='proposed_product')await clickText('بازبینی فیلدها');
    if(mode==='rejected' && r.entity_type==='proposed_product'){
     await p.waitForSelector('dialog button[aria-label^="رد و درخواست اصلاح"]',{visible:true});
     await p.click('dialog button[aria-label^="رد و درخواست اصلاح"]');
     await p.waitForSelector('dialog textarea[aria-label^="دلیل رد"]');
     await p.type('dialog textarea[aria-label^="دلیل رد"]',reason);
     const [saved]=await Promise.all([p.waitForResponse(resp=>resp.url().endsWith('/product-field-reviews/'+r.id)&&resp.request().method()==='PUT'),clickText('ارسال برای اصلاح')]);
     assert.equal(saved.status(),200);
     assert.equal((await saved.json()).proposal.status,'rejected');
     correction=r;
     uiTypes.add(r.entity_type);
     console.log('field rejected via UI',saved.status());
     await p.keyboard.press('Escape');
     await p.waitForFunction(()=>!document.querySelector('dialog[open]'));
     assert.equal((await api(mobile,route,payload)).code,409);
     total++;
     continue;
    }
    if(mode==='rejected'){
     await clickText('رد درخواست');
     await p.waitForSelector('dialog textarea');
     await p.type('dialog textarea',reason);
    }
    const label=mode==='rejected'?'ثبت رد درخواست':r.entity_type==='product_amendment'?'تأیید درخواست':r.entity_type==='proposed_product'?'تأیید نهایی و انتشار':'تأیید و اعمال';
    const [http]=await Promise.all([p.waitForResponse(resp=>resp.url().endsWith(route)&&resp.request().method()==='POST'),clickText(label)]);
    res={code:http.status(),body:await http.json()};
    uiTypes.add(r.entity_type);
    if(r.entity_type!=='proposed_product' || total<2)console.log('decision via UI',r.entity_type,res.code);
    await p.waitForFunction(()=>!document.querySelector('dialog[open]')&&!document.querySelector('.admin-requests article'));
   }else res=await api(p,route,payload);
   if(res.code!==200)console.log('decision status',res.code);
   assert.equal(res.code,200);
   assert.equal(res.body.id,r.id);
   assert.equal(res.body.status,mode);
   assert.equal((await api(mobile,route,payload)).code,409);
   total++;
  }
  console.log('decisions',mode,total,'duplicate attempts blocked',total,'UI',viaUI);
  stage='pending-after-decisions';
  const waiting=(await api(p,'admin/approvals?status=pending')).body;
  assert.deepEqual(waiting.map(a=>a.id),queue.filter(q=>!q.owned).map(q=>q.id));
  for(const reviewer of [p,mobile]){
   const inbox=(await api(reviewer,'admin/notifications')).body;
   assert.deepEqual(inbox.notifications.filter(n=>n.pendingApproval).map(n=>n.payload.approval_id),waiting.map(a=>a.id));
  }
  console.log('both open filters match remaining queue',waiting.length);
  stage='single pending review after decisions';
  await openDrawer(p);
  await p.waitForFunction(()=>[...document.querySelectorAll('dialog button')].some(b=>b.innerText.trim()==='درخواست‌های باز ۱'));
  await p.evaluate(()=>[...document.querySelectorAll('dialog button')].find(b=>b.innerText.trim()==='درخواست‌های باز ۱').click());
  await p.waitForFunction((action,title)=>{
   const rows=[...document.querySelectorAll('dialog button')].filter(b=>b.innerText.trim()===action);
   return rows.length===1 && rows[0].parentElement.innerText.includes(title);
  },{},action,queue.find(q=>!q.owned).title);
  await screenshot(p,'remaining');
  for(const i of [0,1]){
   stage='supplier-'+i;
   const supplier=await open(suppliers[i],false,390);
   const data=await api(supplier,'supplier/notifications');
   assert.equal(data.code,200);
   const notifications=data.body.notifications;
   const own=queue.filter(q=>q.owned&&q.owner===i);
   for(const row of queue){
    const matches=notifications.filter(n=>[n.payload?.proposal_id,n.payload?.request_id,n.payload?.approval_id].includes(row.id));
    assert.equal(matches.length,own.includes(row)?1:0);
    if(!matches.length)continue;
    const n=matches[0];
    assert.ok(mode==='approved'?['proposal_approved','request_reviewed'].includes(n.kind):['proposal_rejected','approval_rejected'].includes(n.kind));
    if(mode==='rejected' && row!==correction)assert.ok((n.body+n.title).includes(reason));
    await supplier.waitForFunction((a,b)=>document.body.innerText.includes(a)&&document.body.innerText.includes(b),{},n.title,n.body);
   }
   console.log('supplier',i+1,'results API + DOM',own.length,'other owner leaks',0);
   await screenshot(supplier,'results-'+i);
   if(correction){
    const detail=await api(supplier,'supplier/catalog/review/'+correction.id);
    if(i===correction.owner){
     stage='supplier correction details';
     assert.equal(detail.code,200);
     assert.ok(detail.body.fields.some(f=>f.reason===reason));
     await supplier.evaluate(title=>[...document.querySelectorAll('.merchant-notice')].find(x=>x.innerText.includes(title)).querySelector('button:not([aria-label])').click(),correction.title);
     await supplier.waitForFunction(text=>document.body.innerText.includes('ارسال اصلاحات برای بازبینی')&&document.body.innerText.includes(text),{},reason);
     console.log('correction reason visible to correct supplier');
     await screenshot(supplier,'correction');
    }else assert.ok([403,404].includes(detail.code));
   }
  }
 }
 assert.equal(errors.length,0);
}catch(e){
 console.log('failed',stage,e.name,e.stack?.match(/admin-queue-e2e\.mjs:(\d+)/)?.[1],errors.slice(0,3).join(','));
 if(e.errors)console.log(e.errors.slice(0,3).map(e=>e.text.slice(0,128)));
 if(current && evidence)await current.screenshot({path:path.join(evidence,'failed.png')}).catch(()=>{});
 process.exitCode=1;
}finally{await browser?.close()}
