import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMathExpression, rerankFacts, solveDeterministicTool } from "../luna-fixed/src/ai/ultraReasoning.mjs";

test("evaluates exact arithmetic and percentages deterministically", () => {
  assert.equal(evaluateMathExpression("247 * 38"), 9386);
  assert.equal(evaluateMathExpression("15% of 2400"), 360);
  assert.equal(evaluateMathExpression("(12 + 8) / 4"), 5);
});

test("solves math, unit conversion, and date/time tools", () => {
  const mathRes = solveDeterministicTool("what is 125 * 8?");
  assert.match(mathRes.fact, /1000/);

  const unitRes = solveDeterministicTool("convert 5 km to miles");
  assert.match(unitRes.fact, /3\.107 miles/);

  const dateRes = solveDeterministicTool("what day is today?", new Date("2026-12-15T07:45:00"));
  assert.match(dateRes.fact, /Tuesday/);
});

test("reranks facts by query relevance", () => {
  const items = [
    "Weather is sunny today",
    "India won the cricket match by 5 wickets",
    "New smartphone launched with 5G"
  ];
  const top = rerankFacts("cricket match score", items, 1);
  assert.equal(top[0], "India won the cricket match by 5 wickets");
});
