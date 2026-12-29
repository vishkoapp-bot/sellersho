import assert from 'node:assert/strict';
import test from 'node:test';
import {batch8Browser, fillInput, waitText} from '../../../scripts/fixtures/catalog/batch8-browser';
import {journeyModels,supplierImages} from '../../seo/partnerPages';

const visit = batch8Browser({
  entryPoint:'scripts/fixtures/catalog/partner-campaign.provider.tsx',
  inlineVazirmatn:true, extraStyles:['/src/components/views/partner-campaign.css'],extraImages:[...Object.values(journeyModels),...Object.values(supplierImages),
    ...['supplier-product','supplier-inventory','seller-catalog','seller-orders'].flatMap(name=>['','-mobile'].map(device=>
      '/storefront/campaigns/panel-'+name+device+'.webp'))],motion:'reduce',
});

test('the first direct click on an offscreen consent checkbox reaches the checkbox', () =>
  visit('/join',390,async page=>{
    const selector = '#guide-request fieldset:enabled #lead-permission';
    await page.waitForSelector('#guide-contact > summary', { visible:true });
    await page.click('#guide-contact > summary');
    await page.waitForSelector(selector, { visible:true });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.$eval(selector, el => (el as HTMLInputElement).checked), false);
    await page.click(selector);
    assert.equal(await page.$eval(selector, el => (el as HTMLInputElement).checked), true);
    assert.equal(await page.evaluate(() => (window as any).partnerTest.leads.length), 0);
  }));

test('mobile guide validates, retries and delivers without signup or leaking form data to events', () =>
  visit('/join?launch=lead-retry&utm_source=story&utm_medium=social&utm_campaign=launch&utm_content=۰۹۱۲۳۴۵۶۷۸۹',360,async page=>{
    const field = '#lead-number';
    const submit = '#guide-request button[type=submit]';
    await page.waitForSelector('#guide-public > summary', { visible:true });
    await page.click('#guide-public > summary');
    assert.ok(await page.$('#guide-public[open] button.partner-link'));
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.leads.length),0);
    await page.click('#guide-public > summary');
    await page.click('#guide-contact > summary');
    await fillInput(page,field,'۱۲۳');
    await page.click(submit);
    await page.waitForSelector('#lead-number[aria-invalid=true]');
    await fillInput(page,field,'۰۹۱۲۳۴۵۶۷۸۹');
    await page.click(submit);
    await page.waitForSelector('#lead-permission[aria-invalid=true]');
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.leads.length),0);
    await page.click('#lead-permission');
    await page.click(submit);
    await waitText(page,'دوباره تلاش کن');
    await page.click(submit);
    await page.waitForSelector('#guide-delivered');
    const {events,leads} = await page.evaluate(() => (window as any).partnerTest);
    assert.equal(leads.length,2);
    assert.deepEqual(leads[0],leads[1]);
    assert.equal(leads[0].role,'seller');
    assert.equal(leads[0].consent,true);
    assert.equal(leads[0].utmSource,'story');
    assert.equal(leads[0].utmContent,undefined);
    assert.equal(leads[0].mobile,'09123456789');
    assert.equal(events.filter((x:any)=>x.event==='lead_form_started').length,1);
    assert.equal(events.filter((x:any)=>x.event==='landing_view').length,1);
    assert.doesNotMatch(JSON.stringify(events),/lead_created|09123456789|۰۹۱۲۳۴۵۶۷۸۹|"mobile":|consent|otp_requested|signup_started/i);
    assert.equal(await page.$('input[autocomplete=one-time-code]'), null);
  }));

test('a guest can switch from seller signup to the guide before sharing a phone when terms are unavailable', () =>
  visit('/become-seller?campaign-signup&seller-contract-invalid&utm_source=ad#start',360,async page=>{
    await page.waitForSelector('[role="dialog"] input[name="mobile"]');
    const dialog = await page.$eval('[role="dialog"]',el=>el.textContent || '');
    assert.doesNotMatch(dialog,/برای ساخت فروشگاهت شماره/);
    assert.match(dialog,/ورود به پنل فروشنده/);
    assert.match(dialog,/دریافت کد ورود/);
    const action = '[role="dialog"] button[aria-controls="guide-request"]';
    assert.ok(await page.$(action));
    await page.click(action);
    await page.waitForSelector('[role="dialog"]',{hidden:true});
    await page.waitForFunction(()=>location.hash==='#guide-request' && document.activeElement?.id==='guide-request');
    assert.equal(await page.evaluate(()=>location.search.includes('utm_source=ad')),true);
    assert.equal(await page.$eval('#lead-number',el=>(el as HTMLInputElement).value),'');
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.leads.length),0);
  }));

