import { describe, expect, it } from "vitest";

import type {
  BasketIntent,
  BasketOfferCandidate,
} from "./basket-comparison.ts";
import { compareBaskets } from "./basket-comparison.ts";

const freshOffer = (
  intentId: string,
  overrides: Partial<BasketOfferCandidate> = {},
): BasketOfferCandidate => ({
  intentId,
  retailer: "DIA",
  productId: `${intentId}-dia`,
  productName: `Producto ${intentId}`,
  classificationConfidence: "HIGH",
  classificationAccepted: true,
  standard: true,
  packageSize: 1,
  packageUnit: "unit",
  variableWeight: false,
  normalPrice: 2,
  requiresMembership: false,
  available: true,
  freshness: "FRESH",
  ...overrides,
});

const intent = (
  id: string,
  overrides: Partial<BasketIntent> = {},
): BasketIntent => ({
  id,
  name: `Pedido ${id}`,
  requestedQuantity: 1,
  requestedUnit: "unit",
  ...overrides,
});

describe("compareBaskets", () => {
  it("keeps offers isolated by retailer and article without changing the inputs", () => {
    const intents = Object.freeze([intent("milk"), intent("bread")]);
    const candidates = Object.freeze([
      Object.freeze(freshOffer("milk", { retailer: "DIA", normalPrice: 2 })),
      Object.freeze(freshOffer("bread", { retailer: "DIA", normalPrice: 3 })),
      Object.freeze(
        freshOffer("milk", { retailer: "MERCADONA", normalPrice: 1 }),
      ),
      Object.freeze(
        freshOffer("unrequested", { retailer: "MERCADONA", normalPrice: 0.01 }),
      ),
    ]);
    const result = compareBaskets(intents, candidates, [
      "DIA",
      "MERCADONA",
      "DIA",
      "EROSKI",
    ]);
    expect(result).toHaveLength(3);
    expect(result.find((basket) => basket.retailer === "DIA")).toMatchObject({
      estimatedTotal: 5,
      matchedItems: 2,
    });
    expect(
      result.find((basket) => basket.retailer === "MERCADONA"),
    ).toMatchObject({ estimatedTotal: 1, matchedItems: 1 });
    expect(result.find((basket) => basket.retailer === "EROSKI")).toMatchObject(
      { estimatedTotal: 0, matchedItems: 0 },
    );
    expect(candidates.map((candidate) => candidate.intentId)).toEqual([
      "milk",
      "bread",
      "milk",
      "unrequested",
    ]);
  });
  it("respeta todos los atributos de voz aunque el catálogo los ordene de otra forma", () => {
    const result = compareBaskets(
      [intent("leche", { variant: "sin lactosa semidesnatada" })],
      [freshOffer("leche", { productName: "Leche semidesnatada sin lactosa" })],
      ["DIA"],
    )[0];
    expect(result?.matchedItems).toBe(1);
  });

  it.each([
    "Leche semidesnatada con lactosa",
    "Leche sin azúcar con lactosa semidesnatada",
    "Leche sin lactosa entera",
  ])("no asigna %s si falta un atributo solicitado", (productName) => {
    expect(
      compareBaskets(
        [intent("leche", { variant: "sin lactosa semidesnatada" })],
        [freshOffer("leche", { productName })],
        ["DIA"],
      )[0]?.matchedItems,
    ).toBe(0);
  });
  it("calcula una cesta con cobertura completa", () => {
    const result = compareBaskets(
      [intent("leche"), intent("pan")],
      [freshOffer("leche"), freshOffer("pan", { normalPrice: 1.5 })],
      ["DIA"],
    )[0];
    expect(result).toMatchObject({
      estimatedTotal: 3.5,
      matchedItems: 2,
      totalItems: 2,
      coveragePercentage: 100,
      unavailableItems: [],
    });
  });

  it("ordena 10/10 por delante de 8/10 aunque su total sea mayor", () => {
    const intents = Array.from({ length: 10 }, (_, index) =>
      intent(String(index)),
    );
    const offers = intents.flatMap((item, index) => [
      freshOffer(item.id, { retailer: "DIA", normalPrice: 1.802 }),
      ...(index < 8
        ? [freshOffer(item.id, { retailer: "MERCADONA", normalPrice: 1.776 })]
        : []),
    ]);
    const result = compareBaskets(intents, offers, ["MERCADONA", "DIA"]);
    expect(result.map((basket) => basket.retailer)).toEqual([
      "DIA",
      "MERCADONA",
    ]);
    expect(result[1]).toMatchObject({
      matchedItems: 8,
      totalItems: 10,
      coveragePercentage: 80,
    });
  });

  it("no suma unavailable como cero y lo declara como falta", () => {
    const result = compareBaskets(
      [intent("pan")],
      [freshOffer("pan", { available: false })],
      ["DIA"],
    )[0];
    expect(result).toMatchObject({
      estimatedTotal: 0,
      matchedItems: 0,
      coveragePercentage: 0,
    });
    expect(result?.unavailableItems[0]?.reason).toBe("UNAVAILABLE");
  });

  it("cuenta STALE y penaliza VERY_STALE antes del precio", () => {
    const result = compareBaskets(
      [intent("pan")],
      [
        freshOffer("pan", {
          retailer: "DIA",
          freshness: "VERY_STALE",
          normalPrice: 1,
        }),
        freshOffer("pan", {
          retailer: "MERCADONA",
          freshness: "STALE",
          normalPrice: 2,
        }),
      ],
      ["DIA", "MERCADONA"],
    );
    expect(result[0]?.retailer).toBe("MERCADONA");
    expect(result[0]?.staleItems).toBe(1);
  });

  it("aplica promociones generales", () => {
    const result = compareBaskets(
      [intent("cafe", { requestedQuantity: 2 })],
      [freshOffer("cafe", { normalPrice: 3, promoPrice: 2.5 })],
      ["DIA"],
    )[0];
    expect(result).toMatchObject({ estimatedTotal: 5, promoItems: 1 });
    expect(result?.lines[0]).toMatchObject({
      effectiveUnitPrice: 2.5,
      membershipPriceNotApplied: false,
    });
  });

  it("no aplica promociones de membresía por defecto, pero permite declararla", () => {
    const offer = freshOffer("cafe", {
      normalPrice: 3,
      promoPrice: 2,
      requiresMembership: true,
    });
    expect(
      compareBaskets([intent("cafe")], [offer], ["DIA"])[0]?.lines[0],
    ).toMatchObject({
      estimatedLineTotal: 3,
      membershipPriceNotApplied: true,
    });
    expect(
      compareBaskets([intent("cafe")], [offer], ["DIA"], {
        memberships: ["DIA"],
      })[0]?.estimatedTotal,
    ).toBe(2);
  });

  it("estima peso variable con el peso esperado y marca aproximación", () => {
    const result = compareBaskets(
      [intent("pollo", { requestedQuantity: 1, requestedUnit: "kg" })],
      [
        freshOffer("pollo", {
          packageSize: 750,
          packageUnit: "g",
          variableWeight: true,
          normalPrice: 4.5,
          pricePerUnit: 6,
          referenceUnit: "kg",
        }),
      ],
      ["DIA"],
    )[0];
    expect(result?.lines[0]).toMatchObject({
      commercialUnits: 2,
      suppliedAmount: 1500,
      approximate: true,
      estimatedLineTotal: 9,
      normalizedPrice: 6,
      normalizedUnit: "kg",
    });
    expect(result?.estimatedTotalIsApproximate).toBe(true);
  });

  it("respeta packs y totalAmount", () => {
    const result = compareBaskets(
      [intent("yogur", { requestedQuantity: 10 })],
      [
        freshOffer("yogur", {
          packageSize: 1,
          packageUnit: "unit",
          packageCount: 6,
          normalPrice: 2,
        }),
      ],
      ["DIA"],
    )[0];
    expect(result?.lines[0]).toMatchObject({
      commercialUnits: 2,
      suppliedAmount: 12,
      estimatedLineTotal: 4,
    });
  });

  it("redondea envases comerciales hacia arriba para 2 L en botellas de 1,5 L", () => {
    const result = compareBaskets(
      [intent("agua", { requestedQuantity: 2, requestedUnit: "l" })],
      [
        freshOffer("agua", {
          packageSize: 1.5,
          packageUnit: "l",
          normalPrice: 1,
        }),
      ],
      ["DIA"],
    )[0];
    expect(result?.lines[0]).toMatchObject({
      commercialUnits: 2,
      suppliedAmount: 3,
      suppliedUnit: "l",
    });
  });

  it("genera una comparación vacía para un retailer sin matches", () => {
    const result = compareBaskets([intent("pan")], [], ["EROSKI"])[0];
    expect(result).toMatchObject({
      retailer: "EROSKI",
      matchedItems: 0,
      estimatedTotal: 0,
      coveragePercentage: 0,
    });
    expect(result?.unavailableItems[0]?.reason).toBe("NO_CONFIDENT_MATCH");
  });

  it("rechaza unidades incompatibles y matches LOW o no revisados", () => {
    const offers = [
      freshOffer("leche", { packageSize: 1, packageUnit: "kg" }),
      freshOffer("pan", { classificationConfidence: "LOW" }),
      freshOffer("huevos", { classificationAccepted: false }),
    ];
    const result = compareBaskets(
      [
        intent("leche", { requestedQuantity: 1, requestedUnit: "l" }),
        intent("pan"),
        intent("huevos"),
      ],
      offers,
      ["DIA"],
    )[0];
    expect(result?.lines.map((line) => line.status)).toEqual([
      "INCOMPATIBLE_UNITS",
      "NO_CONFIDENT_MATCH",
      "NO_CONFIDENT_MATCH",
    ]);
  });

  it("convierte envases solicitados al formato por defecto del concepto", () => {
    const result = compareBaskets(
      [
        intent("leche", {
          requestedQuantity: 6,
          requestedUnit: "unit",
          defaultAmount: 1,
          defaultUnit: "l",
          selectionPolicy: "CHEAPEST_COVERING",
        }),
      ],
      [
        freshOffer("leche", {
          productName: "Leche 1 l",
          packageSize: 1,
          packageUnit: "l",
          normalPrice: 0.9,
        }),
        freshOffer("leche", {
          productId: "leche-pack",
          productName: "Leche pack 6 x 1 l",
          packageSize: 1,
          packageUnit: "l",
          packageCount: 6,
          normalPrice: 5.1,
        }),
      ],
      ["DIA"],
    );
    expect(result[0]?.lines[0]).toMatchObject({
      productId: "leche-pack",
      commercialUnits: 1,
      suppliedAmount: 6,
      suppliedUnit: "l",
      estimatedLineTotal: 5.1,
    });
  });

  it("prioriza el peso variable más cercano antes que el precio", () => {
    const result = compareBaskets(
      [
        intent("carne", {
          requestedQuantity: 400,
          requestedUnit: "g",
          selectionPolicy: "CLOSEST_AMOUNT",
        }),
      ],
      [
        freshOffer("carne", {
          productId: "bandeja-390",
          packageSize: 390,
          packageUnit: "g",
          variableWeight: true,
          normalPrice: 3.8,
        }),
        freshOffer("carne", {
          productId: "bandeja-1000",
          packageSize: 1,
          packageUnit: "kg",
          variableWeight: true,
          normalPrice: 3.2,
        }),
      ],
      ["DIA"],
    );
    expect(result[0]?.lines[0]?.productId).toBe("bandeja-390");
  });

  it("calcula un producto al peso aunque no tenga peso de bandeja", () => {
    const result = compareBaskets(
      [
        intent("carne", {
          requestedQuantity: 400,
          requestedUnit: "g",
          selectionPolicy: "CLOSEST_AMOUNT",
        }),
      ],
      [
        {
          intentId: "carne",
          retailer: "DIA",
          productId: "carne-al-peso",
          productName: "Carne fresca al peso",
          classificationConfidence: "HIGH",
          classificationAccepted: true,
          standard: true,
          variableWeight: true,
          normalPrice: 8,
          pricePerUnit: 8,
          referenceUnit: "kg",
          requiresMembership: false,
          available: true,
          freshness: "FRESH",
        },
      ],
      ["DIA"],
    );

    expect(result[0]?.lines[0]).toMatchObject({
      status: "MATCHED",
      commercialUnits: 1,
      suppliedAmount: 400,
      suppliedUnit: "g",
      estimatedLineTotal: 3.2,
      approximate: true,
    });
  });
});
