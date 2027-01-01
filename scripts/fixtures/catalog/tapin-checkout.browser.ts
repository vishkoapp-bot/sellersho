import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { batch8Browser, clickText, waitText } from './batch8-browser';

const visit = batch8Browser({inlineVazirmatn: true});
const origin = process.env.CHECKOUT_FIXTURE_ORIGIN!;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);

for (const manual of [false, true]) {
  test(manual ? 'repair an invalid saved destination using the city list' : 'checkout with a saved Persian city', () =>
    visit('/product/p-tapin?tapin-checkout&access-fixture-role=customer&access-fixture-caps=customer',manual?390:1280,async page=>{
      page.setDefaultTimeout(8000);
      let orders=0;
      let quoted=false;
      let submitted=false;
      const capture = async (name:string) => {
        if(process.env.TAPIN_TEST_EVIDENCE) await page.screenshot({path:join(process.env.TAPIN_TEST_EVIDENCE,name+'.png')});
      };
      await page.exposeFunction('checkoutTestRequest',async (path:string,method:string,body?:string)=>{
        assert.match(path,/^\/api\/v1\/(geo\/(provinces|cities)|customer\/addresses|shipping\/quote|orders)(\?|$)/);
        const response=await fetch(origin+path,{method,body,redirect:'error',headers:{
          'Content-Type':'application/json',Authorization:'Bearer '+process.env.CHECKOUT_FIXTURE_AUTH,
        }});
        const raw=await response.text();
        const data=JSON.parse(raw);
        console.log(path.split('?')[0],response.status,data.code ?? data.error ?? '');
        if (path.endsWith('/quote') && response.ok) {
          assert.equal(data.totalShipping,87063);
          assert.equal(data.legs[0].originId,'supplier-warehouse:swh-tapin');
          quoted=true;
        }
        if(path.endsWith('/orders')){
          orders++;
          assert.equal(Boolean(JSON.parse(body!).addressId),!manual);
          submitted=response.ok;
        }
        return {status:response.status,type:response.headers.get('content-type'),body:raw};
      });
      try{
        await waitText(page,'رژ لب جامد');
        await clickText(page,'افزودن به سبد');
        await clickText(page,'مشاهدهٔ سبد خرید');
        await clickText(page,'ادامه به نشانی و ارسال');
        await page.waitForSelector('[role=radio]');
        await page.evaluate(label=>[...document.querySelectorAll<HTMLElement>('[role=radio]')].find(x=>x.innerText.includes(label))?.click(),manual?'نشانی قدیمی':'نشانی معتبر');
        const button='button[form=checkout-details]';
        if(manual){
          await waitText(page,'اصلاح استان و شهر');
          assert.equal(await page.$eval(button,b=>(b as HTMLButtonElement).disabled),true);
          await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('اصلاح استان و شهر'))?.scrollIntoView({block:'center'}));
          await page.waitForFunction(()=>!document.body.innerText.includes('به سبد خرید افزوده شد'));
          await capture('tapin-error');
          await clickText(page,'اصلاح استان و شهر');
          assert.equal(await page.evaluate(()=>document.activeElement?.id),'cart-checkout-province');
          await clickText(page,'آدرس جدید (ورود دستی)');
          await page.select('#cart-checkout-province','1');
          await page.waitForSelector('#cart-checkout-city option[value="2"]');
          await page.select('#cart-checkout-city','2');
          assert.equal(await page.$eval('#cart-checkout-address',el=>(el as HTMLInputElement).value),'خیابان آزمایشی، پلاک ۲');
        }
        await page.waitForSelector(button+':enabled');
        assert.ok(quoted);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await waitText(page,'۸۳۹٬۴۶۳');
        await page.waitForFunction(()=>!document.body.innerText.includes('به سبد خرید افزوده شد'));
        const description = await page.$eval('[data-checkout-scope=central] [aria-live="polite"]',el=>{
          el.scrollIntoView({block:'center'});
          return el.textContent;
        });
        assert.match(description ?? '',/رژ لب جامد/);
        await capture(manual?'tapin-manual':'tapin-saved');
        await page.click(button);
        await page.waitForFunction(()=>document.querySelector('[aria-current=step]')?.textContent?.includes('رسید') || !!document.querySelector('[data-checkout-scope=central]') && !document.querySelector('#cart-checkout-address'));
        assert.equal(orders,1);
        assert.ok(submitted);
        await waitText(page,'۸۳۹٬۴۶۳');
        await page.waitForFunction(()=>!document.body.innerText.includes('پرداخت در سفارش‌های من') && !document.body.innerText.includes('به سبد خرید افزوده شد'));
        await capture(manual?'tapin-receipt-manual':'tapin-receipt-saved');
      }catch(err){
        await capture('fail-'+manual);
        console.log(await page.evaluate(()=>document.body.innerText.slice(-530)));
        throw err;
      }
    }));
}