for (const flag of ['supplier-contract-invalid','supplier-contract-unavailable']) {
  test('supplier lead remains available without a signable agreement: '+flag, () =>
    visit('/become-supplier?campaign-signup&supplier-signup=success&'+flag+'#supplier-form',390,async page=>{
      await page.waitForSelector('#supplier-form [href="#guide-request"]');
      await waitText(page,'فعلاً قرارداد تأییدشده در دسترس نیست');
      assert.equal(await page.$('#supplier-form input[name=companyName]'),null);
      assert.match(await page.$eval('#supplier-form',el=>el.textContent || ''),/بررسی دوبارهٔ وضعیت قرارداد/);
      assert.equal(await page.$('#supplier-form details p'),null);
      assert.equal(await page.$('#supplier-form input[type=checkbox]:enabled,#supplier-form button[type=submit]:enabled'),null);
      await page.click('#supplier-form a[href="#guide-request"]');
      await page.click('#guide-contact > summary');
      await fillInput(page,'#lead-business','تولیدی بهار');
      await fillInput(page,'#lead-number','٠٩١٢٣٤٥٦٧٨٩');
      await page.click('#lead-permission');
      await page.click('#guide-request button[type=submit]');
      await page.waitForSelector('#guide-delivered');
      const state = await page.evaluate(()=>({
        data:(window as any).partnerTest,
        count:(window as any).batch8Fixture.supplierSignupRequests,
      }));
      assert.equal(state.data.leads[0].role,'supplier');
      assert.equal(state.data.leads[0].businessName,'تولیدی بهار');
      assert.equal(state.count,0);
      assert.doesNotMatch(JSON.stringify(state.data.events),/تولیدی بهار|09123456789/);
    }));
}

test('mobile landing keeps comparison, example pricing and secondary questions available on demand', () =>
  visit('/join?launch=paged-products',360,async page=>{
    await page.waitForSelector('#guide-request fieldset:enabled');
    assert.equal(await page.$$eval('.partner-questions details:not([hidden])', rows=>rows.length),4);
    assert.match(await page.$eval('.partner-questions details:not([hidden]):first-child summary',el=>el.textContent || ''),/خودم باید مشتری پیدا کنم/);
    await page.click('#more-answers');
    await page.waitForFunction(()=>document.activeElement?.matches('#extra-answer summary'));
    assert.equal(await page.$$eval('.partner-questions details:not([hidden])', rows=>rows.length),17);
    await page.click('#more-answers');
    await page.click('#questions-supplier');
    assert.equal(await page.$$eval('.partner-questions details:not([hidden])', rows=>rows.length),4);
    await page.click('#more-answers');
    await page.waitForFunction(()=>document.activeElement?.matches('#extra-answer summary'));
    assert.equal(await page.$$eval('.partner-questions details:not([hidden])', rows=>rows.length),13);
    // Chromium can lay out descendants of a closed details without painting them.
    assert.equal(await page.$eval('#comparison table', el=>el.checkVisibility()),false);
    await page.focus('.seller-compare > summary');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#comparison tbody tr:last-child')?.checkVisibility());
    await page.$eval('#catalog',el=>el.scrollIntoView());
    await page.waitForSelector('#catalog article');
    assert.equal(await page.$eval('#catalog .catalog-sample dl', el=>el.checkVisibility()),false);
    await page.click('#catalog .catalog-sample summary');
    await page.waitForFunction(()=>document.querySelector('#catalog .catalog-sample dl')?.checkVisibility());
    assert.match(await page.$eval('#catalog .catalog-sample dl',el=>el.textContent || ''),/۵۰٬۰۰۰/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }));

test('calculator, filtered catalogue and isolated storefront demo use a shared educational example', () =>
  visit('/join?launch=retry-products&utm_source=story',390,async page=>{
    await page.waitForSelector('#partner-base');
    await page.$eval('#profit',el=>el.scrollIntoView());
    const gross = () => page.$eval('#example-gross',el=>el.textContent);
    assert.match(await gross() || '',/۵۰٬۰۰۰/);
    await fillInput(page,'#partner-base','١٥٠٠٠٠٠');
    await page.focus('#partner-margin');
    await page.keyboard.press('End');
    assert.match(await gross() || '',/۵۲۵٬۰۰۰/);
    await page.$eval('#catalog',el=>el.scrollIntoView());
    await page.waitForSelector('#retry-products');
    await page.click('#retry-products');
    const audio = '#catalog button[data-niche="niche-audio"]';
    await page.waitForSelector(audio);
    assert.equal((await page.$$('#catalog .campaign-filter button')).length, 3);
    await page.click(audio);
    assert.equal(await page.$eval(audio, el => el.getAttribute('aria-pressed')), 'true');
    assert.equal((await page.$$('#catalog article')).length,1);
    assert.equal(await page.$eval('#catalog article a',el=>el.getAttribute('href')), '/become-seller?utm_source=story#start');
    await page.click('#catalog article button');
    await page.waitForSelector('#demo-shop');
    assert.match(await page.$eval('#demo-shop',el=>el.textContent || ''),/اسپیکر/);
    assert.match(await page.$eval('#demo-shop',el=>el.textContent || ''),/۲٬۰۲۵٬۰۰۰/);
    await page.focus('#demo-margin');
    await page.keyboard.press('Home');
    assert.match(await page.$eval('#demo-shop',el=>el.textContent || ''),/۱٬۵۷۵٬۰۰۰/);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('sellersho:campaign:choice')),null);
    await page.$eval('#catalog article a',a=>a.addEventListener('click',e=>e.preventDefault(),{once:true}));
    await page.click('#catalog article a');
    await page.waitForFunction(()=>sessionStorage.getItem('sellersho:campaign:choice')?.includes('drp32-speaker'));
  }));

