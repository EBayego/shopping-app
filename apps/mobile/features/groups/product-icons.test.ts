import { describe, expect, it } from "vitest";
import { productIcon } from "./product-icons";
describe("product icons", () => {
  it("recognizes accents, plurals and custom names locally", () => {
    expect(productIcon("Plátanos de Canarias")).toBe("🍌");
    expect(productIcon("leche para el desayuno")).toBe("🥛");
    expect(productIcon("leche corporal")).toBe("🧴");
  });
  it("uses a neutral fallback without a catalog dependency", () => {
    expect(productIcon("mi producto especial")).toBe("🛒");
  });
  it.each(["lomo", "Lomos de cerdo", "solomillo", "chuletas", "costillas"])(
    "recognizes the meat cut %s",
    (name) => {
      expect(productIcon(name)).toBe("🥩");
    },
  );
  it.each([
    "judías verdes",
    "judia verde",
    "Judías verdes congeladas",
    "alubias verdes",
    "habichuelas verdes",
  ])("recognizes %s as a vegetable", (name) => {
    expect(productIcon(name)).toBe("🥬");
  });
  it.each(["judías blancas", "alubias rojas", "garbanzos", "lentejas"])(
    "keeps %s as a legume",
    (name) => {
      expect(productIcon(name)).toBe("🫘");
    },
  );
});
