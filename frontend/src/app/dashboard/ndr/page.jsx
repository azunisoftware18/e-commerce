"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Send } from "lucide-react";
import api from "@/lib/api";

export default function NdrPage() {
  const [waybill, setWaybill] = useState("");
  const [action, setAction] = useState("RE-ATTEMPT");
  const [requestId, setRequestId] = useState("");
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [poll, setPoll] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [queue, setQueue] = useState([]);

  function addWaybill() {
    if (!waybill || queue.some(item => item.waybill === waybill) || queue.length >= 50) {
      setResult({ success: false, message: "Enter a unique AWB. Maximum 50 per request." });
      return;
    }
    setQueue(items => [...items, { waybill, act: action }]);
    setWaybill("");
    setResult(null);
  }

  useEffect(() => {
    api.get("/delhivery/ndr/actions")
      .then((response) => setRecent(Array.isArray(response.data?.data) ? response.data.data : []))
      .catch(() => setHistoryError("Could not load NDR history."));
  }, []);

  const submitAction = async (event) => {
    event.preventDefault();
    setPoll(null);
    setLoading(true);
    setResult(null);
    try {
      const response = await api.post("/delhivery/ndr/action", {
        data: waybill ? [...queue, { waybill, act: action }] : queue,
      });
      const data = response.data?.data || {};
      setRequestId(data.requestId);
      setQueue([]);
      setWaybill("");
      setPoll({ id: data.requestId, remaining: 6 });
      setRecent((items) => [
        ...(data.actions || []).map((item) => ({ ...item, requestId: data.requestId })),
        ...items,
      ]);
      setResult({
        success: true,
        message: "NDR request submitted to Delhivery. Checking the final status automatically.",
      });
    } catch (error) {
      const acceptedRequestId = error.response?.data?.data?.requestId;
      if (acceptedRequestId) {
        setRequestId(acceptedRequestId);
        setQueue([]);
        setWaybill("");
        setPoll({ id: acceptedRequestId, remaining: 6 });
      }
      setResult({ success: false, message: error.response?.data?.message || "Could not submit NDR action." });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!poll || statusLoading) return;
    const timer = setTimeout(() => checkStatus(poll.id, poll.remaining), 5000);
    return () => clearTimeout(timer);
  }, [poll, statusLoading]);

  async function checkStatus(id, remaining = 0) {
    if (!id || statusLoading) return;
    setPoll(null);
    setRequestId(id);
    setStatusLoading(true);
    setResult(null);
    try {
      const response = await api.get(`/delhivery/ndr/status/${encodeURIComponent(id)}`);
      const statusData = response.data?.data || {};
      if (statusData.status === "pending" && remaining > 1) {
        setPoll({ id, remaining: remaining - 1 });
      }
      setRecent(items => items.map(item => {
        if (item.requestId !== id) return item;
        const status = statusData.failed?.includes(item.waybill) ? "failed"
          : statusData.completed?.includes(item.waybill) ? "completed"
          : statusData.status === "partial" ? "pending" : statusData.status;
        return { ...item, status };
      }));
      setResult({
        success: !["failed", "partial"].includes(statusData.status),
        message: response.data?.message || `NDR status: ${statusData.status || "pending"}.`,
      });
    } catch (error) {
      setResult({ success: false, message: error.response?.data?.message || "Could not fetch NDR status." });
    } finally {
      setStatusLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-7 flex items-center gap-3">
          <span className="rounded-xl bg-amber-50 p-3 text-amber-600"><AlertCircle size={24} /></span>
          <div><h1 className="text-2xl font-bold text-[#2A4150] md:text-3xl">NDR Management</h1><p className="mt-1 text-sm text-slate-500">Retry failed deliveries or reschedule failed reverse pickups.</p></div>
        </header>

        <form onSubmit={submitAction} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8">
          <div className="grid gap-5 md:grid-cols-2">
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-700">Waybill / AWB</span><input disabled={loading} required={!queue.length} inputMode="numeric" pattern="[0-9]+" value={waybill} onChange={(e) => setWaybill(e.target.value.replace(/\D/g, ""))} placeholder="78546932546" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" /></label>
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-700">NDR action</span><select disabled={loading} value={action} onChange={(e) => setAction(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"><option value="RE-ATTEMPT">RE-ATTEMPT</option><option value="PICKUP_RESCHEDULE">PICKUP_RESCHEDULE</option></select></label>
          </div>
          <button type="button" onClick={addWaybill} disabled={!waybill || loading}
            className="text-sm font-semibold text-blue-700 disabled:opacity-50">+ Add another AWB</button>
          {queue.map(item => (
            <div key={item.waybill} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm">
              <span>{item.waybill} ? {item.act}</span>
              <button type="button" disabled={loading} className="text-red-700"
                onClick={() => setQueue(items => items.filter(row => row !== item))}>Remove</button>
            </div>
          ))}
          <p className="text-sm text-slate-600">Only attempts 1 and 2 qualify. Re-attempt is recommended after 9 PM IST. Pickup rescheduling requires a cancelled pickup and is available after 9 PM IST.</p>
          {result && <div role={result.success ? "status" : "alert"} className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${result.success ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{result.success ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}{result.message}</div>}
          <div className="flex flex-wrap gap-3"><button disabled={loading || statusLoading || Boolean(poll)} className="inline-flex items-center gap-2 rounded-lg bg-[#2A4150] px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">{loading ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}{loading ? "Submitting..." : "Apply NDR action"}</button><button type="button" disabled={!requestId || statusLoading || loading} onClick={() => checkStatus(requestId)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700 disabled:opacity-50">{statusLoading ? <Loader2 size={17} className="animate-spin" /> : <RefreshCw size={17} />}Check status</button></div>
          <label className="block border-t pt-4 text-sm font-medium text-slate-700">
            UPL request ID
            <input className="mt-2 block w-full rounded-lg border border-slate-300 p-3 font-mono"
              value={requestId} placeholder="Enter UPL ID or select one from history"
              disabled={loading || statusLoading}
              onChange={event => {
                setPoll(null);
                setResult(null);
                setRequestId(event.target.value.trim().toUpperCase());
              }} />
          </label>
        </form>

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8"><h2 className="mb-4 text-xl font-bold text-[#2A4150]">Recent NDR actions</h2>{recent.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">{historyError || "No recent NDR actions."}</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">Waybill</th><th className="px-3 py-3">Action</th><th className="px-3 py-3">UPL ID</th><th className="px-3 py-3">Status</th></tr></thead><tbody>{recent.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="px-3 py-3 font-mono text-slate-700">{item.waybill}</td><td className="px-3 py-3 font-semibold text-slate-700">{item.action}</td><td className="px-3 py-3 font-mono text-xs text-slate-500"><button type="button" className="text-blue-700 underline" disabled={!item.requestId || statusLoading || loading} onClick={() => checkStatus(item.requestId)}>{item.requestId}</button></td><td className="px-3 py-3 capitalize text-slate-600">{item.status}</td></tr>)}</tbody></table></div>}</section>
      </div>
    </div>
  );
}
