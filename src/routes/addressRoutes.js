const express = require("express");
const addressController = require("../controllers/addressController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrf } = require("../middleware/csrfMiddleware");

const router = express.Router();

router.use(authenticate);

router.get("/", addressController.listAddresses);
router.post("/", verifyCsrf, addressController.createAddress);
router.put("/:id", verifyCsrf, addressController.updateAddress);
router.patch("/:id/default", verifyCsrf, addressController.setDefaultAddress);
router.delete("/:id", verifyCsrf, addressController.deleteAddress);

module.exports = router;
