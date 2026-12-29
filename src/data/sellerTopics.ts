import type { Niche, Product } from '../types';
import type { TopicCategory } from '../services/catalogApi';
import { normalizePersianText } from '../utils/routing';
import { OFFICIAL_NICHES, getProductNicheIds } from './niches';

/**
 * The niche taxonomy belongs to the server.  Older storefronts can still
 * carry an ID that was renamed in that taxonomy (for example the historic
 * `niche-audio` alias).  Sending that old ID alongside a newly selected
 * live ID makes the API correctly reject the whole settings write.  Resolve
 * aliases by their stable editorial identity, then drop only IDs that no
 * longer exist at all.  This keeps a seller's valid selection intact while
 * preventing a stale saved value from blocking every future edit.
 */
export function normalizeSelectedNicheIds(selectedIds: string[], taxonomy: Niche[]): string[] {
  const byID = new Set(taxonomy.map((niche) => niche.id));
  const resolved: string[] = [];
  for (const selectedID of selectedIds) {
    let liveID = byID.has(selectedID) ? selectedID : undefined;
    if (!liveID) {
      const legacy = OFFICIAL_NICHES.find((niche) => niche.id === selectedID);
      // Titles are editorially curated and unique in the authoritative
      // taxonomy. Prefer that identity first: category and slug may have
      // changed too (the historic car niche is one such migration).  A
      // slug/category match is retained as a conservative fallback when a
      // title itself was edited.
      const titleMatches = legacy ? taxonomy.filter((niche) => niche.title === legacy.title) : [];
      const matches = titleMatches.length === 1
        ? titleMatches
        : legacy
          ? taxonomy.filter((niche) => niche.slug === legacy.slug && niche.categorySlug === legacy.categorySlug)
          : [];
      // A rename is safe to migrate only when the match is unambiguous.
      if (matches.length === 1) liveID = matches[0].id;
    }
    if (liveID && !resolved.includes(liveID)) resolved.push(liveID);
  }
  return resolved;
}

export function topicSelectionNeedsCategories(ids: string[] | undefined, niches: Niche[]) {
  if (!ids?.length) return false;
  if (ids.some(id => id.startsWith('category:'))) return true;
  const selected = new Set(normalizeSelectedNicheIds(ids, niches));
  return niches.some(niche => niche.topicRootCategoryIds?.length && selected.has(niche.id));
}

const clean = (text: string) => normalizePersianText(text).toLowerCase()
  .replace(/[\u0640\u064b-\u065f]/g, '').replace(/[\s\u200c\u200d_-]+/g, ' ').trim();

export type SellerTopic = {
  id: string;
  title: string;
  ancestors: string[];
  name: string;
  search: string;
};

function topic(id: string, title: string, ancestors: string[], labels: string[] = []): SellerTopic {
  const name = clean(title);
  return { id, title, ancestors, name, search: labels.length ? clean([...labels, title].join(' ')) : name };
}

// Resolve the tree once, independently of response order. Category IDs are
// stable for saving. Product DTOs refer to the current category by slug.
export function buildSellerTopics(niches: Niche[], categories: TopicCategory[]) {
  const curated = niches.map(n => topic(n.id, n.title, []));
  const byId = new Map(curated.map(n => [n.id, n]));
  const aliases = new Map<string, string>();
  for (const legacy of OFFICIAL_NICHES) {
    const [id] = normalizeSelectedNicheIds([legacy.id], niches);
    if (id) aliases.set(legacy.id, id);
  }
  const parents = new Map(categories.map(c => [c.id, c]));
  const bySlug = new Map<string, string[]>();
  const mappedNiches = new Set(niches.filter(n => n.topicRootCategoryIds?.length).map(n => n.id));
  const roots = new Map<string, string[]>();
  for (const niche of niches) {
    for (const id of niche.topicRootCategoryIds ?? []) {
      const covering = roots.get(id);
      if (covering) covering.push(niche.id);
      else roots.set(id, [niche.id]);
    }
  }
  const coverage = new Map<string, string[]>();
  const children = new Map<string, SellerTopic[]>();
  const branches: SellerTopic[] = [];
  for (const c of categories) {
    const path = [c];
    let parent = c.parentId;
    while (parent) {
      const row = parents.get(parent);
      if (!row || path.includes(row)) break;
      path.push(row);
      parent = row.parentId;
    }
    if (parent) continue;
    const ids = path.map(item => 'category:' + item.id);
    const coveringNiches = path.flatMap(item => roots.get(item.id) ?? []);
    coverage.set(ids[0], [...ids.slice(1), ...coveringNiches]);
    // Resolve breadcrumb text separately: identifiers never reach the UI.
    const labels = path.slice(1).reverse().map(item => item.title);
    const branch = topic(ids[0], c.title, ids.slice(1).reverse(), labels);
    byId.set(branch.id, branch);
    bySlug.set(c.slug, [...ids, ...coveringNiches]);
    branches.push(branch);
    const key = ids[1] ?? '';
    if (!children.has(key)) children.set(key, []);
    children.get(key)!.push(branch);
  }
  const collator = new Intl.Collator('fa', { numeric: true });
  for (const siblings of children.values()) siblings.sort((a, b) => collator.compare(a.title, b.title));
  const coveringTopic = (id: string, selected: ReadonlySet<string>) => coverage.get(id)?.find(ancestor => selected.has(ancestor));
  const resolve = (ids: string[]) => {
    const selected = new Set(ids.map(id => aliases.get(id) ?? id).filter(id => byId.has(id)));
    return [...selected].filter(id => !coveringTopic(id, selected));
  };
  return {
    all: [...curated, ...branches], curated, branches, byId, children, resolve, coveringTopic,
    productIds(product: Pick<Product, 'category' | 'nicheIds'>) {
      // Only presentation uses category ancestry. Never write these IDs
      // back to product_niches or use them as price / discount targets.
      const explicit = getProductNicheIds(product).map(id => aliases.get(id) ?? id);
      const branch = bySlug.get(product.category);
      return [...new Set(branch ? explicit.filter(id => !mappedNiches.has(id)).concat(branch) : explicit)];
    },
  };
}

export type SellerTopics = ReturnType<typeof buildSellerTopics>;

export function searchTopics(topics: SellerTopic[], query: string) {
  const phrase = clean(query);
  if (!phrase) return [];
  const words = phrase.split(' ');
  const direct: SellerTopic[] = [];
  const nested: SellerTopic[] = [];
  const exact: SellerTopic[] = [];
  for (const row of topics) {
    if (row.name === phrase) exact.push(row);
    else if (words.every(word => row.name.includes(word))) direct.push(row);
    else if (words.every(word => row.search.includes(word))) nested.push(row);
  }
  return [...exact, ...direct, ...nested];
}
