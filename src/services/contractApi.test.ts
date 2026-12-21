import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractApi } from './contractApi';
import { storeApi } from './storeApi';

const body = 'روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.';

for (const party of ['seller', 'supplier'] as const) {
  const read = () => party === 'seller' ? storeApi.getSellerContract() : contractApi.supplierContract();
  test(party + ' consent rejects placeholders, missing review and invalid versions even on a successful GET', async t => {
    const revision = {
      [party + 'ContractText']: body, [party + 'ContractVersion']: 3, [party + 'ContractAvailable']: true as boolean | undefined,
    };
    t.mock.method(globalThis, 'fetch', async () => Response.json(revision));
    assert.deepEqual(await read(), { [party + 'ContractText']: body, [party + 'ContractVersion']: 3 });
    for (const text of ['test', '\u200bTe\u200cSt!!!', 'تست', 'متن آزمایشی', 'Lorem ipsum ' + body,
      'PLACEHOLDER ' + body, 'پیش‌نویس قرارداد ' + body, body + ' {{نام برند}}', 'متن قرارداد', 'تست '.repeat(50),
      'قرارداد رسمی تأمین و توزیع کالای دروپ (سند شماره ۵۰۵)', '  ', '', 'ت'.repeat(200)]) {
      revision[party + 'ContractText'] = text;
      await assert.rejects(read, Error, 'accepted placeholder ' + text);
    }
    revision[party + 'ContractText'] = body;
    for (const available of [false, undefined]) {
      revision[party + 'ContractAvailable'] = available;
      await assert.rejects(read);
    }
    revision[party + 'ContractAvailable'] = true;
    for (const version of [0, -1, 2.5, '3']) {
      revision[party + 'ContractVersion'] = version;
      await assert.rejects(read);
    }
  });
}
