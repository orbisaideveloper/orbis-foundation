const { createAuthenticatedUserMiddleware } = require("../../admin-auth.cjs");
const { createMayaAuthorization } = require("./MayaAuthorization.cjs");
const { createReportStore } = require("./MayaReports.cjs");

const issuer = "https://aqcwhqdzniruvoqwfsij.supabase.co";
const androidOrigin = "https://localhost";
const membershipUrl = issuer + "/functions/v1/orbis-maya-access";

function publicKey(value) {
  if (typeof value !== "string" || /\s/u.test(value)) return false;
  if (value.startsWith("sb_publishable_")) return value.length >= 24 && value.length <= 256;
  try {
    const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString());
    return claims.role === "anon";
  } catch { return false; }
}
function productKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32,256}$/u.test(value) &&
    !value.startsWith("sb_secret_") && !value.startsWith("sb_publishable_");
}
function centralOptions(env) {
  if (!publicKey(env.MAYA_CENTRAL_PUBLISHABLE_KEY) || !productKey(env.MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY)) return null;
  return {
    SUPABASE_URL: issuer,
    MAYA_MEMBERSHIP_URL: membershipUrl,
    MAYA_MEMBERSHIP_SOURCE_PROJECT_ID: "orbis-admin",
    MAYA_MEMBERSHIP_SERVICE_KEY: env.MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY,
  };
}
function origins(env) {
  return [...new Set([...(env.MAYA_ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean), androidOrigin])];
}

// The existing Foundation middleware remains the default for other routes.
// Central mode is opt-in for Maya alone and fails closed, never falling back.
function createMayaRuntime({ env = process.env, legacyAuth, makeAuth = createAuthenticatedUserMiddleware,
  makePolicy = createMayaAuthorization, makeReports = createReportStore } = {}) {
  if (env.MAYA_CENTRAL_AUTH !== "enabled") return {
    authMiddleware: legacyAuth, authorizeCapability: makePolicy({ env }), reportStore: makeReports(env),
  };
  const config = centralOptions(env);
  if (!config) return { allowedOrigins: [], requireLiveSession: true };
  return {
    authMiddleware: makeAuth({ resolveConfiguration: () => ({
      supabaseUrl: issuer, supabaseAnonKey: env.MAYA_CENTRAL_PUBLISHABLE_KEY,
    }) }),
    authorizeCapability: makePolicy({ env: config }),
    reportStore: makeReports({ ...env, SUPABASE_URL: issuer }),
    requireLiveSession: true,
    allowedOrigins: origins(env),
  };
}

module.exports = { createMayaRuntime };
