const FREE_DELIVERY_THRESHOLD = 999;
const STANDARD_DELIVERY_CHARGE = 49;

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function calculateDeliveryCharge(subtotal) {
  const cleanSub = roundMoney(subtotal);
  if (cleanSub <= 0) return 0;
  return cleanSub >= FREE_DELIVERY_THRESHOLD ? 0 : STANDARD_DELIVERY_CHARGE;
}

/**
 * Parses a strict positive integer (> 0, <= 2147483647). Returns null if invalid.
 */
function parsePositiveInt(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) return null;
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2147483647) return null;
    return parsed;
  }
  return null;
}

function getStockStatus(row) {
  if (!row.is_available || Number(row.stock_quantity) <= 0) {
    return "OUT_OF_STOCK";
  }
  if (Number(row.stock_quantity) <= 5) {
    return "LOW_STOCK";
  }
  return "IN_STOCK";
}

function buildCartSummary(items) {
  let totalQuantity = 0;
  let originalSubtotal = 0;
  let subtotal = 0;
  let hasStockIssues = false;

  for (const item of items) {
    totalQuantity += item.quantity;
    originalSubtotal += item.line_original_total;
    subtotal += item.line_selling_total;
    if (item.has_stock_issue) {
      hasStockIssues = true;
    }
  }

  originalSubtotal = roundMoney(originalSubtotal);
  subtotal = roundMoney(subtotal);
  const discountTotal = roundMoney(Math.max(0, originalSubtotal - subtotal));
  const deliveryCharge = calculateDeliveryCharge(subtotal);
  const payableTotal = roundMoney(subtotal + deliveryCharge);

  return {
    item_count: items.length,
    total_quantity: totalQuantity,
    original_subtotal: originalSubtotal,
    discount_total: discountTotal,
    subtotal,
    delivery_charge: deliveryCharge,
    free_delivery_threshold: FREE_DELIVERY_THRESHOLD,
    amount_for_free_delivery: subtotal > 0 && subtotal < FREE_DELIVERY_THRESHOLD
      ? roundMoney(FREE_DELIVERY_THRESHOLD - subtotal)
      : 0,
    total_amount: subtotal,
    payable_total: payableTotal,
    has_stock_issues: hasStockIssues
  };
}

/**
 * Loads the authenticated user's cart from MySQL with server-side price & stock calculation.
 */
async function fetchUserCart(executor, userId) {
  const [rows] = await executor.query(
    `SELECT
       ci.id AS cart_item_id,
       ci.product_id,
       ci.quantity,
       ci.created_at AS added_at,
       ci.updated_at,
       p.sku,
       p.name,
       p.slug,
       p.brand,
       c.name AS category_name,
       p.original_price,
       p.selling_price,
       p.discount_percentage,
       p.stock_quantity,
       p.is_available,
       p.image_url,
       p.fallback_image_url
     FROM cart_items ci
     INNER JOIN products p ON p.id = ci.product_id
     INNER JOIN categories c ON c.id = p.category_id
     WHERE ci.user_id = ?
     ORDER BY ci.created_at DESC, ci.id DESC`,
    [userId]
  );

  const items = rows.map((row) => {
    const qty = Number(row.quantity);
    const originalPrice = roundMoney(row.original_price);
    const sellingPrice = roundMoney(row.selling_price);
    const stockQty = Number(row.stock_quantity);
    const isAvailable = Boolean(row.is_available);
    const lineOriginalTotal = roundMoney(originalPrice * qty);
    const lineSellingTotal = roundMoney(sellingPrice * qty);
    const lineDiscount = roundMoney(Math.max(0, lineOriginalTotal - lineSellingTotal));

    let availabilityWarning = null;
    if (!isAvailable || stockQty <= 0) {
      availabilityWarning = "Currently out of stock. Remove to proceed.";
    } else if (qty > stockQty) {
      availabilityWarning = `Only ${stockQty} unit(s) currently available in stock.`;
    }

    return {
      cart_item_id: row.cart_item_id,
      product_id: row.product_id,
      sku: row.sku,
      name: row.name,
      slug: row.slug,
      brand: row.brand,
      category_name: row.category_name,
      image_url: row.image_url,
      fallback_image_url: row.fallback_image_url,
      original_price: originalPrice,
      selling_price: sellingPrice,
      discount_percentage: Number(row.discount_percentage),
      stock_quantity: stockQty,
      is_available: isAvailable,
      stock_status: getStockStatus(row),
      quantity: qty,
      line_original_total: lineOriginalTotal,
      line_selling_total: lineSellingTotal,
      line_discount: lineDiscount,
      has_stock_issue: Boolean(availabilityWarning),
      availability_warning: availabilityWarning,
      added_at: row.added_at,
      updated_at: row.updated_at
    };
  });

  return {
    items,
    summary: buildCartSummary(items)
  };
}

/**
 * Loads the authenticated user's wishlist from MySQL with live product pricing & stock status.
 */
async function fetchUserWishlist(executor, userId) {
  const [rows] = await executor.query(
    `SELECT
       wi.id AS wishlist_item_id,
       wi.product_id,
       wi.created_at AS added_at,
       p.sku,
       p.name,
       p.slug,
       p.brand,
       c.name AS category_name,
       p.original_price,
       p.selling_price,
       p.discount_percentage,
       p.stock_quantity,
       p.is_available,
       p.image_url,
       p.fallback_image_url
     FROM wishlist_items wi
     INNER JOIN products p ON p.id = wi.product_id
     INNER JOIN categories c ON c.id = p.category_id
     WHERE wi.user_id = ?
     ORDER BY wi.created_at DESC, wi.id DESC`,
    [userId]
  );

  const items = rows.map((row) => ({
    wishlist_item_id: row.wishlist_item_id,
    product_id: row.product_id,
    sku: row.sku,
    name: row.name,
    slug: row.slug,
    brand: row.brand,
    category_name: row.category_name,
    image_url: row.image_url,
    fallback_image_url: row.fallback_image_url,
    original_price: roundMoney(row.original_price),
    selling_price: roundMoney(row.selling_price),
    discount_percentage: Number(row.discount_percentage),
    stock_quantity: Number(row.stock_quantity),
    is_available: Boolean(row.is_available),
    stock_status: getStockStatus(row),
    added_at: row.added_at
  }));

  return {
    items,
    count: items.length
  };
}

module.exports = {
  FREE_DELIVERY_THRESHOLD,
  STANDARD_DELIVERY_CHARGE,
  roundMoney,
  calculateDeliveryCharge,
  parsePositiveInt,
  getStockStatus,
  fetchUserCart,
  fetchUserWishlist
};
