import assert from "node:assert/strict";
import { test } from "node:test";

import { listCallingCountries, matchesCallingCountry, sortCallingCountries } from "./countries.ts";

test("calling-country search matches name, ISO code and calling code", () => {
  const ghana = { iso: "GH", name: "Ghana", callingCode: "233" };
  const nigeria = { iso: "NG", name: "Nigeria", callingCode: "234" };
  const angola = { iso: "AO", name: "Angola", callingCode: "244" };
  assert.equal(matchesCallingCountry("ghana", ghana), true);
  assert.equal(matchesCallingCountry("GH", ghana), true);
  assert.equal(matchesCallingCountry("+233", ghana), true);
  assert.equal(matchesCallingCountry("233", ghana), true);
  assert.equal(matchesCallingCountry("nigeria", ghana), false);
  assert.equal(matchesCallingCountry("NG", nigeria), true);
  assert.equal(matchesCallingCountry("NG", angola), false);
});

test("WAEC calling countries stay first without limiting other international codes", () => {
  const sorted = sortCallingCountries(
    listCallingCountries().map((item) => ({ ...item, name: item.iso })),
  );
  assert.deepEqual(
    sorted.slice(0, 5).map((item) => item.iso),
    ["GH", "NG", "SL", "GM", "LR"],
  );
  assert.ok(sorted.some((item) => item.iso === "GB"));
  assert.ok(sorted.some((item) => item.iso === "US"));
  assert.ok(sorted.length > 50);
});
