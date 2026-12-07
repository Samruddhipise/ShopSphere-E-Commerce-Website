const { pool } = require("../config/db");
const {
  DEFAULT_TIMEOUT_MINUTES,
  getRazorpayConfigStatus,
  getRazorpayClient,
  getPublicTestKeyId,
  verifyPaymentSignature,
  verifyWebhookSignature
} = require("../config/razorpay");
const { roundMoney, parsePositiveInt } = require("../utils/cartWishlistHelper");
const {
  generateOrderNumber,
  fetchFullOrderForUser,
  parseOrderAddressRequest,
  resolveShippingSnapshot,
  lockAndValidateCartForOrder,
  insertOrderItems
} = require("./orderController");

const ALLOWED_CHANNELS = new Set(["upi", "card", "netbanking", "wallet", "all"]);

/**
 * Shared atomic, idempotent payment verification & confirmation finalizer.
 * Deducts inventory, sets order status='confirmed' & payment_status='paid',
 * marks payments.status='paid', and clears customer's cart ONLY after verified payment.
 */
async function finalizeVerifiedRazorpayPayment({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature = null,
  webhookEventId = null,
  paidChannel = null,
  verifiedAmountPaise = null,
  expectedUserId = null
}) {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Idempotency guard for replay webhook event IDs
    if (webhookEventId) {
      const [evtRows] = await conn.query(
        "SELECT id, order_id, user_id FROM payments WHERE razorpay_event_id = ? LIMIT 1",
        [webhookEventId]
      );
      if (evtRows.length > 0) {
        await conn.rollback();
        const existingOrder = await fetchFullOrderForUser(pool, evtRows[0].user_id, evtRows[0].order_id);
        return { ok: true, idempotent: true, order: existingOrder };
      }
    }

    const [payRows] = await conn.query(
      "SELECT * FROM payments WHERE razorpay_order_id = ? LIMIT 1 FOR UPDATE",
      [razorpayOrderId]
    );
    if (!payRows.length) {
      await conn.rollback();
      return { ok: false, statusCode: 404, message: "Payment session not found." };
    }

    const payment = payRows[0];
    if (expectedUserId && Number(payment.user_id) !== Number(expectedUserId)) {
      await conn.rollback();
      return { ok: false, statusCode: 404, message: "Payment session not found for your account." };
    }

    const [orderRows] = await conn.query(
      "SELECT * FROM orders WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE",
      [payment.order_id, payment.user_id]
    );
    if (!orderRows.length) {
      await conn.rollback();
      return { ok: false, statusCode: 404, message: "Associated order not found." };
    }
    const order = orderRows[0];

    // Prevent duplicate payment processing
    if (payment.status === "paid" || order.payment_status === "paid") {
      if (webhookEventId && !payment.razorpay_event_id) {
        await conn.query("UPDATE payments SET razorpay_event_id = ? WHERE id = ?", [webhookEventId, payment.id]);
      }
      await conn.commit();
      const existingOrder = await fetchFullOrderForUser(pool, order.user_id, order.id);
      return { ok: true, idempotent: true, order: existingOrder };
    }

    // Verify paid amount if provided by Razorpay payload (in paise)
    const expectedPaise = Math.round(Number(order.total_amount) * 100);
    if (verifiedAmountPaise !== null && Number(verifiedAmountPaise) !== expectedPaise) {
      await conn.query(
        "UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ?",
        [`Amount mismatch (expected ${expectedPaise}, got ${verifiedAmountPaise})`, payment.id]
      );
      await conn.query("UPDATE orders SET payment_status = 'failed' WHERE id = ?", [order.id]);
      await conn.commit();
      return {
        ok: false,
        statusCode: 400,
        message: "Verified payment amount does not match the order total."
      };
    }

    // Check and deduct inventory ONLY if not already deducted
    if (!order.stock_deducted) {
      const [itemRows] = await conn.query(
        "SELECT product_id, product_name, quantity FROM order_items WHERE order_id = ? ORDER BY product_id ASC",
        [order.id]
      );

      if (!itemRows.length) {
        await conn.rollback();
        return { ok: false, statusCode: 400, message: "Order contains no items." };
      }

      const productIds = itemRows.map((it) => Number(it.product_id));
      const placeholders = productIds.map(() => "?").join(", ");
      const [productRows] = await conn.query(
        `SELECT id, name, stock_quantity, is_available FROM products WHERE id IN (${placeholders}) ORDER BY id ASC FOR UPDATE`,
        productIds
      );
      const prodMap = new Map(productRows.map((p) => [Number(p.id), p]));

      for (const item of itemRows) {
        const prod = prodMap.get(Number(item.product_id));
        if (!prod || !prod.is_available || Number(prod.stock_quantity) < Number(item.quantity)) {
          const reason = `Insufficient stock during payment confirmation for "${item.product_name}".`;
          await conn.query(
            "UPDATE payments SET status = 'failed', razorpay_payment_id = ?, failure_reason = ? WHERE id = ?",
            [razorpayPaymentId || null, reason, payment.id]
          );
          await conn.query(
            "UPDATE orders SET status = 'cancelled', payment_status = 'failed', cancellation_reason = ?, cancelled_at = CURRENT_TIMESTAMP WHERE id = ?",
            [reason, order.id]
          );
          await conn.commit();
          return {
            ok: false,
            statusCode: 409,
            message: `${reason} Your order was not confirmed.`
          };
        }
      }

      for (const item of itemRows) {
        const [deductRes] = await conn.query(
          "UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ? AND is_available = TRUE AND stock_quantity >= ?",
          [Number(item.quantity), Number(item.product_id), Number(item.quantity)]
        );
        if (deductRes.affectedRows !== 1) {
          throw new Error(`Stock conflict for product ID ${item.product_id}`);
        }
      }
    }

    await conn.query(
      `UPDATE payments
       SET status = 'paid',
           payment_channel = COALESCE(?, payment_channel),
           razorpay_payment_id = COALESCE(?, razorpay_payment_id),
           razorpay_signature = COALESCE(?, razorpay_signature),
           razorpay_event_id = COALESCE(?, razorpay_event_id),
           failure_reason = NULL,
           verified_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [paidChannel, razorpayPaymentId, razorpaySignature, webhookEventId, payment.id]
    );

    await conn.query(
      `UPDATE orders
       SET status = 'confirmed',
           payment_status = 'paid',
           stock_deducted = TRUE,
           cancellation_reason = NULL,
           cancelled_at = NULL
       WHERE id = ?`,
      [order.id]
    );

    // Clear cart ONLY after payment verification & confirmation succeed
    await conn.query("DELETE FROM cart_items WHERE user_id = ?", [order.user_id]);

    await conn.commit();
    const confirmedOrder = await fetchFullOrderForUser(pool, order.user_id, order.id);
    return { ok: true, idempotent: false, order: confirmedOrder };
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    throw err;
  } finally {
    if (conn) conn.release();
  }
}

/**
 * POST /api/payments/razorpay/create-order
 * Creates (or reuses idempotently) a pending order and Razorpay Test Mode order ID.
 * Does NOT deduct stock or clear cart until payment signature/webhook verifies.
 */
async function createRazorpayOrder(req, res, next) {
  const statusInfo = getRazorpayConfigStatus();
  if (statusInfo.live_key_blocked || !statusInfo.configured) {
    return res.status(503).json({
      success: false,
      code: "RAZORPAY_NOT_CONFIGURED",
      message: statusInfo.live_key_blocked
        ? "Live Razorpay keys are blocked. Configure TEST MODE keys (rzp_test_*) in .env."
        : "Razorpay Test Mode keys are not configured yet. Add RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET in .env or select Cash on Delivery."
    });
  }

  const rawChannel = String(req.body.payment_channel || "all").trim().toLowerCase();
  const paymentChannel = ALLOWED_CHANNELS.has(rawChannel) ? rawChannel : "all";

  const rawIdemKey = (req.get("x-idempotency-key") ?? req.body.idempotency_key ?? "").toString().trim();
  let idempotencyKey = null;
  if (rawIdemKey.length > 0) {
    if (rawIdemKey.length < 8 || rawIdemKey.length > 80 || !/^[A-Za-z0-9_\-:.]+$/.test(rawIdemKey)) {
      return res.status(400).json({ success: false, message: "Invalid idempotency key format." });
    }
    idempotencyKey = rawIdemKey;
  }

  const retryOrderId = req.body.retry_order_id ? parsePositiveInt(req.body.retry_order_id) : null;
  if (req.body.retry_order_id !== undefined && !retryOrderId) {
    return res.status(400).json({ success: false, message: "Invalid retry_order_id." });
  }

  const parsedAddr = retryOrderId ? null : parseOrderAddressRequest(req.body);
  if (parsedAddr && !parsedAddr.valid) {
    return res.status(400).json({ success: false, message: parsedAddr.message });
  }

  let razorpayClient;
  try {
    razorpayClient = getRazorpayClient();
  } catch (err) {
    return next(err);
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Retry flow on an existing pending/failed Razorpay order
    if (retryOrderId) {
      const [orderRows] = await conn.query(
        "SELECT * FROM orders WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE",
        [retryOrderId, req.user.id]
      );
      if (!orderRows.length) {
        await conn.rollback();
        return res.status(404).json({ success: false, message: "Order not found for retry." });
      }
      const existingOrder = orderRows[0];
      if (existingOrder.payment_method !== "RAZORPAY" || existingOrder.payment_status === "paid" || existingOrder.status === "cancelled") {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "Only pending or failed Razorpay orders can retry online payment."
        });
      }

      // Re-validate stock for existing order items before opening Razorpay modal
      const [itemRows] = await conn.query(
        "SELECT product_id, product_name, quantity FROM order_items WHERE order_id = ? ORDER BY product_id ASC",
        [existingOrder.id]
      );
      const pids = itemRows.map((i) => Number(i.product_id));
      const ph = pids.map(() => "?").join(", ");
      const [pRows] = await conn.query(
        `SELECT id, name, stock_quantity, is_available FROM products WHERE id IN (${ph}) ORDER BY id ASC FOR UPDATE`,
        pids
      );
      const pMap = new Map(pRows.map((p) => [Number(p.id), p]));
      for (const item of itemRows) {
        const prod = pMap.get(Number(item.product_id));
        if (!prod || !prod.is_available || Number(prod.stock_quantity) < Number(item.quantity)) {
          await conn.rollback();
          return res.status(400).json({
            success: false,
            message: `Cannot retry payment: "${item.product_name}" no longer has sufficient stock.`
          });
        }
      }

      const amountPaise = Math.round(Number(existingOrder.total_amount) * 100);
      const rzpOrder = await razorpayClient.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt: `${existingOrder.order_number}_R${Date.now().toString().slice(-4)}`,
        notes: {
          shop_order_id: String(existingOrder.id),
          order_number: existingOrder.order_number,
          user_id: String(req.user.id),
          mode: "test"
        }
      });

      await conn.query(
        `INSERT INTO payments (order_id, user_id, payment_method, payment_channel, amount, currency, status, razorpay_order_id, expires_at)
         VALUES (?, ?, 'RAZORPAY', ?, ?, 'INR', 'created', ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
        [
          existingOrder.id,
          req.user.id,
          paymentChannel,
          roundMoney(existingOrder.total_amount),
          rzpOrder.id,
          DEFAULT_TIMEOUT_MINUTES
        ]
      );
      await conn.query("UPDATE orders SET payment_status = 'pending' WHERE id = ?", [existingOrder.id]);
      await conn.commit();

      const fullOrder = await fetchFullOrderForUser(pool, req.user.id, existingOrder.id);
      return res.json({
        success: true,
        message: "Payment retry session initialized.",
        order: fullOrder,
        razorpay: {
          key_id: getPublicTestKeyId(),
          order_id: rzpOrder.id,
          amount: amountPaise,
          currency: "INR",
          channel: paymentChannel,
          prefill: {
            name: existingOrder.shipping_name,
            email: req.user.email,
            contact: existingOrder.shipping_phone
          }
        }
      });
    }

    // Standard checkout flow: idempotent lookup first
    if (idempotencyKey) {
      const [existingRows] = await conn.query(
        "SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1 FOR UPDATE",
        [req.user.id, idempotencyKey]
      );
      if (existingRows.length > 0) {
        const existingOrder = existingRows[0];
        if (existingOrder.payment_status === "paid") {
          await conn.rollback();
          const full = await fetchFullOrderForUser(pool, req.user.id, existingOrder.id);
          return res.json({
            success: true,
            already_paid: true,
            message: "Payment has already been verified for this order.",
            order: full
          });
        }
        const [activePay] = await conn.query(
          `SELECT * FROM payments
           WHERE order_id = ? AND status = 'created' AND (expires_at IS NULL OR expires_at > NOW())
           ORDER BY id DESC LIMIT 1`,
          [existingOrder.id]
        );
        if (activePay.length > 0 && activePay[0].razorpay_order_id) {
          await conn.commit();
          const full = await fetchFullOrderForUser(pool, req.user.id, existingOrder.id);
          return res.json({
            success: true,
            reused: true,
            message: "Resumed existing payment session.",
            order: full,
            razorpay: {
              key_id: getPublicTestKeyId(),
              order_id: activePay[0].razorpay_order_id,
              amount: Math.round(Number(existingOrder.total_amount) * 100),
              currency: "INR",
              channel: paymentChannel,
              prefill: {
                name: existingOrder.shipping_name,
                email: req.user.email,
                contact: existingOrder.shipping_phone
              }
            }
          });
        }
      }
    }

    const resolvedAddr = await resolveShippingSnapshot(conn, req.user.id, parsedAddr, Boolean(req.body.save_address));
    if (!resolvedAddr.ok) {
      await conn.rollback();
      return res.status(resolvedAddr.statusCode).json({ success: false, message: resolvedAddr.message });
    }
    const shippingSnapshot = resolvedAddr.snapshot;

    const cartCheck = await lockAndValidateCartForOrder(conn, req.user.id);
    if (!cartCheck.ok) {
      await conn.rollback();
      return res.status(cartCheck.statusCode).json({ success: false, message: cartCheck.message });
    }
    const { verifiedItems, pricing } = cartCheck;
    const amountPaise = Math.round(pricing.finalTotal * 100);
    if (amountPaise < 100) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: "Minimum online payment amount is ₹1." });
    }

    const orderNumber = generateOrderNumber();
    const [orderInsert] = await conn.query(
      `INSERT INTO orders (
         user_id, order_number, original_subtotal, discount_total, delivery_charge, total_amount,
         status, payment_method, payment_status,
         shipping_name, shipping_phone, shipping_address, shipping_landmark,
         shipping_city, shipping_state, shipping_pincode, shipping_address_type,
         idempotency_key, stock_deducted, stock_restored
       ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'RAZORPAY', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, FALSE)`,
      [
        req.user.id,
        orderNumber,
        pricing.originalSubtotal,
        pricing.discountTotal,
        pricing.deliveryCharge,
        pricing.finalTotal,
        shippingSnapshot.full_name,
        shippingSnapshot.mobile_number,
        shippingSnapshot.shipping_address,
        shippingSnapshot.landmark,
        shippingSnapshot.city,
        shippingSnapshot.state,
        shippingSnapshot.pincode,
        shippingSnapshot.address_type,
        idempotencyKey
      ]
    );

    const newOrderId = orderInsert.insertId;
    await insertOrderItems(conn, newOrderId, verifiedItems);

    const rzpOrder = await razorpayClient.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: orderNumber,
      notes: {
        shop_order_id: String(newOrderId),
        order_number: orderNumber,
        user_id: String(req.user.id),
        mode: "test"
      }
    });

    await conn.query(
      `INSERT INTO payments (
         order_id, user_id, payment_method, payment_channel, amount, currency, status, razorpay_order_id, expires_at
       ) VALUES (?, ?, 'RAZORPAY', ?, ?, 'INR', 'created', ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
      [newOrderId, req.user.id, paymentChannel, pricing.finalTotal, rzpOrder.id, DEFAULT_TIMEOUT_MINUTES]
    );

    // Commit pending payment session WITHOUT deducting stock or clearing cart yet
    await conn.commit();
    const createdOrder = await fetchFullOrderForUser(pool, req.user.id, newOrderId);

    return res.status(201).json({
      success: true,
      message: "Razorpay Test Mode payment session created.",
      order: createdOrder,
      razorpay: {
        key_id: getPublicTestKeyId(),
        order_id: rzpOrder.id,
        amount: amountPaise,
        currency: "INR",
        channel: paymentChannel,
        prefill: {
          name: shippingSnapshot.full_name,
          email: req.user.email,
          contact: shippingSnapshot.mobile_number
        }
      }
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * POST /api/payments/razorpay/verify
 * Verifies Razorpay checkout HMAC-SHA256 signature on backend before confirming order & clearing cart.
 */
async function verifyRazorpayPayment(req, res, next) {
  const razorpayOrderId = String(req.body.razorpay_order_id || "").trim();
  const razorpayPaymentId = String(req.body.razorpay_payment_id || "").trim();
  const razorpaySignature = String(req.body.razorpay_signature || "").trim();
  const channel = req.body.payment_channel ? String(req.body.payment_channel).trim().toLowerCase() : null;

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({
      success: false,
      message: "Missing Razorpay payment verification fields."
    });
  }

  const signatureValid = verifyPaymentSignature({
    razorpay_order_id: razorpayOrderId,
    razorpay_payment_id: razorpayPaymentId,
    razorpay_signature: razorpaySignature
  });

  if (!signatureValid) {
    // Mark attempt failed for owner without revealing secrets or clearing cart
    await pool.query(
      `UPDATE payments
       SET status = 'failed', failure_reason = 'Invalid Razorpay payment signature'
       WHERE razorpay_order_id = ? AND user_id = ? AND status <> 'paid'`,
      [razorpayOrderId, req.user.id]
    ).catch(() => {});

    return res.status(400).json({
      success: false,
      message: "Payment signature verification failed. Your order was not confirmed and your cart remains intact."
    });
  }

  try {
    const result = await finalizeVerifiedRazorpayPayment({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      paidChannel: ALLOWED_CHANNELS.has(channel) ? channel : null,
      expectedUserId: req.user.id
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message
      });
    }

    return res.json({
      success: true,
      idempotent: Boolean(result.idempotent),
      message: `Payment verified! Order ${result.order.order_number} confirmed.`,
      order: result.order
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/payments/razorpay/fail
 * Records a failed online payment attempt safely without touching inventory or cart.
 */
async function recordPaymentFailure(req, res, next) {
  const razorpayOrderId = String(req.body.razorpay_order_id || "").trim();
  if (!razorpayOrderId) {
    return res.status(400).json({ success: false, message: "Missing razorpay_order_id." });
  }
  const reason = String(req.body.reason || req.body.description || "Payment failed at gateway")
    .trim()
    .slice(0, 255);

  try {
    const [payRows] = await pool.query(
      "SELECT id, order_id, status FROM payments WHERE razorpay_order_id = ? AND user_id = ? LIMIT 1",
      [razorpayOrderId, req.user.id]
    );
    if (!payRows.length) {
      return res.status(404).json({ success: false, message: "Payment record not found." });
    }
    if (payRows[0].status === "paid") {
      return res.json({ success: true, message: "Payment is already verified." });
    }

    await pool.query(
      "UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ? AND status <> 'paid'",
      [reason, payRows[0].id]
    );
    await pool.query(
      "UPDATE orders SET payment_status = 'failed' WHERE id = ? AND payment_status <> 'paid'",
      [payRows[0].order_id]
    );

    return res.json({
      success: true,
      message: "Payment failure recorded. Your cart items remain safe so you can retry or use Cash on Delivery."
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/payments/razorpay/cancel
 * Records a user-dismissed checkout modal safely without deducting stock or clearing cart.
 */
async function recordPaymentCancellation(req, res, next) {
  const razorpayOrderId = String(req.body.razorpay_order_id || "").trim();
  if (!razorpayOrderId) {
    return res.status(400).json({ success: false, message: "Missing razorpay_order_id." });
  }

  try {
    const [payRows] = await pool.query(
      "SELECT id, order_id, status FROM payments WHERE razorpay_order_id = ? AND user_id = ? LIMIT 1",
      [razorpayOrderId, req.user.id]
    );
    if (!payRows.length) {
      return res.status(404).json({ success: false, message: "Payment record not found." });
    }
    if (payRows[0].status === "paid") {
      return res.json({ success: true, message: "Payment has already been confirmed." });
    }

    await pool.query(
      "UPDATE payments SET status = 'cancelled', failure_reason = 'Checkout modal dismissed by customer' WHERE id = ? AND status IN ('pending', 'created')",
      [payRows[0].id]
    );

    return res.json({
      success: true,
      message: "Payment cancelled. Your cart is preserved — you can retry online payment or switch to Cash on Delivery."
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/payments/razorpay/webhook
 * Raw-body HMAC-SHA256 verified Razorpay webhook handler with strict event idempotency.
 */
async function handleRazorpayWebhook(req, res, next) {
  const signature = req.get("x-razorpay-signature");
  const eventId = req.get("x-razorpay-event-id") || null;

  if (!String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim()) {
    return res.status(503).json({
      success: false,
      message: "Razorpay webhook secret is not configured."
    });
  }

  if (!req.rawBody || !signature || !verifyWebhookSignature({ rawBody: req.rawBody, signature })) {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook signature."
    });
  }

  try {
    const payload = req.body || {};
    const eventType = String(payload.event || "").trim();
    const paymentEntity = payload?.payload?.payment?.entity;
    const orderEntity = payload?.payload?.order?.entity;

    if (eventType === "payment.captured" || eventType === "order.paid") {
      const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
      const razorpayPaymentId = paymentEntity?.id || null;
      const paidChannel = paymentEntity?.method ? String(paymentEntity.method).toLowerCase() : null;
      const verifiedAmountPaise =
        paymentEntity?.amount ?? orderEntity?.amount_paid ?? orderEntity?.amount ?? null;

      if (!razorpayOrderId) {
        return res.status(400).json({ success: false, message: "Missing order reference in webhook." });
      }

      const result = await finalizeVerifiedRazorpayPayment({
        razorpayOrderId,
        razorpayPaymentId,
        webhookEventId: eventId,
        paidChannel,
        verifiedAmountPaise
      });

      if (!result.ok && result.statusCode === 404) {
        // Acknowledge unknown test event gracefully or log cleanly
        return res.status(200).json({ success: true, ignored: true, message: result.message });
      }
      if (!result.ok) {
        return res.status(result.statusCode || 400).json({ success: false, message: result.message });
      }

      return res.json({
        success: true,
        idempotent: Boolean(result.idempotent),
        event: eventType
      });
    }

    if (eventType === "payment.failed") {
      const razorpayOrderId = paymentEntity?.order_id;
      const razorpayPaymentId = paymentEntity?.id || null;
      const reason = String(paymentEntity?.error_description || paymentEntity?.error_reason || "Payment failed")
        .trim()
        .slice(0, 255);

      if (razorpayOrderId) {
        const [rows] = await pool.query(
          "SELECT id, order_id, status FROM payments WHERE razorpay_order_id = ? LIMIT 1",
          [razorpayOrderId]
        );
        if (rows.length && rows[0].status !== "paid") {
          await pool.query(
            `UPDATE payments
             SET status = 'failed',
                 razorpay_payment_id = COALESCE(?, razorpay_payment_id),
                 razorpay_event_id = COALESCE(?, razorpay_event_id),
                 failure_reason = ?
             WHERE id = ? AND status <> 'paid'`,
            [razorpayPaymentId, eventId, reason, rows[0].id]
          );
          await pool.query(
            "UPDATE orders SET payment_status = 'failed' WHERE id = ? AND payment_status <> 'paid'",
            [rows[0].order_id]
          );
        }
      }
      return res.json({ success: true, event: eventType });
    }

    return res.json({ success: true, ignored: true, event: eventType });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  finalizeVerifiedRazorpayPayment,
  createRazorpayOrder,
  verifyRazorpayPayment,
  recordPaymentFailure,
  recordPaymentCancellation,
  handleRazorpayWebhook
};
