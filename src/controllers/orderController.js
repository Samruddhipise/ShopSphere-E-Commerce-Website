const crypto = require("crypto");
const { pool } = require("../config/db");
const {
  roundMoney,
  calculateDeliveryCharge,
  parsePositiveInt,
  fetchUserCart,
  FREE_DELIVERY_THRESHOLD
} = require("../utils/cartWishlistHelper");
const { validateAddressPayload } = require("../utils/validators");
const { fetchUserAddresses } = require("./addressController");
const { getRazorpayConfigStatus } = require("../config/razorpay");

const CANCELLABLE_STATUSES = new Set(["pending", "placed", "confirmed", "packed", "processing"]);

const STATUS_DISPLAY_MAP = {
  pending: "Placed",
  placed: "Placed",
  confirmed: "Confirmed",
  packed: "Packed",
  processing: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled"
};

const TIMELINE_FLOW = [
  { key: "placed", label: "Placed" },
  { key: "confirmed", label: "Confirmed" },
  { key: "packed", label: "Packed" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" }
];

function getNormalizedStepKey(status) {
  const s = String(status || "placed").toLowerCase();
  if (s === "pending") return "placed";
  if (s === "processing") return "packed";
  return s;
}

function buildOrderTimeline(status, paymentMethod = "COD", paymentStatus = "pending") {
  const normalized = getNormalizedStepKey(status);
  if (normalized === "cancelled") {
    return {
      is_cancelled: true,
      steps: [
        { key: "placed", label: "Placed", state: "completed" },
        { key: "cancelled", label: "Cancelled", state: "cancelled" }
      ]
    };
  }

  // Unpaid Razorpay orders hold on Step 1 as Pending/Failed Payment until verified
  if (status === "pending" && paymentMethod === "RAZORPAY" && paymentStatus !== "paid") {
    return {
      is_cancelled: false,
      steps: [
        {
          key: "placed",
          label: paymentStatus === "failed" ? "Payment Failed" : "Payment Pending",
          state: paymentStatus === "failed" ? "cancelled" : "current"
        },
        { key: "confirmed", label: "Confirmed", state: "pending" },
        { key: "packed", label: "Packed", state: "pending" },
        { key: "shipped", label: "Shipped", state: "pending" },
        { key: "delivered", label: "Delivered", state: "pending" }
      ]
    };
  }

  const activeIndex = TIMELINE_FLOW.findIndex((step) => step.key === normalized);
  const effectiveIdx = activeIndex >= 0 ? activeIndex : 0;

  return {
    is_cancelled: false,
    steps: TIMELINE_FLOW.map((step, idx) => ({
      key: step.key,
      label: step.label,
      state: idx < effectiveIdx ? "completed" : idx === effectiveIdx ? "current" : "pending"
    }))
  };
}

function generateOrderNumber() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `SS-${y}${m}${d}-${code}`;
}

function computeStatusLabel(rawStatus, paymentMethod, paymentStatus) {
  if (rawStatus === "pending" && paymentMethod === "RAZORPAY") {
    if (paymentStatus === "failed") return "Payment Failed";
    if (paymentStatus !== "paid") return "Payment Pending";
  }
  return STATUS_DISPLAY_MAP[rawStatus] || "Placed";
}

