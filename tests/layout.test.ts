import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultLayout, parseLayout } from "../src/layout";

test("layout preferences round trip without trusting unknown or out-of-range values", () => {
  const layout = {
    ...defaultLayout,
    view: "list",
    size: 0,
    sidebar: false,
    details: false,
  };
  assert.deepEqual(parseLayout(layout), layout);
  assert.deepEqual(parseLayout(null), defaultLayout);
  assert.deepEqual(
    parseLayout({ view: "other", size: 99, sidebar: "false", extra: true }),
    defaultLayout,
  );
  assert.equal(parseLayout({ size: 1.8 }).size, defaultLayout.size);
});
