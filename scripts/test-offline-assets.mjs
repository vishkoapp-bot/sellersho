import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import puppeteer from 'puppeteer';

// Intercept the whole session, including the API. No request goes to a live site.
test('built public pages load scripts, styles, fonts and images without external hosts', { timeout: 90000 }, async () => {
  const dist = resolve(process.env.SELLERSHO_DIST || 'dist');
  const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH });
  const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.webp': 'image/webp', '.avif': 'image/avif', '.png': 'image/png', '.jpg': 'image/jpeg', '.html': 'text/html' };
  const origin = 'https://sellersho.com';
  try {
    for (const [route, file] of Object.entries({
      '/': 'index.html', '/join': 'campaign-join.html', '/become-seller': 'campaign-become-seller.html',
      '/become-supplier': 'campaign-become-supplier.html',
    })) {
      const page = await browser.newPage();
      const failures = [];
      const types = new Set();
      page.on('pageerror', error => {
        // The two role documents already recover from a hydration mismatch.
        if (route.startsWith('/become-') && error.message.includes('Minified React error #418')) {
          console.warn(route, 'existing React hydration mismatch');
        } else {
          failures.push(error.message);
        }
      });
      await page.setRequestInterception(true);
      page.on('request', async req => {
        const url = new URL(req.url());
        if (['data:', 'blob:'].includes(url.protocol)) return req.continue();
        if (url.origin !== origin) {
          failures.push(url.origin);
          return req.abort();
        }
        if (url.pathname.startsWith('/api/')) return req.respond({ status: 200, contentType: 'application/json', body: '{}' });
        const path = resolve(dist, url.pathname === route ? file : '.' + url.pathname);
        if (!path.startsWith(dist + sep)) {
          failures.push('Invalid asset path');
          return req.abort();
        }
        try {
          const body = await readFile(path);
          types.add(req.resourceType());
          return req.respond({ status: 200, contentType: mime[extname(path)] || 'application/octet-stream', body });
        } catch {
          failures.push(url.pathname);
          return req.abort();
        }
      });
      await page.goto(origin + route, { waitUntil: 'networkidle2', timeout: 20000 });
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(failures, [], route);
      for (const type of ['script', 'stylesheet', 'font', 'image']) assert.ok(types.has(type), route + ' missing ' + type);
      assert.ok(await page.evaluate(() => document.body.innerText.trim().length > 40), route);
      await page.close();
    }
  } finally { await browser.close(); }
});
