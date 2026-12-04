import { describe, expect, it } from "vitest";
import {
  frequentProductName,
  rankFrequentProducts,
  type ProductAddition,
} from "./frequent-products";

const now = new Date("2026-12-04T12:00:00Z");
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
  it("requires repeated additions and orders by frequency, then recency", () => {
    expect(
      rankFrequentProducts(
        [
          addition("pan"),
          addition("pan"),
          addition("pan"),
          addition("leche", "2026-12-03T12:00:00Z"),
          addition("leche"),
          addition("huevos"),
          addition("huevos"),
          addition("lomo"),
        ],
        now,
      ).map((product) => product.normalizedName),
    ).toEqual(["pan", "leche", "huevos"]);
  });
  it("groups case, accents and whitespace while retaining variants and brands", () => {
    expect(
      rankFrequentProducts(
        [
          addition("  CAFÉ  "),
          addition("cafe"),
          { ...addition("cafe"), variant: "descafeinado" },
          { ...addition("cafe"), brandPreference: "Otra marca" },
        ],
        now,
      ),
    ).toHaveLength(1);
  });
  it("forgets old habits and ignores invalid or empty observations", () => {
    expect(
      rankFrequentProducts(
        [
          addition("pan", "2026-01-01T12:00:00Z"),
          addition("pan"),
          addition("leche", "invalid"),
          addition("leche"),
          addition(""),
          addition(""),
        ],
        now,
      ),
    ).toEqual([]);
  });
  it("caps the section at twelve products", () => {
    const additions = Array.from({ length: 20 }, (_, i) =>
      addition(`producto ${i}`),
    );
    expect(
      rankFrequentProducts([...additions, ...additions], now),
    ).toHaveLength(12);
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
