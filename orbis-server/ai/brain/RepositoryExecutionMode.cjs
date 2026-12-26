const EXECUTION_MODES = Object.freeze({
  ANSWER_ONLY: "answer-only",
  REPOSITORY_READ: "repository-read",
  REPOSITORY_CHANGE: "repository-change",
});

const VALID_EXECUTION_MODES =
  new Set(Object.values(EXECUTION_MODES));

// Compose fixed grammar fragments, separating verbs by authority and language.
// No part of these expressions is derived from user-supplied patterns.
const NEGATED_PREFIX = /\b(?:do\s+not|don't|dont|never)\s+/;
const READ_VERBS = /read|search|list|inspect|audit|review/;
const MUTATION_VERBS = /write|create|modify|change|update|patch|fix|edit|delete|replace/;
const VERIFY_VERBS = /run|verify|test|implement|refactor/;
const READ_GERUNDS = /reading|searching|listing|inspecting|auditing|reviewing/;
const MUTATION_GERUNDS = /writing|creating|modifying|changing|updating|patching|fixing|editing|deleting|replacing/;
const VERIFY_GERUNDS = /running|verifying|testing|implementing|refactoring/;
const BENGALI_MUTATION_VERBS = /বদলাবেন?|লিখবেন?|(?:পরিবর্তন|প্যাচ|ফিক্স|এডিট|ডিলিট|আপডেট)\s+করবেন?/;
const BENGALI_OTHER_VERBS = /(?:পড়|পড়)বেন?|চালাবেন?|(?:রিভিউ|টেস্ট|ভেরিফাই|যাচাই)\s+করবেন?/;

const ENGLISH_NEGATED_TASK_ACTION_PATTERN = new RegExp(
  String.raw`${NEGATED_PREFIX.source}(?:(?:read|search|inspect|review)\s+or\s+)?(?:${READ_VERBS.source}|${MUTATION_VERBS.source}|${VERIFY_VERBS.source})\b`,
  "giu",
);

const ENGLISH_WITHOUT_TASK_ACTION_PATTERN = new RegExp(
  String.raw`\bwithout\s+(?:${READ_GERUNDS.source}|${MUTATION_GERUNDS.source}|${VERIFY_GERUNDS.source})\b`,
  "giu",
);

const BENGALI_NEGATED_TASK_ACTION_PATTERN = new RegExp(
  String.raw`(?:${BENGALI_MUTATION_VERBS.source}|${BENGALI_OTHER_VERBS.source})\s+না`,
  "giu",
);

const ENGLISH_REPOSITORY_MUTATION_DENIAL_PATTERN = new RegExp(
  String.raw`${NEGATED_PREFIX.source}(?:(?:read|inspect|review)\s+or\s+)?(?:${MUTATION_VERBS.source})\b[^.!?\n]{0,64}\b(?:repo|repository|files?|codebase|source)\b`,
  "iu",
);

const BENGALI_REPOSITORY_MUTATION_DENIAL_PATTERN = new RegExp(
  String.raw`(?:\b(?:repo|repository|codebase|files?)\b|রিপো|রিপোজিটরি|কোডবেস|ফাইল).{0,48}(?:${BENGALI_MUTATION_VERBS.source})\s+না`,
  "iu",
);

const REPOSITORY_TARGET_PATTERN =
  /(?:\b(?:repo|repository|codebase|worktree|source\s+tree|git|branch|head)\b|রিপো|রিপোজিটরি|কোডবেস|ওয়ার্কট্রি|ওয়ার্কট্রি|গিট)/iu;

const FILE_PATH_PREFIX = /(?:^|[\s"'\x60])(?:\.{0,2}\/)?(?:[\w@.-]+\/)+[\w@.-]+\./;
const SOURCE_FILE_EXTENSION = /[cm]?[jt]sx?|json|md|sql|prisma|ya?ml/;
const FILE_PATH_PATTERN = new RegExp(
  String.raw`${FILE_PATH_PREFIX.source}(?:${SOURCE_FILE_EXTENSION.source})\b`,
  "iu",
);

const REPOSITORY_CHANGE_ACTION_PATTERNS = [
  /\b(?:fix|patch|modify|edit|change|update|implement|refactor|replace|delete|write|create)\b/iu,
  /ফিক্স|প্যাচ|বদল|পরিবর্তন|এডিট|আপডেট|ইমপ্লিমেন্ট|রিফ্যাক্টর|ডিলিট|লিখ|তৈরি|সংশোধন/iu,
];

const REPOSITORY_VERIFY_ACTION_PATTERN =
  /(?:\b(?:verify|test|run\s+tests?)\b|ভেরিফাই|যাচাই|টেস্ট|টেস্ট\s+চালাও)/iu;

const REPOSITORY_READ_ACTION_PATTERNS = [
  /\b(?:inspect|audit|review|read|search|find|list|show|check|debug|diagnose|analy[sz]e|look\s+at)\b/iu,
  /দেখ|পড়|পড়|খুঁজ|অডিট|রিভিউ|চেক|ডিবাগ|বিশ্লেষণ/iu,
];

function stripNegatedTaskActions(text) {
  return String(text || "")
    .replace(
      ENGLISH_NEGATED_TASK_ACTION_PATTERN,
      " ",
    )
    .replace(
      ENGLISH_WITHOUT_TASK_ACTION_PATTERN,
      " ",
    )
    .replace(
      BENGALI_NEGATED_TASK_ACTION_PATTERN,
      " ",
    );
}

function hasRepositoryMutationDenial(text) {
  const value =
    String(text || "");

  return (
    ENGLISH_REPOSITORY_MUTATION_DENIAL_PATTERN.test(
      value,
    ) ||
    BENGALI_REPOSITORY_MUTATION_DENIAL_PATTERN.test(
      value,
    )
  );
}

function hasRepositoryTarget(text) {
  const value =
    String(text || "");

  return (
    REPOSITORY_TARGET_PATTERN.test(value) ||
    FILE_PATH_PATTERN.test(value)
  );
}

function normalizeExplicitExecutionMode(mode) {
  return VALID_EXECUTION_MODES.has(mode)
    ? mode
    : null;
}

function resolveRepositoryExecutionMode(
  text,
  explicitMode,
) {
  const explicit =
    normalizeExplicitExecutionMode(
      explicitMode,
    );

  if (explicit) {
    return explicit;
  }

  const original =
    String(text || "").trim();

  const sanitized =
    stripNegatedTaskActions(
      original,
    );

  if (!hasRepositoryTarget(original)) {
    return EXECUTION_MODES.ANSWER_ONLY;
  }

  if (
    REPOSITORY_VERIFY_ACTION_PATTERN.test(
      sanitized,
    )
  ) {
    return EXECUTION_MODES.REPOSITORY_CHANGE;
  }

  if (
    !hasRepositoryMutationDenial(original) &&
    REPOSITORY_CHANGE_ACTION_PATTERNS.some(pattern => pattern.test(sanitized))
  ) {
    return EXECUTION_MODES.REPOSITORY_CHANGE;
  }

  if (
    REPOSITORY_READ_ACTION_PATTERNS.some(pattern => pattern.test(sanitized))
  ) {
    return EXECUTION_MODES.REPOSITORY_READ;
  }

  return EXECUTION_MODES.ANSWER_ONLY;
}

module.exports = {
  EXECUTION_MODES,
  hasRepositoryMutationDenial,
  hasRepositoryTarget,
  resolveRepositoryExecutionMode,
  stripNegatedTaskActions,
};
