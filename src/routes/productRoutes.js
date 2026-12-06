const express = require("express");
const productController = require("../controllers/productController");

const router = express.Router();

// Static sub-routes MUST precede /:id
router.get("/featured", productController.getFeaturedProducts);
router.get("/suggestions", productController.getSearchSuggestions);
router.get("/", productController.listProducts);
router.get("/:id", productController.getProductById);

module.exports = router;
