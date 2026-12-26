const codes = {
  "RE-ATTEMPT": new Set(["EOD-74", "EOD-15", "EOD-104", "EOD-43", "EOD-86", "EOD-11", "EOD-69", "EOD-6"]),
  PICKUP_RESCHEDULE: new Set(["EOD-777", "EOD-21"]),
};

export function checkNdrEligibility(tracking, { waybill, act }, now = new Date()) {
  const shipment = tracking?.ShipmentData?.find(
    item => String(item?.Shipment?.AWB ?? item?.Shipment?.Waybill) === waybill,
  )?.Shipment;
  if (!shipment) return "No matching shipment found. Check the AWB and Delhivery environment.";
  const current = shipment.Status || {};
  const code = String(current.NSLCode || current.StatusCode || "").trim().toUpperCase();
  const status = String(current.Status || "").trim();
  const pickup = act === "PICKUP_RESCHEDULE";
  if (!codes[act]?.has(code) || (pickup && !/^cancelled$|^canceled$/i.test(status))) {
    return `${status || "Unknown status"} (${code || "NSL missing"}) is not eligible for ${act}. ` +
      (pickup ? "Requires a cancelled pickup with EOD-777 or EOD-21." : "Requires a failed delivery with an eligible EOD code.");
  }
  // Tracking sometimes omits the counter. Use distinct dated attempt scans,
  // never the number of all tracking updates or a client-supplied count.
  const explicit = shipment.AttemptCount ?? current.AttemptCount ??
    (pickup ? shipment.PickupAttemptCount : shipment.DeliveryAttemptCount);
  const dates = new Set();
  for (const scan of shipment.Scans || []) {
    const detail = scan.ScanDetail || scan;
    const time = detail.ScanDateTime || detail.StatusDateTime;
    if (time && codes[act].has(detail.StatusCode)) dates.add(time);
  }
  const count = Number(explicit ?? dates.size);
  if (![1, 2].includes(count)) {
    return count ? `Attempt count is ${count}. Only attempts 1 and 2 qualify.`
      : "Delhivery did not provide a verifiable attempt count.";
  }
  const hour = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  if (pickup && hour < 21 * 60) return "Reschedule pickup after 9 PM IST.";
  return null;
}

export function ndrOutcome(result) {
  const failures = Array.isArray(result?.failed_wbns) ? result.failed_wbns : [];
  const successes = Array.isArray(result?.success_wbns) ? result.success_wbns : [];
  const state = String(result?.status || "").trim().toLowerCase();
  const status = failures.length && successes.length ? "partial"
    : failures.length || result?.success === false || ["failed", "failure", "rejected", "error"].includes(state)
      ? "failed"
      : ["scheduled", "pending", "processing", "queued"].includes(state) ? "pending"
        : successes.length || ["success", "completed", "processed"].includes(state) ? "completed" : "pending";
  const waybills = (items) => items.map(item => String(item?.waybill ?? item?.wbn ?? item));
  return { status, failed: waybills(failures), completed: waybills(successes),
    failureReason: failures[0]?.message || (status === "failed" ? result?.remark || result?.message : undefined) };
}
