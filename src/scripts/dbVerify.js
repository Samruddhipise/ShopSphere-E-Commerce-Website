require("dotenv").config();

const { pool } = require("../config/db");

async function main() {
  try {
    const [[totalRow]] = await pool.query("SELECT COUNT(*) AS total_products FROM products");
    console.log("Total products:", totalRow.total_products);

    const [catRows] = await pool.query(`
      SELECT c.id, c.name AS category_name, COUNT(p.id) AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id
      GROUP BY c.id, c.name
      ORDER BY c.display_order
    `);
    console.table(catRows);

    const [[invRow]] = await pool.query(`
      SELECT
        SUM(CASE WHEN stock_quantity > 5 THEN 1 ELSE 0 END) AS healthy_stock,
        SUM(CASE WHEN stock_quantity BETWEEN 1 AND 5 THEN 1 ELSE 0 END) AS low_stock,
        SUM(CASE WHEN stock_quantity = 0 THEN 1 ELSE 0 END) AS out_of_stock,
        SUM(CASE WHEN is_featured = TRUE THEN 1 ELSE 0 END) AS featured_products,
        SUM(CASE WHEN is_available = FALSE THEN 1 ELSE 0 END) AS unavailable_products
      FROM products
    `);
    console.log("Inventory summary:", invRow);

    const [dupSkus] = await pool.query("SELECT sku, COUNT(*) AS cnt FROM products GROUP BY sku HAVING cnt > 1");
    const [dupNames] = await pool.query("SELECT name, COUNT(*) AS cnt FROM products GROUP BY name HAVING cnt > 1");
    console.log("Duplicate SKUs:", dupSkus.length, "| Duplicate Names:", dupNames.length);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Verification query failed:", err.message);
  process.exit(1);
});
