"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const createThoughtFilter = require("../luna-fixed/think-filter");

function filterChunks(chunks) {
  let visible = "";
  const filter = createThoughtFilter((text) => { visible += text; });
  for (const chunk of chunks) filter.push(chunk);
  filter.finish();
  return visible;
}

test("hides thought blocks when tags are split across stream chunks", () => {
  assert.equal(
    filterChunks(["Hello ", "<thi", "nk>private reasoning</thi", "nk>Answer"]),
    "Hello Answer"
  );
});

test("removes stray closing thought tags", () => {
  assert.equal(filterChunks(["Visible</think> text"]), "Visible text");
});

test("discards an unfinished thought block", () => {
  assert.equal(filterChunks(["Visible<think>private reasoning"]), "Visible");
});