test('the mobile calculator estimates quantity totals with Persian values and rejects invalid quantities', () =>
  visit('/become-seller',320,async page=>{
    const quantity = '#partner-quantity';
    await fillInput(page,'#partner-base','۲۰۰۰۰۰۰');
    assert.match(await page.$eval('#example-unit-price',el=>el.textContent || ''),/۲٬۱۰۰٬۰۰۰/);
    assert.match(await page.$eval('#example-gross',el=>el.textContent || ''),/۱۰۰٬۰۰۰/);
    for (const [button,retail,gross] of [['۵ فروش','۱۰٬۵۰۰٬۰۰۰','۵۰۰٬۰۰۰'],['۱۰ فروش','۲۱٬۰۰۰٬۰۰۰','۱٬۰۰۰٬۰۰۰'],['۳۰ فروش','۶۳٬۰۰۰٬۰۰۰','۳٬۰۰۰٬۰۰۰']]) {
      await page.click('.example-presets button::-p-text('+button+')');
      assert.ok((await page.$eval('#example-total-sales',el=>el.textContent || '')).includes(retail));
      assert.ok((await page.$eval('#example-total-gross',el=>el.textContent || '')).includes(gross));
    }
    for (const value of ['۰','۱۲٫۵','۹۹۹۹۹۹۹']) {
      await fillInput(page,quantity,value);
      await page.waitForSelector(quantity+'[aria-invalid=true]');
      assert.equal(await page.$eval('#example-total-sales',el=>el.textContent),'—');
    }
    await fillInput(page,quantity,'٥');
    assert.match(await page.$eval('#example-total-gross',el=>el.textContent || ''),/۵۰۰٬۰۰۰/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }));

for (const width of [390,768]) {
  test('loading a full first product page keeps the panel in place at '+width+'px', () =>
    visit('/join?launch=paged-products',width,async page=>{
      await page.waitForSelector('.partner-shelf[aria-busy="true"]');
      await page.evaluate(() => document.fonts.ready);
      const panelPosition = () => page.$eval('#dashboard',el => el.getBoundingClientRect().top + scrollY);
      const before = await panelPosition();
      await page.$eval('#catalog',el => el.scrollIntoView());
      await page.waitForSelector('.page-products');
      assert.equal((await page.$$('.partner-shelf article')).length,4);
      const shift = Math.abs(await panelPosition() - before);
      assert.ok(shift <= 2, 'The panel shifted by '+shift+'px');
    }));
}

test('a short product list does not move the panel button under a mobile visitor’s finger', () =>
  visit('/join',320,async page=>{
    const choice = '.tour-choices button:nth-child(4)';
    await page.waitForSelector('[data-mobile="true"] img');
    await page.evaluate(() => document.fonts.ready);
    const y = await page.$eval(choice, button=>{
      button.scrollIntoView({block:'center', behavior:'instant'});
      return button.getBoundingClientRect().top;
    });
    await page.waitForSelector('.partner-shelf[aria-busy="false"]');
    assert.equal((await page.$$('.partner-shelf article')).length,2);
    const shift = Math.abs(await page.$eval(choice, button=>button.getBoundingClientRect().top) - y);
    assert.ok(shift <= 2, 'The tour button moved by '+shift+'px');
  }));

test('visitors can inspect the result of a sale on either device without creating an order', () =>
  visit('/join',320,async page=>{
    await page.waitForSelector('[data-mobile="true"] img');
    const choice = '.tour-choices button:nth-child(4)';
    assert.equal(await page.$$eval('.tour-choices button',all=>all.length),4);
    await page.click(choice);
    const panel = '.tour-screen img';
    await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('.tour-screen img')?.complete);
    assert.match(await page.$eval(panel,img=>(img as HTMLImageElement).currentSrc),/panel-seller-orders-mobile\.webp/);
    assert.equal(await page.$eval(choice,b=>b.getAttribute('aria-pressed')),'true');
    await page.click('#panel-example .audience-tabs button:first-child');
    await page.waitForSelector('[data-mobile="false"] img');
    assert.match(await page.$eval(panel,img=>(img as HTMLImageElement).src),/panel-seller-orders\.webp/);
    const events = await page.evaluate(()=>(window as any).partnerTest.events);
    assert.deepEqual(events.filter((e:any)=>e.event==='dashboard_demo_opened').map((e:any)=>e.ctaLocation),['orders']);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  }));

