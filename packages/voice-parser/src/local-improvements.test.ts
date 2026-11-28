import { describe, expect, it } from "vitest";
import { LOCAL_PARSER_CORPUS } from "./fixtures/local-corpus.ts";
import {
  parseShoppingIntents,
  parseShoppingIntentSegments,
  resolveLocalProductConcept,
  suggestLocalProductConcepts,
} from "./index.ts";

describe("local voice regression corpus", () => {
  it.each(LOCAL_PARSER_CORPUS)(
    "extracts $text",
    ({ text, segments, expected }) => {
      const actual = segments
        ? parseShoppingIntentSegments(segments)
        : parseShoppingIntents(text);
      expect(actual).toHaveLength(expected.length);
      actual.forEach((draft, index) =>
        expect(draft).toMatchObject(expected[index]!),
      );
    },
  );

  it.each(["aguacates", "papel higiénico", "aceite de oliva virgen extra"])(
    "uses identical acceptance rules for %s",
    (text) => {
      expect(parseShoppingIntentSegments([text])).toEqual(
        parseShoppingIntents(text),
      );
      expect(parseShoppingIntentSegments([text, "gracias"])).toEqual(
        parseShoppingIntents(text),
      );
    },
  );

  it("keeps separate field confidence and explains why unknown products need review", () => {
    expect(
      parseShoppingIntents("dos litros de ruido inventado")[0],
    ).toMatchObject({
      confidence: "LOW",
      needsReview: true,
      localConfidence: { product: "LOW", quantity: "HIGH", attributes: "HIGH" },
    });
  });

  it("keeps literal correction text for review", () => {
    const text = "dos litros de leche, no, tres";
    expect(parseShoppingIntents(text)[0]?.rawText).toBe(text);
  });

  it("does not infer the individual container when flattening a multipack", () => {
    expect(
      parseShoppingIntents("dos packs de seis yogures de 125 gramos")[0]
        ?.packageType,
    ).toBeUndefined();
  });

  it("does not silently replace a misspelling with its fuzzy suggestion", () => {
    expect(parseShoppingIntents("lechee")[0]).toMatchObject({
      product: "lechee",
      confidence: "LOW",
    });
    expect(parseShoppingIntents("lechee")[0]?.reviewReason).toContain("leche");
    expect(resolveLocalProductConcept("lechee")).toBeUndefined();
    expect(suggestLocalProductConcepts("lechee")[0]?.name).toBe("leche");
  });

  it("reuses existing aliases and excludes semantically different products", () => {
    expect(resolveLocalProductConcept("papas")?.name).toBe("patata");
    expect(resolveLocalProductConcept("tomate triturado")?.name).toBe(
      "tomate triturado",
    );
    expect(suggestLocalProductConcepts("leche corporal")).toEqual([]);
  });

  it("handles long lists without recursion or lost articles", () => {
    const segments = Array.from({ length: 1500 }, () => "dos litros de leche");
    expect(parseShoppingIntents(segments.join(" y "))).toHaveLength(1500);
    expect(parseShoppingIntentSegments(segments)).toHaveLength(1500);
  });
});
