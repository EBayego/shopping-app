import type { ShoppingIntentDraft } from "../types.ts";

export interface LocalParserCase {
  text: string;
  segments?: readonly string[];
  expected: readonly Partial<ShoppingIntentDraft>[];
}

// Manually labelled regression examples, not an estimate of real-device accuracy.
export const LOCAL_PARSER_CORPUS: readonly LocalParserCase[] = [
  {
    text: "dos packs de seis yogures de 125 gramos",
    expected: [
      {
        product: "yogur",
        packageCount: 12,
        packageSize: 125,
        packageUnit: "g",
        totalAmount: 1500,
      },
    ],
  },
  {
    text: "un litro y medio de leche de medio litro",
    expected: [
      {
        product: "leche",
        requestedQuantity: 1.5,
        requestedUnit: "l",
        packageSize: 0.5,
        packageUnit: "l",
        totalAmount: 1.5,
      },
    ],
  },
  {
    text: "dos litros de leche de 500 ml",
    expected: [
      {
        product: "leche",
        requestedQuantity: 2,
        requestedUnit: "l",
        packageSize: 500,
        packageUnit: "ml",
        totalAmount: 2000,
      },
    ],
  },
  {
    text: "dos botellas de un litro de agua de dos litros",
    expected: [{ confidence: "LOW", needsReview: true }],
  },
  {
    text: "leche y semidesnatada",
    segments: ["leche", "y semidesnatada"],
    expected: [{ product: "leche", variant: "semidesnatada" }],
  },
  {
    text: "leche Pascual",
    segments: ["leche", "Pascual"],
    expected: [{ product: "leche", brandPreference: "Pascual" }],
  },
  {
    text: "dos litros de leche marca Puleva",
    segments: ["dos litros de leche", "marca Puleva"],
    expected: [
      {
        product: "leche",
        brandPreference: "puleva",
        requestedQuantity: 2,
        confidence: "LOW",
      },
    ],
  },
  {
    text: "aguacates",
    expected: [{ product: "aguacates", confidence: "LOW" }],
  },
  {
    text: "papel higiénico",
    expected: [{ product: "papel higienico", confidence: "LOW" }],
  },
  {
    text: "aguacates, papel higiénico",
    expected: [{ product: "aguacates" }, { product: "papel higienico" }],
  },
  {
    text: "pan y papel higiénico",
    expected: [{ product: "pan" }, { product: "papel higienico" }],
  },
  {
    text: "champú y gel",
    expected: [{ product: "champu" }, { product: "gel" }],
  },
  {
    text: "arroz y quinoa",
    expected: [{ product: "arroz" }, { product: "quinoa" }],
  },
  {
    text: "arroz basmati",
    segments: ["arroz", "basmati"],
    expected: [{ product: "arroz", variant: "basmati" }],
  },
  {
    text: "aceite de oliva virgen extra",
    segments: ["aceite de oliva", "virgen extra"],
    expected: [{ product: "aceite de oliva", variant: "virgen extra" }],
  },
  {
    text: "leche semidesnatada",
    segments: ["leche", "semidesnatada"],
    expected: [{ product: "leche", variant: "semidesnatada" }],
  },
  {
    text: "pan gracias",
    segments: ["pan", "gracias"],
    expected: [{ product: "pan" }],
  },
  {
    text: "un kilo de patatas",
    segments: ["un kilo", "de patatas"],
    expected: [
      { product: "patatas", requestedQuantity: 1, requestedUnit: "kg" },
    ],
  },
  {
    text: "dos litros de ruido inventado",
    expected: [
      { product: "ruido inventado", requestedQuantity: 2, confidence: "LOW" },
    ],
  },
  {
    text: "dos cajas de marca inventada",
    expected: [{ product: "marca inventada", confidence: "LOW" }],
  },
  {
    text: "una botella de agua",
    expected: [{ product: "agua", packageCount: 1, packageType: "bottle" }],
  },
  {
    text: "una lata de cerveza",
    expected: [{ product: "cerveza", packageCount: 1, packageType: "can" }],
  },
  {
    text: "una caja de leche",
    expected: [{ product: "leche", packageCount: 1, packageType: "box" }],
  },
  {
    text: "dos garrafas de agua de cinco litros",
    expected: [
      {
        product: "agua",
        packageCount: 2,
        packageType: "jug",
        packageSize: 5,
        packageUnit: "l",
        totalAmount: 10,
      },
    ],
  },
  {
    text: "dos botellas de agua de un litro y medio",
    expected: [
      {
        product: "agua",
        packageCount: 2,
        packageType: "bottle",
        packageSize: 1.5,
        packageUnit: "l",
        totalAmount: 3,
      },
    ],
  },
  {
    text: "dos botellas de un litro y medio de agua",
    expected: [
      {
        product: "agua",
        packageCount: 2,
        packageSize: 1.5,
        packageUnit: "l",
        totalAmount: 3,
      },
    ],
  },
  {
    text: "un litro y medio de agua",
    expected: [{ product: "agua", requestedQuantity: 1.5, requestedUnit: "l" }],
  },
  {
    text: "dos cajas de seis botellas de un litro de agua",
    expected: [
      {
        product: "agua",
        packageCount: 12,
        packageType: "bottle",
        packageSize: 1,
        packageUnit: "l",
        totalAmount: 12,
      },
    ],
  },
  {
    text: "dos packs de seis latas de cerveza de 33 cl",
    expected: [
      {
        product: "cerveza",
        packageCount: 12,
        packageType: "can",
        packageSize: 33,
        packageUnit: "cl",
        totalAmount: 396,
      },
    ],
  },
  {
    text: "dos litros de leche sin lactosa semidesnatada",
    expected: [
      {
        product: "leche",
        variant: "sin lactosa semidesnatada",
        confidence: "HIGH",
      },
    ],
  },
  {
    text: "dos paquetes de pan integral sin gluten",
    expected: [
      { product: "pan", variant: "integral sin gluten", packageType: "pack" },
    ],
  },
  {
    text: "dos litros de leche sin azúcar y sin lactosa",
    expected: [{ product: "leche", variant: "sin azúcar sin lactosa" }],
  },
  {
    text: "dos litros de leche entera desnatada",
    expected: [
      {
        product: "leche",
        variant: "entera desnatada",
        confidence: "LOW",
        needsReview: true,
      },
    ],
  },
  {
    text: "leche semidesnatada y sin lactosa",
    expected: [{ product: "leche", variant: "semidesnatada sin lactosa" }],
  },
  {
    text: "pan sin gluten y ecológico",
    expected: [{ product: "pan", variant: "sin gluten ecológico" }],
  },
  {
    text: "cuatro yogures sabor fresa sin lactosa",
    expected: [{ product: "yogur", variant: "fresa sin lactosa" }],
  },
  {
    text: "dos litros de leche no mejor tres",
    expected: [
      {
        product: "leche",
        requestedQuantity: 3,
        requestedUnit: "l",
        confidence: "MEDIUM",
        needsReview: true,
      },
    ],
  },
  {
    text: "dos litros de leche, no, tres",
    expected: [
      {
        product: "leche",
        requestedQuantity: 3,
        requestedUnit: "l",
        needsReview: true,
      },
    ],
  },
  {
    text: "dos litros de leche no tres no cuatro",
    expected: [
      {
        product: "leche",
        requestedQuantity: 4,
        requestedUnit: "l",
        needsReview: true,
      },
    ],
  },
  {
    text: "dos botellas de agua no tres",
    expected: [
      {
        product: "agua",
        packageCount: 3,
        packageType: "bottle",
        needsReview: true,
      },
    ],
  },
  {
    text: "dos litros de leche, mejor tres litros de agua",
    expected: [
      {
        product: "agua",
        requestedQuantity: 3,
        requestedUnit: "l",
        needsReview: true,
      },
    ],
  },
  {
    text: "dos botellas de agua de un litro no tres",
    expected: [{ confidence: "LOW", needsReview: true }],
  },
  {
    text: "dos litros de leche de marca Puleva",
    expected: [
      { product: "leche", brandPreference: "puleva", confidence: "LOW" },
    ],
  },
  {
    text: "dos litros de leche Pascual semidesnatada sin lactosa",
    expected: [
      {
        product: "leche",
        brandPreference: "Pascual",
        variant: "semidesnatada sin lactosa",
      },
    ],
  },
  { text: "patatas", expected: [{ product: "patatas", confidence: "MEDIUM" }] },
  { text: "papas", expected: [{ product: "papas", confidence: "MEDIUM" }] },
  {
    text: "aceite de oliva virgen extra",
    expected: [{ product: "aceite de oliva", variant: "virgen extra" }],
  },
  { text: "lechee", expected: [{ product: "lechee", confidence: "LOW" }] },
  { text: "hola gracias", expected: [] },
  { text: "llama a mamá", expected: [] },
  { text: "por favor", expected: [] },
  { text: "café con leche", expected: [{ product: "cafe con leche" }] },
  { text: "pan de leche", expected: [{ product: "pan de leche" }] },
];
