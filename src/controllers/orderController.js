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

function buildOrderTimeline(status) {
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

function formatOrder(orderRow, itemRows) {
  const originalSubtotal = roundMoney(orderRow.original_subtotal);
  const discountTotal = roundMoney(orderRow.discount_total);
  const deliveryCharge = roundMoney(orderRow.delivery_charge);
  const totalAmount = roundMoney(orderRow.total_amount);
  const subtotal = roundMoney(Math.max(0, totalAmount - deliveryCharge));
  const rawStatus = String(orderRow.status || "placed").toLowerCase();

  return {
    id: orderRow.id,
    order_number: orderRow.order_number,
    status: rawStatus,
    status_label: STATUS_DISPLAY_MAP[rawStatus] || "Placed",
    can_cancel: CANCELLABLE_STATUSES.has(rawStatus),
    stock_restored: Boolean(orderRow.stock_restored),
    cancelled_at: orderRow.cancelled_at,
    cancellation_reason: orderRow.cancellation_reason || null,
    payment_method: orderRow.payment_method,
    payment_method_label:
      orderRow.payment_method === "COD" ? "Cash on Delivery" : "Online Payment",
    payment_status: orderRow.payment_status,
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
    timeline: buildOrderTimeline(rawStatus),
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

  const [itemRows] = await executor.query(
    "SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC",
    [order.id]
  );

  return formatOrder(order, itemRows);
}

/**
 * GET /api/orders/checkout-summary
 * Returns live cart items, server-calculated delivery charge & payable total, saved addresses, and payment options.
 */
async function getCheckoutSummary(req, res, next) {
  try {
    const [cart, addresses] = await Promise.all([
      fetchUserCart(pool, req.user.id),
      fetchUserAddresses(pool, req.user.id)
    ]);

    return res.json({
      success: true,
      cart,
      addresses,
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
          code: "UPI",
          label: "UPI (GPay, PhonePe, Paytm)",
          description: "Instant UPI verification will be enabled in Phase 6.",
          enabled: false,
          coming_soon: true
        },
        {
          code: "CARD",
          label: "Credit / Debit Card",
          description: "Secure Razorpay card checkout coming soon in Phase 6.",
          enabled: false,
          coming_soon: true
        },
        {
          code: "NETBANKING",
          label: "Net Banking & Wallets",
          description: "Online bank payments coming soon in Phase 6.",
          enabled: false,
          coming_soon: true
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
  if (rawMethod !== "COD") {
    const comingSoonSet = new Set(["UPI", "CARD", "RAZORPAY", "ONLINE", "NETBANKING"]);
    const msg = comingSoonSet.has(rawMethod)
      ? "Online payment methods are coming soon. Please choose Cash on Delivery to place your order."
      : "Unsupported payment method. Only Cash on Delivery (COD) is currently enabled.";
    return res.status(400).json({ success: false, message: msg });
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

  const rawAddressId = req.body.address_id;
  let inlineAddressData = null;

  if (rawAddressId === undefined || rawAddressId === null || rawAddressId === "") {
    const addrPayload = req.body.address || req.body;
    const addrCheck = validateAddressPayload(addrPayload);
    if (!addrCheck.valid) {
      return res.status(400).json({ success: false, message: addrCheck.message });
    }
    inlineAddressData = addrCheck.value;
  } else if (!parsePositiveInt(rawAddressId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid delivery address ID."
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // 1. Idempotency check to block duplicate orders from repeated clicks or retries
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

    // 2. Resolve and snapshot delivery address
    let shippingSnapshot = null;
    if (inlineAddressData) {
      const combinedAddress = `${inlineAddressData.house_flat}, ${inlineAddressData.street_area}`;
      shippingSnapshot = {
        full_name: inlineAddressData.full_name,
        mobile_number: inlineAddressData.mobile_number,
        shipping_address: combinedAddress,
        landmark: inlineAddressData.landmark,
        city: inlineAddressData.city,
        state: inlineAddressData.state,
        pincode: inlineAddressData.pincode,
        address_type: inlineAddressData.address_type
      };

      if (req.body.save_address) {
        const [cntRows] = await conn.query(
          "SELECT COUNT(*) AS cnt FROM delivery_addresses WHERE user_id = ?",
          [req.user.id]
        );
        const isFirst = Number(cntRows[0].cnt) === 0;
        const makeDefault = isFirst || Boolean(inlineAddressData.is_default);
        if (makeDefault) {
          await conn.query("UPDATE delivery_addresses SET is_default = FALSE WHERE user_id = ?", [req.user.id]);
        }
        await conn.query(
          `INSERT INTO delivery_addresses
             (user_id, full_name, mobile_number, house_flat, street_area, landmark, city, state, pincode, address_type, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            req.user.id,
            inlineAddressData.full_name,
            inlineAddressData.mobile_number,
            inlineAddressData.house_flat,
            inlineAddressData.street_area,
            inlineAddressData.landmark,
            inlineAddressData.city,
            inlineAddressData.state,
            inlineAddressData.pincode,
            inlineAddressData.address_type,
            makeDefault
          ]
        );
      }
    } else {
      const addrId = parsePositiveInt(rawAddressId);
      const [addrRows] = await conn.query(
        "SELECT * FROM delivery_addresses WHERE id = ? AND user_id = ? LIMIT 1",
        [addrId, req.user.id]
      );
      if (!addrRows.length) {
        await conn.rollback();
        return res.status(404).json({
          success: false,
          message: "Selected delivery address was not found for your account."
        });
      }
      const addr = addrRows[0];
      shippingSnapshot = {
        full_name: addr.full_name,
        mobile_number: addr.mobile_number,
        shipping_address: `${addr.house_flat}, ${addr.street_area}`,
        landmark: addr.landmark || null,
        city: addr.city,
        state: addr.state,
        pincode: addr.pincode,
        address_type: addr.address_type
      };
    }

    // 3. Lock cart items strictly in product_id order
    const [cartRows] = await conn.query(
      "SELECT id, product_id, quantity FROM cart_items WHERE user_id = ? ORDER BY product_id ASC FOR UPDATE",
      [req.user.id]
    );
    if (!cartRows.length) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: "Your cart is empty. Add products before placing an order."
      });
    }

    // 4. Lock all corresponding products in deterministic order & validate stock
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
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "A product in your cart is no longer available."
        });
      }

      const stockQty = Number(prod.stock_quantity);
      if (!prod.is_available || stockQty <= 0) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `"${prod.name}" is currently out of stock. Remove it from your cart to proceed.`
        });
      }
      if (qty > stockQty) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for "${prod.name}". Requested ${qty}, available ${stockQty}.`
        });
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

    // 5. Deduct stock atomically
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

    // 6. Insert order header
    const orderNumber = generateOrderNumber();
    const [orderInsert] = await conn.query(
      `INSERT INTO orders (
         user_id, order_number, original_subtotal, discount_total, delivery_charge, total_amount,
         status, payment_method, payment_status,
         shipping_name, shipping_phone, shipping_address, shipping_landmark,
         shipping_city, shipping_state, shipping_pincode, shipping_address_type,
         idempotency_key, stock_restored
       ) VALUES (?, ?, ?, ?, ?, ?, 'placed', 'COD', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
      [
        req.user.id,
        orderNumber,
        originalSubtotal,
        discountTotal,
        deliveryCharge,
        finalTotal,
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

    // 7. Insert order items snapshots
    for (const item of verifiedItems) {
      await conn.query(
        `INSERT INTO order_items (
           order_id, product_id, product_sku, product_name, brand,
           original_price, unit_price, discount_percentage, image_url, fallback_image_url, quantity
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newOrderId,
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

    // 8. Insert initial COD payment row (pending collection on delivery)
    await conn.query(
      `INSERT INTO payments (order_id, user_id, payment_method, amount, currency, status)
       VALUES (?, ?, 'COD', ?, 'INR', 'pending')`,
      [newOrderId, req.user.id, finalTotal]
    );

    // 9. Clear cart ONLY after all order writes succeed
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
        // Fall through to error handler
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * GET /api/orders
 * Lists authenticated customer's order history with items and visual tracking timeline.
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
    const [itemRows] = await pool.query(
      `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`,
      orderIds
    );

    const itemsByOrder = new Map();
    for (const item of itemRows) {
      if (!itemsByOrder.has(item.order_id)) itemsByOrder.set(item.order_id, []);
      itemsByOrder.get(item.order_id).push(item);
    }

    const orders = orderRows.map((o) => formatOrder(o, itemsByOrder.get(o.id) || []));
    return res.json({
      success: true,
      orders
    });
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
    return res.json({
      success: true,
      order
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/orders/:id/cancel
 * Cancels an eligible order and restores stock exactly once inside a transaction.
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

    // Restore stock exactly once
    if (!order.stock_restored) {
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

    await conn.query(
      `UPDATE orders
       SET status = 'cancelled',
           stock_restored = TRUE,
           cancelled_at = CURRENT_TIMESTAMP,
           cancellation_reason = ?
       WHERE id = ? AND user_id = ?`,
      [reason, order.id, req.user.id]
    );

    await conn.commit();
    const updatedOrder = await fetchFullOrderForUser(pool, req.user.id, order.id);

    return res.json({
      success: true,
      message: `Order ${order.order_number} has been cancelled and stock has been restored.`,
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
  cancelOrder
};
