import { checkNdrEligibility, ndrOutcome } from "../services/ndr.js";
import { layoutShippingLabel } from "../services/labelLayout.js";
import { orderWeightGrams, validGrams } from "../utils/shippingWeight.js";
import {
  checkPincodeServiceability,
  createDelhiveryWarehouse,
  updateDelhiveryWarehouse,
  createDelhiveryPickupRequest,
  createDelhiveryNdrAction,
  getDelhiveryNdrStatus,
  createDelhiveryShipment,
  updateDelhiveryShipment,
  updateDelhiveryEwaybill,
  fetchDelhiveryWaybills,
  generateDelhiveryShippingLabel,
  getDelhiveryShippingCost,
  getExpectedTat,
  trackDelhiveryShipment,
} from "../services/delhivery.service.js";
import prisma from "../db/db.js";
import { randomUUID } from "node:crypto";

const normalizeErrors = (value) => {
  if (value == null || value === "") {
    return [];
  }

  const errors = Array.isArray(value) ? value : [value];
  return errors.map((item) =>
    typeof item === "string" ? item : JSON.stringify(item),
  );
};

const providerFailureStatuses = [
  "fail",
  "failed",
  "failure",
  "error",
  "rejected",
];

const getProviderErrors = (response) => {
  if (typeof response === "string") {
    return normalizeErrors(response);
  }

  const errors = normalizeErrors(
    response?.error ??
      response?.errors ??
      response?.detail ??
      response?.details,
  );
  const packageRemarks = Array.isArray(response?.packages)
    ? response.packages
        .filter((item) =>
          providerFailureStatuses.includes(
            String(item?.status || "").toLowerCase(),
          ),
        )
        .flatMap((item) => normalizeErrors(item?.remarks))
    : [];

  return [...errors, ...packageRemarks];
};

const hasPartialSaveWarning = (response) =>
  /partially saved|partial save/i.test(JSON.stringify(response));

const hasInsufficientBalanceError = (response) =>
  /insufficient balance/i.test(JSON.stringify(response));

const hasWarehouseAlreadyExistsError = (response, error) =>
  /warehouse.*(already exists|already created)|((already exists|already created).*warehouse)/i.test(
    JSON.stringify(response || error?.message || ""),
  );

