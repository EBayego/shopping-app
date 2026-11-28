import { PRODUCT_CONCEPT_VOCABULARY } from "./product-vocabulary.generated.ts";
import { normalize } from "./text.ts";
import type { ShoppingIntentUnit, ShoppingPackageType } from "./types.ts";

export const UNIT_ALIASES: Readonly<Record<string, ShoppingIntentUnit>> = {
  g: "g",
  gr: "g",
  gramo: "g",
  gramos: "g",
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogramo: "kg",
  kilogramos: "kg",
  ml: "ml",
  mililitro: "ml",
  mililitros: "ml",
  cl: "cl",
  centilitro: "cl",
  centilitros: "cl",
  l: "l",
  litro: "l",
  litros: "l",
  unidad: "unit",
  unidades: "unit",
};

export const CONTAINER_ALIASES: Readonly<Record<string, ShoppingIntentUnit>> = {
  bandeja: "pack",
  bandejas: "pack",
  bolsa: "pack",
  bolsas: "pack",
  bote: "pack",
  botes: "pack",
  botella: "bottle",
  botellas: "bottle",
  brik: "pack",
  briks: "pack",
  caja: "pack",
  cajas: "pack",
  carton: "pack",
  cartones: "pack",
  garrafa: "bottle",
  garrafas: "bottle",
  lata: "can",
  latas: "can",
  malla: "pack",
  mallas: "pack",
  pack: "pack",
  packs: "pack",
  paquete: "pack",
  paquetes: "pack",
  saco: "pack",
  sacos: "pack",
  tarro: "pack",
  tarros: "pack",
  tubo: "pack",
  tubos: "pack",
  brick: "pack",
  bricks: "pack",
  tarrina: "pack",
  tarrinas: "pack",
};

export const CONTAINER_TYPES: Readonly<Record<string, ShoppingPackageType>> = {
  bandeja: "tray",
  bandejas: "tray",
  bolsa: "bag",
  bolsas: "bag",
  bote: "jar",
  botes: "jar",
  botella: "bottle",
  botellas: "bottle",
  brik: "carton",
  briks: "carton",
  brick: "carton",
  bricks: "carton",
  carton: "carton",
  cartones: "carton",
  caja: "box",
  cajas: "box",
  garrafa: "jug",
  garrafas: "jug",
  lata: "can",
  latas: "can",
  malla: "bag",
  mallas: "bag",
  pack: "pack",
  packs: "pack",
  paquete: "pack",
  paquetes: "pack",
  saco: "bag",
  sacos: "bag",
  tarro: "jar",
  tarros: "jar",
  tubo: "tube",
  tubos: "tube",
  tarrina: "tub",
  tarrinas: "tub",
};

export const COLLECTIVE_QUANTITIES: Readonly<Record<string, number>> = {
  docena: 12,
  docenas: 12,
  par: 2,
  pares: 2,
};

export interface LexiconMatch {
  value: string;
  length: number;
}

const BRANDS: readonly (readonly [readonly string[], string])[] = [
  [["coca", "cola"], "Coca-Cola"],
  [["central", "lechera", "asturiana"], "Central Lechera Asturiana"],
  [["leche", "pascual"], "Pascual"],
  [["pascual"], "Pascual"],
  [["danone"], "Danone"],
  [["nestle"], "Nestlé"],
  [["hacendado"], "Hacendado"],
  [["campofrio"], "Campofrío"],
  [["kaiku"], "Kaiku"],
];

const VARIANTS: readonly (readonly [readonly string[], string])[] = [
  [["en", "aceite", "de", "oliva"], "en aceite de oliva"],
  [["al", "natural"], "al natural"],
  [["con", "azucar"], "con azúcar"],
  [["sin", "gluten"], "sin gluten"],
  [["sin", "lactosa"], "sin lactosa"],
  [["sin", "azucar"], "sin azúcar"],
  [["semidesnatado"], "semidesnatado"],
  [["semidesnatada"], "semidesnatada"],
  [["desnatado"], "desnatado"],
  [["desnatada"], "desnatada"],
  [["entero"], "entero"],
  [["entera"], "entera"],
  [["griegos"], "griego"],
  [["griego"], "griego"],
  [["griega"], "griego"],
  [["zero"], "zero"],
  [["light"], "light"],
  [["integral"], "integral"],
  [["ecologico"], "ecológico"],
  [["ecologica"], "ecológico"],
];

const CONTEXTUAL_VARIANTS = [
  { heads: ["arroz"], phrase: ["basmati"], value: "basmati" },
  { heads: ["arroz"], phrase: ["bomba"], value: "bomba" },
  { heads: ["arroz"], phrase: ["vaporizado"], value: "vaporizado" },
  { heads: ["aceite"], phrase: ["virgen", "extra"], value: "virgen extra" },
  { heads: ["aceite"], phrase: ["virgen"], value: "virgen" },
] as const;

