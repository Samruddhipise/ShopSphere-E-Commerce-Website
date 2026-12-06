const fs = require("fs");
const mysql = require("mysql2/promise");

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Builds a consistent MySQL 8.0+ connection configuration shared by the
 * application pool and CLI database scripts.
 *
 * Security behavior for caching_sha2_password:
 * - Prefers TLS (ssl) or a pinned server RSA public key (DB_SERVER_PUBLIC_KEY).
 * - In local development on localhost, accepts MySQL's local self-signed TLS
 *   certificate unless DB_SSL_CA is provided.
 * - Allows allowPublicKeyRetrieval ONLY if DB_SSL=false in non-production on localhost.
 */
function buildDbConfig({ includeDatabase = true, multipleStatements = false } = {}) {
  const host = process.env.DB_HOST || "localhost";
  const isProduction = process.env.NODE_ENV === "production";
  const isLocalhost = LOCAL_HOSTS.has(host.toLowerCase());

  const config = {
    host,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 10,
    queueLimit: 0,
    decimalNumbers: true,
    namedPlaceholders: true,
    multipleStatements
  };

  if (includeDatabase) {
    config.database = process.env.DB_NAME || "shopsphere_db";
  }

  if (process.env.DB_SERVER_PUBLIC_KEY) {
    config.serverPublicKey = fs.readFileSync(process.env.DB_SERVER_PUBLIC_KEY, "utf8");
  }

  const sslDisabled = process.env.DB_SSL === "false";
  if (!sslDisabled) {
    if (process.env.DB_SSL_CA) {
      config.ssl = {
        ca: fs.readFileSync(process.env.DB_SSL_CA, "utf8"),
        rejectUnauthorized: true
      };
    } else if (isProduction) {
      config.ssl = {
        rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false"
      };
    } else if (isLocalhost) {
      // Encrypt local MySQL 8.0 traffic using TLS even with MySQL's default self-signed cert
      config.ssl = {
        rejectUnauthorized: false
      };
    } else {
      config.ssl = {
        rejectUnauthorized: true
      };
    }
  } else if (!isProduction && isLocalhost) {
    // Only permitted in local development on localhost when TLS is explicitly disabled
    config.allowPublicKeyRetrieval = true;
  }

  return config;
}

const pool = mysql.createPool(buildDbConfig({ includeDatabase: true }));

/**
 * Verifies connectivity to the MySQL pool at startup or during health checks.
 */
async function testConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.ping();
  } finally {
    connection.release();
  }
}

module.exports = {
  buildDbConfig,
  pool,
  testConnection
};
