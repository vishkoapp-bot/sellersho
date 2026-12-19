export type NotFoundHistoryContext = {
  historyLength: number;
  currentOrigin: string;
  referrer: string;
};

/**
 * Avoid sending a direct 404 visitor to an unrelated site via browser history.
 * History back is only safe when the previous document is on this origin.
 */
export function shouldGoBackInHistory({ historyLength, currentOrigin, referrer }: NotFoundHistoryContext): boolean {
  if (historyLength <= 1 || !currentOrigin || !/^https?:\/\//i.test(referrer)) return false;
  try {
    return new URL(referrer, currentOrigin).origin === currentOrigin;
  } catch {
    return false;
  }
}