const parseProviderBody = (body) => {
  if (Buffer.isBuffer(body)) {
    const text = body.toString("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return body;
};

const noLabelPackage = (result) =>
  (result?.packages_found === 0 || result?.packages_found === "0") &&
  (result.packages === null ||
    (Array.isArray(result.packages) && !result.packages.length)) &&
  !result.error &&
  !result.Error &&
  result.success !== false;

const providerFailureResponse = (res, error, action, fallbackMessage) => {
  const providerResponse = parseProviderBody(error.response?.data);
  const details = getProviderErrors(providerResponse);
  console.error(
    `Delhivery ${action} failed:`,
    providerResponse || error.message,
  );
  const missingToken =
    error.message === "Delhivery API token is not configured";

  return res.status(missingToken ? 503 : 502).json({
    success: false,
    message: missingToken
      ? error.message
      : fallbackMessage ||
        providerResponse?.message ||
        providerResponse?.detail ||
        `Delhivery ${action} failed. Please try again.`,
    details: details.length ? details : error.code ? [`${error.code}: ${error.message}`] : [],
  });
};

const hasProviderRejected = (response) => {
  if (response?.success === false || response?.status === false) {
    return true;
  }
  const errors = getProviderErrors(response);
  const responseStatus = String(response?.status || "").toLowerCase();
  const packageStatuses = Array.isArray(response?.packages)
    ? response.packages.map((item) => String(item?.status || "").toLowerCase())
    : [];
  return (
    errors.length > 0 ||
    providerFailureStatuses.includes(responseStatus) ||
    packageStatuses.some((status) => providerFailureStatuses.includes(status))
  );
};

const hasShipmentManifested = (response) => {
  if (response?.success === true) {
    return true;
  }
  const packages = Array.isArray(response?.packages) ? response.packages : [];
  return (
    packages.length > 0 &&
    packages.every((item) =>
      ["success", "succeeded", "manifested"].includes(
        String(item?.status || "").toLowerCase(),
      ),
    )
  );
};

const getOrderForShipment = (id) =>
  prisma.order.findUnique({
    where: { id },
    include: {
      customer: true,
      shipping: true,
      items: { include: { product: true } },
      delhiveryShipment: true,
      reverseShipment: true,
    },
  });

const isValidDateOnly = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

const validateWarehouse = (warehouse) => {
  const requiredFields = [
    "name",
    "email",
    "phone",
    "address",
    "city",
    "country",
    "pin",
    "return_address",
    "return_pin",
    "return_city",
    "return_state",
    "return_country",
  ];
  const missingFields = requiredFields.filter(
    (field) => !String(warehouse[field] || "").trim(),
  );

  if (missingFields.length) {
    return `Required warehouse fields are missing: ${missingFields.join(", ")}`;
  }

  if (
    !/^\d{6}$/.test(String(warehouse.pin)) ||
    !/^\d{6}$/.test(String(warehouse.return_pin))
  ) {
    return "Pickup and return pincodes must be 6 digits.";
  }

  if (!/^\d{10}$/.test(String(warehouse.phone))) {
    return "Please enter a valid 10-digit mobile number.";
  }

  return null;
};

const warehouseRejected = (result) =>
  !result ||
  typeof result !== "object" ||
  Array.isArray(result) ||
  result.success === false ||
  result.status === false ||
  Boolean(result.error) ||
  providerFailureStatuses.includes(String(result.status).toLowerCase());

const respondToProviderFailure = (res, result) => {
  const details = getProviderErrors(result);
  const isInvalidToken = /invalid token/i.test(
    [result?.message, ...details].join(" "),
  );

  return res.status(502).json({
    success: false,
    message: isInvalidToken
      ? "Delhivery rejected the API token. Use a token for the configured staging/production environment, then restart the backend."
      : result?.message || "Delhivery could not create the warehouse.",
    details,
    error_code: result?.error_code || [],
    data: result?.data,
  });
};

const respondToProviderException = (res, error) => {
  const providerResponse = error.response?.data;
  const details = getProviderErrors(providerResponse);
  const isMissingToken =
    error.message === "Delhivery API token is not configured";
  const isInvalidToken =
    error.response?.status === 401 ||
    error.response?.status === 403 ||
    /invalid token/i.test([providerResponse?.message, ...details].join(" "));
  const message = isInvalidToken
    ? "Delhivery rejected the API token. Use a token for the configured staging/production environment, then restart the backend."
    : isMissingToken
      ? error.message
      : providerResponse?.message ||
        providerResponse?.detail ||
        (error.code === "ECONNABORTED"
          ? "The request to Delhivery timed out."
          : providerResponse
            ? "Delhivery rejected the warehouse request."
            : "Could not connect to Delhivery.");

  if (details.length === 0 && error.message && !isMissingToken) {
    details.push(
      error.code ? `${error.code}: ${error.message}` : error.message,
    );
  }

  console.error(
    "Delhivery warehouse creation failed:",
    providerResponse || error.message,
  );

  return res.status(502).json({
    success: false,
    message,
    details,
    error_code: providerResponse?.error_code || [],
    data: providerResponse?.data,
  });
};

export const expectedTat = async (req, res) => {
  const { pincode, shippingMode = "Surface", pickupDate, productType = "" } = req.body || {};
  const destination = String(pincode ?? "").trim();
  const reject = (status, message) => res.status(status).json({ success: false, message });
  if (!/^\d{6}$/.test(destination) || !["Surface", "Express"].includes(shippingMode) ||
      typeof productType !== "string" || productType.length > 64) {
    return reject(400, "Invalid delivery pincode, shipping mode or product type.");
  }
  // Delhivery expects a local pickup timestamp. Assume next-day dispatch
  // at noon unless an admin selects a date; this does not book a pickup.
  const now = new Date(Date.now() + 330 * 60000);
  const today = now.toISOString().slice(0, 10);
  const date = pickupDate ?? new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  if (typeof date !== "string" || !isValidDateOnly(date) || date < today) {
    return reject(400, "Choose today or a future pickup date.");
  }
  const time = date === today && now.getUTCHours() >= 12 ? now.toISOString().slice(11, 16) : "12:00";
  try {
    const warehouseId = req.params.warehouseId || process.env.DELHIVERY_DEFAULT_WAREHOUSE_ID;
    const warehouse = warehouseId
      ? await prisma.delhiveryWarehouse.findUnique({ where: { id: warehouseId } })
      : await prisma.delhiveryWarehouse.findFirst({ orderBy: { createdAt: "asc" } });
    const origin = String(warehouse?.data?.pin || "").trim();
    if (!/^\d{6}$/.test(origin)) return reject(503, "Pickup warehouse unavailable.");
    const result = await getExpectedTat({
      origin, destination, mode: shippingMode, pickup: `${date} ${time}`, productType: productType.trim(),
    });
    const deliveryDate = result?.data?.expected_delivery_date;
    if (!result?.success || !isValidDateOnly(deliveryDate) || deliveryDate < date) {
      return reject(502, "Delivery date unavailable for this route.");
    }
    return res.status(200).json({ success: true, data: {
      deliveryDate, pickupDate: date, shippingMode, tat: result.data.tat,
    } });
  } catch {
    return reject(502, "Could not get an estimated delivery date.");
  }
};

export const checkPincode = async (req, res) => {
  const pincode = String(req.body?.pincode || "").trim();

  if (!/^\d{6}$/.test(pincode)) {
    return res.status(400).json({
      success: false,
      message: "Please enter a valid 6-digit pincode.",
    });
  }

  try {
    const result = await checkPincodeServiceability(pincode);

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Delhivery serviceability check failed:", error.message);

    return res.status(502).json({
      success: false,
      message:
        error.response?.status === 401
          ? "Delhivery rejected the API token. Verify that it is valid for the configured environment."
          : "Unable to check delivery serviceability. Please try again.",
    });
  }
};

export const createWarehouse = async (req, res) => {
  const warehouse = req.body || {};
  const validationError = validateWarehouse(warehouse);
  if (validationError) {
    return res.status(400).json({ success: false, message: validationError });
  }

  try {
    await prisma.delhiveryWarehouse.count();
  } catch (error) {
    console.error("Warehouse table is unavailable:", error.message);
    return res.status(503).json({
      success: false,
      message:
        "Warehouse storage is not ready. Apply the warehouse database migration first.",
    });
  }

  let result;
  try {
    result = await createDelhiveryWarehouse(warehouse);
  } catch (error) {
    const providerResponse = parseProviderBody(error.response?.data);

    // Delhivery rejects a duplicate name even when the warehouse is not yet
    // linked in this application's local database. Save the submitted details
    // locally so the existing Delhivery warehouse can be selected for shipping.
    if (hasWarehouseAlreadyExistsError(providerResponse, error)) {
      try {
        const existingWarehouse = await prisma.delhiveryWarehouse.findFirst({
          where: { name: warehouse.name },
        });
        const savedWarehouse = existingWarehouse
          ? await prisma.delhiveryWarehouse.update({
              where: { id: existingWarehouse.id },
              data: { data: warehouse },
            })
          : await prisma.delhiveryWarehouse.create({
              data: { name: warehouse.name, data: warehouse },
            });

        return res.status(existingWarehouse ? 200 : 201).json({
          success: true,
          message:
            "This warehouse already exists in Delhivery and has been linked to the dashboard.",
          data: savedWarehouse,
        });
      } catch (saveError) {
        console.error(
          "Could not link the existing Delhivery warehouse:",
          saveError.message,
        );
      }
    }

    return respondToProviderException(res, error);
  }

  if (warehouseRejected(result)) {
    return respondToProviderFailure(res, result);
  }

  try {
    const savedWarehouse = await prisma.delhiveryWarehouse.create({
      data: { name: warehouse.name, data: warehouse },
    });

    return res.status(201).json({
      success: true,
      message: result?.message || "Warehouse created successfully.",
      data: savedWarehouse,
    });
  } catch (error) {
    console.error("Could not save created Delhivery warehouse:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Delhivery created the warehouse, but it could not be saved in the dashboard.",
    });
  }
};

export const listWarehouses = async (req, res) => {
  try {
    const warehouses = await prisma.delhiveryWarehouse.findMany({
      orderBy: { updatedAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      data: warehouses,
    });
  } catch (error) {
    console.error("Could not load Delhivery warehouses:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Could not load warehouses. Ensure the warehouse database migration is applied.",
    });
  }
};

export const updateWarehouse = async (req, res) => {
  let existingWarehouse;

  try {
    existingWarehouse = await prisma.delhiveryWarehouse.findUnique({
      where: { id: req.params.id },
    });
  } catch (error) {
    console.error("Could not find Delhivery warehouse:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not load the warehouse for editing.",
    });
  }

  if (!existingWarehouse) {
    return res.status(404).json({
      success: false,
      message: "Warehouse not found.",
    });
  }

  const warehouse = { ...req.body, name: existingWarehouse.name };
  const validationError = validateWarehouse(warehouse);
  if (validationError) {
    return res.status(400).json({ success: false, message: validationError });
  }

  let result;
  try {
    result = await updateDelhiveryWarehouse(warehouse);
  } catch (error) {
    return respondToProviderException(res, error);
  }

  if (warehouseRejected(result)) {
    return respondToProviderFailure(res, result);
  }

  try {
    const savedWarehouse = await prisma.delhiveryWarehouse.update({
      where: { id: existingWarehouse.id },
      data: { data: warehouse },
    });

    return res.status(200).json({
      success: true,
      message: result?.message || "Warehouse updated successfully.",
      data: savedWarehouse,
    });
  } catch (error) {
    console.error("Could not save updated Delhivery warehouse:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Delhivery updated the warehouse, but the dashboard could not save the changes.",
    });
  }
};

const canShip = (order) =>
  ["Pending", "Processing"].includes(order.status) &&
  (order.payment === "Paid" ||
    (order.paymentMode === "COD" &&
      ["Pending", "Processing"].includes(order.payment)));

const assignWaybill = async (order, waybill) =>
  prisma.order.update({
    where: {
      id: order.id,
      trackingId: order.trackingId,
      status: order.status,
      payment: order.payment,
    },
    data: { trackingId: waybill, courierName: "Delhivery" },
    select: { id: true, trackingId: true, courierName: true },
  });