test('panel tour follows device width until an explicit selection and supports keyboard zoom', () =>
  visit('/become-supplier?campaign-signup',390,async page=>{
    await page.waitForSelector('[data-mobile="true"] img');
    await page.click('.tour-choices button:nth-child(2)');
    const mobile = await page.$eval('.tour-screen img',img=>(img as HTMLImageElement).src);
    assert.match(mobile,/supplier-inventory-mobile\.webp/);
    const recorded = await page.evaluate(()=>(window as any).partnerTest.events.find((e:any)=>e.event==='dashboard_demo_opened'));
    assert.equal(recorded?.ctaLocation,'inventory');
    await page.click('#panel-example .audience-tabs button:first-child');
    await page.waitForSelector('[data-mobile="false"] img');
    await page.click('.tour-enlarge');
    await page.waitForSelector('#panel-enlarged[open]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#panel-enlarged:not([open])');
    assert.ok(await page.$eval('.tour-enlarge',button=>button===document.activeElement));
  }));

test('only published benefits appear without public weights, and a view requires an offer', () =>
  visit('/join?launch=seller-only',390,async page=>{
    await page.waitForSelector('.campaign-benefits');
    const labels = await page.$$eval('.campaign-benefits h3',els=>els.map(el=>el.textContent));
    assert.deepEqual(labels,['برای فروشنده‌ها']);
    assert.doesNotMatch(await page.$eval('.campaign-progress',el=>el.textContent||''),/سهمیه|۴۹٬۹۶۵|۹٬۸۶۵/);
    await page.$eval('.campaign-progress',el=>el.scrollIntoView({block:'center'}));
    await page.waitForFunction(()=>(window as any).partnerTest.events.some((event:any)=>event.event==='campaign_viewed'));
    const retry = await page.openFixture('/join?launch=retry',390);
    await retry.waitForSelector('.campaign-progress .campaign-message button');
    await retry.$eval('.campaign-progress',el=>el.scrollIntoView({block:'center'}));
    await retry.waitForFunction(()=>(window as any).partnerTest.events.length);
    assert.equal(await retry.evaluate(()=>(window as any).partnerTest.events.some((e:any)=>e.event==='campaign_viewed')),false);
    await retry.click('.campaign-progress .campaign-message button');
    await retry.waitForSelector('.campaign-benefits');
    await retry.$eval('.campaign-progress',el=>el.scrollIntoView({block:'center'}));
    await retry.waitForFunction(()=>(window as any).partnerTest.events.filter((e:any)=>e.event==='campaign_viewed').length===1);
    const expired = await page.openFixture('/join?launch=ended',390);
    await waitText(expired,'مهلت این دوره');
    assert.doesNotMatch(await expired.$eval('.campaign-progress',el=>el.textContent||''),/ثبت‌نام عادی|در دسترسه/);
  }));

