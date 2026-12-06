const express = require("express");
const wishlistController = require("../controllers/wishlistController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

// All wishlist routes require verified JWT customer session; mutating routes also enforce CSRF.
router.use(authenticate);

router.get("/", wishlistController.getWishlist);
router.post("/", verifyCsrf, wishlistController.addToWishlist);
router.post("/:productId/move-to-cart", verifyCsrf, wishlistController.moveWishlistToCart);
router.delete("/:productId", verifyCsrf, wishlistController.removeFromWishlist);

module.exports = router;
