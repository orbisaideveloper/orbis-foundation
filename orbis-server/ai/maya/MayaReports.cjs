const { Pool } = require("pg");
const { createHash } = require("node:crypto");

const issuer = "https://aqcwhqdzniruvoqwfsij.supabase.co";
const version = "maya.report.v1";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const capabilities = new Set(["general.chat", "dream.analysis", "astro.interpretation"]);
const reasons = new Set(["unsafe", "abuse", "privacy", "misleading", "other"]);

// Only after the existing middleware has verified this same bearer with Auth.
// The policy service independently checks auth.sessions and echoes the binding.
function liveSession(req, userId) {
  try {
    const bearer = req.get("Authorization");
    if (!bearer?.startsWith("Bearer ") || bearer.length > 8200) return null;
    const claims = JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString());
    if (claims.sub !== userId || claims.iss !== issuer + "/auth/v1" || claims.role !== "authenticated" ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000 ||
        typeof claims.session_id !== "string" || !uuid.test(claims.session_id)) return null;
    return claims.session_id;
  } catch { return null; }
}

function hasExactKeys(body, keys) {
  return Object.keys(body).length === keys.length && keys.every(key => Object.hasOwn(body, key));
}

function parseReport(body, status) {
  if (body?.version !== version || typeof body.responseId !== "string" ||
      !uuid.test(body.responseId) || !capabilities.has(body.capability)) return null;
  const base = ["capability", "responseId", "version"];
  if (status) return hasExactKeys(body, base) ? body : null;
  if (!reasons.has(body.reason)) return null;
  const plain = [...base, "reason"];
  if (hasExactKeys(body, plain)) return body;
  if (!hasExactKeys(body, [...plain, "consent", "excerpt"]) || body.consent !== true || typeof body.excerpt !== "string" ||
      !body.excerpt.trim() || body.excerpt.length > 500 ||
      /[\p{Cc}\p{Cf}]/u.test(body.excerpt)) return null;
  return { ...body, excerpt:body.excerpt.trim() };
}

function createReportStore(env = process.env, Database = Pool) {
  if (env.MAYA_REPORTS !== "enabled" || env.SUPABASE_URL !== issuer ||
      !env.MAYA_REPORT_DATABASE_URL) return undefined;
  if (!URL.canParse(env.MAYA_REPORT_DATABASE_URL)) return undefined;
  const url = new URL(env.MAYA_REPORT_DATABASE_URL);
  if (url.protocol !== "postgresql:" || url.search || url.hash || !url.hostname ||
      !url.username || !url.password || url.pathname.length < 2) return undefined;
  const db = new Database({ connectionString:url.href, ssl:{rejectUnauthorized:true}, max:3,
    connectionTimeoutMillis:3000, statement_timeout:4000, query_timeout:5000 });
  db.on("error", () => { /* Never serialize connection errors with credentials. */ });
  return async function execute(userId, capability, input) {
    const owner = createHash("sha256").update(["orbis-maya",issuer,userId].join("|")).digest("hex");
    const args = [owner, capability, input?.responseId ?? null, input?.reason ?? null, input?.excerpt ?? null];
    const {rows} = await db.query(`select trusted,
      case when trusted then maya_safety.intake($1,$2,$3,$4,$5) end as result
      from (select current_user='maya_report_api' and session_user='maya_report_api' as trusted) role_check`, args);
    if (rows[0]?.trusted !== true) throw new Error("Invalid moderation database role");
    const value = rows[0].result;
    if (!input && typeof value === "string" && uuid.test(value)) return value;
    if (input && value === null) return null;
    if (input && typeof value?.id === "string" && uuid.test(value.id) &&
        ["queued","reviewed"].includes(value.state)) return {id:value.id,state:value.state};
    throw new Error("Invalid moderation receipt");
  };
}

module.exports = { createReportStore, liveSession, parseReport, version };
