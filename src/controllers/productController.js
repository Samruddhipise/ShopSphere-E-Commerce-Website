const { pool } = require("../config/db");

const SORT_MAP = {
  popular: "p.is_featured DESC, COALESCE(sales.units_sold, 0) DESC, p.discount_percentage DESC, p.id ASC",
  featured: "p.is_featured DESC, p.discount_percentage DESC, p.id ASC",
  newest: "p.created_at DESC, p.id DESC",
  price_asc: "p.selling_price ASC, p.id ASC",
  price_desc: "p.selling_price DESC, p.id ASC",
  name_asc: "p.name ASC, p.id ASC",
  name_desc: "p.name DESC, p.id ASC",
  discount: "p.discount_percentage DESC, p.id ASC"
};

const AVAILABILITY_VALUES = new Set(["all", "in_stock", "low_stock", "out_of_stock", "available"]);

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, "\\$&");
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

function formatProduct(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    slug: row.slug,
    brand: row.brand,
    category_id: row.category_id,
    category_name: row.category_name,
    category_slug: row.category_slug,
    description: row.description,
    original_price: Number(row.original_price),
    selling_price: Number(row.selling_price),
    discount_percentage: Number(row.discount_percentage),
    stock_quantity: Number(row.stock_quantity),
    stock_status: getStockStatus(row),
    image_url: row.image_url,
    fallback_image_url: row.fallback_image_url,
    is_available: Boolean(row.is_available),
    is_featured: Boolean(row.is_featured),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

/**
 * GET /api/products
 * Supports server-side pagination (default 20), search (name/brand/description/category),
 * filters (category, brand, minPrice, maxPrice, availability, featured), and sorting.
 */
async function listProducts(req, res, next) {
  try {
    const rawPage = req.query.page !== undefined ? String(req.query.page).trim() : "1";
    const rawLimit = req.query.limit !== undefined ? String(req.query.limit).trim() : "20";

    if (!/^\d+$/.test(rawPage) || Number(rawPage) < 1) {
      return res.status(400).json({ success: false, message: "Invalid 'page' parameter. Must be a positive integer." });
    }
    if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100) {
      return res.status(400).json({ success: false, message: "Invalid 'limit' parameter. Must be between 1 and 100." });
    }

    const page = Number(rawPage);
    const limit = Number(rawLimit);
    const offset = (page - 1) * limit;

    const sortKey = req.query.sort !== undefined ? String(req.query.sort).trim().toLowerCase() : "popular";
    if (!SORT_MAP[sortKey]) {
      return res.status(400).json({
        success: false,
        message: `Invalid 'sort' parameter. Allowed values: ${Object.keys(SORT_MAP).join(", ")}.`
      });
    }

    const availability = req.query.availability !== undefined
      ? String(req.query.availability).trim().toLowerCase()
      : "all";
    if (!AVAILABILITY_VALUES.has(availability)) {
      return res.status(400).json({
        success: false,
        message: "Invalid 'availability' parameter. Allowed values: all, in_stock, low_stock, out_of_stock, available."
      });
    }

    let minPrice = null;
    if (req.query.minPrice !== undefined && String(req.query.minPrice).trim() !== "") {
      minPrice = Number(req.query.minPrice);
      if (!Number.isFinite(minPrice) || minPrice < 0) {
        return res.status(400).json({ success: false, message: "Invalid 'minPrice' parameter. Must be a non-negative number." });
      }
    }

    let maxPrice = null;
    if (req.query.maxPrice !== undefined && String(req.query.maxPrice).trim() !== "") {
      maxPrice = Number(req.query.maxPrice);
      if (!Number.isFinite(maxPrice) || maxPrice < 0) {
        return res.status(400).json({ success: false, message: "Invalid 'maxPrice' parameter. Must be a non-negative number." });
      }
    }

    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
      return res.status(400).json({ success: false, message: "'minPrice' cannot be greater than 'maxPrice'." });
    }

    const whereClauses = [];
    const params = [];

    // Category filter (accepts numeric ID, slug, or exact category name)
    if (req.query.category !== undefined && String(req.query.category).trim() !== "" && String(req.query.category).trim().toLowerCase() !== "all") {
      const catParam = String(req.query.category).trim();
      if (/^\d+$/.test(catParam)) {
        whereClauses.push("c.id = ?");
        params.push(Number(catParam));
      } else {
        whereClauses.push("(c.slug = ? OR LOWER(c.name) = LOWER(?))");
        params.push(catParam, catParam);
      }
    }

    // Brand filter
    if (req.query.brand !== undefined && String(req.query.brand).trim() !== "" && String(req.query.brand).trim().toLowerCase() !== "all") {
      whereClauses.push("LOWER(p.brand) = LOWER(?)");
      params.push(String(req.query.brand).trim());
    }

    // Price range filters
    if (minPrice !== null) {
      whereClauses.push("p.selling_price >= ?");
      params.push(minPrice);
    }
    if (maxPrice !== null) {
      whereClauses.push("p.selling_price <= ?");
      params.push(maxPrice);
    }

    // Stock / availability filter
    if (availability === "in_stock") {
      whereClauses.push("p.is_available = TRUE AND p.stock_quantity > 0");
    } else if (availability === "low_stock") {
      whereClauses.push("p.is_available = TRUE AND p.stock_quantity BETWEEN 1 AND 5");
    } else if (availability === "out_of_stock") {
      whereClauses.push("(p.is_available = FALSE OR p.stock_quantity = 0)");
    } else if (availability === "available") {
      whereClauses.push("p.is_available = TRUE");
    }

    // Featured filter
    if (req.query.featured === "true") {
      whereClauses.push("p.is_featured = TRUE");
    } else if (req.query.featured === "false") {
      whereClauses.push("p.is_featured = FALSE");
    }

    // Search across name, brand, description, and category
    const searchRaw = (req.query.search ?? req.query.q ?? "").toString().trim();
    if (searchRaw.length > 0) {
      if (searchRaw.length > 100) {
        return res.status(400).json({ success: false, message: "Search query must be 100 characters or fewer." });
      }
      const pattern = `%${escapeLike(searchRaw)}%`;
      whereClauses.push("(p.name LIKE ? ESCAPE '\\\\' OR p.brand LIKE ? ESCAPE '\\\\' OR p.description LIKE ? ESCAPE '\\\\' OR c.name LIKE ? ESCAPE '\\\\')");
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

    // Total count query
    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM products p
       INNER JOIN categories c ON c.id = p.category_id
       ${whereSql}`,
      params
    );
    const totalItems = Number(countRow.total);
    const totalPages = Math.max(1, Math.ceil(totalItems / limit));

    // Paginated items query
    const orderBySql = SORT_MAP[sortKey];
    const [rows] = await pool.query(
      `SELECT
        p.id, p.sku, p.name, p.slug, p.brand, p.category_id,
        c.name AS category_name, c.slug AS category_slug,
        p.description, p.original_price, p.selling_price, p.discount_percentage,
        p.stock_quantity, p.image_url, p.fallback_image_url,
        p.is_available, p.is_featured, p.created_at, p.updated_at
       FROM products p
       INNER JOIN categories c ON c.id = p.category_id
       LEFT JOIN (
         SELECT product_id, SUM(quantity) AS units_sold
         FROM order_items
         GROUP BY product_id
       ) sales ON sales.product_id = p.id
       ${whereSql}
       ORDER BY ${orderBySql}
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    // Distinct brands (filtered by selected category if one is active, else all)
    let brandSql = "SELECT DISTINCT p.brand FROM products p INNER JOIN categories c ON c.id = p.category_id";
    const brandParams = [];
    if (req.query.category && String(req.query.category).trim().toLowerCase() !== "all") {
      const catParam = String(req.query.category).trim();
      if (/^\d+$/.test(catParam)) {
        brandSql += " WHERE c.id = ?";
        brandParams.push(Number(catParam));
      } else {
        brandSql += " WHERE (c.slug = ? OR LOWER(c.name) = LOWER(?))";
        brandParams.push(catParam, catParam);
      }
    }
    brandSql += " ORDER BY p.brand ASC";
    const [brandRows] = await pool.query(brandSql, brandParams);

    return res.json({
      success: true,
      products: rows.map(formatProduct),
      pagination: {
        page,
        limit,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1
      },
      filters: {
        brands: brandRows.map((b) => b.brand)
      }
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/products/featured
 * Returns featured products (default limit 12, max 50).
 */
async function getFeaturedProducts(req, res, next) {
  try {
    const rawLimit = req.query.limit !== undefined ? String(req.query.limit).trim() : "12";
    if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 50) {
      return res.status(400).json({ success: false, message: "Invalid 'limit' parameter. Must be between 1 and 50." });
    }
    const limit = Number(rawLimit);

    const [rows] = await pool.query(
      `SELECT
        p.id, p.sku, p.name, p.slug, p.brand, p.category_id,
        c.name AS category_name, c.slug AS category_slug,
        p.description, p.original_price, p.selling_price, p.discount_percentage,
        p.stock_quantity, p.image_url, p.fallback_image_url,
        p.is_available, p.is_featured, p.created_at, p.updated_at
       FROM products p
       INNER JOIN categories c ON c.id = p.category_id
       WHERE p.is_featured = TRUE
       ORDER BY p.is_available DESC, p.stock_quantity DESC, p.id ASC
       LIMIT ?`,
      [limit]
    );

    return res.json({
      success: true,
      products: rows.map(formatProduct)
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/products/suggestions?q=...
 * Lightweight autocomplete suggestions matching product name, brand, or category.
 */
async function getSearchSuggestions(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    if (q.length < 2) {
      return res.json({ success: true, suggestions: [] });
    }
    if (q.length > 100) {
      return res.status(400).json({ success: false, message: "Query too long." });
    }
    const pattern = `%${escapeLike(q)}%`;
    const [rows] = await pool.query(
      `SELECT p.id, p.name, p.brand, p.selling_price, p.image_url, p.fallback_image_url, c.name AS category_name
       FROM products p
       INNER JOIN categories c ON c.id = p.category_id
       WHERE p.name LIKE ? ESCAPE '\\\\' OR p.brand LIKE ? ESCAPE '\\\\' OR c.name LIKE ? ESCAPE '\\\\'
       ORDER BY p.is_featured DESC, p.name ASC
       LIMIT 8`,
      [pattern, pattern, pattern]
    );
    return res.json({ success: true, suggestions: rows });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/products/:id
 * Returns full product details plus any reviews (explicitly preserving is_demo flag).
 */
async function getProductById(req, res, next) {
  try {
    const rawId = String(req.params.id || "").trim();
    if (!/^\d+$/.test(rawId) || Number(rawId) < 1) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID. Product ID must be a positive integer."
      });
    }
    const productId = Number(rawId);

    const [rows] = await pool.query(
      `SELECT
        p.id, p.sku, p.name, p.slug, p.brand, p.category_id,
        c.name AS category_name, c.slug AS category_slug,
        p.description, p.original_price, p.selling_price, p.discount_percentage,
        p.stock_quantity, p.image_url, p.fallback_image_url,
        p.is_available, p.is_featured, p.created_at, p.updated_at
       FROM products p
       INNER JOIN categories c ON c.id = p.category_id
       WHERE p.id = ?
       LIMIT 1`,
      [productId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Product not found."
      });
    }

    const [reviewRows] = await pool.query(
      `SELECT id, reviewer_label, rating, comment, is_demo, created_at
       FROM product_reviews
       WHERE product_id = ?
       ORDER BY created_at DESC`,
      [productId]
    );

    return res.json({
      success: true,
      product: {
        ...formatProduct(rows[0]),
        reviews: reviewRows.map((r) => ({
          ...r,
          is_demo: Boolean(r.is_demo)
        }))
      }
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listProducts,
  getFeaturedProducts,
  getSearchSuggestions,
  getProductById
};
