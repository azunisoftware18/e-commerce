import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import prisma from "../src/db/db.js";
import { updateOrderEwaybill } from "../src/controllers/delhivery.controller.js";

test("EWB updates use confirmed order AWBs and the configured Delhivery environment", async t => {
  process.env.DELHIVERY_API_TOKEN = "test";
  process.env.DELHIVERY_BASE_URL = "https://staging-express.delhivery.com/";
  const order = {
    total: "50000.01",
    delhiveryShipment: { status: "manifested", waybill: "12345" },
    reverseShipment: { status: "manifested", waybill: "67890" },
  };
  const original = prisma.order.findUnique;
  prisma.order.findUnique = async () => order;
  t.after(() => { prisma.order.findUnique = original; });
  let result = { success: true };
  const put = t.mock.method(axios, "put", async () => ({ data: result }));
  const invoice = { dcn: "INV-001", ewbn: "012345678901" };
  async function update(fields, expected) {
    const res = { status(n) { this.code = n; return this; }, json(data) { this.body = data; } };
    await updateOrderEwaybill({ params: { orderId: "order" }, body: { ...invoice, ...fields } }, res);
    assert.equal(res.code, expected);
  }
  await update({ ewbn: "123" }, 400);
  await update({ dcn: " " }, 400);
  await update({ waybill: "99999" }, 409);
  assert.equal(put.mock.callCount(), 0);
  await update({}, 200);
  const [url, body, config] = put.mock.calls[0].arguments;
  assert.equal(url, "https://staging-express.delhivery.com/api/rest/ewaybill/12345/");
  assert.deepEqual(body, { data: [invoice] });
  assert.equal(config.headers.Authorization, "Token test");
  process.env.DELHIVERY_BASE_URL = "https://track.delhivery.com";
  await update({ waybill: "67890" }, 200);
  assert.equal(put.mock.calls[1].arguments[0], "https://track.delhivery.com/api/rest/ewaybill/67890/");
  result = { success: false, message: "Invalid invoice" };
  await update({}, 422);
  result = {};
  await update({}, 502);
  order.total = "50000";
  await update({}, 400);
  assert.equal(put.mock.callCount(), 4);
});