export const fetchOrderWaybill = async (req, res) => {
  let order;
  try {
    order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      select: {
        id: true,
        trackingId: true,
        status: true,
        payment: true,
        paymentMode: true,
      },
    });
  } catch (error) {
    console.error("Could not load order for Delhivery waybill:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not load the order.",
    });
  }

  if (!order) {
    return res.status(404).json({
      success: false,
      message: "Order not found.",
    });
  }

  if (!canShip(order)) {
    return res
      .status(409)
      .json({
        success: false,
        message: "Check order and payment status before shipping.",
      });
  }
  if (order.trackingId) {
    return res.status(409).json({
      success: false,
      message: "This order already has a tracking ID.",
    });
  }

  let waybill;
  try {
    [waybill] = await fetchDelhiveryWaybills(1);
  } catch (error) {
    const isMissingToken =
      error.message === "Delhivery API token is not configured";
    const isInvalidToken =
      error.response?.status === 401 || error.response?.status === 403;

    console.error(
      "Delhivery waybill fetch failed:",
      error.response?.data || error.message,
    );

    return res.status(isMissingToken ? 503 : 502).json({
      success: false,
      message: isMissingToken
        ? error.message
        : isInvalidToken
          ? "Delhivery rejected the API token. Verify that it is valid for the configured environment."
          : error.message ===
              "Delhivery did not return any valid waybill numbers"
            ? error.message
            : "Could not fetch a waybill from Delhivery.",
    });
  }

  try {
    const updatedOrder = await assignWaybill(order, waybill);

    return res.status(200).json({
      success: true,
      message: "Waybill fetched and assigned to the order.",
      data: { waybill, order: updatedOrder },
    });
  } catch (error) {
    console.error("Could not save fetched Delhivery waybill:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Delhivery issued a waybill, but it could not be saved to the order. Save this waybill manually.",
      data: { waybill },
    });
  }
};

export const estimateOrderShippingCost = async (req, res) => {
  const body = req.body || {};
  if (!body.warehouseId) {
    return res.status(400).json({
      success: false,
      message: "Select a registered Delhivery pickup warehouse.",
    });
  }
  if (!["Surface", "Express"].includes(body.shippingMode)) {
    return res.status(400).json({
      success: false,
      message: "Choose Surface or Express shipping.",
    });
  }
  const shippingStatus = body.shippingStatus || "Delivered";
  if (!["Delivered", "RTO", "DTO"].includes(shippingStatus)) {
    return res.status(400).json({
      success: false,
      message: "Invalid shipping status.",
    });
  }
  if (body.packageType && !["box", "flyer"].includes(body.packageType)) {
    return res.status(400).json({
      success: false,
      message: "Invalid package type.",
    });
  }

  let order;
  let warehouse;
  try {
    [order, warehouse] = await Promise.all([
      getOrderForShipment(req.params.orderId),
      prisma.delhiveryWarehouse.findUnique({
        where: { id: body.warehouseId },
      }),
    ]);
  } catch (error) {
    console.error("Could not load shipping estimate details:", error.message);
    return res.status(500).json({
      success: false,
      message:
        error.code === "P2021" || error.code === "P2022"
          ? "Delhivery database migration is missing. Apply the Prisma migrations and retry."
          : error.code === "P2009"
            ? "Prisma Client is outdated. Regenerate it and restart the backend."
            : "Could not load the order or pickup warehouse.",
    });
  }

  if (!order) {
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  }
  const weightGrams = body.weightGrams ?? orderWeightGrams(order.items);
  if (!validGrams(weightGrams)) {
    return res
      .status(400)
      .json({
        success: false,
        message: "Enter the packed weight in whole grams.",
      });
  }
  if (!warehouse) {
    return res.status(404).json({
      success: false,
      message: "Select a registered Delhivery pickup warehouse.",
    });
  }

  const originPin = String(warehouse.data?.pin || "");
  const destinationPin = String(order.shipping?.pinCode || "");
  if (!/^\d{6}$/.test(originPin) || !/^\d{6}$/.test(destinationPin)) {
    return res.status(400).json({
      success: false,
      message: "The pickup or delivery pincode is invalid.",
    });
  }

  const paymentType =
    order.paymentMode === "COD" && order.payment !== "Paid" ? "COD" : "Prepaid";
  const params = {
    md: body.shippingMode === "Express" ? "E" : "S",
    ss: shippingStatus,
    o_pin: originPin,
    d_pin: destinationPin,
    cgm: Number(weightGrams),
    pt: paymentType,
  };
  if (paymentType === "COD") {
    params.cod = Number(order.total);
    if (!Number.isFinite(params.cod) || params.cod <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid COD amount.",
      });
    }
  }
  if (body.packageType) {
    params.ipkg_type = body.packageType;
  }
  try {
    const result = await getDelhiveryShippingCost(params);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return providerFailureResponse(res, error, "shipping cost estimate");
  }
};

