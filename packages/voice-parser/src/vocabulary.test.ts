import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PRODUCT_VOCABULARY_VERSION,
  SHOPPING_SPEECH_CONTEXT,
} from "./index.ts";

describe("shared local vocabulary", () => {
  it("matches the versioned source concept seeds", () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("../scripts/generate-vocabulary.mjs", import.meta.url),
          ),
          "--check",
        ],
        { stdio: "pipe" },
      ),
    ).not.toThrow();
    expect(PRODUCT_VOCABULARY_VERSION).toMatch(/^[a-f0-9]{12}$/);
  });

  it("shares catalog aliases with speech context without prompting filler words", () => {
    expect(SHOPPING_SPEECH_CONTEXT).toContain("papas");
    expect(SHOPPING_SPEECH_CONTEXT).not.toContain("eh");
    expect(new Set(SHOPPING_SPEECH_CONTEXT).size).toBe(
      SHOPPING_SPEECH_CONTEXT.length,
    );
  });
});
