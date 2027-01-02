const GroqProvider = require("./GroqProvider.cjs");
const OllamaProvider = require("./OllamaProvider.cjs");
const HuggingFaceProvider = require("./HuggingFaceProvider.cjs");

// The single configured-provider registry. Each call returns isolated instances;
// a diagnostic run never mutates the live manager's health or routing snapshot.
function createRegisteredProviders() {
  const providers = [new OllamaProvider(), new HuggingFaceProvider()];
  if (process.env.GROQ_ENABLED === "true") {
    providers.push(new GroqProvider());
  }
  return providers;
}

module.exports = { createRegisteredProviders };
