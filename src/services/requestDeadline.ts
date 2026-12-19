// Keep the deadline in force through body consumption. Some mobile WebViews
// support AbortController but have neither AbortSignal.timeout nor .any.
export async function withRequestDeadline<T>(
  timeout: number,
  caller: AbortSignal | null | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' &&
      (!caller || typeof AbortSignal.any === 'function')) {
    const deadline = AbortSignal.timeout(timeout);
    return run(caller ? AbortSignal.any([caller, deadline]) : deadline);
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (caller?.aborted) abort();
  else caller?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', abort);
  }
}
