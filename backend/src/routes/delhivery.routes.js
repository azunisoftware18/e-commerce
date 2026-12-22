import { Router } from "express";

const router = Router();

import {
  checkPincode,
  createWarehouse,
  createOrderShipment,
  downloadOrderShippingLabel,
  estimateOrderShippingCost,
  fetchOrderWaybill,
  listWarehouses,
  updateWarehouse,
} from "../controllers/delhivery.controller.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import { isAdmin } from "../middlewares/isAdmin.js";

router.post("/check-pincode", checkPincode);
router.get("/warehouses", authMiddleware, isAdmin, listWarehouses);
router.post("/warehouses", authMiddleware, isAdmin, createWarehouse);
router.put("/warehouses/:id", authMiddleware, isAdmin, updateWarehouse);
router.post(
  "/orders/:orderId/waybill",
  authMiddleware,
  isAdmin,
  fetchOrderWaybill,
);
router.post(
  "/orders/:orderId/shipment",
  authMiddleware,
  isAdmin,
  createOrderShipment,
);
router.post(
  "/orders/:orderId/shipping-cost",
  authMiddleware,
  isAdmin,
  estimateOrderShippingCost,
);
router.get(
  "/orders/:orderId/shipping-label",
  authMiddleware,
  isAdmin,
  downloadOrderShippingLabel,
);

export default router;