test('the sticky signup action never covers the product actions on a small screen', () =>
  visit('/join',390,async page=>{
    await page.waitForSelector('#catalog');
    await page.$eval('#catalog',el=>el.scrollIntoView());
    await page.waitForSelector('.partner-shelf .partner-cta');
    await page.$eval('.partner-shelf .partner-cta',el=>{
      window.scrollBy(0,el.getBoundingClientRect().bottom-innerHeight+12);
    });
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await page.$eval('.partner-shelf .partner-cta',action=>{
      const rect = action.getBoundingClientRect();
      return rect.top>0 && rect.bottom<innerHeight && action.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    }));
  }));

test('the mobile signup bar yields to the visible steps action and its details link', () =>
  visit('/join?utm_source=steps',360,async page=>{
    await page.setViewport({width:360,height:740});
    const link = '#guide-seller .steps-end .partner-link';
    const signup = '#guide-seller .steps-end .partner-cta';
    await page.waitForSelector(link);
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.$eval(signup,el=>el.getAttribute('href')),'/become-seller?utm_source=steps#start');
    assert.equal(await page.$eval(link,el=>el.getAttribute('href')),'/become-seller?utm_source=steps');
    await page.$eval('.steps-end',el=>window.scrollBy(0,el.getBoundingClientRect().bottom-innerHeight+16));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    for (const action of [signup,link]) assert.ok(await page.$eval(action,el=>{
      const rect = el.getBoundingClientRect();
      return rect.top>0 && rect.bottom<innerHeight && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    }), 'both steps actions must receive taps');
    assert.equal(await page.$('.campaign-fixed'),null);
    await page.$eval(link,el=>el.addEventListener('click', event=>{
      event.preventDefault();
      el.setAttribute('data-tapped',(el as HTMLAnchorElement).pathname);
    },{once:true}));
    await page.tap(link);
    await page.waitForSelector(link+'[data-tapped="/become-seller"]');
  }));

test('a FAQ question near the viewport edge stays tappable above the mobile navigation bar', () =>
  visit('/join',320,async page=>{
    const question = '.partner-questions details:nth-of-type(3) summary';
    await page.setViewport({width:320,height:568});
    await page.waitForSelector(question);
    await page.click('.partner-questions summary');
    await page.waitForSelector('.partner-questions details[open] p',{visible:true});
    await page.$eval('#profit', el=>el.scrollIntoView());
    await page.waitForSelector('.campaign-fixed a',{visible:true});
    await page.$eval(question, async el=>{
      await document.fonts.ready;
      el.closest('.partner-questions')!.scrollIntoView({behavior:'instant',block:'start'});
      await new Promise<void>(resolve=>{
        const io = new IntersectionObserver(([entry])=>{
          if(entry.isIntersecting) {io.disconnect();resolve();}
        });
        io.observe(el);
      });
    });
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.waitForSelector('.campaign-fixed',{hidden:true,timeout:1500});
    assert.ok(await page.$eval(question,el=>{
      const box = el.getBoundingClientRect();
      return box.top>0 && box.bottom<innerHeight && el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    }));
    await page.tap(question);
    await page.waitForSelector('.partner-questions details:nth-of-type(3)[open] p',{visible:true});
  }));

