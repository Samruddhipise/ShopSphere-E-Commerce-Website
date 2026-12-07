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

async function migratePhase6() {
  await addColumnIfMissing(
    "orders",
    "stock_deducted",
    "stock_deducted BOOLEAN NOT NULL DEFAULT FALSE AFTER idempotency_key"
  );

  // Backfill any historical COD or paid orders as stock_deducted = TRUE
  await pool.query(
    "UPDATE orders SET stock_deducted = TRUE WHERE (payment_method = 'COD' OR payment_status = 'paid') AND stock_deducted = FALSE"
  );

  await pool.query(`
    ALTER TABLE payments
    MODIFY COLUMN status ENUM('pending', 'created', 'paid', 'failed', 'cancelled', 'expired', 'refunded')
    NOT NULL DEFAULT 'pending'
  `);

  await addColumnIfMissing(
    "payments",
    "payment_channel",
    "payment_channel VARCHAR(40) NULL AFTER payment_method"
  );
  await addColumnIfMissing(
    "payments",
    "razorpay_event_id",
    "razorpay_event_id VARCHAR(100) NULL AFTER razorpay_signature"
  );
  await addColumnIfMissing(
    "payments",
    "expires_at",
    "expires_at TIMESTAMP NULL AFTER verified_at"
  );

  if (!(await indexExists("payments", "uq_payments_rzp_event"))) {
    await pool.query(
      "ALTER TABLE payments ADD UNIQUE KEY uq_payments_rzp_event (razorpay_event_id)"
    );
    console.log("Added unique index uq_payments_rzp_event");
  }

  console.log("Phase 6 non-destructive migration complete.");
}

if (require.main === module) {
  migratePhase6()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Phase 6 migration failed:", err);
      process.exit(1);
    });
}

module.exports = { migratePhase6 };
