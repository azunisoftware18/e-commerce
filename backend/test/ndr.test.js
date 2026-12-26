import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import prisma from "../src/db/db.js";
import { createNdrAction, getNdrStatus } from "../src/controllers/delhivery.controller.js";
import { checkNdrEligibility, ndrOutcome } from "../src/services/ndr.js";

const action = { waybill: "12345", act: "RE-ATTEMPT" };
function tracking(StatusCode, AttemptCount = 1, Status = "Pending") {
  return { ShipmentData: [{ Shipment: {
    AWB: action.waybill, AttemptCount, Status: { StatusCode, Status },
  } }] };
}

test("NDR validates the current scan, attempts and pickup time in India", () => {
  for (const code of ["74", "15", "104", "43", "86", "11", "69", "6"]) {
    assert.equal(checkNdrEligibility(tracking("EOD-" + code, 2), action), null);
  }
  for (const attempts of [0, 3]) assert.ok(checkNdrEligibility(tracking("EOD-15", attempts), action));
  const pickup = { ...action, act: "PICKUP_RESCHEDULE" };
  const before = new Date("2026-12-24T15:29:00Z");
  const after = new Date("2026-12-24T15:31:00Z");
  assert.ok(checkNdrEligibility(tracking("EOD-777", 1, "Cancelled"), pickup, before));
  assert.ok(checkNdrEligibility(tracking("EOD-21"), pickup, after));
  assert.equal(checkNdrEligibility(tracking("EOD-21", 2, "Canceled"), pickup, after), null);
  assert.equal(ndrOutcome({ status: "Scheduled" }).status, "pending");
});

test("reject ineligible AWBs before POST, submit asynchronously and resolve mixed UPL results", async t => {
  process.env.DELHIVERY_API_TOKEN = "test";
  const original = prisma.$transaction;
  prisma.$transaction = async fn => typeof fn === "function" ? fn({ $executeRawUnsafe: async () => 1 }) : [];
  t.after(() => { prisma.$transaction = original; });
  let code = "X-UCI";
  const post = t.mock.method(axios, "post", async () => ({ data: { request_id: "UPL123" } }));
  t.mock.method(axios, "get", async (url, config) => {
    if (url.includes("/packages/")) return { data: tracking(code) };
    assert.ok(url.endsWith("/api/cmu/get_bulk_upl/UPL123"));
    assert.equal(config.params.verbose, true);
    return { data: { request_id: "UPL123", success_wbns: ["12345"], failed_wbns: [{ waybill: "67890", message: "Rejected" }] } };
  });
  const res = { status(n) { this.code = n; return this; }, json(value) { this.body = value; } };
  await createNdrAction({ body: action }, res);
  assert.equal(res.code, 422);
  assert.equal(post.mock.callCount(), 0);
  code = "EOD-74";
  await createNdrAction({ body: action }, res);
  assert.equal(res.code, 202);
  const [url, body] = post.mock.calls[0].arguments;
  assert.ok(url.endsWith("/api/p/update"));
  assert.deepEqual(body, { data: [action] });
  await getNdrStatus({ params: { requestId: res.body.data.requestId } }, res);
  assert.equal(res.body.data.status, "partial");
  assert.deepEqual(res.body.data.failed, ["67890"]);
});
