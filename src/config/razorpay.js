const crypto = require("crypto");
const Razorpay = require("razorpay");

const DEFAULT_TIMEOUT_MINUTES = 15;

let testClientOverride = null;

function getCredentials() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || "").trim();
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
  return { keyId, keySecret, webhookSecret };
}

function getRazorpayConfigStatus() {
  const { keyId, keySecret, webhookSecret } = getCredentials();
  const liveKeyDetected = /^rzp_live_/i.test(keyId);
  const validTestKey = /^rzp_test_[A-Za-z0-9]+$/.test(keyId);
  const configured = Boolean(!liveKeyDetected && validTestKey && keySecret.length >= 8);

  return {
    configured: Boolean(testClientOverride || configured),
    test_mode: true,
    live_key_blocked: liveKeyDetected,
    webhook_configured: Boolean(webhookSecret.length >= 8),
    timeout_minutes: DEFAULT_TIMEOUT_MINUTES
  };
}

/**
 * Returns a configured Razorpay SDK instance guaranteed to use TEST MODE only.
 */
function getRazorpayClient() {
  if (testClientOverride) {
    return testClientOverride;
  }

  const { keyId, keySecret } = getCredentials();
  if (/^rzp_live_/i.test(keyId)) {
    const err = new Error("Live Razorpay keys are blocked. Only TEST MODE keys (rzp_test_*) are permitted.");
    err.statusCode = 500;
    throw err;
  }
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || keySecret.length < 8) {
    const err = new Error(
      "Razorpay Test Mode credentials are not configured yet. Set RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET in your .env file."
    );
    err.statusCode = 503;
    err.code = "RAZORPAY_NOT_CONFIGURED";
    throw err;
  }

  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
}

function getPublicTestKeyId() {
  const { keyId } = getCredentials();
  if (/^rzp_live_/i.test(keyId)) return "";
  return keyId;
}

/**
 * Constant-time HMAC-SHA256 verification of Razorpay checkout callback signature.
 */
function verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature, secretOverride }) {
  const secret = secretOverride || getCredentials().keySecret;
  if (!secret || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(String(razorpay_signature).trim(), "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Constant-time HMAC-SHA256 verification of raw-body Razorpay webhook signature.
 */
function verifyWebhookSignature({ rawBody, signature, secretOverride }) {
  const secret = secretOverride || getCredentials().webhookSecret;
  if (!secret || !rawBody || !signature) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(String(signature).trim(), "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function _setRazorpayClientForTest(client) {
  testClientOverride = client;
}

module.exports = {
  DEFAULT_TIMEOUT_MINUTES,
  getRazorpayConfigStatus,
  getRazorpayClient,
  getPublicTestKeyId,
  verifyPaymentSignature,
  verifyWebhookSignature,
  _setRazorpayClientForTest
};
