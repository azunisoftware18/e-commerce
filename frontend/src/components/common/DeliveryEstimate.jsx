"use client";

import { useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import api from "@/lib/api";
import { useDeliveryPincode } from "@/lib/queries/useDeliveryPincode";

const formatDate = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

export function DeliveryEstimate({ pincode, warehouseId, shippingMode = "Surface", pickupDate, productType }) {
  const coverage = useDeliveryPincode(pincode);
  const estimate = useQuery({
    queryKey: ["expected-tat", pincode, warehouseId, shippingMode, pickupDate, productType],
    enabled: Boolean(coverage.data?.available && shippingMode && warehouseId !== ""),
    staleTime: 300000,
    retry: false,
    queryFn: async ({ signal }) => {
      const path = warehouseId ? "/warehouses/" + encodeURIComponent(warehouseId) : "";
      const response = await api.post("/delhivery" + path + "/expected-tat", {
        pincode, shippingMode, pickupDate, productType,
      }, { signal });
      return response.data.data;
    },
  });
  if (!coverage.data?.available || warehouseId === "") return null;
  return (
    <div role="status" className="flex items-start gap-2 text-sm text-slate-700">
      <Truck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {estimate.data ? (
        <span>Expected delivery by <strong>{formatDate.format(new Date(estimate.data.deliveryDate))}</strong>
          {warehouseId && <span className="block text-xs text-slate-500">
            {shippingMode} · Pickup {formatDate.format(new Date(estimate.data.pickupDate))}
            {estimate.data.tat != null && " · TAT: " + estimate.data.tat + " days"}
          </span>}
        </span>
      ) : estimate.isError ? (
        <span>Delivery date unavailable. <button type="button" className="underline" onClick={() => estimate.refetch()}>Retry</button></span>
      ) : "Estimating delivery..."}
    </div>
  );
}

export function ProductDelivery() {
  const saved = useSelector(({ address }) =>
    address.addresses?.find(item => item.id === address.selectedAddressId)?.pinCode);
  const [input, setInput] = useState(null);
  const pincode = input ?? String(saved ?? "").trim();
  const coverage = useDeliveryPincode(pincode);
  return (
    <section className="mt-5 space-y-2 rounded-xl border border-slate-200 p-4">
      <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        Check delivery availability
        <input className="w-36 rounded-lg border border-slate-300 px-3 py-2 font-normal"
          inputMode="numeric" maxLength={6} autoComplete="postal-code" placeholder="6-digit PIN"
          value={pincode} onChange={event => setInput(event.target.value.replace(/\D/g, "").slice(0, 6))} />
      </label>
      <p role="status" className={coverage.data?.available ? "text-sm text-emerald-700" : "text-sm text-slate-600"}>
        {coverage.isFetching ? "Checking delivery..." : coverage.isError
          ? <button type="button" className="underline" onClick={() => coverage.refetch()}>Could not check delivery. Retry</button>
          : coverage.data?.message}
      </p>
      <DeliveryEstimate pincode={pincode} />
    </section>
  );
}

export function ShipmentEstimate({ pincode, warehouseId, shippingMode }) {
  const [pickupDate, setPickupDate] = useState("");
  const [productType, setProductType] = useState("");
  const coverage = useDeliveryPincode(pincode);
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 text-sm">
      <legend className="px-1 font-semibold">Expected delivery</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Expected pickup date
          <input type="date" min={today} value={pickupDate}
            onChange={event => setPickupDate(event.target.value)}
            className="mt-1 block w-full rounded-lg border p-2" />
        </label>
        <label>Product type (optional)
          <input maxLength={64} placeholder="Delhivery product type"
            onBlur={event => setProductType(event.target.value.trim())}
            className="mt-1 block w-full rounded-lg border p-2" />
        </label>
      </div>
      {!pickupDate && <p className="text-xs text-slate-500">Assumes pickup tomorrow. This does not schedule a pickup.</p>}
      {coverage.data?.available === false && <p>{coverage.data.message}</p>}
      {coverage.isError && <button type="button" onClick={() => coverage.refetch()}>Retry delivery check</button>}
      <DeliveryEstimate {...{ pincode, warehouseId, shippingMode, productType }} pickupDate={pickupDate || undefined} />
    </fieldset>
  );
}
