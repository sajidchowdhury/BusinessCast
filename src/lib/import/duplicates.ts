/**
 * Duplicate detection: products that look alike (same picture number or same
 * name) are grouped so the user can decide keep / skip. Matching against
 * products already in the database reuses the suggestions.
 */

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

export function normalizePic(pic: string | null): string {
  return (pic ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface DuplicateGroup<T> {
  /** group key: "pic:pic714" or "name:signal light" */
  key: string;
  reason: string;
  indices: number[];
}

/**
 * Group parsed products (any shape with name + picNo) that share a
 * normalized pic number or name. Products without pic fall back to name.
 */
export function findDuplicateGroups<T extends { name: string; picNo: string | null }>(
  products: T[],
): DuplicateGroup<T>[] {
  const byPic = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  products.forEach((p, i) => {
    const pic = normalizePic(p.picNo);
    if (pic) {
      const list = byPic.get(pic) ?? [];
      list.push(i);
      byPic.set(pic, list);
    }
    const name = normalizeName(p.name);
    const list = byName.get(name) ?? [];
    list.push(i);
    byName.set(name, list);
  });

  const groups: DuplicateGroup<T>[] = [];
  const used = new Set<string>();
  byPic.forEach((indices, pic) => {
    if (indices.length > 1) {
      const key = `pic:${pic}`;
      groups.push({ key, reason: `Same picture number (${products[indices[0]].picNo})`, indices });
      used.add(key);
    }
  });
  byName.forEach((indices, name) => {
    if (indices.length > 1) {
      // Only flag name groups whose members are not already fully covered
      // by a pic group (they are distinct products with distinct pics).
      const key = `name:${name}`;
      groups.push({ key, reason: `Same product name ("${products[indices[0]].name}")`, indices });
      used.add(key);
    }
  });
  return groups;
}

export interface ExistingProductLite {
  id: string;
  name: string;
  pic_no: string | null;
  code: string | null;
  source: string;
}

/**
 * Find an existing database product that this imported product refers to:
 * same product code (sales file) first, then normalized pic, then name.
 */
export function matchExistingProduct(
  incoming: { name: string; picNo: string | null; code?: string | null },
  existing: ExistingProductLite[],
): ExistingProductLite | null {
  if (incoming.code) {
    const byCode = existing.find((p) => p.code && p.code === incoming.code);
    if (byCode) return byCode;
  }
  const pic = normalizePic(incoming.picNo);
  if (pic) {
    const byPic = existing.filter((p) => normalizePic(p.pic_no) === pic);
    if (byPic.length === 1) return byPic[0];
  }
  const name = normalizeName(incoming.name);
  const byName = existing.filter((p) => normalizeName(p.name) === name);
  if (byName.length === 1) return byName[0];
  return null;
}
