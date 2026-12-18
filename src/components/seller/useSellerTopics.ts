import { useEffect, useMemo, useState } from 'react';
import { buildSellerTopics } from '../../data/sellerTopics';
import { OFFICIAL_NICHES } from '../../data/niches';
import { catalogApi, type TopicCategory } from '../../services/catalogApi';
import { isMockMode } from '../../services/apiClient';
import type { Niche } from '../../types';

const empty: TopicCategory[] = [];

export function useSellerTopics(niches: Niche[], enabled: boolean) {
  const [categories, setCategories] = useState<TopicCategory[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const load = enabled && !isMockMode();
  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    setFailed(false);
    catalogApi.getTopicCategories().then(rows => {
      if (!cancelled) setCategories(rows);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [load, attempt]);

  const topics = useMemo(() => buildSellerTopics(isMockMode() ? OFFICIAL_NICHES : niches, categories ?? empty), [niches, categories]);
  return { topics, failed: load && failed, loading: load && !categories && !failed, retry: () => retry(value => value + 1) };
}
