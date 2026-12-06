const { pool } = require("../config/db");

/**
 * GET /api/categories
 * Returns all categories ordered by display_order with live product counts.
 */
async function listCategories(_req, res, next) {
  try {
    const [rows] = await pool.query(`
      SELECT
        c.id,
        c.name,
        c.slug,
        c.description,
        c.fallback_image_url,
        c.display_order,
        COUNT(p.id) AS product_count,
        SUM(CASE WHEN p.is_available = TRUE AND p.stock_quantity > 0 THEN 1 ELSE 0 END) AS in_stock_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id
      GROUP BY c.id, c.name, c.slug, c.description, c.fallback_image_url, c.display_order
      ORDER BY c.display_order ASC, c.id ASC
    `);

    return res.json({
      success: true,
      categories: rows
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listCategories
};
