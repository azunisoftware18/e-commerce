import { Router } from "express";

const router = Router();

import {
  checkPincode,
  expectedTat,
  createWarehouse,
  createOrderShipment,
  createReverseShipment,
  updateOrderShipment,
  updateOrderEwaybill,
  downloadOrderShippingLabel,
  estimateOrderShippingCost,
  fetchOrderWaybill,
  listWarehouses,
  updateWarehouse,
  trackOrderShipment,
  trackCustomerOrderShipment,
  trackShipment,
  createPickupRequest,
  listPickupRequests,
  createNdrAction,
  getNdrStatus,
  listNdrActions,
} from "../controllers/delhivery.controller.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import { isAdmin } from "../middlewares/isAdmin.js";

router.post("/check-pincode", checkPincode);
router.post("/expected-tat", expectedTat);
router.post("/warehouses/:warehouseId/expected-tat", authMiddleware, isAdmin, expectedTat);
router.put("/orders/:orderId/ewaybill", authMiddleware, isAdmin, updateOrderEwaybill);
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
router.put(
  "/orders/:orderId/shipment",
  authMiddleware,
  isAdmin,
  updateOrderShipment,
);
router.post(
  "/orders/:orderId/reverse-shipment",
  authMiddleware,
  isAdmin,
  createReverseShipment,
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
router.get(
  "/orders/:orderId/tracking",
  authMiddleware,
  isAdmin,
  trackOrderShipment,
);
router.get(
  "/customer-orders/:orderId/tracking",
  authMiddleware,
  trackCustomerOrderShipment,
);
router.get("/track/:waybill", authMiddleware, isAdmin, trackShipment);
router.get("/pickup-requests", authMiddleware, isAdmin, listPickupRequests);
router.post("/pickup-requests", authMiddleware, isAdmin, createPickupRequest);
router.post("/ndr/action", authMiddleware, isAdmin, createNdrAction);
router.get("/ndr/actions", authMiddleware, isAdmin, listNdrActions);
router.get("/ndr/status/:requestId", authMiddleware, isAdmin, getNdrStatus);

export default router;
