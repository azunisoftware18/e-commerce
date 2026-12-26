import axios from "axios";
import { getDelhiveryConfig } from "../config/delhivery.js";

const isAvailable = (value) =>
  String(value || "")
    .trim()
    .toUpperCase() === "Y";

const extractWaybillNumbers = (value) => {
  if (Array.isArray(value)) {
    return value.flatMap(extractWaybillNumbers);
  }

  if (typeof value === "string" || typeof value === "number") {
    return String(value)
      .split(/[,\s]+/)
      .map((waybill) => waybill.trim())
      .filter((waybill) => /^\d+$/.test(waybill));
  }

  if (value && typeof value === "object") {
    for (const key of [
      "waybill_numbers",
      "waybills",
      "waybill",
      "awb_numbers",
      "awb",
      "data",
    ]) {
      if (value[key] !== undefined) {
        const waybills = extractWaybillNumbers(value[key]);
        if (waybills.length) {
          return waybills;
        }
      }
    }
  }

  return [];
};

export const checkPincodeServiceability = async (pincode) => {
  const { apiToken, baseURL, timeout } = getDelhiveryConfig();

  if (!apiToken) {
    throw new Error("Delhivery API token is not configured");
  }

  const response = await axios.get(`${baseURL}/c/api/pin-codes/json/`, {
    headers: {
      Authorization: `Token ${apiToken}`,
      Accept: "application/json",
    },
    params: {
      filter_codes: pincode,
    },
    timeout,
  });

  const deliveryCodes = response.data?.delivery_codes;
  const postalCode = Array.isArray(deliveryCodes)
    ? deliveryCodes.find((entry) => String(entry?.postal_code?.pin) === String(pincode))?.postal_code
    : null;

  if (!postalCode) {
    return {
      pincode,
      available: false,
      prepaid: false,
      cod: false,
      message: "Delivery is not available at this pincode.",
    };
  }

  const prepaid = isAvailable(postalCode.pre_paid);
  const cod = isAvailable(postalCode.cod ?? postalCode.cash);
  const remarks = String(postalCode.remarks || "").trim();
  const embargo = remarks.toLowerCase() === "embargo";
  const available = !embargo && (prepaid || cod);

  return {
    pincode: String(postalCode.pin || pincode),
    available,
    prepaid: available && prepaid,
    cod: available && cod,
    city: postalCode.city || "",
    district: postalCode.district || "",
    state: postalCode.state_code || "",
    remarks,
    message: available
      ? "Delivery is available at this pincode."
      : "Delivery is not available at this pincode.",
  };
};

export const createDelhiveryWarehouse = async (warehouse) => {
  const { apiToken, baseURL, timeout } = getDelhiveryConfig();
  const providerWarehouse = { ...warehouse };
  delete providerWarehouse.state;

  if (!apiToken) {
    throw new Error("Delhivery API token is not configured");
  }

  const response = await axios.post(
    `${baseURL}/api/backend/clientwarehouse/create/`,
    providerWarehouse,
    {
      headers: {
        Authorization: `Token ${apiToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      timeout,
    },
  );

  return response.data;
};

export const updateDelhiveryWarehouse = async (warehouse) => {
  const { baseURL, headers, timeout } = getApiConfig();
  const { data } = await axios.post(
    baseURL + "/api/backend/clientwarehouse/edit/",
    warehouse,
    { headers, timeout },
  );
  return data;
};

export const fetchDelhiveryWaybills = async (count = 1) => {
  const { apiToken, baseURL, timeout } = getDelhiveryConfig();

  if (!apiToken) {
    throw new Error("Delhivery API token is not configured");
  }

  const response = await axios.get(
    `${baseURL.replace(/\/+$/, "")}/waybill/api/bulk/json/`,
    {
      headers: {
        Authorization: `Token ${apiToken}`,
        Accept: "application/json",
      },
      params: { count },
      timeout,
    },
  );
  const waybills = extractWaybillNumbers(response.data);

  if (waybills.length === 0) {
    throw new Error("Delhivery did not return any valid waybill numbers");
  }

  return waybills.slice(0, count);
};

const getApiConfig = () => {
  const { apiToken, baseURL, timeout } = getDelhiveryConfig();

  if (!apiToken) {
    throw new Error("Delhivery API token is not configured");
  }

  return {
    baseURL: baseURL.replace(/\/+$/, ""),
    timeout,
    headers: {
      Authorization: `Token ${apiToken}`,
      Accept: "application/json",
    },
  };
};

export const getExpectedTat = async ({ origin, destination, mode, pickup, productType }) => {
  const { baseURL, headers, timeout } = getApiConfig();
  const { data } = await axios.get(`${baseURL}/api/dc/expected_tat`, {
    headers, timeout,
    params: {
      origin_pin: origin,
      destination_pin: destination,
      mot: mode === "Express" ? "E" : "S",
      expected_pickup_date: pickup,
      ...(productType && { pdt: productType }),
    },
  });
  return data;
};

export const getDelhiveryShippingCost = async (params) => {
  const costToken = process.env.DELHIVERY_COST_TOKEN?.trim();
  const { apiToken, baseURL: sharedBaseURL } = getDelhiveryConfig();
  const token = costToken || apiToken;
  if (!token) {
    throw new Error("Delhivery API token is not configured");
  }

  const costEnvironment = process.env.DELHIVERY_COST_ENV?.trim().toLowerCase();
  const baseURL = (
    costEnvironment === "production"
      ? "https://track.delhivery.com"
      : costEnvironment === "staging"
        ? "https://staging-express.delhivery.com"
        : sharedBaseURL
  ).replace(/\/+$/, "");
  const production = /track\.delhivery\.com/i.test(baseURL);
  const response = await axios.get(
    `${baseURL}/api/kinko/v1/invoice/charges/.json`,
    {
      params,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Token ${token}`,
      },
      timeout: 70000,
    },
  );

  const result = response.data?.[0];
  if (
    !result ||
    result.total_amount == null ||
    !Number.isFinite(Number(result.total_amount))
  ) {
    throw new Error("Invalid shipping cost response.");
  }

  return {
    estimatedCost: Number(result.total_amount),
    chargedWeightGrams: result.charged_weight,
    zone: result.zone,
    scenario: result.status,
    grossAmount: result.gross_amount,
    codCharges: result.charge_COD,
    pickupCharges: result.charge_pickup,
    fuelCharges: result.charge_FSC,
    tax: result.tax_data,
    paymentType: params.pt,
    environment: production ? "production" : "staging",
  };
};

