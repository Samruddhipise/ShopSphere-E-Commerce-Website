const bcrypt = require("bcryptjs");
const { pool } = require("../config/db");
const {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  signAuthToken
} = require("../middleware/authMiddleware");
const {
  CSRF_COOKIE_NAME,
  ensureCsrfCookie
} = require("../middleware/csrfMiddleware");
const {
  validateEmail,
  validateMobile,
  validateFullName,
  validatePasswordStrength
} = require("../utils/validators");

const BCRYPT_ROUNDS = 12;

function sanitizeUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    mobile: row.phone,
    role: row.role,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function setSessionCookies(req, res, user) {
  const token = signAuthToken(user);
  res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());
  const csrfToken = ensureCsrfCookie(req, res, true);
  return csrfToken;
}

/**
 * GET /api/auth/csrf-token
 */
function getCsrfToken(req, res) {
  const csrfToken = ensureCsrfCookie(req, res, false);
  res.json({
    success: true,
    csrfToken
  });
}

/**
 * POST /api/auth/register
 */
async function register(req, res, next) {
  try {
    const fullNameCheck = validateFullName(req.body.full_name);
    if (!fullNameCheck.valid) {
      return res.status(400).json({ success: false, message: fullNameCheck.message });
    }

    const emailCheck = validateEmail(req.body.email);
    if (!emailCheck.valid) {
      return res.status(400).json({ success: false, message: emailCheck.message });
    }

    const mobileCheck = validateMobile(req.body.mobile ?? req.body.phone);
    if (!mobileCheck.valid) {
      return res.status(400).json({ success: false, message: mobileCheck.message });
    }

    const password = String(req.body.password || "");
    const confirmPassword = String(req.body.confirm_password || "");

    const strengthCheck = validatePasswordStrength(password);
    if (!strengthCheck.valid) {
      return res.status(400).json({ success: false, message: strengthCheck.message });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Password and confirm password do not match."
      });
    }

    const [existing] = await pool.query(
      "SELECT id FROM users WHERE email = ? LIMIT 1",
      [emailCheck.value]
    );
    if (existing.length > 0) {
      return res.status(409).json({
        success: false,
        message: "An account with this email address already exists."
      });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const [result] = await pool.query(
      "INSERT INTO users (full_name, email, password_hash, role, phone) VALUES (?, ?, ?, 'customer', ?)",
      [fullNameCheck.value, emailCheck.value, passwordHash, mobileCheck.value]
    );

    const [createdRows] = await pool.query(
      "SELECT id, full_name, email, phone, role, created_at, updated_at FROM users WHERE id = ? LIMIT 1",
      [result.insertId]
    );

    const user = createdRows[0];
    const csrfToken = setSessionCookies(req, res, user);

    return res.status(201).json({
      success: true,
      message: "Account created successfully! Welcome to ShopSphere.",
      user: sanitizeUser(user),
      csrfToken
    });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "An account with this email address already exists."
      });
    }
    return next(err);
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res, next) {
  try {
    const emailCheck = validateEmail(req.body.email);
    const password = String(req.body.password || "");

    if (!emailCheck.valid || !password) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address and password."
      });
    }

    const [rows] = await pool.query(
      "SELECT id, full_name, email, password_hash, phone, role, is_active, created_at, updated_at FROM users WHERE email = ? LIMIT 1",
      [emailCheck.value]
    );

    const user = rows[0];
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password."
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "This account is deactivated. Please contact support."
      });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password."
      });
    }

    const csrfToken = setSessionCookies(req, res, user);

    return res.json({
      success: true,
      message: `Welcome back, ${user.full_name}!`,
      user: sanitizeUser(user),
      csrfToken
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/logout
 */
function logout(req, res) {
  const cookieOpts = getAuthCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: cookieOpts.httpOnly,
    sameSite: cookieOpts.sameSite,
    secure: cookieOpts.secure,
    path: cookieOpts.path
  });

  const csrfToken = ensureCsrfCookie(req, res, true);

  return res.json({
    success: true,
    message: "You have been logged out securely.",
    csrfToken
  });
}

/**
 * GET /api/auth/me
 */
function getMe(req, res) {
  const csrfToken = ensureCsrfCookie(req, res, false);
  return res.json({
    success: true,
    user: sanitizeUser(req.user),
    csrfToken
  });
}

/**
 * PUT /api/auth/profile
 */
async function updateProfile(req, res, next) {
  try {
    const fullNameCheck = validateFullName(req.body.full_name);
    if (!fullNameCheck.valid) {
      return res.status(400).json({ success: false, message: fullNameCheck.message });
    }

    const mobileCheck = validateMobile(req.body.mobile ?? req.body.phone);
    if (!mobileCheck.valid) {
      return res.status(400).json({ success: false, message: mobileCheck.message });
    }

    await pool.query(
      "UPDATE users SET full_name = ?, phone = ? WHERE id = ?",
      [fullNameCheck.value, mobileCheck.value, req.user.id]
    );

    const [rows] = await pool.query(
      "SELECT id, full_name, email, phone, role, created_at, updated_at FROM users WHERE id = ? LIMIT 1",
      [req.user.id]
    );

    return res.json({
      success: true,
      message: "Profile updated successfully.",
      user: sanitizeUser(rows[0])
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/auth/change-password
 */
async function changePassword(req, res, next) {
  try {
    const currentPassword = String(req.body.current_password || "");
    const newPassword = String(req.body.new_password || "");
    const confirmPassword = String(req.body.confirm_password || "");

    if (!currentPassword) {
      return res.status(400).json({
        success: false,
        message: "Please enter your current password."
      });
    }

    const strengthCheck = validatePasswordStrength(newPassword);
    if (!strengthCheck.valid) {
      return res.status(400).json({ success: false, message: strengthCheck.message });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "New password and confirm password do not match."
      });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: "New password must be different from your current password."
      });
    }

    const [rows] = await pool.query(
      "SELECT id, password_hash, role FROM users WHERE id = ? LIMIT 1",
      [req.user.id]
    );

    const user = rows[0];
    if (!user) {
      return res.status(404).json({ success: false, message: "User account not found." });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Current password is incorrect."
      });
    }

    const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await pool.query("UPDATE users SET password_hash = ? WHERE id = ?", [newHash, user.id]);

    const csrfToken = setSessionCookies(req, res, user);

    return res.json({
      success: true,
      message: "Password changed successfully.",
      csrfToken
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getCsrfToken,
  register,
  login,
  logout,
  getMe,
  updateProfile,
  changePassword
};