export const createOrderShipment = async (req, res) => {
  const body = req.body || {};
  if (!body.warehouseId) {
    return res.status(400).json({
      success: false,
      message: "Select a registered Delhivery pickup warehouse.",
    });
  }
  if (!["Surface", "Express"].includes(body.shippingMode)) {
    return res.status(400).json({
      success: false,
      message: "Choose Surface or Express shipping.",
    });
  }

  let order;
  let warehouse;
  try {
    [order, warehouse] = await Promise.all([
      getOrderForShipment(req.params.orderId),
      prisma.delhiveryWarehouse.findUnique({
        where: { id: body.warehouseId },
      }),
    ]);
  } catch (error) {
    console.error("Could not load Delhivery shipment information:", {
      code: error.code,
      message: error.message,
    });
    return res.status(500).json({
      success: false,
      message:
        error.code === "P2021" || error.code === "P2022"
          ? "Delhivery database migration is missing. Apply the Prisma migrations and retry."
          : error.code === "P2009"
            ? "Prisma Client is outdated. Regenerate it and restart the backend."
            : "Could not load the order or pickup warehouse.",
    });
  }

  if (!order) {
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  }
  const weightGrams = body.weightGrams ?? orderWeightGrams(order.items);
  if (!validGrams(weightGrams)) {
    return res
      .status(400)
      .json({
        success: false,
        message: "Enter the packed weight in whole grams.",
      });
  }
  if (!warehouse) {
    return res.status(404).json({
      success: false,
      message: "Select a registered Delhivery pickup warehouse.",
    });
  }
  if (
    order.trackingId &&
    (String(order.courierName).trim().toLowerCase() !== "delhivery" ||
      !/^\d+$/.test(order.trackingId))
  ) {
    return res.status(400).json({
      success: false,
      message: "The order tracking ID must belong to Delhivery.",
    });
  }
  if (!canShip(order)) {
    return res
      .status(409)
      .json({
        success: false,
        message: "Only open, paid or collectible COD orders can be shipped.",
      });
  }

  const shipping = order.shipping;
  const recipientName = [shipping?.firstName, shipping?.lastName]
    .filter(Boolean)
    .join(" ");
  const phone = String(order.customer?.phone || "")
    .replace(/\D/g, "")
    .replace(/^91(?=\d{10}$)/, "");
  const originPin = String(warehouse.data?.pin || "");
  const destinationPin = String(shipping?.pinCode || "");
  if (
    !recipientName ||
    !shipping?.address ||
    !/^\d{10}$/.test(phone) ||
    !/^\d{6}$/.test(destinationPin)
  ) {
    return res.status(400).json({
      success: false,
      message:
        "The order must have a recipient name, delivery address, valid 10-digit customer phone, and 6-digit delivery pincode.",
    });
  }
  if (!/^\d{6}$/.test(originPin)) {
    return res.status(400).json({
      success: false,
      message: "The selected warehouse does not have a valid pickup pincode.",
    });
  }

  const warehouseData = warehouse.data || {};
  const paymentMode =
    order.paymentMode === "COD" && order.payment !== "Paid" ? "COD" : "Prepaid";
  if (paymentMode === "COD" && !(Number(order.total) > 0)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid COD amount." });
  }
  const prior = order.delhiveryShipment;
  const balanceRetry =
    prior &&
    ["failed", "unknown"].includes(prior.status) &&
    hasInsufficientBalanceError(prior.providerResponse) &&
    body.confirmBalanceRetry === true &&
    order.trackingId &&
    order.trackingId === prior.waybill;
  if (prior && hasPartialSaveWarning(prior.providerResponse) && !balanceRetry) {
    return res.status(409).json({
      success: false,
      message:
        "Check the Delhivery wallet and verify the existing AWB before retrying.",
    });
  }
  if (balanceRetry) {
    // Never rebook on a timeout, a generic provider error or a single missing label.
    try {
      const [label, tracking] = await Promise.all([
        generateDelhiveryShippingLabel(prior.waybill),
        trackDelhiveryShipment(prior.waybill),
      ]);
      if (label.data.subarray(0, 5).toString() === "%PDF-") {
        return res.status(409).json({
          success: false,
          code: "EXISTING_LABEL",
          message: "A label already exists. No new shipment was created.",
        });
      }
      if (
        !noLabelPackage(parseProviderBody(label.data)) ||
        tracking?.Success !== false ||
        tracking?.ShipmentData?.length ||
        !/^Data does not exists? for provided Waybill\(s\)\.?$/i.test(
          tracking.Error?.trim(),
        )
      ) {
        return res.status(409).json({
          success: false,
          message:
            "Could not rule out an existing shipment. Check the AWB in Delhivery. No booking submitted.",
        });
      }
    } catch (error) {
      return providerFailureResponse(
        res,
        error,
        "AWB verification",
        "Could not verify the AWB. No booking submitted.",
      );
    }
  }
  if (!prior || prior.status === "failed" || balanceRetry) {
    try {
      const coverage = await checkPincodeServiceability(destinationPin);
      if (!(paymentMode === "COD" ? coverage.cod : coverage.prepaid)) {
        return res
          .status(422)
          .json({
            success: false,
            message: "Delivery unavailable for this pincode and payment mode.",
          });
      }
      if (!order.trackingId && !order.delhiveryShipment) {
        const [waybill] = await fetchDelhiveryWaybills(1);
        Object.assign(order, await assignWaybill(order, waybill));
      }
    } catch (error) {
      if (error.code === "P2025") {
        return res
          .status(409)
          .json({
            success: false,
            message: "Order changed. Refresh before shipping.",
          });
      }
      return providerFailureResponse(res, error, "shipment preparation");
    }
  }
  if (
    !order.trackingId ||
    (order.delhiveryShipment &&
      order.trackingId !== order.delhiveryShipment.waybill)
  ) {
    return res
      .status(409)
      .json({
        success: false,
        message: "Check the existing shipment waybill before retrying.",
      });
  }
  const shipment = {
    name: recipientName,
    add: shipping.address,
    pin: destinationPin,
    city: shipping.city,
    state: shipping.state,
    country: "India",
    phone,
    email: shipping.email,
    order: order.id,
    payment_mode: paymentMode,
    cod_amount: paymentMode === "COD" ? String(order.total) : "0",
    total_amount: String(order.total),
    order_date: order.date?.toISOString() || null,
    products_desc: order.items
      .map((item) => `${item.product?.name || "Product"} x ${item.quantity}`)
      .join(", "),
    quantity: String(
      order.items.reduce((total, item) => total + item.quantity, 0),
    ),
    seller_name: warehouseData.name || warehouse.name,
    seller_add: warehouseData.address || "",
    seller_inv: order.id,
    return_name: warehouseData.name || warehouse.name,
    return_add: warehouseData.return_address || warehouseData.address || "",
    return_pin: warehouseData.return_pin || originPin,
    return_city: warehouseData.return_city || warehouseData.city || "",
    return_state: warehouseData.return_state || warehouseData.state || "",
    return_country: warehouseData.return_country || "India",
    return_phone: warehouseData.phone || "",
    return_email: warehouseData.email || "",
    waybill: order.trackingId,
    weight: String(Number(weightGrams)),
    shipping_mode: body.shippingMode,
  };

  let shipmentRecord;
  try {
    const existing = order.delhiveryShipment;
    if (existing && existing.status !== "failed" && !balanceRetry) {
      return res.status(409).json({
        success: false,
        message:
          existing.status === "manifested"
            ? "This order already has a Delhivery shipment."
            : "Shipment creation has an unresolved status. Check Delhivery before retrying.",
        data: existing,
      });
    }

    if (existing) {
      const claim = await prisma.delhiveryShipment.updateMany({
        where: {
          id: existing.id,
          status: existing.status,
          updatedAt: existing.updatedAt,
        },
        data: {
          warehouseId: body.warehouseId,
          waybill: order.trackingId,
          weightGrams: Number(weightGrams),
          shippingMode: body.shippingMode,
          status: "manifesting",
          providerResponse: {},
        },
      });
      if (claim.count !== 1) {
        return res.status(409).json({
          success: false,
          message:
            "Another request is processing this shipment. Refresh the order before continuing.",
        });
      }
      shipmentRecord = await prisma.delhiveryShipment.findUnique({
        where: { id: existing.id },
      });
    } else {
      shipmentRecord = await prisma.delhiveryShipment.create({
        data: {
          orderId: order.id,
          warehouseId: body.warehouseId,
          waybill: order.trackingId,
          weightGrams: Number(weightGrams),
          shippingMode: body.shippingMode,
          providerResponse: {},
        },
      });
    }
  } catch (error) {
    console.error("Could not reserve Delhivery shipment:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Could not reserve shipment creation. No request was sent to Delhivery.",
    });
  }

  let providerResult;
  try {
    providerResult = await createDelhiveryShipment(shipment, warehouse.name);
  } catch (error) {
    const providerResponse = parseProviderBody(error.response?.data);
    const definiteRejection =
      error.message === "Delhivery API token is not configured" ||
      (error.response?.status >= 400 && error.response.status < 500);
    const status = definiteRejection ? "failed" : "unknown";
    try {
      await prisma.delhiveryShipment.update({
        where: { id: shipmentRecord.id },
        data: {
          status,
          ...(providerResponse !== undefined && providerResponse !== null
            ? { providerResponse }
            : {}),
        },
      });
    } catch (saveError) {
      console.error(
        "Could not save Delhivery shipment outcome:",
        saveError.message,
      );
    }
    return providerFailureResponse(
      res,
      error,
      "shipment creation",
      status === "unknown"
        ? "The shipment request outcome is unknown. Check Delhivery before retrying."
        : undefined,
    );
  }

  if (hasProviderRejected(providerResult)) {
    const partialSaveWarning = hasPartialSaveWarning(providerResult);
    const insufficientBalance = hasInsufficientBalanceError(providerResult);
    try {
      await prisma.delhiveryShipment.update({
        where: { id: shipmentRecord.id },
        data: {
          status: partialSaveWarning ? "unknown" : "failed",
          providerResponse: providerResult,
        },
      });
    } catch (error) {
      console.error("Could not save Delhivery rejection:", error.message);
    }
    return res.status(502).json({
      success: false,
      message: insufficientBalance
        ? partialSaveWarning
          ? "Insufficient Delhivery balance. Recharge under Finances > Wallet, then select Retry & Print. We will verify the AWB automatically."
          : "Delhivery rejected the shipment because the account has insufficient manifest balance. Add funds or contact Delhivery support, then retry."
        : partialSaveWarning
          ? "Delhivery reported the package may have been partially saved. Verify the shipment in Delhivery before retrying."
          : "Delhivery rejected the shipment.",
      details: getProviderErrors(providerResult),
      data: providerResult,
    });
  }

  if (!hasShipmentManifested(providerResult)) {
    try {
      await prisma.delhiveryShipment.update({
        where: { id: shipmentRecord.id },
        data: { status: "unknown", providerResponse: providerResult },
      });
    } catch (error) {
      console.error(
        "Could not save ambiguous Delhivery response:",
        error.message,
      );
    }
    return res.status(502).json({
      success: false,
      message:
        "Delhivery returned an unrecognized shipment response. Check its dashboard before retrying.",
      data: providerResult,
    });
  }

  try {
    const [savedShipment] = await prisma.$transaction([
      prisma.delhiveryShipment.update({
        where: { id: shipmentRecord.id },
        data: { status: "manifested", providerResponse: providerResult },
      }),
      prisma.order.update({
        where: {
          id: order.id,
          status: order.status,
          trackingId: order.trackingId,
        },
        data: { status: "Shipped", courierName: "Delhivery" },
      }),
    ]);
    return res.status(201).json({
      success: true,
      message: "Delhivery shipment created.",
      data: { shipment: savedShipment, providerResponse: providerResult },
    });
  } catch (error) {
    console.error(
      "Delhivery accepted the shipment but local state could not be updated:",
      error.message,
    );
    return res.status(500).json({
      success: false,
      message:
        "Delhivery accepted the shipment, but the order status could not be updated. Do not retry; verify it in Delhivery.",
    });
  }
};

