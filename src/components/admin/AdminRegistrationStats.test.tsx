import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRegistrationStats, RegistrationStatsTable } from './AdminRegistrationStats';

it('registration stats table exposes total, today, and yesterday for all campaign entities', () => {
  const html = renderToStaticMarkup(<RegistrationStatsTable stats={normalizeRegistrationStats({
    users: { total: 120, today: 8, yesterday: 5 },
    stores: { total: 42, today: 3, yesterday: 2 },
    suppliers: { total: 17, today: 1, yesterday: 0 },
  })} />);

  assert.match(html, /نمای کلی ثبت‌نام کمپین/);
  assert.match(html, /حساب‌های ثبت‌شده/);
  assert.match(html, /ویترین‌های ثبت‌شده/);
  assert.match(html, /تأمین‌کنندگان ثبت‌شده/);
  assert.match(html, /جمع کل/);
  assert.match(html, /امروز/);
  assert.match(html, /دیروز/);
  assert.match(html, /ورودی امروز:[\s\S]*۱۲/);
  assert.match(html, /۱۲۰/);
  assert.match(html, /href="\/admin\?section=users"/);
  assert.match(html, /مشاهدهٔ کاربران/);
  assert.match(html, /href="\/admin\?section=stores"/);
  assert.match(html, /href="\/admin\?section=suppliers"/);
});

it('normalizes incomplete API payloads without fabricating non-zero counts', () => {
  const stats = normalizeRegistrationStats({ users: { total: 9, today: 2, yesterday: 1 } });
  assert.deepEqual(stats.users, { total: 9, today: 2, yesterday: 1 });
  assert.deepEqual(stats.stores, { total: 0, today: 0, yesterday: 0 });
  assert.deepEqual(stats.suppliers, { total: 0, today: 0, yesterday: 0 });
});