function formatOrder(orderRow, itemRows, latestPayment = null) {
  const originalSubtotal = roundMoney(orderRow.original_subtotal);
  const discountTotal = roundMoney(orderRow.discount_total);
  const deliveryCharge = roundMoney(orderRow.delivery_charge);
  const totalAmount = roundMoney(orderRow.total_amount);
  const subtotal = roundMoney(Math.max(0, totalAmount - deliveryCharge));
  const rawStatus = String(orderRow.status || "placed").toLowerCase();
  const paymentMethod = String(orderRow.payment_method || "COD").toUpperCase();
  const paymentStatus = String(orderRow.payment_status || "pending").toLowerCase();
  const canRetryPayment =
    paymentMethod === "RAZORPAY" &&
    (paymentStatus === "pending" || paymentStatus === "failed") &&
    rawStatus !== "cancelled";

  return {
    id: orderRow.id,
    order_number: orderRow.order_number,
    status: rawStatus,
    status_label: computeStatusLabel(rawStatus, paymentMethod, paymentStatus),
    can_cancel: CANCELLABLE_STATUSES.has(rawStatus),
    can_retry_payment: canRetryPayment,
    stock_deducted: Boolean(orderRow.stock_deducted),
    stock_restored: Boolean(orderRow.stock_restored),
    cancelled_at: orderRow.cancelled_at,
    cancellation_reason: orderRow.cancellation_reason || null,
    payment_method: paymentMethod,
    payment_method_label:
      paymentMethod === "COD" ? "Cash on Delivery" : "Online Payment (Razorpay Test Mode)",
    payment_status: paymentStatus,
    payment_details: latestPayment
      ? {
          channel: latestPayment.payment_channel || null,
          status: latestPayment.status,
          razorpay_order_id: latestPayment.razorpay_order_id || null,
          razorpay_payment_id: latestPayment.razorpay_payment_id || null,
          failure_reason: latestPayment.failure_reason || null,
          verified_at: latestPayment.verified_at || null,
          expires_at: latestPayment.expires_at || null
        }
      : null,
    pricing: {
      original_subtotal: originalSubtotal,
      discount_total: discountTotal,
      subtotal,
      delivery_charge: deliveryCharge,
      total_amount: totalAmount
    },
    shipping_address: {
      full_name: orderRow.shipping_name,
      mobile_number: orderRow.shipping_phone,
      address_line: orderRow.shipping_address,
      landmark: orderRow.shipping_landmark || "",
      city: orderRow.shipping_city,
      state: orderRow.shipping_state || "",
      pincode: orderRow.shipping_pincode,
      address_type: orderRow.shipping_address_type || "Home"
    },
    items: itemRows.map((it) => ({
      id: it.id,
      product_id: it.product_id,
      product_sku: it.product_sku,
      product_name: it.product_name,
      brand: it.brand || "",
      original_price: roundMoney(it.original_price || it.unit_price),
      unit_price: roundMoney(it.unit_price),
      discount_percentage: Number(it.discount_percentage || 0),
      image_url: it.image_url || "/images/fallbacks/electronics.svg",
      fallback_image_url: it.fallback_image_url || "/images/fallbacks/electronics.svg",
      quantity: Number(it.quantity),
      line_total: roundMoney(it.line_total)
    })),
    timeline: buildOrderTimeline(rawStatus, paymentMethod, paymentStatus),
    created_at: orderRow.created_at,
    updated_at: orderRow.updated_at
  };
}

async function fetchFullOrderForUser(executor, userId, orderIdOrNumber) {
  const strRef = String(orderIdOrNumber || "").trim();
  const isNumeric = /^\d+$/.test(strRef);

  const [orderRows] = await executor.query(
    isNumeric
      ? "SELECT * FROM orders WHERE id = ? AND user_id = ? LIMIT 1"
      : "SELECT * FROM orders WHERE order_number = ? AND user_id = ? LIMIT 1",
    [isNumeric ? Number(strRef) : strRef, userId]
  );

  if (!orderRows.length) return null;
  const order = orderRows[0];

  const [[itemRows], [payRows]] = await Promise.all([
    executor.query("SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC", [order.id]),
    executor.query(
      "SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1",
      [order.id]
    )
  ]);

  return formatOrder(order, itemRows, payRows[0] || null);
}

/**
 * Validates and parses address input (saved address_id OR inline address object).
 */
function parseOrderAddressRequest(body = {}) {
  const rawAddressId = body.address_id;
  if (rawAddressId === undefined || rawAddressId === null || rawAddressId === "") {
    const addrPayload = body.address || body;
    const addrCheck = validateAddressPayload(addrPayload);
    if (!addrCheck.valid) {
      return { valid: false, message: addrCheck.message };
    }
    return { valid: true, addressId: null, inlineAddressData: addrCheck.value };
  }

  const parsedId = parsePositiveInt(rawAddressId);
  if (!parsedId) {
    return { valid: false, message: "Invalid delivery address ID." };
  }
  return { valid: true, addressId: parsedId, inlineAddressData: null };
}

