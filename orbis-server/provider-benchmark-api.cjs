const express = require("express");
const { REQUIRED_ADMIN_EMAIL } = require("./admin-auth.cjs");
const { createProviderBenchmark } = require("./ai/benchmark/ProviderBenchmark.cjs");

function configuredOwner(req) {
  return req.publicUser?.email === REQUIRED_ADMIN_EMAIL &&
    req.publicVerifiedContact?.emailVerified === true &&
    (process.env.ADMIN_EMAIL_ALLOWLIST || "").split(",").map((email) => email.trim()).includes(REQUIRED_ADMIN_EMAIL);
}

function createProviderBenchmarkRouter({
  authMiddleware,
  benchmark = createProviderBenchmark(),
  ownerCheck = configuredOwner,
}) {
  const router = express.Router();
  router.use(authMiddleware, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!ownerCheck(req)) return res.status(403).json({ message: "Foundation owner access required" });
    return next();
  });
  router.get("/", (_req, res) => res.json(benchmark.status()));
  router.post("/", (req, res) => {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 2 || typeof body.suiteId !== "string" || !Array.isArray(body.providers)) {
      return res.status(400).json({ message: "Only a registered suite and provider names are accepted" });
    }
    const result = benchmark.start(body);
    if (result.error) {
      return res.status(result.error === "BENCHMARK_BUSY" ? 409 : 400).json({ message: result.error });
    }
    return res.status(202).json(result);
  });
  return router;
}

module.exports = { createProviderBenchmarkRouter };