export const createReverseShipment = async (req, res) => {
  const body = req.body || {};
  if (!body.warehouseId) {
    return res
      .status(400)
      .json({ success: false, message: "Select a return warehouse." });
  }

  let order;
  let warehouse;
  try {
    [order, warehouse] = await Promise.all([
      getOrderForShipment(req.params.orderId),
      prisma.delhiveryWarehouse.findUnique({ where: { id: body.warehouseId } }),
    ]);
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Could not load reverse shipment details.",
      });
  }

  if (!order)
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  if (!warehouse)
    return res
      .status(404)
      .json({ success: false, message: "Return warehouse not found." });
  if (order.reverseShipment) {
    return res.status(409).json({
      success: false,
      message: "A reverse shipment already exists for this order.",
      data: order.reverseShipment,
    });
  }

  const weightGrams = body.weightGrams ?? orderWeightGrams(order.items);
  if (!validGrams(weightGrams)) {
    return res
      .status(400)
      .json({
        success: false,
        message: "Enter the packed reverse-shipment weight in whole grams.",
      });
  }

  const shipping = order.shipping;
  const warehouseData = warehouse.data || {};
  const recipientName = [shipping?.firstName, shipping?.lastName]
    .filter(Boolean)
    .join(" ");
  const phone = String(order.customer?.phone || "")
    .replace(/\D/g, "")
    .replace(/^91(?=\d{10}$)/, "");
  const returnPin = String(warehouseData.return_pin || warehouseData.pin || "");
  if (
    !recipientName ||
    !shipping?.address ||
    !/^\d{10}$/.test(phone) ||
    !/^\d{6}$/.test(returnPin)
  ) {
    return res.status(400).json({
      success: false,
      message:
        "The order and warehouse need a valid customer address, phone, and return pincode.",
    });
  }

  let waybill;
  try {
    [waybill] = await fetchDelhiveryWaybills(1);
  } catch (error) {
    return providerFailureResponse(res, error, "reverse waybill fetch");
  }

  const shipment = {
    name: recipientName,
    add: shipping.address,
    pin: String(shipping.pinCode),
    city: shipping.city,
    state: shipping.state,
    country: "India",
    phone,
    order: `${order.id}-RETURN`,
    payment_mode: "Pickup",
    return_name: warehouseData.name || warehouse.name,
    return_add: warehouseData.return_address || warehouseData.address || "",
    return_pin: returnPin,
    return_city: warehouseData.return_city || warehouseData.city || "",
    return_state: warehouseData.return_state || warehouseData.state || "",
    return_country: warehouseData.return_country || "India",
    return_phone: warehouseData.phone || "",
    products_desc: order.items
      .map((item) => `${item.product?.name || "Product"} x ${item.quantity}`)
      .join(", "),
    quantity: String(
      order.items.reduce((total, item) => total + item.quantity, 0),
    ),
    total_amount: String(order.total),
    waybill,
    weight: String(Number(weightGrams)),
    shipping_mode: body.shippingMode === "Express" ? "Express" : "Surface",
  };

  try {
    const providerResult = await createDelhiveryShipment(
      shipment,
      warehouse.name,
    );
    if (
      hasProviderRejected(providerResult) ||
      !hasShipmentManifested(providerResult)
    ) {
      return res.status(502).json({
        success: false,
        message: "Delhivery rejected the reverse shipment.",
        details: getProviderErrors(providerResult),
        data: providerResult,
      });
    }

    const savedShipment = await prisma.delhiveryReverseShipment.create({
      data: {
        orderId: order.id,
        warehouseId: warehouse.id,
        waybill,
        weightGrams: Number(weightGrams),
        shippingMode: shipment.shipping_mode,
        status: "manifested",
        providerResponse: providerResult,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Reverse shipment created successfully.",
      data: { shipment: savedShipment, providerResponse: providerResult },
    });
  } catch (error) {
    return providerFailureResponse(res, error, "reverse shipment creation");
  }
};

export const cancelOrderShipment = async (order, reason, res) => {
  const shipment = order.delhiveryShipment;
  const waybill = String(order.trackingId || "").trim();
  const reject = (code, message) => res.status(code).json({ success: false, message });
  if (shipment?.status === "cancelled" && order.status === "Cancelled") {
    return res.status(200).json({ success: true, message: "Shipment already cancelled." });
  }
  if (shipment?.status !== "manifested" || shipment.waybill !== waybill ||
      !/^\d+$/.test(waybill) || order.status === "Delivered") {
    return reject(409, "This order has no matching active Delhivery shipment eligible for cancellation.");
  }
  let result;
  try {
    result = await updateDelhiveryShipment({ waybill, cancellation: "true" });
  } catch (error) {
    const detail = error.response?.data;
    return reject(502, detail?.message || detail?.remark || detail?.rmk ||
      "Cancellation not confirmed. Check Delhivery tracking before retrying.");
  }
  const status = String(result?.status ?? "").trim().toLowerCase();
  const confirmed = result?.success === true || result?.status === true ||
    ["success", "successful", "cancelled", "canceled"].includes(status);
  if (!confirmed || result?.success === false || result?.status === false ||
      providerFailureStatuses.includes(status) || result?.error || result?.errors?.length) {
    const detail = [result?.message, result?.remark, result?.rmk, result?.msg, ...getProviderErrors(result)]
      .find(value => typeof value === "string" && value.trim());
    return reject(422, detail || "Delhivery did not confirm cancellation. Check the current shipment status.");
  }
  try {
    await prisma.$transaction([
      prisma.delhiveryShipment.update({
        where: { id: shipment.id, waybill, status: "manifested" },
        data: { status: "cancelled", providerResponse: result },
      }),
      prisma.order.update({
        where: { id: order.id, trackingId: waybill, status: order.status },
        data: { status: "Cancelled", cancelReason: reason || "Cancelled by admin via Delhivery" },
      }),
    ]);
  } catch {
    return reject(500, "Delhivery accepted cancellation but local sync failed. Check the AWB before retrying.");
  }
  return res.status(200).json({ success: true, message: "Order and Delhivery shipment cancelled." });
};

