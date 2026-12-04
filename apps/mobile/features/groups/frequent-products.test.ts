import { describe, expect, it } from "vitest";
import {
  frequentProductName,
  rankFrequentProducts,
  type ProductAddition,
} from "./frequent-products";

const addition = (
  normalizedName: string,
  addedAt = "2026-12-01T12:00:00Z",
): ProductAddition => ({
  normalizedName,
  variant: null,
  brandPreference: null,
  addedAt,
});

describe("frequent products", () => {
  it("shows each of the first three additions, then requires at least two occurrences", () => {
    const additions = ["pan", "leche", "huevos"].map((name) => addition(name));
    expect(rankFrequentProducts([])).toEqual([]);
    for (let count = 1; count <= 3; count += 1) {
      expect(rankFrequentProducts(additions.slice(0, count))).toHaveLength(
        count,
      );
    }
    expect(rankFrequentProducts([...additions, addition("arroz")])).toEqual([]);
    expect(
      rankFrequentProducts([...additions, addition("pan")]).map(
        (product) => product.normalizedName,
      ),
    ).toEqual(["pan"]);
  });
  it("always puts five additions ahead of two, even when the latter are more recent", () => {
    const additions = [
      ...Array.from({ length: 2 }, () =>
        addition("pan", "2026-12-04T12:00:00Z"),
      ),
      ...Array.from({ length: 5 }, () =>
        addition("leche", "2025-01-01T12:00:00Z"),
      ),
    ];
    expect(
      rankFrequentProducts(additions).map((product) => product.normalizedName),
    ).toEqual(["leche", "pan"]);
  });
  it("requires repeated additions and orders by frequency, then recency", () => {
    expect(
      rankFrequentProducts([
        addition("pan"),
        addition("pan"),
        addition("pan"),
        addition("leche", "2026-12-03T12:00:00Z"),
        addition("leche"),
        addition("huevos"),
        addition("huevos"),
        addition("lomo"),
      ]).map((product) => product.normalizedName),
    ).toEqual(["pan", "leche", "huevos"]);
  });
  it("groups case, accents and whitespace while retaining variants and brands", () => {
    expect(
      rankFrequentProducts([
        addition("  CAFÉ  "),
        addition("cafe"),
        { ...addition("cafe"), variant: "descafeinado" },
        { ...addition("cafe"), brandPreference: "Otra marca" },
      ]),
    ).toHaveLength(1);
  });
  it("keeps the full history and ignores invalid or empty observations", () => {
    expect(
      rankFrequentProducts([
        addition("pan", "2026-01-01T12:00:00Z"),
        addition("pan"),
        addition("leche", "invalid"),
        addition("leche"),
        addition("arroz"),
        addition(""),
        addition(""),
      ]),
    ).toEqual([
      { normalizedName: "pan", variant: null, brandPreference: null },
    ]);
  });
  it("caps the section at twelve products", () => {
    const additions = Array.from({ length: 20 }, (_, i) =>
      addition(`producto ${i}`),
    );
    expect(rankFrequentProducts([...additions, ...additions])).toHaveLength(12);
  });
  it("formats a product without duplicating its variant or brand", () => {
    expect(
      frequentProductName({
        normalizedName: "leche entera",
        variant: "entera",
        brandPreference: "Pascual",
      }),
    ).toBe("Leche entera Pascual");
  });
});
