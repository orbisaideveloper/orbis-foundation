// Owner-operated offline export. No API calls and no model training.
const { writeFileSync } = require("node:fs");
const path = require("node:path");
const { trainingRows } = require("./BengaliExamples.cjs");

// Only the working directory is authorized by the process operator.
// The CLI filename must be a single safe .jsonl filename, never a path.
function exportTraining(filename, directory = process.cwd()) {
  if (typeof filename !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}\.jsonl$/.test(filename)) {
    throw new Error("Provide a new output filename (.jsonl); paths are not allowed");
  }
  const target = path.join(directory, filename);
  try {
    writeFileSync(target, trainingRows().map(row => JSON.stringify(row)).join("\n") + "\n", { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("Provide a new output filename; existing files are preserved", { cause: error });
    throw error;
  }
  console.log("Approved Bengali examples exported; training has not run.");
}

if (require.main?.filename === __filename) exportTraining(process.argv[2]);
module.exports = { exportTraining };
