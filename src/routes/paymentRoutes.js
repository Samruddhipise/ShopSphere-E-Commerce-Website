const express = require("express");
const paymentController = require("../controllers/paymentController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

// Server-to-server webhook verified strictly via raw-body HMAC signature (X-Razorpay-Signature)
router.post("/razorpay/webhook", paymentController.handleRazorpayWebhook);

// Customer-initiated payment actions require JWT session + CSRF protection
router.post("/razorpay/create-order", authenticate, verifyCsrf, paymentController.createRazorpayOrder);
router.post("/razorpay/verify", authenticate, verifyCsrf, paymentController.verifyRazorpayPayment);
router.post("/razorpay/fail", authenticate, verifyCsrf, paymentController.recordPaymentFailure);
router.post("/razorpay/cancel", authenticate, verifyCsrf, paymentController.recordPaymentCancellation);

module.exports = router;
