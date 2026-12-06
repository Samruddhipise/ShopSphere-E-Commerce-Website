require("dotenv").config();

const app = require("./app");
const { testConnection } = require("./config/db");

const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  try {
    await testConnection();
    console.log("MySQL database connected successfully.");
  } catch (err) {
    console.warn("Warning: MySQL connection failed at startup:", err.message);
    console.warn("Server will start, but database-backed endpoints require valid .env credentials.");
  }

  app.listen(PORT, () => {
    console.log(`ShopSphere server running at http://localhost:${PORT}`);
  });
}

startServer();
