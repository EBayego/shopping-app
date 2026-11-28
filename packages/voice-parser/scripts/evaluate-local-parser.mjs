import { isDeepStrictEqual } from "node:util";
import { performance } from "node:perf_hooks";
import {
  parseShoppingIntents,
  parseShoppingIntentSegments,
} from "../src/parser.ts";
import { LOCAL_PARSER_CORPUS } from "../src/fixtures/local-corpus.ts";

const iterations = 100;
const times = [];
let passed = 0;
let expectedProducts = 0;
let returnedProducts = 0;
let exactProducts = 0;
let labelledProducts = 0;
let exactFields = 0;
let labelledFields = 0;
let unsafePreselections = 0;
const failures = [];
for (const example of LOCAL_PARSER_CORPUS) {
  const parse = () =>
    example.segments
      ? parseShoppingIntentSegments(example.segments)
      : parseShoppingIntents(example.text);
  const actual = parse();
  expectedProducts += example.expected.length;
  returnedProducts += actual.length;
  let correct = actual.length === example.expected.length;
  example.expected.forEach((expected, index) => {
    if (expected.product !== undefined) labelledProducts += 1;
    if (
      expected.product !== undefined &&
      actual[index]?.product === expected.product
    )
      exactProducts += 1;
    for (const [field, value] of Object.entries(expected)) {
      labelledFields += 1;
      if (isDeepStrictEqual(actual[index]?.[field], value)) exactFields += 1;
      else correct = false;
    }
    if (
      expected.confidence &&
      expected.confidence !== "HIGH" &&
      actual[index]?.confidence === "HIGH"
    )
      unsafePreselections += 1;
  });
  if (correct) passed += 1;
  else
    failures.push({ text: example.text, actual, expected: example.expected });
  for (let run = 0; run < iterations; run += 1) {
    const started = performance.now();
    parse();
    times.push(performance.now() - started);
  }
}
times.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      description:
        "Labelled text regression corpus; does not measure real audio accuracy or mobile latency.",
      examples: LOCAL_PARSER_CORPUS.length,
      passed,
      expectedProducts,
      returnedProducts,
      exactProducts,
      labelledProducts,
      labelledFields,
      exactFields,
      unsafePreselections,
      timing: {
        runs: times.length,
        medianMs: times[Math.floor(times.length * 0.5)],
        p95Ms: times[Math.floor(times.length * 0.95)],
      },
      failures,
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
