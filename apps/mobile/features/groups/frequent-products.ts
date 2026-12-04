export interface FrequentProduct {
  normalizedName: string;
  variant: string | null;
  brandPreference: string | null;
}

export interface ProductAddition extends FrequentProduct {
  addedAt: string;
}

export const FREQUENT_PRODUCT_WINDOW_DAYS = 90;

function normalized(value: string | null): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function frequentProductKey(product: FrequentProduct): string {
  return JSON.stringify([
    normalized(product.normalizedName),
    normalized(product.variant),
    normalized(product.brandPreference),
  ]);
}

export function frequentProductName(product: FrequentProduct): string {
  let name = product.normalizedName.trim();
  for (const extra of [product.variant, product.brandPreference]) {
    if (extra?.trim() && !normalized(name).includes(normalized(extra))) {
      name += ` ${extra.trim()}`;
    }
  }
  return name.length === 0 ? name : name[0]!.toUpperCase() + name.slice(1);
}

/** Count distinct additions, never quantities, edits or synchronization reads. */
export function rankFrequentProducts(
  additions: readonly ProductAddition[],
  now = new Date(),
): FrequentProduct[] {
  const cutoff = now.getTime() - FREQUENT_PRODUCT_WINDOW_DAYS * 86_400_000;
  const products = new Map<
    string,
    {
      product: FrequentProduct;
      count: number;
      latest: number;
    }
  >();
  for (const addition of additions) {
    const time = Date.parse(addition.addedAt);
    if (
      !addition.normalizedName.trim() ||
      !Number.isFinite(time) ||
      time < cutoff
    )
      continue;
    const key = frequentProductKey(addition);
    const existing = products.get(key);
    const product: FrequentProduct = {
      normalizedName: addition.normalizedName,
      variant: addition.variant,
      brandPreference: addition.brandPreference,
    };
    products.set(key, {
      product:
        !existing || time >= existing.latest ? product : existing.product,
      count: (existing?.count ?? 0) + 1,
      latest: Math.max(existing?.latest ?? time, time),
    });
  }
  return [...products.entries()]
    .filter(([, entry]) => entry.count >= 2)
    .sort(
      ([keyA, a], [keyB, b]) =>
        b.count - a.count || b.latest - a.latest || keyA.localeCompare(keyB),
    )
    .slice(0, 12)
    .map(([, { product }]) => product);
}
