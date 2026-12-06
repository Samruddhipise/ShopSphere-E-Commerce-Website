const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");

const AUTH_COOKIE_NAME = "shopsphere_token";

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    const err = new Error("Server authentication configuration error: JWT_SECRET is missing or too short.");
    err.statusCode = 500;
    throw err;
  }
  return secret;
}

function getAuthCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000
  };
}

function extractToken(req) {
  if (req.cookies && req.cookies[AUTH_COOKIE_NAME]) {
    return req.cookies[AUTH_COOKIE_NAME];
  }
  const authHeader = req.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

/**
 * Signs a JWT containing the user ID and role.
 */
function signAuthToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

/**
 * Requires a valid JWT cookie (or Bearer token) and active user record in MySQL.
 */
async function authenticate(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication required. Please log in to continue."
      });
    }

    let payload;
    try {
      payload = jwt.verify(token, getJwtSecret());
    } catch (_err) {
      return res.status(401).json({
        success: false,
        message: "Your session has expired or is invalid. Please log in again."
      });
    }

    const [rows] = await pool.query(
      "SELECT id, full_name, email, phone, role, is_active, created_at, updated_at FROM users WHERE id = ? LIMIT 1",
      [payload.sub]
    );

    const user = rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({
        success: false,
        message: "Account not found or deactivated. Please log in again."
      });
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Attaches req.user if a valid token exists, or sets req.user = null for guest browsing.
 */
async function optionalAuthenticate(req, _res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      req.user = null;
      return next();
    }
    const payload = jwt.verify(token, getJwtSecret());
    const [rows] = await pool.query(
      "SELECT id, full_name, email, phone, role, is_active, created_at, updated_at FROM users WHERE id = ? LIMIT 1",
      [payload.sub]
    );
    req.user = rows[0] && rows[0].is_active ? rows[0] : null;
  } catch (_err) {
    req.user = null;
  }
  return next();
}

/**
 * Role-based authorization middleware (e.g., authorizeRoles("admin")).
 */
function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required."
      });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. You do not have permission to perform this action."
      });
    }
    return next();
  };
}

module.exports = {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  signAuthToken,
  authenticate,
  optionalAuthenticate,
  authorizeRoles
};
