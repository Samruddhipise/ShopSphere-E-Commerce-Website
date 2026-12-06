const { pool } = require("../config/db");
const {
  parsePositiveInt,
  fetchUserWishlist,
  fetchUserCart
} = require("../utils/cartWishlistHelper");

/**
 * GET /api/wishlist
 */
async function getWishlist(req, res, next) {
  try {
    const wishlist = await fetchUserWishlist(pool, req.user.id);
    return res.json({
      success: true,
      ...wishlist
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/wishlist
 * Body: { product_id }
 */
async function addToWishlist(req, res, next) {
  const productId = parsePositiveInt(req.body.product_id);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid 'product_id'. Must be a positive integer."
    });
  }

  try {
    const [productRows] = await pool.query(
      "SELECT id, name FROM products WHERE id = ? LIMIT 1",
      [productId]
    );
    const product = productRows[0];
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found."
      });
    }

    const [existing] = await pool.query(
      "SELECT id FROM wishlist_items WHERE user_id = ? AND product_id = ? LIMIT 1",
      [req.user.id, productId]
    );
    if (existing.length > 0) {
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_WISHLIST_ITEM",
        message: `"${product.name}" is already in your wishlist.`
      });
    }

    await pool.query(
      "INSERT INTO wishlist_items (user_id, product_id) VALUES (?, ?)",
      [req.user.id, productId]
    );

    const wishlist = await fetchUserWishlist(pool, req.user.id);
    return res.status(201).json({
      success: true,
      message: `Saved "${product.name}" to your wishlist.`,
      ...wishlist
    });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_WISHLIST_ITEM",
        message: "This product is already in your wishlist."
      });
    }
    return next(err);
  }
}

/**
 * DELETE /api/wishlist/:productId
 */
async function removeFromWishlist(req, res, next) {
  const productId = parsePositiveInt(req.params.productId);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid product ID."
    });
  }

  try {
    const [result] = await pool.query(
      "DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?",
      [req.user.id, productId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Product was not found in your wishlist."
      });
    }

    const wishlist = await fetchUserWishlist(pool, req.user.id);
    return res.json({
      success: true,
      message: "Removed item from your wishlist.",
      ...wishlist
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/wishlist/:productId/move-to-cart
 * Atomically adds/increments item into cart and removes it from wishlist.
 */
async function moveWishlistToCart(req, res, next) {
  const productId = parsePositiveInt(req.params.productId);
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: "Invalid product ID."
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [wishRows] = await conn.query(
      "SELECT id FROM wishlist_items WHERE user_id = ? AND product_id = ? LIMIT 1 FOR UPDATE",
      [req.user.id, productId]
    );
    if (!wishRows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Product was not found in your wishlist."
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
        message: product
          ? `"${product.name}" is currently out of stock and cannot be moved to cart.`
          : "Product not found."
      });
    }

    const stockQty = Number(product.stock_quantity);
    const [cartRows] = await conn.query(
      "SELECT id, quantity FROM cart_items WHERE user_id = ? AND product_id = ? LIMIT 1 FOR UPDATE",
      [req.user.id, productId]
    );

    const existingCart = cartRows[0];
    if (existingCart) {
      const nextQty = Number(existingCart.quantity) + 1;
      if (nextQty > stockQty) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `Only ${stockQty} unit(s) available in stock for "${product.name}" (already in cart).`
        });
      }
      await conn.query(
        "UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?",
        [nextQty, existingCart.id, req.user.id]
      );
    } else {
      await conn.query(
        "INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, 1)",
        [req.user.id, productId]
      );
    }

    await conn.query(
      "DELETE FROM wishlist_items WHERE id = ? AND user_id = ?",
      [wishRows[0].id, req.user.id]
    );

    await conn.commit();
    const [cart, wishlist] = await Promise.all([
      fetchUserCart(pool, req.user.id),
      fetchUserWishlist(pool, req.user.id)
    ]);

    return res.json({
      success: true,
      message: `Moved "${product.name}" from wishlist to cart.`,
      cart,
      wishlist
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
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  moveWishlistToCart
};