export const createDelhiveryShipment = async (shipment, pickupLocation) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const form = new URLSearchParams({
    format: "json",
    data: JSON.stringify({
      shipments: [shipment],
      pickup_location: { name: pickupLocation },
    }),
  });
  const response = await axios.post(
    `${baseURL}/api/cmu/create.json`,
    form.toString(),
    {
      headers: {
        ...headers,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      timeout,
    },
  );
  return response.data;
};

export const updateDelhiveryShipment = async (shipment) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const response = await axios.post(
    `${baseURL}/api/p/edit`,
    shipment,
    {
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      timeout,
    },
  );

  return response.data;
};

export const generateDelhiveryShippingLabel = async (waybill) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const response = await axios.get(`${baseURL}/api/p/packing_slip`, {
    headers,
    params: { wbns: waybill, pdf: true, pdf_size: "4R" },
    responseType: "arraybuffer",
    timeout,
  });

  const data = Buffer.from(response.data);
  const contentType = response.headers["content-type"] || "";
  if (data.subarray(0, 5).toString() === "%PDF-") return { contentType, data };

  // Packing slips can also arrive as base64 inside a per-AWB JSON envelope.
  let payload;
  try {
    payload = JSON.parse(data.toString("utf8"));
  } catch {
    return { contentType, data };
  }
  const entry = Array.isArray(payload?.packages)
    ? payload.packages.find((item) => String(item?.wbn) === String(waybill))
    : null;
  if (typeof entry?.pdf_encoding === "string") {
    const encoded = entry.pdf_encoding.replace(/^data:application\/pdf;base64,/i, "");
    const pdf = Buffer.from(encoded, "base64");
    if (pdf.subarray(0, 5).toString() === "%PDF-") {
      return { contentType: "application/pdf", data: pdf };
    }
  }
  return { contentType, data };
};

export const createDelhiveryPickupRequest = async (pickupRequest) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const response = await axios.post(
    `${baseURL}/fm/request/new/`,
    pickupRequest,
    {
      headers: { ...headers, "Content-Type": "application/json" },
      // Delhivery must be reached directly. A stale HTTP(S)_PROXY value such
      // as 127.0.0.1:9 otherwise causes ECONNREFUSED before the request leaves
      // the backend, which gets reported as an unknown pickup outcome.
      proxy: false,
      timeout,
    },
  );
  return response.data;
};

export const updateDelhiveryEwaybill = async (waybill, dcn, ewbn) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const response = await axios.put(
    `${baseURL}/api/rest/ewaybill/${encodeURIComponent(waybill)}/`,
    { data: [{ dcn, ewbn }] },
    { headers: { ...headers, "Content-Type": "application/json" }, timeout },
  );
  return response.data;
};

export const createDelhiveryNdrAction = async (actions) => {
  const { baseURL, headers } = getApiConfig();
  const response = await axios.post(
    `${baseURL}/api/p/update`,
    { data: actions },
    {
      headers: { ...headers, "Content-Type": "application/json" },
      proxy: false,
      timeout: 140000,
    },
  );
  return response.data;
};

export const getDelhiveryNdrStatus = async (requestId) => {
  const { baseURL, headers } = getApiConfig();
  const response = await axios.get(
    `${baseURL}/api/cmu/get_bulk_upl/${encodeURIComponent(requestId)}`,
    {
      headers,
      params: { verbose: true },
      proxy: false,
      timeout: 100000,
    },
  );
  return response.data;
};

export const trackDelhiveryShipment = async (waybill, orderId) => {
  const { baseURL, timeout, headers } = getApiConfig();
  const response = await axios.get(`${baseURL}/api/v1/packages/json/`, {
    headers,
    params: { waybill, ref_ids: orderId },
    timeout,
  });
  return response.data;
};

export default {
  checkPincodeServiceability,
  createDelhiveryWarehouse,
  updateDelhiveryWarehouse,
  fetchDelhiveryWaybills,
  getExpectedTat,
  getDelhiveryShippingCost,
  createDelhiveryShipment,
  generateDelhiveryShippingLabel,
  createDelhiveryPickupRequest,
  createDelhiveryNdrAction,
  updateDelhiveryEwaybill,
  getDelhiveryNdrStatus,
  trackDelhiveryShipment,
};
