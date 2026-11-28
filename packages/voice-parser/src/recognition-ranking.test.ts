import { describe, expect, it } from "vitest";
import {
  createRecognitionRanker,
  rankRecognitionAlternatives,
} from "./recognition-ranking.ts";

describe("recognition candidate ranking", () => {
  it("uses grammar evidence to recover common recognition mistakes", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "dos zonas de huevos", confidence: 0.9 },
        { transcript: "dos docenas de huevos", confidence: 0.65 },
      ]),
    ).toEqual({ transcript: "dos docenas de huevos", needsReview: false });
  });

  it("does not let vocabulary outweigh strong acoustic evidence", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "dos litros de leche", confidence: 0.05 },
        { transcript: "papel higiénico", confidence: 0.99 },
      ]).transcript,
    ).toBe("papel higiénico");
  });

  it("compares generic parse quality instead of a few privileged products", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "dos kilos de palabras sin sentido", confidence: 0.7 },
        { transcript: "dos kilos de patatas", confidence: 0.7 },
      ]).transcript,
    ).toBe("dos kilos de patatas");
  });

  it("requires review when competing interpretations disagree on quantity", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "dos litros de leche", confidence: 0.8 },
        { transcript: "tres litros de leche", confidence: 0.79 },
      ]).needsReview,
    ).toBe(true);
  });

  it("ignores spelling-only alternatives when deciding whether review is needed", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "dos litros de leche", confidence: 0.8 },
        { transcript: "2 litros de leche", confidence: 0.8 },
      ]).needsReview,
    ).toBe(false);
  });

  it.each([undefined, -1, NaN, Infinity, 2])(
    "treats unavailable or invalid native confidence %s neutrally",
    (confidence) => {
      expect(
        rankRecognitionAlternatives([
          {
            transcript: "dos litros de leche",
            ...(confidence === undefined ? {} : { confidence }),
          },
          { transcript: "dos litros de leche", confidence: 0.9 },
        ]),
      ).toEqual({ transcript: "dos litros de leche", needsReview: false });
    },
  );

  it("ignores empty alternatives and handles no speech", () => {
    expect(rankRecognitionAlternatives([{ transcript: " " }])).toEqual({
      transcript: "",
      needsReview: false,
    });
  });

  it("does not confuse independent attribute ordering with a different interpretation", () => {
    expect(
      rankRecognitionAlternatives([
        { transcript: "leche sin lactosa semidesnatada", confidence: 0.8 },
        { transcript: "leche semidesnatada sin lactosa", confidence: 0.8 },
      ]).needsReview,
    ).toBe(false);
  });

  it("reuses transcript assessments while respecting changing acoustic evidence", () => {
    const rank = createRecognitionRanker();
    expect(
      rank([
        { transcript: "pan", confidence: 0.99 },
        { transcript: "leche", confidence: 0.1 },
      ]).transcript,
    ).toBe("pan");
    expect(
      rank([
        { transcript: "pan", confidence: 0.1 },
        { transcript: "leche", confidence: 0.99 },
      ]).transcript,
    ).toBe("leche");
  });
});
