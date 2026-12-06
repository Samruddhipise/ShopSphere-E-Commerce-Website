const express = require("express");
const cartController = require("../controllers/cartController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

// All cart routes require verified JWT customer session; mutating routes also enforce CSRF.
router.use(authenticate);

router.get("/", cartController.getCart);
router.post("/merge", verifyCsrf, cartController.mergeGuestCart);
router.post("/", verifyCsrf, cartController.addToCart);
router.put("/:productId", verifyCsrf, cartController.updateCartItemQuantity);
router.patch("/:productId", verifyCsrf, cartController.updateCartItemQuantity);
router.delete("/:productId", verifyCsrf, cartController.removeCartItem);
router.delete("/", verifyCsrf, cartController.clearCart);

module.exports = router;