/**
 * Resolves shipping snapshot inside a transaction (and optionally saves inline address).
 */
async function resolveShippingSnapshot(conn, userId, parsedAddr, saveAddress = false) {
  if (parsedAddr.inlineAddressData) {
    const inline = parsedAddr.inlineAddressData;
    const snapshot = {
      full_name: inline.full_name,
      mobile_number: inline.mobile_number,
      shipping_address: `${inline.house_flat}, ${inline.street_area}`,
      landmark: inline.landmark,
      city: inline.city,
      state: inline.state,
      pincode: inline.pincode,
      address_type: inline.address_type
    };

    if (saveAddress) {
      const [cntRows] = await conn.query(
        "SELECT COUNT(*) AS cnt FROM delivery_addresses WHERE user_id = ?",
        [userId]
      );
      const isFirst = Number(cntRows[0].cnt) === 0;
      const makeDefault = isFirst || Boolean(inline.is_default);
      if (makeDefault) {
        await conn.query("UPDATE delivery_addresses SET is_default = FALSE WHERE user_id = ?", [userId]);
      }
      await conn.query(
        `INSERT INTO delivery_addresses
           (user_id, full_name, mobile_number, house_flat, street_area, landmark, city, state, pincode, address_type, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          inline.full_name,
          inline.mobile_number,
          inline.house_flat,
          inline.street_area,
          inline.landmark,
          inline.city,
          inline.state,
          inline.pincode,
          inline.address_type,
          makeDefault
        ]
      );
    }
    return { ok: true, snapshot };
  }

  const [addrRows] = await conn.query(
    "SELECT * FROM delivery_addresses WHERE id = ? AND user_id = ? LIMIT 1",
    [parsedAddr.addressId, userId]
  );
  if (!addrRows.length) {
    return {
      ok: false,
      statusCode: 404,
      message: "Selected delivery address was not found for your account."
    };
  }
  const addr = addrRows[0];
  return {
    ok: true,
    snapshot: {
      full_name: addr.full_name,
      mobile_number: addr.mobile_number,
      shipping_address: `${addr.house_flat}, ${addr.street_area}`,
      landmark: addr.landmark || null,
      city: addr.city,
      state: addr.state,
      pincode: addr.pincode,
      address_type: addr.address_type
    }
  };
}

/**
 * Locks user's cart items & products inside a transaction and calculates authoritative totals.
 */
async function lockAndValidateCartForOrder(conn, userId) {
  const [cartRows] = await conn.query(
    "SELECT id, product_id, quantity FROM cart_items WHERE user_id = ? ORDER BY product_id ASC FOR UPDATE",
    [userId]
  );
  if (!cartRows.length) {
    return {
      ok: false,
      statusCode: 400,
      message: "Your cart is empty. Add products before placing an order."
    };
  }

  const productIds = cartRows.map((c) => Number(c.product_id));
  const placeholders = productIds.map(() => "?").join(", ");
  const [productRows] = await conn.query(
    `SELECT id, sku, name, brand, original_price, selling_price, discount_percentage,
            stock_quantity, is_available, image_url, fallback_image_url
     FROM products
     WHERE id IN (${placeholders})
     ORDER BY id ASC
     FOR UPDATE`,
    productIds
  );
  const productMap = new Map(productRows.map((p) => [Number(p.id), p]));

  let originalSubtotal = 0;
  let sellingSubtotal = 0;
  const verifiedItems = [];

  for (const cRow of cartRows) {
    const pid = Number(cRow.product_id);
    const qty = Number(cRow.quantity);
    const prod = productMap.get(pid);

    if (!prod) {
      return {
        ok: false,
        statusCode: 400,
        message: "A product in your cart is no longer available."
      };
    }

    const stockQty = Number(prod.stock_quantity);
    if (!prod.is_available || stockQty <= 0) {
      return {
        ok: false,
        statusCode: 400,
        message: `"${prod.name}" is currently out of stock. Remove it from your cart to proceed.`
      };
    }
    if (qty > stockQty) {
      return {
        ok: false,
        statusCode: 400,
        message: `Insufficient stock for "${prod.name}". Requested ${qty}, available ${stockQty}.`
      };
    }

    const origPrice = roundMoney(prod.original_price);
    const sellPrice = roundMoney(prod.selling_price);
    originalSubtotal += origPrice * qty;
    sellingSubtotal += sellPrice * qty;

    verifiedItems.push({
      product_id: pid,
      sku: prod.sku,
      name: prod.name,
      brand: prod.brand,
      original_price: origPrice,
      selling_price: sellPrice,
      discount_percentage: Number(prod.discount_percentage),
      image_url: prod.image_url,
      fallback_image_url: prod.fallback_image_url,
      quantity: qty
    });
  }

  originalSubtotal = roundMoney(originalSubtotal);
  sellingSubtotal = roundMoney(sellingSubtotal);
  const discountTotal = roundMoney(Math.max(0, originalSubtotal - sellingSubtotal));
  const deliveryCharge = calculateDeliveryCharge(sellingSubtotal);
  const finalTotal = roundMoney(sellingSubtotal + deliveryCharge);

  return {
    ok: true,
    verifiedItems,
    pricing: {
      originalSubtotal,
      sellingSubtotal,
      discountTotal,
      deliveryCharge,
      finalTotal
    }
  };
}

async function insertOrderItems(conn, orderId, verifiedItems) {
  for (const item of verifiedItems) {
    await conn.query(
      `INSERT INTO order_items (
         order_id, product_id, product_sku, product_name, brand,
         original_price, unit_price, discount_percentage, image_url, fallback_image_url, quantity
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        item.product_id,
        item.sku,
        item.name,
        item.brand,
        item.original_price,
        item.selling_price,
        item.discount_percentage,
        item.image_url,
        item.fallback_image_url,
        item.quantity
      ]
    );
  }
}

/**
 * GET /api/orders/checkout-summary
 */
async function getCheckoutSummary(req, res, next) {
  try {
    const [cart, addresses] = await Promise.all([
      fetchUserCart(pool, req.user.id),
      fetchUserAddresses(pool, req.user.id)
    ]);

    const rzpStatus = getRazorpayConfigStatus();

    return res.json({
      success: true,
      cart,
      addresses,
      razorpay: rzpStatus,
      delivery_rule: {
        free_delivery_threshold: FREE_DELIVERY_THRESHOLD,
        standard_delivery_charge: cart.summary.delivery_charge
      },
      payment_methods: [
        {
          code: "COD",
          label: "Cash on Delivery (COD)",
          description: "Pay via cash or UPI to the delivery partner when your order arrives.",
          enabled: true,
          coming_soon: false
        },
        {
          code: "RAZORPAY",
          label: "Online Payment — UPI / Card / NetBanking / Wallet (Test Mode)",
          description: rzpStatus.configured
            ? "Pay securely using Razorpay Test Mode Checkout (UPI, Cards, NetBanking, Wallets)."
            : "Test Mode integration ready — configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env to launch Razorpay Checkout.",
          enabled: true,
          configured: rzpStatus.configured,
          test_mode: true,
          coming_soon: false,
          channels: ["UPI", "Card", "NetBanking", "Wallet"]
        }
      ]
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/orders
 * Places a Cash on Delivery order inside a strict MySQL transaction with stock locking & idempotency.
 */
async function createOrder(req, res, next) {
  const rawMethod = String(req.body.payment_method || "COD").trim().toUpperCase();
  if (rawMethod === "RAZORPAY") {
    return res.status(400).json({
      success: false,
      message: "Online Razorpay payments must be created via /api/payments/razorpay/create-order and verified before confirmation."
    });
  }
  if (rawMethod !== "COD") {
    return res.status(400).json({
      success: false,
      message: "Unsupported payment method. Use COD or RAZORPAY."
    });
  }

  const rawIdemKey = (req.get("x-idempotency-key") ?? req.body.idempotency_key ?? "").toString().trim();
  let idempotencyKey = null;
  if (rawIdemKey.length > 0) {
    if (rawIdemKey.length < 8 || rawIdemKey.length > 80 || !/^[A-Za-z0-9_\-:.]+$/.test(rawIdemKey)) {
      return res.status(400).json({
        success: false,
        message: "Invalid idempotency key format."
      });
    }
    idempotencyKey = rawIdemKey;
  }

  const parsedAddr = parseOrderAddressRequest(req.body);
  if (!parsedAddr.valid) {
    return res.status(400).json({ success: false, message: parsedAddr.message });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    if (idempotencyKey) {
      const [existingOrderRows] = await conn.query(
        "SELECT id FROM orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1 FOR UPDATE",
        [req.user.id, idempotencyKey]
      );
      if (existingOrderRows.length > 0) {
        await conn.rollback();
        const existingOrder = await fetchFullOrderForUser(pool, req.user.id, existingOrderRows[0].id);
        return res.status(200).json({
          success: true,
          idempotent_replay: true,
          message: "Order has already been placed.",
          order: existingOrder
        });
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

    for (const item of verifiedItems) {
      const [deductRes] = await conn.query(
        `UPDATE products
         SET stock_quantity = stock_quantity - ?
         WHERE id = ? AND is_available = TRUE AND stock_quantity >= ?`,
        [item.quantity, item.product_id, item.quantity]
      );
      if (deductRes.affectedRows !== 1) {
        throw new Error(`Stock deduction conflict for product ID ${item.product_id}`);
      }
    }

    const orderNumber = generateOrderNumber();
    const [orderInsert] = await conn.query(
      `INSERT INTO orders (
         user_id, order_number, original_subtotal, discount_total, delivery_charge, total_amount,
         status, payment_method, payment_status,
         shipping_name, shipping_phone, shipping_address, shipping_landmark,
         shipping_city, shipping_state, shipping_pincode, shipping_address_type,
         idempotency_key, stock_deducted, stock_restored
       ) VALUES (?, ?, ?, ?, ?, ?, 'placed', 'COD', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, FALSE)`,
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

    await conn.query(
      `INSERT INTO payments (order_id, user_id, payment_method, payment_channel, amount, currency, status)
       VALUES (?, ?, 'COD', 'cod', ?, 'INR', 'pending')`,
      [newOrderId, req.user.id, pricing.finalTotal]
    );

    await conn.query("DELETE FROM cart_items WHERE user_id = ?", [req.user.id]);
    await conn.commit();

    const createdOrder = await fetchFullOrderForUser(pool, req.user.id, newOrderId);
    return res.status(201).json({
      success: true,
      message: `Order ${orderNumber} placed successfully with Cash on Delivery!`,
      order: createdOrder
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    if (err.code === "ER_DUP_ENTRY" && idempotencyKey) {
      try {
        const [dupRows] = await pool.query(
          "SELECT id FROM orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1",
          [req.user.id, idempotencyKey]
        );
        if (dupRows.length > 0) {
          const existingOrder = await fetchFullOrderForUser(pool, req.user.id, dupRows[0].id);
          return res.status(200).json({
            success: true,
            idempotent_replay: true,
            message: "Order has already been placed.",
            order: existingOrder
          });
        }
      } catch (_lookupErr) {
        // Fall through
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * GET /api/orders
 */
async function listOrders(req, res, next) {
  try {
    const [orderRows] = await pool.query(
      "SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC",
      [req.user.id]
    );

    if (!orderRows.length) {
      return res.json({ success: true, orders: [] });
    }

    const orderIds = orderRows.map((o) => o.id);
    const placeholders = orderIds.map(() => "?").join(", ");
    const [[itemRows], [payRows]] = await Promise.all([
      pool.query(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`, orderIds),
      pool.query(
        `SELECT p.* FROM payments p
         INNER JOIN (SELECT order_id, MAX(id) AS max_id FROM payments WHERE order_id IN (${placeholders}) GROUP BY order_id) latest
           ON p.id = latest.max_id`,
        orderIds
      )
    ]);

    const itemsByOrder = new Map();
    for (const item of itemRows) {
      if (!itemsByOrder.has(item.order_id)) itemsByOrder.set(item.order_id, []);
      itemsByOrder.get(item.order_id).push(item);
    }

    const payByOrder = new Map(payRows.map((p) => [p.order_id, p]));
    const orders = orderRows.map((o) =>
      formatOrder(o, itemsByOrder.get(o.id) || [], payByOrder.get(o.id) || null)
    );

    return res.json({ success: true, orders });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/orders/:id
 */
async function getOrderById(req, res, next) {
  try {
    const order = await fetchFullOrderForUser(pool, req.user.id, req.params.id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found for your account."
      });
    }
    return res.json({ success: true, order });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/orders/:id/cancel
 * Cancels an eligible order and restores stock ONLY if stock had actually been deducted.
 */
async function cancelOrder(req, res, next) {
  const strRef = String(req.params.id || "").trim();
  const isNumeric = /^\d+$/.test(strRef);
  if (!isNumeric && !/^SS-\d{8}-[A-F0-9]+$/i.test(strRef)) {
    return res.status(400).json({ success: false, message: "Invalid order reference." });
  }

  const reasonRaw = String(req.body?.reason || "Cancelled by customer").trim().slice(0, 255);
  const reason = reasonRaw || "Cancelled by customer";

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [orderRows] = await conn.query(
      isNumeric
        ? "SELECT * FROM orders WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE"
        : "SELECT * FROM orders WHERE order_number = ? AND user_id = ? LIMIT 1 FOR UPDATE",
      [isNumeric ? Number(strRef) : strRef, req.user.id]
    );

    if (!orderRows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Order not found for your account."
      });
    }

    const order = orderRows[0];
    const currentStatus = String(order.status || "").toLowerCase();

    if (currentStatus === "cancelled") {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: "This order has already been cancelled."
      });
    }

    if (!CANCELLABLE_STATUSES.has(currentStatus)) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Orders with status "${STATUS_DISPLAY_MAP[currentStatus] || currentStatus}" cannot be cancelled.`
      });
    }

    const shouldRestoreStock = Boolean(order.stock_deducted) && !Boolean(order.stock_restored);
    if (shouldRestoreStock) {
      const [itemRows] = await conn.query(
        "SELECT product_id, quantity FROM order_items WHERE order_id = ? ORDER BY product_id ASC",
        [order.id]
      );

      if (itemRows.length > 0) {
        const productIds = itemRows.map((it) => Number(it.product_id));
        const placeholders = productIds.map(() => "?").join(", ");
        await conn.query(
          `SELECT id FROM products WHERE id IN (${placeholders}) ORDER BY id ASC FOR UPDATE`,
          productIds
        );

        for (const item of itemRows) {
          await conn.query(
            "UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?",
            [Number(item.quantity), Number(item.product_id)]
          );
        }
      }
    }

    if (order.payment_method === "RAZORPAY" && order.payment_status !== "paid") {
      await conn.query(
        `UPDATE payments
         SET status = 'cancelled', failure_reason = COALESCE(failure_reason, 'Order cancelled before payment')
         WHERE order_id = ? AND status IN ('pending', 'created')`,
        [order.id]
      );
    }

    await conn.query(
      `UPDATE orders
       SET status = 'cancelled',
           stock_restored = ?,
           cancelled_at = CURRENT_TIMESTAMP,
           cancellation_reason = ?
       WHERE id = ? AND user_id = ?`,
      [shouldRestoreStock ? true : Boolean(order.stock_restored), reason, order.id, req.user.id]
    );

    await conn.commit();
    const updatedOrder = await fetchFullOrderForUser(pool, req.user.id, order.id);

    return res.json({
      success: true,
      message: shouldRestoreStock
        ? `Order ${order.order_number} has been cancelled and stock has been restored.`
        : `Order ${order.order_number} has been cancelled.`,
      order: updatedOrder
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

module.exports = {
  getCheckoutSummary,
  createOrder,
  listOrders,
  getOrderById,
  cancelOrder,
  // Shared helpers reused by paymentController
  generateOrderNumber,
  formatOrder,
  fetchFullOrderForUser,
  parseOrderAddressRequest,
  resolveShippingSnapshot,
  lockAndValidateCartForOrder,
  insertOrderItems
};
