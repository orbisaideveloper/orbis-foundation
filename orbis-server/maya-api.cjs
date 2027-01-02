const reports = require("./ai/maya/MayaReports.cjs");
const express = require("express");
const { runWithTrace, currentTrace, logEvent, safeCode } = require("./ai/maya/MayaDiagnostics.cjs");
const { validateMayaRequest, MAYA_CONTRACT_VERSION } = require("./ai/maya/MayaContract.cjs");
const { generateMayaResult } = require("./ai/maya/MayaService.cjs");

function sendFailure(res, status, code) {
  return res.status(status).json({
    version: MAYA_CONTRACT_VERSION, success: false, error: { code },
  });
}

function deadline(operation, timeoutMs) {
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("MAYA_TIMEOUT")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

function routeFailure(status, code) {
  return { failure: { status, code } };
}

function validateMayaRoute(req, reportStore, requireLiveSession) {
  const userId = req.publicUser?.id;
  if (typeof userId !== "string" || !userId) return routeFailure(401, "MAYA_AUTH_REQUIRED");
  const reporting = req.path !== "/request";
  const opt = req.get("X-Maya-Receipt");
  if (opt !== undefined && (reporting || opt !== "v1"))
    return routeFailure(400, "MAYA_RECEIPT_INVALID");
  const protectedMode = reporting || opt === "v1";
  if (protectedMode && !reportStore) return routeFailure(503, "MAYA_REPORT_UNAVAILABLE");
  const scopedSession = protectedMode || requireLiveSession;
  const sessionId = scopedSession && reports.liveSession(req, userId);
  if (scopedSession && !sessionId) return routeFailure(401, "MAYA_AUTH_REQUIRED");
  const payload = validateMayaPayload(req, reporting);
  if (payload.failure) return payload;
  return { userId, reporting, protectedMode, sessionId, ...payload };
}

function validateMayaPayload(req, reporting) {
  const report = reporting && reports.parseReport(req.body, req.path === "/report/status");
  if (reporting && !report) return routeFailure(400, "MAYA_REPORT_INVALID");
  const validation = reporting ? { valid: true, data: report } : validateMayaRequest(req.body);
  if (!validation.valid) {
    let status = 400;
    if (validation.code === "MAYA_REQUEST_TOO_LARGE") status = 413;
    else if (validation.code === "MAYA_ASTRO_NOT_READY") status = 503;
    return routeFailure(status, validation.code);
  }
  return { report, validation };
}

function admitMayaRequest({ userId, now, buckets, busyUsers, windowMs, maxUsers, maxRequests, maxConcurrent }) {
  for (const [id, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(id);
  }
  const bucket = buckets.get(userId) || { count: 0, resetAt: now + windowMs };
  if (!buckets.has(userId) && buckets.size >= maxUsers) return routeFailure(503, "MAYA_BUSY");
  bucket.count += 1;
  buckets.set(userId, bucket);
  if (bucket.count > maxRequests) {
    return {
      ...routeFailure(429, "MAYA_RATE_LIMITED"),
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  if (busyUsers.has(userId) || busyUsers.size >= maxConcurrent) return routeFailure(429, "MAYA_BUSY");
  busyUsers.add(userId);
  return {};
}

function sendAdmissionFailure(res, admission) {
  if (admission.retryAfter !== undefined) res.set("Retry-After", String(admission.retryAfter));
  return sendFailure(res, admission.failure.status, admission.failure.code);
}

async function sendMayaReport(res, userId, report, reportStore) {
  const receipt = await reportStore(userId, report.capability, report);
  if (!receipt) return sendFailure(res, 404, "MAYA_REPORT_NOT_FOUND");
  return res.json({ version: reports.version, success: true, report: receipt });
}

async function sendMayaGeneration(res, { pending, timeoutMs, protectedMode, reportStore, userId, validation }) {
  const result = await deadline(() => pending, timeoutMs);
  const responseId = protectedMode ? await reportStore(userId, validation.data.capability) : undefined;
  return res.json({
    ...(responseId ? { responseId } : {}),
    version: MAYA_CONTRACT_VERSION, success: true,
    capability: validation.data.capability, language: validation.data.language, result,
  });
}

function sendMayaProcessingFailure(res, reporting, error) {
  if (reporting && error?.code === "P0429") return sendFailure(res, 429, "MAYA_RATE_LIMITED");
  logEvent("request.failed", { phase: currentTrace().phase, code: safeCode(error) });
  if (currentTrace().phase === "provider" && error?.code === "PROVIDER_UNAVAILABLE_429") {
    res.set("Retry-After", "60");
    return sendFailure(res, 429, "MAYA_RATE_LIMITED");
  }
  const timedOut = error?.message === "MAYA_TIMEOUT" || error?.code === "PROVIDER_TIMEOUT" || error?.code === "MAYA_POLICY_TIMEOUT";
  return sendFailure(res, timedOut ? 504 : 503, timedOut ? "MAYA_TIMEOUT" : "MAYA_SERVICE_UNAVAILABLE");
}

function createMayaRouter({
  authMiddleware,
  providerManager,
  authorizeCapability,
  reportStore,
  requireLiveSession = false,
  allowedOrigins = (process.env.MAYA_ALLOWED_ORIGINS || "").split(",").map((item) => item.trim()).filter(Boolean),
  clock = () => Date.now(),
  timeoutMs = 60_000,
  policyTimeoutMs = 8_000,
  maxRequests = 10,
  maxUsers = 1000,
  maxConcurrent = 20,
} = {}) {
  const router = express.Router();
  const origins = new Map(allowedOrigins.map((origin) => [origin, origin]));
  const buckets = new Map();
  const busyUsers = new Set();
  const windowMs = 60_000;

  router.use((req, res, next) => runWithTrace(() => {
    const trace = currentTrace();
    trace.phase = "auth";
    res.set("X-Request-ID", trace.id);
    res.set("Access-Control-Expose-Headers", "X-Request-ID");
    logEvent("request.start");
    // finish callbacks can run outside the request's async context.
    res.once("finish", () => {
      logEvent("request.finish", { status: res.statusCode,
        durationMs: Date.now() - trace.startedAt, phase: trace.phase }, trace);
    });
    next();
  }));

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    res.vary("Origin");
    const allowedOrigin = origins.get(req.get("Origin"));
    if (!allowedOrigin) return sendFailure(res, 403, "MAYA_ORIGIN_DENIED");
    res.set("Access-Control-Allow-Origin", allowedOrigin);
    if (req.method === "OPTIONS") {
      res.set("Access-Control-Allow-Methods", "POST");
      res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Maya-Receipt");
      return res.status(204).end();
    }
    if (req.method !== "POST" || !["/request", "/report", "/report/status"].includes(req.path)) {
      return sendFailure(res, 404, "MAYA_ROUTE_NOT_FOUND");
    }
    if (typeof authorizeCapability !== "function" || typeof authMiddleware !== "function") {
      return sendFailure(res, 503, "MAYA_AUTHORIZATION_UNAVAILABLE");
    }
    return next();
  });

  const parseGeneration = express.json({ limit: "2mb", strict: true });
  const parseSafety = express.json({ limit: "8kb", strict: true });
  router.post(["/request", "/report", "/report/status"], (req, res, next) =>
    (req.path === "/request" ? parseGeneration : parseSafety)(req,res,next), (req, res, next) => {
    if (!req.is("application/json")) return sendFailure(res, 415, "MAYA_JSON_REQUIRED");
    return authMiddleware(req, res, next);
  }, async (req, res) => {
    const validated = validateMayaRoute(req, reportStore, requireLiveSession);
    if (validated.failure) {
      return sendFailure(res, validated.failure.status, validated.failure.code);
    }
    const { userId, reporting, protectedMode, sessionId, report, validation } = validated;
    const admission = admitMayaRequest({
      userId, now: clock(), buckets, busyUsers, windowMs, maxUsers, maxRequests, maxConcurrent,
    });
    if (admission.failure) return sendAdmissionFailure(res, admission);
    let providerStarted = false;
    try {
      logEvent("auth.accepted", { capability: validation.data.capability });
      currentTrace().phase = "policy";
      logEvent("policy.start", { capability: validation.data.capability });
      const authorized = await deadline(
        () => authorizeCapability({ userId, projectId: "orbis-maya", capability: validation.data.capability, ...(sessionId ? { sessionId } : {}) }),
        policyTimeoutMs,
      );
      if (authorized !== true) {
        logEvent("policy.denied");
        return sendFailure(res, 403, "MAYA_CAPABILITY_DENIED");
      }
      logEvent("policy.allowed");
      if (reporting) return await sendMayaReport(res, userId, report, reportStore);
      currentTrace().phase = "provider";
      const pending = Promise.resolve().then(() => generateMayaResult(providerManager, validation.data));
      providerStarted = true;
      // Keep the slot until underlying provider work settles, even after an HTTP timeout.
      void pending.then(() => busyUsers.delete(userId), () => busyUsers.delete(userId));
      return await sendMayaGeneration(res, { pending, timeoutMs, protectedMode, reportStore, userId, validation });
    } catch (error) {
      return sendMayaProcessingFailure(res, reporting, error);
    } finally {
      if (!providerStarted) busyUsers.delete(userId);
    }
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return sendFailure(res, error?.type === "entity.too.large" ? 413 : 400, "MAYA_INPUT_INVALID");
  });
  return router;
}

module.exports = { createMayaRouter };
