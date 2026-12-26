"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Truck } from "lucide-react";
import api from "@/lib/api";

const today = new Date().toISOString().slice(0, 10);

export default function PickupRequestsPage() {
  const [warehouses, setWarehouses] = useState([]);
  const [requests, setRequests] = useState([]);
  const [form, setForm] = useState({ warehouseId: "", pickupDate: today, pickupTime: "15:00", expectedPackageCount: "" });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  const selectedWarehouse = useMemo(() => warehouses.find((item) => item.id === form.warehouseId), [warehouses, form.warehouseId]);

  const loadData = async () => {
    const [warehouseResult, requestResult] = await Promise.allSettled([
      api.get("/delhivery/warehouses"),
      api.get("/delhivery/pickup-requests"),
    ]);

    try {
      if (warehouseResult.status === "fulfilled") {
        const warehouseResponse = warehouseResult.value;
        const list = Array.isArray(warehouseResponse.data?.data) ? warehouseResponse.data.data : [];
        setWarehouses(list);
        if (!form.warehouseId && list.length === 1) setForm((current) => ({ ...current, warehouseId: list[0].id }));
      }

      if (requestResult.status === "fulfilled") {
        const requestResponse = requestResult.value;
        setRequests(Array.isArray(requestResponse.data?.data) ? requestResponse.data.data : []);
      } else {
        throw requestResult.reason;
      }
    } catch (error) {
      setResult({ success: false, message: error.response?.data?.message || "Could not load pickup requests." });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  const submit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setResult(null);
    try {
      const response = await api.post("/delhivery/pickup-requests", {
        ...form,
        expectedPackageCount: form.expectedPackageCount === "" ? undefined : Number(form.expectedPackageCount),
      });
      setResult({ success: true, message: response.data?.message || "Pickup request created." });
      setForm((current) => ({ ...current, expectedPackageCount: "" }));
      await loadData();
    } catch (error) {
      setResult({ success: false, message: error.response?.data?.message || "Could not create pickup request." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-7 flex items-center gap-3">
          <span className="rounded-xl bg-blue-50 p-3 text-blue-600"><Truck size={24} /></span>
          <div><h1 className="text-2xl font-bold text-[#2A4150] md:text-3xl">Raise Pickup Request</h1><p className="mt-1 text-sm text-slate-500">Request Delhivery to collect packed parcels from a warehouse.</p></div>
        </header>

        <form onSubmit={submit} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8">
          <div className="grid gap-5 md:grid-cols-2">
            <label className="block md:col-span-2"><span className="mb-1.5 block text-sm font-medium text-slate-700">Pickup location</span><select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"><option value="">Select registered warehouse</option>{warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label>
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-700">Pickup date</span><input required min={today} type="date" value={form.pickupDate} onChange={(e) => setForm({ ...form, pickupDate: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" /></label>
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-700">Pickup time</span><input required type="time" step="60" value={form.pickupTime} onChange={(e) => setForm({ ...form, pickupTime: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" /></label>
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-700">Expected package count <span className="font-normal text-slate-400">(optional)</span></span><input min="1" step="1" type="number" value={form.expectedPackageCount} onChange={(e) => setForm({ ...form, expectedPackageCount: e.target.value })} placeholder="Auto-count manifested parcels" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" /></label>
          </div>
          <p className="text-xs text-slate-500">{selectedWarehouse ? `Ready parcels are counted from ${selectedWarehouse.name}. Leave count empty to use the automatic count.` : "Pickup requests are warehouse-wise, not order-wise."}</p>
          {result && <div role={result.success ? "status" : "alert"} className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${result.success ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{result.success ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}{result.message}</div>}
          <button disabled={submitting || loading || warehouses.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-[#2A4150] px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">{submitting && <Loader2 size={17} className="animate-spin" />}{submitting ? "Creating request..." : "Raise pickup request"}</button>
        </form>

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8"><h2 className="mb-4 text-xl font-bold text-[#2A4150]">Recent pickup requests</h2>{requests.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">No pickup requests yet.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">Warehouse</th><th className="px-3 py-3">Date / time</th><th className="px-3 py-3">Packages</th><th className="px-3 py-3">Status</th></tr></thead><tbody>{requests.map((request) => <tr key={request.id} className="border-b last:border-0"><td className="px-3 py-3 font-medium text-slate-700">{request.warehouse?.name || "-"}</td><td className="px-3 py-3 text-slate-600">{request.pickupDate} · {request.pickupTime}</td><td className="px-3 py-3 text-slate-600">{request.expectedPackageCount}</td><td className="px-3 py-3 font-semibold capitalize text-slate-700">{request.status}</td></tr>)}</tbody></table></div>}</section>
      </div>
    </div>
  );
}
