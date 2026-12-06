require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const { buildDbConfig } = require("../config/db");

async function runSqlFile(connection, filePath) {
  const sql = fs.readFileSync(filePath, "utf8");
  await connection.query(sql);
}

async function main() {
  const connection = await mysql.createConnection(
    buildDbConfig({ includeDatabase: false, multipleStatements: true })
  );

  try {
    console.log("Applying database/schema.sql...");
    await runSqlFile(connection, path.join(__dirname, "..", "..", "database", "schema.sql"));

    console.log("Applying database/seed.sql (200 products)...");
    await runSqlFile(connection, path.join(__dirname, "..", "..", "database", "seed.sql"));

    console.log("Database schema and 200-product seed applied successfully.");
  } finally {
    await connection.end();
  }
}

main().catch((err) => {
  console.error("Database initialization failed:", err.message);
  process.exit(1);
});