export const updateOrderShipment = async (req, res) => {
  const body = req.body || {};
  let order;

  try {
    order = await getOrderForShipment(req.params.orderId);
  } catch (error) {
    console.error("Could not load shipment for update:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not load the order shipment.",
    });
  }

  if (!order) {
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  }

  const waybill = String(order.trackingId || "").trim();
  if (
    !waybill ||
    !/^\d+$/.test(waybill) ||
    String(order.courierName || "")
      .trim()
      .toLowerCase() !== "delhivery"
  ) {
    return res.status(400).json({
      success: false,
      message: "This order does not have a valid Delhivery waybill.",
    });
  }

  if (body.cancel === true) return cancelOrderShipment(order, body.cancelReason, res);
  if (order.delhiveryShipment?.status === "cancelled") {
    return res.status(409).json({ success: false, message: "Cannot edit a cancelled shipment." });
  }
  const weight =
    body.weightGrams ?? body.gm ?? order.delhiveryShipment?.weightGrams;
  if (!Number.isFinite(Number(weight)) || Number(weight) <= 0) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid shipment weight in grams.",
    });
  }

  const shipping = order.shipping;
  const phone = String(body.phone || order.customer?.phone || "")
    .replace(/\D/g, "")
    .replace(/^91(?=\d{10}$)/, "");
  const updatePayload = {
    waybill,
    gm: Number(weight),
  };

  const name =
    body.name ||
    [shipping?.firstName, shipping?.lastName].filter(Boolean).join(" ");
  const address = body.add || shipping?.address;
  const productsDescription =
    body.products_desc ||
    order.items
      .map((item) => `${item.product?.name || "Product"} x ${item.quantity}`)
      .join(", ");
  if (name) updatePayload.name = name;
  if (phone) updatePayload.phone = phone;
  if (address) updatePayload.add = address;
  if (productsDescription) updatePayload.products_desc = productsDescription;

  if (body.paymentMode) {
    const paymentMode =
      String(body.paymentMode).toLowerCase() === "cod" ? "COD" : "Prepaid";
    updatePayload.pt = paymentMode;
    if (paymentMode === "COD") {
      const codAmount = Number(body.codAmount ?? order.total);
      if (!Number.isFinite(codAmount) || codAmount <= 0) {
        return res
          .status(400)
          .json({ success: false, message: "Enter a valid COD amount." });
      }
      updatePayload.cod = codAmount;
    }
  }

  const dimensions = ["shipment_height", "shipment_width", "shipment_length"];
  for (const field of dimensions) {
    if (body[field] !== undefined && body[field] !== "") {
      const value = Number(body[field]);
      if (!Number.isFinite(value) || value <= 0) {
        return res.status(400).json({
          success: false,
          message: `${field} must be a positive number.`,
        });
      }
      updatePayload[field] = value;
    }
  }

  try {
    const providerResult = await updateDelhiveryShipment(updatePayload);
    if (hasProviderRejected(providerResult)) {
      return res.status(502).json({
        success: false,
        message: "Delhivery rejected the shipment update.",
        details: getProviderErrors(providerResult),
        data: providerResult,
      });
    }

    const savedShipment = order.delhiveryShipment
      ? await prisma.delhiveryShipment.update({
          where: { id: order.delhiveryShipment.id },
          data: {
            weightGrams: Number(weight),
            ...(updatePayload.shipment_height !== undefined
              ? { heightCm: updatePayload.shipment_height }
              : {}),
            ...(updatePayload.shipment_width !== undefined
              ? { breadthCm: updatePayload.shipment_width }
              : {}),
            ...(updatePayload.shipment_length !== undefined
              ? { lengthCm: updatePayload.shipment_length }
              : {}),
            providerResponse: providerResult,
          },
        })
      : null;

    if (updatePayload.pt) {
      await prisma.order.update({
        where: { id: order.id },
        data: {
          paymentMode: updatePayload.pt === "COD" ? "COD" : "ONLINE",
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Delhivery shipment updated successfully.",
      data: { shipment: savedShipment, providerResponse: providerResult },
    });
  } catch (error) {
    return providerFailureResponse(res, error, "shipment update");
  }
};

export const downloadOrderShippingLabel = async (req, res) => {
  let order;
  try {
    order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      select: {
        id: true,
        trackingId: true,
        courierName: true,
        status: true,
        delhiveryShipment: {
          select: { status: true, providerResponse: true, waybill: true },
        },
      },
    });
  } catch (error) {
    console.error(
      "Could not load order for Delhivery shipping label:",
      error.message,
    );
    return res.status(500).json({
      success: false,
      message: "Could not load the order.",
    });
  }

  if (!order) {
    return res.status(404).json({
      success: false,
      message: "Order not found.",
    });
  }
  if (!order.trackingId) {
    return res.status(400).json({
      success: false,
      message: "Assign a Delhivery waybill before generating its label.",
    });
  }
  const waybill = String(order.trackingId).trim();
  if (!/^\d+$/.test(waybill)) {
    return res.status(400).json({
      success: false,
      message: "The order does not have a valid Delhivery AWB number.",
    });
  }
  if (
    String(order.courierName || "")
      .trim()
      .toLowerCase() !== "delhivery"
  ) {
    return res.status(400).json({
      success: false,
      message: "This order does not have a Delhivery waybill.",
    });
  }

  try {
    if (
      order.delhiveryShipment &&
      order.delhiveryShipment.waybill !== waybill
    ) {
      return res
        .status(409)
        .json({
          success: false,
          message: "The AWB does not match this shipment.",
        });
    }
    const label = await generateDelhiveryShippingLabel(waybill);
    if (label.data.subarray(0, 5).toString("utf8") === "%PDF-") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=delhivery-label-${waybill}.pdf`,
      );
      return res
        .status(200)
        .send(await layoutShippingLabel(label.data, order.id));
    }

    const providerResponse = parseProviderBody(label.data);
    if (noLabelPackage(providerResponse)) {
      const shipment = order.delhiveryShipment;
      const balance = hasInsufficientBalanceError(shipment?.providerResponse);
      return res.status(409).json({
        success: false,
        code: balance ? "MANIFEST_BALANCE" : "LABEL_NOT_READY",
        message: balance
          ? "Last booking failed due to low balance. Recharge in Delhivery One under Finances > Wallet, then select Retry & Print."
          : shipment?.status === "manifested"
            ? "Shipment booked, but the label is not ready. Try printing again later. Do not rebook."
            : "Delhivery found no package for this AWB. A waybill alone does not create a shipping label.",
      });
    }
    const providerErrors = getProviderErrors(providerResponse);
    const providerMessage =
      typeof providerResponse === "object" && providerResponse
        ? [providerResponse.message, providerResponse.detail].find(
            (value) => typeof value === "string" && value.trim(),
          )
        : null;
    const fallbackMessage =
      "Unexpected label response from Delhivery. Check the existing shipment before printing again.";
    return res.status(502).json({
      success: false,
      message: providerMessage || providerErrors[0] || fallbackMessage,
      details: providerErrors,
      contentType: label.contentType || "unknown",
    });
  } catch (error) {
    return providerFailureResponse(res, error, "shipping label generation");
  }
};

export const trackOrderShipment = async (req, res) => {
  let order;
  try {
    order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      select: { id: true, trackingId: true },
    });
  } catch (error) {
    console.error(
      "Could not load order for Delhivery tracking:",
      error.message,
    );
    return res.status(500).json({
      success: false,
      message: "Could not load the order.",
    });
  }

  if (!order) {
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  }
  if (!order.trackingId) {
    return res.status(400).json({
      success: false,
      message: "This order does not have a waybill to track.",
    });
  }

  try {
    const result = await trackDelhiveryShipment(order.trackingId, order.id);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return providerFailureResponse(res, error, "shipment tracking");
  }
};

export const trackCustomerOrderShipment = async (req, res) => {
  let order;
  try {
    order = await prisma.order.findFirst({
      where: { id: req.params.orderId, customerid: req.user.id },
      select: { id: true, trackingId: true },
    });
  } catch (error) {
    console.error("Could not load customer shipment tracking:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Could not load the order." });
  }

  if (!order)
    return res
      .status(404)
      .json({ success: false, message: "Order not found." });
  if (!order.trackingId) {
    return res
      .status(400)
      .json({
        success: false,
        message: "This order does not have a waybill to track.",
      });
  }

  try {
    const result = await trackDelhiveryShipment(order.trackingId, order.id);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return providerFailureResponse(res, error, "shipment tracking");
  }
};

export const trackShipment = async (req, res) => {
  const waybill = String(req.params.waybill || "").trim();
  if (!/^\d+$/.test(waybill)) {
    return res
      .status(400)
      .json({ success: false, message: "Valid waybill number is required." });
  }

  try {
    const data = await trackDelhiveryShipment(waybill);
    if (!data?.ShipmentData?.length) {
      return res
        .status(404)
        .json({
          success: false,
          message: "Shipment tracking details not found.",
        });
    }
    return res.status(200).json({
      success: true,
      message: "Shipment tracking fetched successfully.",
      data: data.ShipmentData,
    });
  } catch (error) {
    return providerFailureResponse(res, error, "shipment tracking");
  }
};

export const listPickupRequests = async (req, res) => {
  try {
    const requests = await prisma.delhiveryPickupRequest.findMany({
      include: { warehouse: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return res.status(200).json({ success: true, data: requests });
  } catch (error) {
    console.error("Could not load Delhivery pickup requests:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Could not load pickup requests." });
  }
};

export const createPickupRequest = async (req, res) => {
  const body = req.body || {};
  const requestedCount =
    body.expectedPackageCount == null || body.expectedPackageCount === ""
      ? null
      : Number(body.expectedPackageCount);
  const validPickupTime = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(
    String(body.pickupTime || ""),
  );
  if (
    !body.warehouseId ||
    !isValidDateOnly(body.pickupDate) ||
    !validPickupTime ||
    (requestedCount !== null &&
      (!Number.isInteger(requestedCount) || requestedCount < 1))
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Provide a pickup warehouse, valid date, pickup time, and positive package count.",
    });
  }

  let pickupRecord;
  let warehouse;
  let expectedPackageCount;
  try {
    warehouse = await prisma.delhiveryWarehouse.findUnique({
      where: { id: body.warehouseId },
    });
    if (!warehouse) {
      return res.status(404).json({
        success: false,
        message: "Select a registered Delhivery pickup warehouse.",
      });
    }

    const readyPackageCount = await prisma.delhiveryShipment.count({
      where: { warehouseId: body.warehouseId, status: "manifested" },
    });
    expectedPackageCount = requestedCount ?? readyPackageCount;
    if (readyPackageCount < 1 || expectedPackageCount > readyPackageCount) {
      return res.status(400).json({
        success: false,
        message:
          "Expected package count must be between 1 and the number of manifested orders at this warehouse.",
      });
    }

    const existing = await prisma.delhiveryPickupRequest.findUnique({
      where: {
        warehouseId_pickupDate: {
          warehouseId: body.warehouseId,
          pickupDate: body.pickupDate,
        },
      },
    });
    if (existing && existing.status !== "failed") {
      return res.status(409).json({
        success: false,
        message:
          "A pickup request already exists for this warehouse and date. Check Delhivery before trying again.",
        data: existing,
      });
    }

    if (existing) {
      const claim = await prisma.delhiveryPickupRequest.updateMany({
        where: { id: existing.id, status: "failed" },
        data: {
          pickupTime: body.pickupTime,
          expectedPackageCount,
          status: "creating",
          providerResponse: {},
        },
      });
      if (claim.count !== 1) {
        return res.status(409).json({
          success: false,
          message:
            "Another pickup request is already being processed for this warehouse and date.",
        });
      }
      pickupRecord = await prisma.delhiveryPickupRequest.findUnique({
        where: { id: existing.id },
      });
    } else {
      pickupRecord = await prisma.delhiveryPickupRequest.create({
        data: {
          warehouseId: body.warehouseId,
          pickupDate: body.pickupDate,
          pickupTime: body.pickupTime,
          expectedPackageCount,
          providerResponse: {},
        },
      });
    }
  } catch (error) {
    console.error("Could not reserve Delhivery pickup request:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Could not reserve the pickup request. No request was sent to Delhivery.",
    });
  }

  let providerResult;
  try {
    providerResult = await createDelhiveryPickupRequest({
      pickup_time:
        body.pickupTime.length === 5
          ? `${body.pickupTime}:00`
          : body.pickupTime,
      pickup_date: body.pickupDate,
      pickup_location: warehouse.name,
      expected_package_count: expectedPackageCount,
    });
  } catch (error) {
    const providerResponse = parseProviderBody(error.response?.data);
    const definiteRejection =
      error.message === "Delhivery API token is not configured" ||
      (error.response?.status >= 400 && error.response.status < 500);
    const status = definiteRejection ? "failed" : "unknown";
    try {
      await prisma.delhiveryPickupRequest.update({
        where: { id: pickupRecord.id },
        data: {
          status,
          ...(providerResponse !== undefined && providerResponse !== null
            ? { providerResponse }
            : {}),
        },
      });
    } catch (saveError) {
      console.error(
        "Could not save Delhivery pickup outcome:",
        saveError.message,
      );
    }
    return providerFailureResponse(
      res,
      error,
      "pickup request",
      status === "unknown"
        ? "The pickup request outcome is unknown. Check Delhivery before retrying."
        : undefined,
    );
  }

  if (hasProviderRejected(providerResult)) {
    try {
      await prisma.delhiveryPickupRequest.update({
        where: { id: pickupRecord.id },
        data: { status: "failed", providerResponse: providerResult },
      });
    } catch (error) {
      console.error(
        "Could not save Delhivery pickup rejection:",
        error.message,
      );
    }
    return res.status(502).json({
      success: false,
      message: "Delhivery rejected the pickup request.",
      details: getProviderErrors(providerResult),
      data: providerResult,
    });
  }

  try {
    const savedRequest = await prisma.delhiveryPickupRequest.update({
      where: { id: pickupRecord.id },
      data: { status: "created", providerResponse: providerResult },
    });
    return res.status(201).json({
      success: true,
      message: "Delhivery pickup request created.",
      data: savedRequest,
    });
  } catch (error) {
    console.error(
      "Delhivery accepted pickup but local state could not be updated:",
      error.message,
    );
    return res.status(500).json({
      success: false,
      message:
        "Delhivery accepted the pickup request but local state could not be updated. Do not retry; verify it in Delhivery.",
    });
  }
};

export const updateOrderEwaybill = async (req, res) => {
  const { dcn, ewbn, waybill } = req.body || {};
  const reject = (status, message) => res.status(status).json({ success: false, message });
  if (typeof dcn !== "string" || !dcn.trim() || dcn.length > 255 ||
      typeof ewbn !== "string" || !/^\d{12}$/.test(ewbn.trim())) {
    return reject(400, "Enter an invoice number and a 12-digit e-way bill number.");
  }
  let order;
  try {
    const shipment = { select: { waybill: true, status: true } };
    order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      select: { total: true, delhiveryShipment: shipment, reverseShipment: shipment },
    });
  } catch {
    return reject(500, "Could not load the shipment. No update was sent.");
  }
  if (!order) return reject(404, "Order not found.");
  if (!(Number(order.total) > 50000)) {
    return reject(400, "E-way bill updates are for shipments above ₹50,000.");
  }
  const target = waybill ?? order.delhiveryShipment?.waybill;
  const shipment = [order.delhiveryShipment, order.reverseShipment].find(
    item => item?.status === "manifested" && item.waybill === target,
  );
  if (!shipment || !/^\d+$/.test(target)) {
    return reject(409, "Select a confirmed Delhivery AWB belonging to this order.");
  }
  try {
    const result = await updateDelhiveryEwaybill(shipment.waybill, dcn.trim(), ewbn.trim());
    const status = String(result?.status ?? "").toLowerCase();
    if (result?.success === false || result?.status === false || result?.error ||
        providerFailureStatuses.includes(status)) {
      return reject(422, result?.message || result?.remark || "Delhivery rejected the e-way bill.");
    }
    if (result?.success !== true && result?.status !== true &&
        !["success", "updated", "successful", "ok"].includes(status)) {
      return reject(502, "Update not confirmed. Check the e-way bill in Delhivery before retrying.");
    }
    return res.status(200).json({
      success: true, message: "E-way bill updated in Delhivery.", data: { waybill: target },
    });
  } catch (error) {
    return providerFailureResponse(res, error, "e-way bill update");
  }
};

const NDR_ACTIONS = new Set(["RE-ATTEMPT", "PICKUP_RESCHEDULE"]);

export const listNdrActions = async (req, res) => {
  try {
    const actions = await prisma.$queryRawUnsafe(
      "SELECT id, waybill, action, requestId, status, createdAt, updatedAt FROM delhivery_ndr_action ORDER BY createdAt DESC LIMIT 50",
    );
    return res.status(200).json({ success: true, data: actions });
  } catch (error) {
    console.error("Could not load Delhivery NDR actions:", error.message);
    return res.status(500).json({ success: false, message: "Could not load NDR actions." });
  }
};

const normalizeNdrActions = (body) => {
  const input = Array.isArray(body?.data)
    ? body.data
    : body?.waybill
      ? [{ waybill: body.waybill, act: body.act || body.action }]
      : [];

  return input.map((item) => ({
    waybill: String(item?.waybill || "").trim(),
    act: String(item?.act || item?.action || "")
      .trim()
      .toUpperCase(),
  }));
};

export const createNdrAction = async (req, res) => {
  const actions = normalizeNdrActions(req.body);
  const invalid = actions.find(
    (item) => !/^\d+$/.test(item.waybill) || !NDR_ACTIONS.has(item.act),
  );

  if (!actions.length || actions.length > 50 || invalid) {
    return res.status(400).json({
      success: false,
      message:
        "Provide up to 50 valid waybills with action RE-ATTEMPT or PICKUP_RESCHEDULE.",
      allowedActions: [...NDR_ACTIONS],
    });
  }

  const waybills = actions.map(item => item.waybill);
  if (new Set(waybills).size !== actions.length) {
    return res.status(400).json({ success: false, message: "Include each AWB only once." });
  }
  let tracking;
  try {
    tracking = await trackDelhiveryShipment(waybills.join(","));
  } catch (error) {
    return providerFailureResponse(res, error, "NDR eligibility check");
  }
  const issues = actions.map(item => ({
    waybill: item.waybill, message: checkNdrEligibility(tracking, item),
  })).filter(item => item.message);
  if (issues.length) {
    return res.status(422).json({
      success: false, issues,
      message: issues.map(item => item.waybill + ": " + item.message).join(" "),
    });
  }

  let providerResult;
  try {
    providerResult = await createDelhiveryNdrAction(actions);
  } catch (error) {
    if (!error.response && ["ECONNABORTED", "ETIMEDOUT", "ECONNRESET"].includes(error.code)) {
      return res.status(504).json({ success: false, message: "Submission outcome unknown. Check Delhivery One before submitting again." });
    }
    return providerFailureResponse(res, error, "NDR action");
  }

  const requestId = String(
    providerResult?.request_id || providerResult?.requestId || providerResult?.upl_id || providerResult?.data?.request_id || "",
  ).trim();
  if (!/^UPL[\w-]+$/i.test(requestId) || providerResult?.success === false) {
    return res.status(502).json({
      success: false,
      message: providerResult?.message || providerResult?.remark || "Delhivery did not return an NDR request ID.",
      data: providerResult,
    });
  }

  try {
    const providerJson = JSON.stringify(providerResult);
    const savedActions = actions.map((item) => ({
      id: randomUUID(),
      waybill: item.waybill,
      action: item.act,
      requestId,
      status: "submitted",
    }));
    await prisma.$transaction(async (tx) => {
      for (const item of savedActions) {
        await tx.$executeRawUnsafe(
          "INSERT INTO delhivery_ndr_action (id, waybill, action, requestId, status, providerResponse, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, NOW(3), NOW(3))",
          item.id,
          item.waybill,
          item.action,
          item.requestId,
          item.status,
          providerJson,
        );
      }
    });
    return res.status(202).json({
      success: true,
      message: "NDR request submitted. Awaiting Delhivery confirmation.",
      data: { requestId, actions: savedActions, providerResponse: providerResult },
    });
  } catch (error) {
    console.error("Could not save Delhivery NDR action:", error.message);
    return res.status(500).json({
      success: false,
      message:
        "Delhivery accepted the NDR action, but it could not be saved locally. Do not retry; check the UPL status.",
      data: { requestId, providerResponse: providerResult },
    });
  }
};

export const getNdrStatus = async (req, res) => {
  const requestId = String(req.params.requestId || "").trim();
  if (!/^UPL[\w-]+$/i.test(requestId)) {
    return res.status(400).json({ success: false, message: "Valid UPL request ID is required." });
  }

  let providerResult;
  try {
    providerResult = await getDelhiveryNdrStatus(requestId);
  } catch (error) {
    if ([400, 404].includes(error.response?.status)) {
      return res.status(404).json({ success: false, message: "UPL not found. Check the ID and Delhivery account or environment." });
    }
    return providerFailureResponse(res, error, "NDR status");
  }

  if (!providerResult || (providerResult.request_id && providerResult.request_id !== requestId) ||
      (!providerResult.status && !providerResult.failed_wbns && !providerResult.success_wbns)) {
    return res.status(502).json({ success: false, message: "Invalid Delhivery UPL response. Check the request ID." });
  }
  const { status, failed, completed, failureReason } = ndrOutcome(providerResult);

  try {
    const data = { providerResponse: providerResult };
    const operations = [prisma.delhiveryNdrAction.updateMany({
      where: { requestId, status: { in: ["submitted", "pending"] } },
      data: { ...data, status: status === "partial" ? "pending" : status },
    })];
    for (const [state, list] of [["completed", completed], ["failed", failed]]) {
      if (list.length) operations.push(prisma.delhiveryNdrAction.updateMany({
        where: { requestId, waybill: { in: list } }, data: { ...data, status: state },
      }));
    }
    await prisma.$transaction(operations);
  } catch (error) {
    console.error("Could not update Delhivery NDR status:", error.message);
  }

  return res.status(200).json({
    success: true,
    message: failureReason
      ? `NDR status: ${status}. ${failureReason}`
      : `NDR status: ${status}.`,
    data: { requestId, status, failed, completed, failureReason, providerResponse: providerResult },
  });
};
