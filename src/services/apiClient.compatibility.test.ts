import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { ApiError, apiRequest } from './apiClient';
import { authApi } from './authApi';
import { resolveDomainStore } from './domainStoreApi';

// Older WebViews implement AbortController without the static signal helpers.
async function withoutStaticSignals(run: () => Promise<void>, names: ('timeout' | 'any')[] = ['timeout', 'any']) {
  const saved = names.map(name => Object.getOwnPropertyDescriptor(AbortSignal, name));
  try {
    for (const name of names) Object.defineProperty(AbortSignal, name, { value: undefined, configurable: true });
    await run();
  } finally {
    names.forEach((name, i) => {
      if (saved[i]) Object.defineProperty(AbortSignal, name, saved[i]!);
      else Reflect.deleteProperty(AbortSignal, name);
    });
    mock.restoreAll();
  }
}

test('older mobile browsers really dispatch one OTP request and can resolve a store before sign-in', () =>
  withoutStaticSignals(async () => {
    const sent: string[] = [];
    mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
      assert.ok(init?.signal && !init.signal.aborted);
      if (input.endsWith('/domain-store')) return Response.json({ slug: 'fixture' });
      assert.ok(input.endsWith('/auth/otp/send'));
      sent.push(JSON.parse(String(init.body)).mobile);
      return Response.json({ success: true, expiresIn: 120, delivery: 'sent' });
    });
    const result = await authApi.sendOTP('۰۹۱۲۰۰۰۰۰۰۰');
    assert.deepEqual(sent, ['09120000000']);
    assert.equal(result.delivery, 'sent');
    assert.deepEqual(await resolveDomainStore(), { slug: 'fixture' });
  }));

test('OTP retries a confirmed admission failure and keeps the original request', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: string, init?: RequestInit) => {
    requests.push(String(init?.body));
    if (requests.length < 3) {
      return Response.json({ code: 'otp_unavailable', retryAfterSeconds: 1 }, { status: 503 });
    }
    return Response.json({ success: true, expiresIn: 120, delivery: 'sent' });
  });
  assert.equal((await authApi.sendOTP('۰۹۱۲۰۰۰۰۰۰۰')).delivery, 'sent');
  assert.equal(requests.length, 3);
  assert.equal(new Set(requests).size, 1);
});

test('OTP stops after three attempts if admission stays unavailable', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ code: 'otp_unavailable', retryAfterSeconds: 1 }, { status: 503 });
  });
  await assert.rejects(authApi.sendOTP('۰۹۱۲۰۰۰۰۰۰۰'), error => error instanceof ApiError && error.status === 503);
  assert.equal(requests, 3);
});

test('OTP never replays an ambiguous send or a generic 503', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return requests === 1
      ? new Response(null, { status: 504 })
      : Response.json({ code: 'otp_unavailable' }, { status: 503 });
  });
  assert.equal((await authApi.sendOTP('۰۹۱۲۰۰۰۰۰۰۰')).delivery, 'pending');
  assert.equal(requests, 1);
  await assert.rejects(authApi.sendOTP('۰۹۱۲۰۰۰۰۰۰۰'), error => error instanceof ApiError && error.status === 503);
  assert.equal(requests, 2);
});

test('fallback aborts pending requests on caller cancellation, including an already cancelled caller', () =>
  withoutStaticSignals(async () => {
    const signals: AbortSignal[] = [];
    mock.method(globalThis, 'fetch', async (_input: string, init?: RequestInit) => {
      const signal = init!.signal!;
      signals.push(signal);
      if (signal.aborted) throw signal.reason;
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const caller = new AbortController();
    const pending = apiRequest('/slow', { signal: caller.signal, timeout: 500 });
    caller.abort();
    await assert.rejects(pending, ApiError);
    await assert.rejects(apiRequest('/cancelled', { signal: caller.signal, timeout: 500 }), ApiError);
    assert.deepEqual(signals.map(signal => signal.aborted), [true, true]);
  }, ['any']));

test('fallback deadline covers the response body and releases the caller after success', () =>
  withoutStaticSignals(async () => {
    const caller = new AbortController();
    const signals: AbortSignal[] = [];
    mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
      const signal = init!.signal!;
      signals.push(signal);
      if (input.endsWith('/ready')) return Response.json({ ok: true });
      return {
        ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
        json: () => new Promise<never>((_, reject) => {
          const cutoff = setTimeout(() => reject(new Error('deadline was lost after headers')), 500);
          signal.addEventListener('abort', () => { clearTimeout(cutoff); reject(signal.reason); }, { once: true });
        }),
      };
    });
    assert.deepEqual(await apiRequest('/ready', { signal: caller.signal, timeout: 10 }), { ok: true });
    caller.abort();
    await assert.rejects(apiRequest('/slow-body', { timeout: 30 }), (e: unknown) => e instanceof ApiError && e.status === 0);
    assert.deepEqual(signals.map(signal => signal.aborted), [false, true]);
  }));
