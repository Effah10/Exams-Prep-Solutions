import assert from "node:assert/strict";
import test from "node:test";

import { theoryAutoProcessingStatus } from "./theory-auto-processing.ts";
import { parseTheoryAutoSetupFilters, theoryAutoSetupQuery } from "./theory-auto-setup.ts";

test("processing status never returns secrets and stays off unless the marking switch and provider are ready", () => {
  const off = theoryAutoProcessingStatus({});
  assert.equal(off.processingEnabled, false);
  assert.equal(off.markingSwitchOn, false);
  assert.equal(off.providerReady, false);
  assert.equal(off.workerSecretConfigured, false);
  assert.equal("workerSecret" in off, false);

  const switchOnly = theoryAutoProcessingStatus({
    THEORY_AUTO_MARKING: "on",
    THEORY_AUTO_MARK_SECRET: "local-secret-value-do-not-leak",
  });
  assert.equal(switchOnly.markingSwitchOn, true);
  assert.equal(switchOnly.processingEnabled, false);
  assert.equal(switchOnly.workerSecretConfigured, true);
  assert.equal(JSON.stringify(switchOnly).includes("local-secret"), false);

  const ready = theoryAutoProcessingStatus({
    THEORY_AUTO_MARKING: "on",
    THEORY_AI_PROVIDER: "fake",
    NODE_ENV: "development",
    THEORY_AUTO_MARK_SECRET: "local-secret-value-do-not-leak",
  });
  assert.equal(ready.processingEnabled, true);
  assert.equal(ready.providerReady, true);
  assert.equal(ready.workerSecretConfigured, true);
});

test("setup filters keep the setup tab and question deep link", () => {
  const filters = parseTheoryAutoSetupFilters({
    tab: "setup",
    subject: "68a00000-0000-4000-8000-000000000001",
    question: "68a00000-0000-4000-8000-000000000010",
    page: "2",
  });
  assert.equal(filters.tab, "setup");
  assert.equal(filters.page, 2);
  assert.match(theoryAutoSetupQuery(filters), /tab=setup/);
  assert.match(theoryAutoSetupQuery(filters), /question=68a00000-0000-4000-8000-000000000010/);
  assert.equal(parseTheoryAutoSetupFilters({}).tab, "submissions");
});
