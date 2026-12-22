import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import prisma from "../src/db/db.js";
import * as api from "../src/controllers/delhivery.controller.js";

test("Delhivery fulfillment without live bookings or database writes", async (t) => {
  process.env.DELHIVERY_API_TOKEN = "test";
  const warehouse = {
    name: "Shop", email: "shop@example.com", phone: "9000000000",
    address: "Main Road", pin: "302013", city: "Jaipur", state: "RJ", country: "India",
    return_address: "Main Road", return_pin: "302013", return_city: "Jaipur",
    return_state: "RJ", return_country: "India",
  };
  const pickup = { id: "w", name: warehouse.name, data: warehouse };
  const order = {
    id: "o", status: "Processing", payment: "Pending", paymentMode: "COD",
    trackingId: null, total: 350, customer: { phone: "+919000000000" },
    shipping: { firstName: "Test", address: "Street", pinCode: "302012", city: "Jaipur", state: "RJ" },
    items: [{ quantity: 2, product: { name: "Tea" } }],
  };
  const parcel = { warehouseId: "w", weightGrams: 500, shippingMode: "Surface" };
  const mock = (obj, key, fn) => {
    const original = obj[key];
    obj[key] = fn;
    t.after(() => { obj[key] = original; });
  };
  mock(prisma.delhiveryWarehouse, "count", async () => 0);
  for (const op of ["create", "update", "findUnique"]) {
    mock(prisma.delhiveryWarehouse, op, async () => pickup);
  }
  mock(prisma.delhiveryWarehouse, "findMany", async () => [pickup]);
  mock(prisma.order, "findUnique", async () => ({ ...order }));
  mock(prisma.order, "update", async ({ data }) => ({ ...order, ...data }));
  mock(prisma.delhiveryShipment, "create", async () => ({ id: "s" }));
  mock(prisma.delhiveryShipment, "update", async ({ data }) => data);
  mock(prisma, "$transaction", (operations) => Promise.all(operations));
  mock(prisma.delhiveryShipment, "updateMany", async () => ({ count: 1 }));
  mock(prisma.delhiveryShipment, "findUnique", async () => ({ id: "s" }));
  let shipment, quote, cod = "Y";
  let label = "%PDF-test";
  let tracking = { Success: true, ShipmentData: [{}] };
  const paths = [];
  mock(axios, "post", async (url, body) => {
    paths.push(new URL(url).pathname);
    if (url.includes("/cmu/")) {
      shipment = JSON.parse(new URLSearchParams(body).get("data")).shipments[0];
    }
    return { data: { success: true } };
  });
  mock(axios, "get", async (url, { params }) => {
    if (url.includes("pin-codes")) return { data: { delivery_codes: [
      { postal_code: { pin: 302012, cod, cash: "Y", pre_paid: "Y" } },
    ] } };
    if (url.includes("waybill")) return { data: "123456789" };
    if (url.includes("charges")) {
      quote = params;
      return { data: [{ total_amount: 39.07 }] };
    }
    if (url.includes("packing_slip")) return { headers: {}, data: Buffer.from(label) };
    if (url.includes("/packages/json/")) return { data: tracking };
    throw new Error("Unexpected request");
  });
  async function call(handler, body, expected = 200) {
    const res = {
      status(code) { this.code = code; return this; },
      json(data) { this.data = data; }, send(data) { this.data = data; }, setHeader() {},
    };
    await handler({ params: { id: "w", orderId: "o" }, body }, res);
    assert.equal(res.code, expected, res.data?.message);
    return res.data;
  }
  assert.equal((await call(api.checkPincode, { pincode: "302012" })).cod, true);
  await call(api.createWarehouse, warehouse, 201);
  await call(api.updateWarehouse, warehouse);
  assert.deepEqual(paths, ["/api/backend/clientwarehouse/create/", "/api/backend/clientwarehouse/edit/"]);
  assert.deepEqual((await call(api.listWarehouses)).data, [pickup]);
  await call(api.estimateOrderShippingCost, parcel);
  assert.equal(quote.cod, 350);
  assert.equal(quote.d_pin, "302012");
  assert.equal((await call(api.fetchOrderWaybill)).data.waybill, "123456789");
  cod = "N";
  await call(api.createOrderShipment, parcel, 422);
  cod = "Y";
  await call(api.createOrderShipment, parcel, 201);
  assert.equal(shipment.waybill, "123456789");
  assert.equal(shipment.cod_amount, "350");
  assert.equal(shipment.phone, "9000000000");
  order.trackingId = shipment.waybill;
  order.courierName = "Delhivery";
  await call(api.downloadOrderShippingLabel);
  const encoded = Buffer.from("%PDF-test").toString("base64");
  label = JSON.stringify({ packages: [{ wbn: "999", pdf_encoding: encoded }] });
  await call(api.downloadOrderShippingLabel, {}, 502);
  label = JSON.stringify({ packages: [{ wbn: order.trackingId, pdf_encoding: encoded }] });
  assert.equal((await call(api.downloadOrderShippingLabel)).toString(), "%PDF-test");
  order.delhiveryShipment = { status: "failed", providerResponse: { rmk: "partially saved" } };
  await call(api.createOrderShipment, parcel, 409);
  order.delhiveryShipment = {
    id: "s", waybill: order.trackingId, status: "unknown", updatedAt: new Date(),
    providerResponse: { rmk: "insufficient balance; package might have been partially saved" },
  };
  const retry = { ...parcel, confirmBalanceRetry: true };
  assert.equal((await call(api.createOrderShipment, retry, 409)).code, "EXISTING_LABEL");
  label = JSON.stringify({ packages: null, packages_found: 0 });
  assert.equal((await call(api.downloadOrderShippingLabel, {}, 409)).code, "MANIFEST_BALANCE");
  await call(api.createOrderShipment, retry, 409);
  tracking = { Success: false, Error: "Data does not exists for provided Waybill(s)" };
  await call(api.createOrderShipment, parcel, 409);
  assert.equal(paths.length, 3);
  await call(api.createOrderShipment, retry, 201);
  assert.equal(shipment.waybill, order.trackingId);
  order.status = "Delivered";
  await call(api.createOrderShipment, parcel, 409);
  assert.equal(paths.length, 4);
});
