const { createHash } = require("node:crypto");
const fixture = require("../../__tests__/maya-current-context-fixture.json");
const { validateMayaRequest } = require("../maya/MayaContract.cjs");
const { buildMayaMessages, parseMayaResponse } = require("../maya/MayaService.cjs");

const MAYA_CASES = Object.freeze([
  { id: "Q1", language: "bn", question: "Which planets occupy my twelfth natal house, and which exact full aspect from Saturn reaches it? Explain one possible theme in Bengali.", expected: "Capricorn; Ketu; ruler Saturn in Aries, house 3; Saturn 10th full aspect reaches house 12." },
  { id: "Q2", language: "bn", question: "জন্মছকের পঞ্চম ঘরে কোন রাশি ও গ্রহ আছে? অধিপতির অবস্থান ও শিক্ষা এবং সৃজনশীলতার সম্ভাব্য ব্যাখ্যা বলুন।", expected: "Gemini, empty; Mercury Sagittarius house 11; Sun/Mercury 7th and Saturn 3rd full aspects." },
  { id: "Q3", language: "hi", question: "इस गणना के अनुसार वर्तमान महादशा, अंतर्दशा और प्रत्यंतर दशा कौन सी हैं? कर्म भाव के लिए कारण सहित संभावना समझाइए।", expected: "Saturn maha, Mercury antara, Rahu pratyantara. House 10 Scorpio, Venus occupant, Mars ruler Aquarius house 1." },
  { id: "Q4", language: "en", question: "জন্মছকের দশম ঘরের রাশি, অধিপতি ও গ্রহের অবস্থান কী? ইংরেজিতে একটি সম্ভাবনা ও একটি সতর্কতার ব্যাখ্যা দিন।", expected: "House 10 Scorpio, Venus occupant, Mars ruler Aquarius house 1; a traditional advantage and caution." },
  { id: "Q5", language: "en", question: "Distinguish Saturn’s natal position from its current transit. Explain a possible implication without a guaranteed prediction.", expected: "Natal Saturn Aries 16.5492°, house 3; transit Pisces 14.1397°, house 2; distinguish times." },
]);

function prepareMayaCase(testCase) {
  const request = structuredClone(fixture);
  request.language = testCase.language;
  request.input.messages = [{ role: "user", content: testCase.question }];
  const checked = validateMayaRequest(request);
  if (!checked.valid) throw new Error("BENCHMARK_FIXTURE_INVALID");
  const validated = checked.data;
  const messages = buildMayaMessages(validated);
  messages[0].content += " Keep the answer concise, complete JSON within 768 output tokens, no repetition.";
  const promptSha256 = createHash("sha256").update(JSON.stringify(messages)).digest("hex");
  return {
    ...testCase, messages, promptSha256,
    validate(response) {
      return parseMayaResponse(validated.capability, response, validated.input.chart, validated.input.currentContext);
    },
  };
}

// New suites are added here with reviewed synthetic inputs and expectations.
// No user prompt, model override, attachment or real customer data is accepted.
const suites = new Map([
  ["maya-astrology-v1", { title: "Maya: astrology and language", cases: MAYA_CASES, prepare: prepareMayaCase }],
]);

function listBenchmarkSuites() {
  return [...suites].map(([id, suite]) => ({
    id, title: suite.title, cases: suite.cases.map((item) => ({ ...item })),
  }));
}

function prepareBenchmarkSuite(id) {
  const suite = suites.get(id);
  return suite ? suite.cases.map(suite.prepare) : null;
}

module.exports = { listBenchmarkSuites, prepareBenchmarkSuite };
