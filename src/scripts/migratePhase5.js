require("dotenv").config();
const { pool } = require("../config/db");

async function columnExists(table, column) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return Number(rows[0].cnt) > 0;
}

async function indexExists(table, indexName) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, indexName]
  );
  return Number(rows[0].cnt) > 0;
}

async function addColumnIfMissing(table, column, definitionSql) {
  if (!(await columnExists(table, column))) {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definitionSql}`);
    console.log(`Added column ${table}.${column}`);
  }
}

async function migratePhase5() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS delivery_addresses (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id INT UNSIGNED NOT NULL,
      full_name VARCHAR(120) NOT NULL,
      mobile_number VARCHAR(20) NOT NULL,
      house_flat VARCHAR(120) NOT NULL,
      street_area VARCHAR(220) NOT NULL,
      landmark VARCHAR(160) NULL,
      city VARCHAR(80) NOT NULL,
      state VARCHAR(80) NOT NULL,
      pincode CHAR(6) NOT NULL,
      address_type ENUM('Home', 'Work') NOT NULL DEFAULT 'Home',
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      CONSTRAINT fk_delivery_addresses_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      INDEX idx_delivery_addresses_user (user_id, is_default)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  console.log("Verified table delivery_addresses");

  await pool.query(`
    ALTER TABLE orders
    MODIFY COLUMN status ENUM('pending','placed','confirmed','packed','processing','shipped','delivered','cancelled')
    NOT NULL DEFAULT 'pending'
  `);

  await addColumnIfMissing("orders", "original_subtotal", "original_subtotal DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER order_number");
  await addColumnIfMissing("orders", "discount_total", "discount_total DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER original_subtotal");
  await addColumnIfMissing("orders", "delivery_charge", "delivery_charge DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER discount_total");
  await addColumnIfMissing("orders", "shipping_landmark", "shipping_landmark VARCHAR(160) NULL AFTER shipping_address");
  await addColumnIfMissing("orders", "shipping_state", "shipping_state VARCHAR(80) NOT NULL DEFAULT '' AFTER shipping_city");
  await addColumnIfMissing("orders", "shipping_address_type", "shipping_address_type ENUM('Home', 'Work') NOT NULL DEFAULT 'Home' AFTER shipping_pincode");
  await addColumnIfMissing("orders", "idempotency_key", "idempotency_key VARCHAR(80) NULL AFTER shipping_address_type");
  await addColumnIfMissing("orders", "stock_restored", "stock_restored BOOLEAN NOT NULL DEFAULT FALSE AFTER idempotency_key");
  await addColumnIfMissing("orders", "cancelled_at", "cancelled_at TIMESTAMP NULL AFTER stock_restored");
  await addColumnIfMissing("orders", "cancellation_reason", "cancellation_reason VARCHAR(255) NULL AFTER cancelled_at");

  if (!(await indexExists("orders", "uq_orders_user_idempotency"))) {
    await pool.query("ALTER TABLE orders ADD UNIQUE KEY uq_orders_user_idempotency (user_id, idempotency_key)");
    console.log("Added unique index uq_orders_user_idempotency");
  }

  await addColumnIfMissing("order_items", "brand", "brand VARCHAR(100) NOT NULL DEFAULT '' AFTER product_name");
  await addColumnIfMissing("order_items", "original_price", "original_price DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER brand");
  await addColumnIfMissing("order_items", "discount_percentage", "discount_percentage TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER unit_price");
  await addColumnIfMissing("order_items", "image_url", "image_url VARCHAR(600) NOT NULL DEFAULT '' AFTER discount_percentage");
  await addColumnIfMissing("order_items", "fallback_image_url", "fallback_image_url VARCHAR(600) NOT NULL DEFAULT '' AFTER image_url");

  console.log("Phase 5 non-destructive migration complete.");
}

if (require.main === module) {
  migratePhase5()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Phase 5 migration failed:", err);
      process.exit(1);
    });
}

module.exports = { migratePhase5 };
