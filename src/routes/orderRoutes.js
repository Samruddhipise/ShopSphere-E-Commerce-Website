const express = require("express");
const orderController = require("../controllers/orderController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

router.use(authenticate);

// Static route must precede /:id
router.get("/checkout-summary", orderController.getCheckoutSummary);
router.get("/", orderController.listOrders);
router.post("/", verifyCsrf, orderController.createOrder);
router.get("/:id", orderController.getOrderById);
router.post("/:id/cancel", verifyCsrf, orderController.cancelOrder);

module.exports = router;
