import type { Category } from '../types';

export function catalogHierarchy(categories: Category[], slug: string) {
  const byId = new Map(categories.map(category => [category.id, category]));
  const byParent = new Map<string | null, Category[]>();
  for (const category of categories) {
    const parent = category.parentId && byId.has(category.parentId) ? category.parentId : null;
    const children = byParent.get(parent) ?? [];
    children.push(category);
    byParent.set(parent, children);
  }
  const selected = categories.find(category => category.slug === slug);
  const path: Category[] = [];
  const seen = new Set<string>();
  let current = selected;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  const descendants = new Set<string>();
  const walk = (category: Category) => {
    if (descendants.has(category.slug)) return;
    descendants.add(category.slug);
    byParent.get(category.id)?.forEach(walk);
  };
  if (selected) walk(selected);
  else descendants.add(slug);
  return { byParent, selected, path, descendants };
}
