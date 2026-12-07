const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const { testConnection } = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const productRoutes = require("./routes/productRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const cartRoutes = require("./routes/cartRoutes");
const wishlistRoutes = require("./routes/wishlistRoutes");
const addressRoutes = require("./routes/addressRoutes");
const orderRoutes = require("./routes/orderRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

const app = express();

// Security & HTTP headers
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  })
);

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:5000",
    credentials: true
  })
);

app.use(cookieParser());
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith("/api/payments/razorpay/webhook")) {
        req.rawBody = buf;
      }
    }
  })
);
app.use(express.urlencoded({ extended: true }));

// General API rate limiter
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false
});
app.use("/api", apiLimiter);

// Health check endpoint verifying API + MySQL status
app.get("/api/health", async (_req, res) => {
  try {
    await testConnection();
    res.json({
      success: true,
      service: "ShopSphere API",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      service: "ShopSphere API",
      database: "disconnected",
      error: err.message
    });
  }
});

// Phase 2 Authentication & Profile routes
app.use("/api/auth", authRoutes);

// Phase 3 Dynamic Product Catalog & Category routes
app.use("/api/products", productRoutes);
app.use("/api/categories", categoryRoutes);

// Phase 4 Cart & Wishlist routes
app.use("/api/cart", cartRoutes);
app.use("/api/wishlist", wishlistRoutes);

// Phase 5 Delivery Addresses & Orders routes
app.use("/api/addresses", addressRoutes);
app.use("/api/orders", orderRoutes);

// Phase 6 Razorpay Test-Mode Payment routes
app.use("/api/payments", paymentRoutes);

// Serve ONLY public/ static assets (dotfiles denied — .env, src/, database/ cannot be accessed)
app.use(
  express.static(path.join(__dirname, "..", "public"), {
    dotfiles: "deny"
  })
);

// Explicitly expose only storefront HTML pages from root
app.get(["/", "/index.html"], (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "index.html"));
});

app.get("/login.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "login.html"));
});

app.get("/checkout.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "checkout.html"));
});

app.get("/order-confirmation.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "order-confirmation.html"));
});

app.get("/orders.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "orders.html"));
});

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