interface VariantEntry {
  phrase: readonly string[];
  value: string;
  heads?: readonly string[];
}
const variantIndex = new Map<string, VariantEntry[]>();
for (const entry of [
  ...VARIANTS.map(([phrase, value]): VariantEntry => ({ phrase, value })),
  ...CONTEXTUAL_VARIANTS,
].sort((a, b) => b.phrase.length - a.phrase.length)) {
  const head = entry.phrase[0];
  const entries = variantIndex.get(head) ?? [];
  entries.push(entry);
  variantIndex.set(head, entries);
}

export const KNOWN_BARE_PRODUCTS = new Set([
  "aceituna",
  "aceitunas",
  "ajo",
  "agua",
  "arroz",
  "atun",
  "azucar",
  "carne",
  "cebolla",
  "cafe",
  "cereales",
  "cerveza",
  "chocolate",
  "detergente",
  "galleta",
  "galletas",
  "harina",
  "jamon",
  "lechuga",
  "mantequilla",
  "manzana",
  "manzanas",
  "naranja",
  "naranjas",
  "nata",
  "patata",
  "patatas",
  "pera",
  "peras",
  "pescado",
  "pimienta",
  "platano",
  "platanos",
  "refresco",
  "salmon",
  "huevo",
  "huevos",
  "leche",
  "pan",
  "pasta",
  "pollo",
  "queso",
  "sal",
  "tomate",
  "tomates",
  "yogur",
  "yogures",
]);

export const PRODUCT_ALIASES = new Set<string>([
  ...KNOWN_BARE_PRODUCTS,
  ...PRODUCT_CONCEPT_VOCABULARY.flatMap((concept) => [...concept.aliases]),
  "coca cola",
  "aceite de oliva",
  "judias verdes",
  "judia verde",
]);
export const PRODUCT_START_WORDS = new Set(
  [...PRODUCT_ALIASES].map((alias) => alias.split(" ")[0] ?? ""),
);

export function isKnownProduct(product: string): boolean {
  return PRODUCT_ALIASES.has(normalize(product));
}

export interface VariantMatch extends LexiconMatch {
  start: number;
}

// Longest phrases first, then consume non-overlapping spans in spoken order.
export function findVariants(
  tokens: readonly string[],
  productHead = tokens[0],
): VariantMatch[] {
  const matches: VariantMatch[] = [];
  for (let start = 0; start < tokens.length; start += 1) {
    const entry = variantIndex
      .get(tokens[start] ?? "")
      ?.find(
        (entry) =>
          (!entry.heads || entry.heads.some((head) => head === productHead)) &&
          entry.phrase.every(
            (token, offset) => tokens[start + offset] === token,
          ),
      );
    if (!entry) continue;
    matches.push({ start, length: entry.phrase.length, value: entry.value });
    start += entry.phrase.length - 1;
  }
  return matches;
}

export function isAttributeContinuation(
  product: string,
  next: readonly string[],
): boolean {
  const matches = findVariants(next, product.split(" ")[0]);
  return (
    matches.length > 0 &&
    matches.reduce((sum, match) => sum + match.length, 0) === next.length
  );
}

export const SHOPPING_SPEECH_CONTEXT: readonly string[] = [
  ...new Set([
    ...PRODUCT_ALIASES,
    ...Object.keys(UNIT_ALIASES),
    ...Object.keys(CONTAINER_TYPES),
    ...Object.keys(COLLECTIVE_QUANTITIES),
    ...BRANDS.map(([, brand]) => brand),
    ...VARIANTS.map(([, variant]) => variant),
  ]),
];

export function findBrand(tokens: readonly string[]): LexiconMatch | undefined {
  return findLexiconMatch(tokens, BRANDS);
}

export function findVariant(
  tokens: readonly string[],
): LexiconMatch | undefined {
  return findLexiconMatch(tokens, VARIANTS);
}

function findLexiconMatch(
  tokens: readonly string[],
  entries: readonly (readonly [readonly string[], string])[],
): LexiconMatch | undefined {
  for (const [phrase, value] of entries) {
    if (containsSequence(tokens, phrase))
      return { value, length: phrase.length };
  }
  return undefined;
}

export function removeSequence(
  tokens: readonly string[],
  value: string,
): string[] {
  const phrase = value.split(" ");
  const index = sequenceIndex(tokens, phrase);
  return index < 0
    ? [...tokens]
    : [...tokens.slice(0, index), ...tokens.slice(index + phrase.length)];
}

function containsSequence(
  tokens: readonly string[],
  phrase: readonly string[],
): boolean {
  return sequenceIndex(tokens, phrase) >= 0;
}

function sequenceIndex(
  tokens: readonly string[],
  phrase: readonly string[],
): number {
  return tokens.findIndex((_, index) =>
    phrase.every((token, offset) => tokens[index + offset] === token),
  );
}
