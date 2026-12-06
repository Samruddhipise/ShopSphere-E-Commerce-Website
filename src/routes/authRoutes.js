const express = require("express");
const rateLimit = require("express-rate-limit");
const authController = require("../controllers/authController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

// Strict rate limiter for login attempts (blocks repeated failed attempts)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many failed login attempts. Please wait 15 minutes and try again."
  }
});

// Rate limiter for registration to prevent automated account spam
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many registration attempts from this IP. Please try again later."
  }
});

router.get("/csrf-token", authController.getCsrfToken);
router.post("/register", registerLimiter, verifyCsrf, authController.register);
router.post("/login", loginLimiter, verifyCsrf, authController.login);
router.post("/logout", verifyCsrf, authController.logout);

router.get("/me", authenticate, authController.getMe);
router.put("/profile", authenticate, verifyCsrf, authController.updateProfile);
router.put("/change-password", authenticate, verifyCsrf, authController.changePassword);

module.exports = router;
