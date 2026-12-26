// @vitest-environment node

import {
  describe,
  expect,
  it,
} from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const {
  EXECUTION_MODES,
  resolveRepositoryExecutionMode,
  stripNegatedTaskActions,
  hasRepositoryMutationDenial,
  hasRepositoryTarget,
} = require(
  "../ai/brain/RepositoryExecutionMode.cjs"
);

describe("RepositoryExecutionMode", () => {
  it("keeps ordinary generated code answer-only", () => {
    expect(
      resolveRepositoryExecutionMode(
        "Write a JavaScript function named add.",
      ),
    ).toBe(
      EXECUTION_MODES.ANSWER_ONLY,
    );
  });

  it("keeps constrained coding answer-only when repository access is explicitly denied", () => {
    expect(
      resolveRepositoryExecutionMode(
        "Write settleInvoice. Do not read or modify repository files.",
      ),
    ).toBe(
      EXECUTION_MODES.ANSWER_ONLY,
    );

    expect(
      resolveRepositoryExecutionMode(
        "এই functionটা ঠিক করে দাও। Repository বদলাবে না।",
      ),
    ).toBe(
      EXECUTION_MODES.ANSWER_ONLY,
    );
  });

  it("uses repository-read for explicit inspection without mutation", () => {
    expect(
      resolveRepositoryExecutionMode(
        "Debug repository configuration",
      ),
    ).toBe(
      EXECUTION_MODES.REPOSITORY_READ,
    );

    expect(
      resolveRepositoryExecutionMode(
        "Review the repository but do not modify repository files",
      ),
    ).toBe(
      EXECUTION_MODES.REPOSITORY_READ,
    );
  });

  it("uses repository-change only for explicit repository mutation or verification", () => {
    expect(
      resolveRepositoryExecutionMode(
        "Fix this repository code and verify it",
      ),
    ).toBe(
      EXECUTION_MODES.REPOSITORY_CHANGE,
    );

    expect(
      resolveRepositoryExecutionMode(
        "Verify the changed repository area",
      ),
    ).toBe(
      EXECUTION_MODES.REPOSITORY_CHANGE,
    );
  });

  it("recognizes a concrete file path as a repository target", () => {
    expect(
      resolveRepositoryExecutionMode(
        "Read orbis-server/ai/AIChatService.cjs",
      ),
    ).toBe(
      EXECUTION_MODES.REPOSITORY_READ,
    );
  });

  it("removes negated actions before deterministic routing checks", () => {
    const cleaned =
      stripNegatedTaskActions(
        "Explain Promise.all. Do not write repository code.",
      );

    expect(cleaned).not.toMatch(
      /\bwrite\b/iu,
    );
  });
  it.each([
    "Do not read or modify repository files.",
    "NEVER delete the codebase",
    "repo পরিবর্তন করবেন না",
    "রিপোজিটরি লিখবেন না",
    "ফাইল আপডেট করবে না",
  ])("detects an explicit mutation denial without granting change: %s", text => {
    expect(hasRepositoryMutationDenial(text)).toBe(true);
    expect(resolveRepositoryExecutionMode(text)).not.toBe(EXECUTION_MODES.REPOSITORY_CHANGE);
  });

  it.each([
    "src/main.cjs", "../src/main.mjs", "./src/main.cts", "@project/src/main.tsx",
    "src/config.yml", "src/config.yaml", "src/schema.prisma", "src/query.sql",
  ])("recognizes approved source file suffixes without a repo keyword: %s", path => {
    expect(hasRepositoryTarget("Read " + path)).toBe(true);
    expect(resolveRepositoryExecutionMode("Read " + path)).toBe(EXECUTION_MODES.REPOSITORY_READ);
  });

  it("keeps non-source paths and non-negated words separate", () => {
    expect(hasRepositoryTarget("show images/photo.png")).toBe(false);
    expect(hasRepositoryMutationDenial("modify repository")).toBe(false);
    expect(stripNegatedTaskActions("never read or impossible")).toBe("  or impossible");
    expect(stripNegatedTaskActions("without refactoring repository")).toBe("  repository");
    expect(stripNegatedTaskActions("ফাইল পড়বেন না")).toBe("ফাইল  ");
  });

});
