export function sharedPublicRead<T>(load: () => Promise<T>, maxAgeMs = 30_000): () => Promise<T> {
  let cached: { value: T; expiresAt: number } | undefined;
  let pending: Promise<T> | undefined;

  return () => {
    if (cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.value);
    pending ??= load()
      .then(value => {
        cached = { value, expiresAt: Date.now() + maxAgeMs };
        return value;
      })
      .finally(() => { pending = undefined; });
    return pending;
  };
}
