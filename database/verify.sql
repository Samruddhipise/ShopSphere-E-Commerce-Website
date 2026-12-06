-- ============================================================================
-- ShopSphere Phase 1 SQL Verification Queries
-- ============================================================================

USE shopsphere_db;

-- 1. Total product count (expected: 200)
SELECT COUNT(*) AS total_products FROM products;

-- 2. Product count per category (expected: 30, 25, 25, 25, 20, 20, 15, 15, 15, 10)
SELECT
  c.id,
  c.name AS category_name,
  COUNT(p.id) AS product_count
FROM categories c
LEFT JOIN products p ON p.category_id = c.id
GROUP BY c.id, c.name
ORDER BY c.display_order;

-- 3. Inventory status breakdown (in-stock, low-stock <= 5, out-of-stock = 0)
SELECT
  SUM(CASE WHEN stock_quantity > 5 THEN 1 ELSE 0 END) AS healthy_stock,
  SUM(CASE WHEN stock_quantity BETWEEN 1 AND 5 THEN 1 ELSE 0 END) AS low_stock,
  SUM(CASE WHEN stock_quantity = 0 THEN 1 ELSE 0 END) AS out_of_stock,
  SUM(CASE WHEN is_featured = TRUE THEN 1 ELSE 0 END) AS featured_products,
  SUM(CASE WHEN is_available = FALSE THEN 1 ELSE 0 END) AS unavailable_products
FROM products;

-- 4. Duplicate checks (expected: 0 rows)
SELECT sku, COUNT(*) AS cnt FROM products GROUP BY sku HAVING cnt > 1;
SELECT name, COUNT(*) AS cnt FROM products GROUP BY name HAVING cnt > 1;
SELECT image_url, COUNT(*) AS cnt FROM products GROUP BY image_url HAVING cnt > 1;

-- 5. Verify generated discount_percentage calculation sample
SELECT id, sku, name, brand, original_price, selling_price, discount_percentage, stock_quantity
FROM products
ORDER BY id
LIMIT 10;
