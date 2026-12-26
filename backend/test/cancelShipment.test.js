import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import prisma from "../src/db/db.js";
import { updateOrderShipment } from "../src/controllers/delhivery.controller.js";
import { updateOrder } from "../src/controllers/order.controller.js";

test("both admin cancellation paths send only the AWB and cancellation flag", async t => {
  process.env.DELHIVERY_API_TOKEN = "test";
  const order = {
    id: "order", trackingId: "12345", courierName: "Delhivery", status: "Shipped",
    delhiveryShipment: { id: "shipment", status: "manifested", waybill: "12345" },
  };
  let result = { status: "Fail", remark: "Already dispatched" };
  const post = t.mock.method(axios, "post", async () => ({ data: result }));
  const writes = [];
  function stub(obj, name, value) {
    const original = obj[name];
    obj[name] = value;
    t.after(() => { obj[name] = original; });
  }
  stub(prisma.order, "findUnique", async () => order);
  stub(prisma.order, "update", ({ data }) => data);
  stub(prisma.delhiveryShipment, "update", ({ data }) => data);
  stub(prisma, "$transaction", async ops => writes.push(ops));
  const req = { params: { id: order.id, orderId: order.id }, user: { role: "Admin" },
    body: { cancel: true, paymentMode: "COD", weightGrams: 0, shipment_width: -1 } };
  const res = { status(n) { this.code = n; return this; }, json(data) { this.body = data; } };
  await updateOrderShipment(req, res);
  assert.equal(res.body.message, "Already dispatched");
  assert.equal(writes.length, 0);
  result = { status: "Success" };
  await updateOrderShipment(req, res);
  assert.equal(res.code, 200);
  assert.equal(writes[0][0].status, "cancelled");
  assert.equal(writes[0][1].status, "Cancelled");
  assert.ok(!("paymentMode" in writes[0][1]));
  req.body = { status: "Cancelled", cancelReason: "Requested by buyer" };
  await updateOrder(req, res);
  assert.equal(writes[1][1].cancelReason, req.body.cancelReason);
  assert.equal(post.mock.callCount(), 3);
  for (const { arguments: [url, data] } of post.mock.calls) {
    assert.ok(url.endsWith("/api/p/edit"));
    assert.deepEqual(data, { waybill: "12345", cancellation: "true" });
  }
});
