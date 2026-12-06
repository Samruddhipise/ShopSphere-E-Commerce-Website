const crypto = require("crypto");

const CSRF_COOKIE_NAME = "shopsphere_csrf";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function getCsrfCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: false, // Must be readable by same-origin client JS for double-submit header
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000
  };
}

/**
 * Issues (or reuses) a cryptographically random CSRF token stored in a SameSite cookie.
 */
function ensureCsrfCookie(req, res, forceRotate = false) {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  if (!forceRotate && typeof existing === "string" && /^[a-f0-9]{64}$/.test(existing)) {
    return existing;
  }
  const token = crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
  return token;
}

/**
 * Verifies Double-Submit Cookie CSRF token and Origin/Referer for mutating requests.
 */
function verifyCsrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // Defense-in-depth: validate Origin if present in browser requests
  const origin = req.get("origin");
  const expectedOrigin = process.env.CORS_ORIGIN;
  if (origin && expectedOrigin && expectedOrigin !== "*" && origin !== expectedOrigin) {
    return res.status(403).json({
      success: false,
      message: "Cross-origin request blocked by CSRF protection."
    });
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.get("x-csrf-token");

  if (!cookieToken || !headerToken || typeof cookieToken !== "string" || typeof headerToken !== "string") {
    return res.status(403).json({
      success: false,
      message: "Missing CSRF token. Please refresh the page and try again."
    });
  }

  const cookieBuf = Buffer.from(cookieToken, "utf8");
  const headerBuf = Buffer.from(headerToken, "utf8");

  if (cookieBuf.length !== headerBuf.length || !crypto.timingSafeEqual(cookieBuf, headerBuf)) {
    return res.status(403).json({
      success: false,
      message: "Invalid CSRF token. Please refresh the page and try again."
    });
  }

  return next();
}

module.exports = {
  CSRF_COOKIE_NAME,
  ensureCsrfCookie,
  verifyCsrf
};