test('menu, keyboard, mobile sticky CTA and FAQ support both audiences', () =>
  visit('/join?launch=no-offer',320,async page=>{
    const menu = 'button.campaign-menu-toggle';
    await page.waitForSelector(menu);
    const support = 'footer.partner-foot a[href="https://t.me/+989331796649"]';
    await page.waitForSelector(support, {visible:true});
    assert.ok(await page.$eval(support, el => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = el.getBoundingClientRect();
      return el.textContent?.includes('09331796649') && rect.left >= 0 && rect.right <= innerWidth &&
        rect.height >= 44 && el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + 22));
    }));
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.click(menu);
    await page.waitForSelector('#partner-nav a[href="#profit"]',{visible:true});
    await page.keyboard.press('Escape');
    assert.ok(await page.$eval(menu,el=>el===document.activeElement));
    assert.equal(await page.$('.campaign-fixed'),null);
    await page.evaluate(()=>document.fonts.ready);
    await page.$eval('#profit .example-result .partner-cta',el=>el.scrollIntoView({behavior:'instant',block:'center'}));
    await page.waitForSelector('.campaign-fixed',{hidden:true});
    await page.setViewport({width:320,height:568});
    await page.$eval('#profit',el=>el.scrollIntoView({behavior:'instant',block:'start'}));
    await page.waitForSelector('.campaign-fixed a',{visible:true});
    assert.ok(await page.$eval('#profit input[type=range]',el=>{
      const rect=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    }));
    await page.$eval('#guide-request',el=>el.scrollIntoView());
    await page.waitForSelector('.campaign-fixed',{hidden:true});
    assert.ok((await page.$$('.partner-questions details')).length >= 17);
    assert.ok(await page.$eval('.partner-questions details:nth-of-type(7)',item=>(item as HTMLElement).hidden));
    await page.click('#more-answers');
    await page.waitForSelector('.partner-questions details:nth-of-type(7)',{visible:true});
    await page.click('#questions-supplier');
    assert.ok((await page.$$('.partner-questions details')).length >= 13);
    await page.focus('.partner-questions summary');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.partner-questions details[open] p',{visible:true});
    assert.equal(await page.$('.campaign-progress [data-action="campaign"],.campaign-numbers'),null);
    await page.$eval('.campaign-closing',el=>el.scrollIntoView());
    await page.waitForSelector('.campaign-fixed',{hidden:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }));

test('seller steps open one tool at a time and the example returns focus to the chosen product', () =>
  visit('/become-seller?launch=paged-products',360,async page=>{
    await page.waitForSelector('#seller-route');
    assert.deepEqual(await page.$$eval('#seller-route a',links=>links.map(a=>a.getAttribute('href'))),
      ['#catalog','#profit','#dashboard']);
    await page.click('#seller-route a[href="#catalog"]');
    await page.waitForSelector('.product-actions button');
    assert.equal(await page.$eval('#shop-example',node=>node.hasAttribute('open')),false);
    const preview = '.partner-shelf article:nth-child(2) .product-actions button';
    await page.click(preview);
    await page.waitForSelector('#shop-example[open] #demo-margin',{visible:true});
    assert.equal(await page.$eval('#demo-shop h3',el=>el.textContent),
      await page.$eval('.partner-shelf article:nth-child(2) h3',el=>el.textContent));
    await page.focus('#demo-margin');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#shop-example:not([open])');
    assert.ok(await page.$eval(preview,el=>el===document.activeElement));
    await page.click('.partner-actions a[href="#profit"]');
    await page.waitForFunction(()=>location.hash==='#profit');
    const visibleRows=()=>page.$$eval('.example-result dl > div',rows=>rows.filter(row=>row.checkVisibility()).length);
    assert.equal(await visibleRows(),2);
    await page.click('.example-presets button');
    assert.equal(await visibleRows(),4);
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.leads.length),0);
  }));

test('a supplier can revisit the fee enquiry and keep a draft separate from registration', () =>
  visit('/become-supplier?campaign-signup&current-supplier-contract#guide-contact',390,async page=>{
    await page.waitForSelector('#guide-contact[open] fieldset:enabled #lead-business',{visible:true});
    await fillInput(page,'#lead-business','کارگاه نمونه');
    await page.click('#guide-contact summary');
    await page.waitForFunction(()=>location.hash==='');
    await page.click('#terms a[href="#guide-contact"]');
    await page.waitForSelector('#guide-contact[open] #lead-business',{visible:true});
    assert.equal(await page.$eval('#lead-business',el=>(el as HTMLInputElement).value),'کارگاه نمونه');
    assert.equal(await page.$eval('#supplier-form input[name=companyName]',el=>(el as HTMLInputElement).value),'');
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.leads.length),0);
  }));
