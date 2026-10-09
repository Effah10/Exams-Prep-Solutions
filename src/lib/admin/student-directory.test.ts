import assert from "node:assert/strict";
import test from "node:test";

import { parseStudentFilters, studentDirectoryQuery, studentPageWindow } from "./student-directory.ts";

test("directory filters parse page and reject unknown values", () => {
  assert.deepEqual(parseStudentFilters({ q: " ama ", access: "active", candidate: "school", country: "gh", status: "inactive", page: "3" }), {
    q: "ama",
    access: "active",
    candidate: "school",
    country: "GH",
    status: "inactive",
    page: 3,
  });
  const junk = parseStudentFilters({ access: "everything", candidate: "x", country: "Ghana", status: "?", page: "-2" });
  assert.equal(junk.access, "all");
  assert.equal(junk.candidate, "");
  assert.equal(junk.country, "");
  assert.equal(junk.status, "all");
  assert.equal(junk.page, 1);
  assert.equal(parseStudentFilters({ page: "0" }).page, 1);
  assert.equal(parseStudentFilters({ page: "999999" }).page, 20000);
});

test("page links keep every filter and drop page 1", () => {
  const filters = parseStudentFilters({ q: "a b", access: "none", country: "NG", status: "active", page: "4" });
  assert.equal(studentDirectoryQuery(filters, 5), "?q=a+b&access=none&country=NG&status=active&page=5");
  assert.equal(studentDirectoryQuery(filters, 1), "?q=a+b&access=none&country=NG&status=active");
  assert.equal(studentDirectoryQuery(parseStudentFilters({}), 1), "");
});

test("page window shows neighbours, ends and gaps", () => {
  assert.deepEqual(studentPageWindow(1, 3), [1, 2, 3]);
  assert.deepEqual(studentPageWindow(5, 10), [1, null, 4, 5, 6, null, 10]);
  assert.deepEqual(studentPageWindow(1, 10), [1, 2, null, 10]);
  assert.deepEqual(studentPageWindow(10, 10), [1, null, 9, 10]);
});
