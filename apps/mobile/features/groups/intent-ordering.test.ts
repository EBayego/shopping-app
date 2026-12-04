import { expect, it } from "vitest";
import { newestIntentsFirst } from "./intent-ordering";

it("orders by addition time without mutating the cache or moving edited items", () => {
  const intents = [
    {
      id: "old",
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-04T10:00:00Z",
    },
    {
      id: "new",
      created_at: "2026-12-03T10:00:00Z",
      updated_at: "2026-12-03T10:00:00Z",
    },
    {
      id: "middle",
      created_at: "2026-12-02T10:00:00Z",
      updated_at: "2026-12-02T10:00:00Z",
    },
  ];
  expect(newestIntentsFirst(intents).map(({ id }) => id)).toEqual([
    "new",
    "middle",
    "old",
  ]);
  expect(intents.map(({ id }) => id)).toEqual(["old", "new", "middle"]);
});

it("puts the last addition first when timestamps match", () => {
  const created_at = "2026-12-04T10:00:00Z";
  expect(
    newestIntentsFirst([
      { id: "first", created_at },
      { id: "last", created_at },
    ])[0]?.id,
  ).toBe("last");
});
