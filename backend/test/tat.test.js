import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import prisma from "../src/db/db.js";
import { expectedTat } from "../src/controllers/delhivery.controller.js";

test("TAT uses the warehouse, transport mode and carrier date without booking", async t => {
  process.env.DELHIVERY_API_TOKEN = "test";
  delete process.env.DELHIVERY_DEFAULT_WAREHOUSE_ID;
  const warehouses = prisma.delhiveryWarehouse;
  const { findFirst, findUnique } = warehouses;
  t.after(() => Object.assign(warehouses, { findFirst, findUnique }));
  warehouses.findFirst = async () => ({ data: { pin: 302012 } });
  warehouses.findUnique = async ({ where }) => where.id === "w" ? { data: { pin: "302001" } } : null;
  const get = t.mock.method(axios, "get", async () => ({
    data: { success: true, data: { tat: 4, expected_delivery_date: "2099-01-07" } },
  }));
  async function call(body, warehouseId) {
    const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await expectedTat({ body: { pincode: "400001", pickupDate: "2099-01-01", ...body }, params: { warehouseId } }, res);
    return res;
  }
  assert.equal((await call({ pincode: "123" })).code, 400);
  assert.equal((await call({ pickupDate: "2099-02-30" })).code, 400);
  assert.equal((await call({}, "unknown")).code, 503);
  assert.equal(get.mock.callCount(), 0);
  assert.equal((await call({})).body.data.deliveryDate, "2099-01-07");
  assert.equal(get.mock.calls[0].arguments[1].params.mot, "S");
  await call({ shippingMode: "Express", productType: "test" }, "w");
  const [url, config] = get.mock.calls[1].arguments;
  assert.ok(url.endsWith("/api/dc/expected_tat"));
  assert.deepEqual(config.params, {
    origin_pin: "302001", destination_pin: "400001", mot: "E",
    expected_pickup_date: "2099-01-01 12:00", pdt: "test",
  });
  get.mock.mockImplementation(async () => ({ data: { success: true, data: { tat: 4 } } }));
  assert.equal((await call({})).code, 502);
});
