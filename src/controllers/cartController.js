const { pool } = require("../config/db");
const { parsePositiveInt, fetchUserCart } = require("../utils/cartWishlistHelper");

/**
 * GET /api/cart
 */
async function getCart(req, res, next) {
  try {
    const cart = await fetchUserCart(pool, req.user.id);
    return res.json({
      success: true,
      ...cart
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/cart
 * Body: { product_id, quantity? } (quantity defaults to 1)
 */
async function addToCart(req, res, next) {
  const productId = parsePositiveInt(req.body.product_id);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid 'product_id'. Must be a positive integer."
    });
  }

  const rawQty = req.body.quantity === undefined ? 1 : req.body.quantity;
  const addQty = parsePositiveInt(rawQty);
  if (!addQty) {
    return res.status(400).json({
      success: false,
      message: "Invalid 'quantity'. Must be a positive integer of at least 1."
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [productRows] = await conn.query(
      "SELECT id, name, stock_quantity, is_available FROM products WHERE id = ? LIMIT 1 FOR UPDATE",
      [productId]
    );

    const product = productRows[0];
    if (!product) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Product not found."
      });
    }

    const stockQty = Number(product.stock_quantity);
    if (!product.is_available || stockQty <= 0) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `"${product.name}" is currently out of stock.`
      });
    }

    const [existingRows] = await conn.query(
      "SELECT id, quantity FROM cart_items WHERE user_id = ? AND product_id = ? LIMIT 1 FOR UPDATE",
      [req.user.id, productId]
    );

    const existing = existingRows[0];
    const nextQty = existing ? Number(existing.quantity) + addQty : addQty;

    if (nextQty > stockQty) {
      await conn.rollback();
      const extraInfo = existing ? ` You already have ${existing.quantity} in your cart.` : "";
      return res.status(400).json({
        success: false,
        message: `Only ${stockQty} unit(s) available in stock for "${product.name}".${extraInfo}`
      });
    }

    let statusCode = 201;
    let action = "added";
    let message = `Added "${product.name}" to your cart.`;

    if (existing) {
      await conn.query(
        "UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?",
        [nextQty, existing.id, req.user.id]
      );
      statusCode = 200;
      action = "incremented";
      message = `Updated "${product.name}" quantity to ${nextQty}.`;
    } else {
      await conn.query(
        "INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)",
        [req.user.id, productId, nextQty]
      );
    }

    await conn.commit();
    const cart = await fetchUserCart(pool, req.user.id);

    return res.status(statusCode).json({
      success: true,
      action,
      message,
      ...cart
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
 * PUT / PATCH /api/cart/:productId
 * Body: { quantity }
 */
async function updateCartItemQuantity(req, res, next) {
  const productId = parsePositiveInt(req.params.productId);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid product ID."
    });
  }

  const nextQty = parsePositiveInt(req.body.quantity);
  if (!nextQty) {
    return res.status(400).json({
      success: false,
      message: "Invalid 'quantity'. Must be a positive integer of at least 1."
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [cartRows] = await conn.query(
      "SELECT id FROM cart_items WHERE user_id = ? AND product_id = ? LIMIT 1 FOR UPDATE",
      [req.user.id, productId]
    );
    if (!cartRows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Cart item not found for your account."
      });
    }

    const [productRows] = await conn.query(
      "SELECT id, name, stock_quantity, is_available FROM products WHERE id = ? LIMIT 1 FOR UPDATE",
      [productId]
    );
    const product = productRows[0];
    if (!product || !product.is_available || Number(product.stock_quantity) <= 0) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: "This product is currently out of stock."
      });
    }

    const stockQty = Number(product.stock_quantity);
    if (nextQty > stockQty) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Only ${stockQty} unit(s) available in stock for "${product.name}".`
      });
    }

    await conn.query(
      "UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?",
      [nextQty, cartRows[0].id, req.user.id]
    );

    await conn.commit();
    const cart = await fetchUserCart(pool, req.user.id);

    return res.json({
      success: true,
      message: `Updated "${product.name}" quantity to ${nextQty}.`,
      ...cart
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
 * DELETE /api/cart/:productId
 */
async function removeCartItem(req, res, next) {
  const productId = parsePositiveInt(req.params.productId);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid product ID."
    });
  }

  try {
    const [result] = await pool.query(
      "DELETE FROM cart_items WHERE user_id = ? AND product_id = ?",
      [req.user.id, productId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Product was not found in your cart."
      });
    }

    const cart = await fetchUserCart(pool, req.user.id);
    return res.json({
      success: true,
      message: "Item removed from your cart.",
      ...cart
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/cart
 */
async function clearCart(req, res, next) {
  try {
    await pool.query("DELETE FROM cart_items WHERE user_id = ?", [req.user.id]);
    const cart = await fetchUserCart(pool, req.user.id);
    return res.json({
      success: true,
      message: "Cart cleared.",
      ...cart
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/cart/merge
 * Safely merges guest localStorage cart items [{ product_id, quantity }] into customer's DB cart.
 */
async function mergeGuestCart(req, res, next) {
  const rawItems = req.body.items;
  if (!Array.isArray(rawItems)) {
    return res.status(400).json({
      success: false,
      message: "'items' must be an array of guest cart entries."
    });
  }
  if (rawItems.length > 100) {
    return res.status(400).json({
      success: false,
      message: "Guest cart merge limit exceeded (maximum 100 entries)."
    });
  }

  // Deduplicate incoming guest items by product_id
  const aggregated = new Map();
  const skipped = [];

  for (const entry of rawItems) {
    const pid = parsePositiveInt(entry?.product_id ?? entry?.id);
    const qty = parsePositiveInt(entry?.quantity ?? 1);
    if (!pid || !qty) {
      skipped.push({
        product_id: entry?.product_id ?? entry?.id ?? null,
        reason: "Invalid product ID or quantity."
      });
      continue;
    }
    aggregated.set(pid, (aggregated.get(pid) || 0) + qty);
  }

  if (aggregated.size === 0) {
    const cart = await fetchUserCart(pool, req.user.id);
    return res.json({
      success: true,
      merged_count: 0,
      adjusted: [],
      skipped,
      message: "No valid guest cart items to merge.",
      ...cart
    });
  }

  const productIds = Array.from(aggregated.keys());
  const placeholders = productIds.map(() => "?").join(", ");
  let conn;

  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [productRows] = await conn.query(
      `SELECT id, name, stock_quantity, is_available FROM products WHERE id IN (${placeholders}) FOR UPDATE`,
      productIds
    );
    const productMap = new Map(productRows.map((p) => [Number(p.id), p]));

    const [existingRows] = await conn.query(
      `SELECT id, product_id, quantity FROM cart_items WHERE user_id = ? AND product_id IN (${placeholders}) FOR UPDATE`,
      [req.user.id, ...productIds]
    );
    const existingMap = new Map(existingRows.map((r) => [Number(r.product_id), r]));

    let mergedCount = 0;
    const adjusted = [];

    for (const [pid, guestQty] of aggregated.entries()) {
      const product = productMap.get(pid);
      if (!product) {
        skipped.push({ product_id: pid, reason: "Product no longer exists." });
        continue;
      }

      const stockQty = Number(product.stock_quantity);
      if (!product.is_available || stockQty <= 0) {
        skipped.push({ product_id: pid, name: product.name, reason: "Out of stock." });
        continue;
      }

      const existing = existingMap.get(pid);
      const existingQty = existing ? Number(existing.quantity) : 0;
      const combined = existingQty + guestQty;
      const finalQty = Math.min(combined, stockQty);

      if (finalQty <= existingQty) {
        adjusted.push({
          product_id: pid,
          name: product.name,
          kept_quantity: existingQty,
          reason: `Already at maximum available stock (${stockQty}).`
        });
        continue;
      }

      if (finalQty < combined) {
        adjusted.push({
          product_id: pid,
          name: product.name,
          kept_quantity: finalQty,
          reason: `Adjusted to available stock limit (${stockQty}).`
        });
      }

      await conn.query(
        `INSERT INTO cart_items (user_id, product_id, quantity)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`,
        [req.user.id, pid, finalQty]
      );
      mergedCount += 1;
    }

    await conn.commit();
    const cart = await fetchUserCart(pool, req.user.id);

    return res.json({
      success: true,
      merged_count: mergedCount,
      adjusted,
      skipped,
      message:
        mergedCount > 0
          ? `Merged ${mergedCount} guest cart item(s) into your account.`
          : "Guest cart checked; no additional units added.",
      ...cart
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
  getCart,
  addToCart,
  updateCartItemQuantity,
  removeCartItem,
  clearCart,
  mergeGuestCart
};
