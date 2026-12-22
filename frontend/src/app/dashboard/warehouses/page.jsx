"use client";

import { useSelector } from "react-redux";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MapPin,
  Pencil,
  Warehouse,
} from "lucide-react";
import api from "@/lib/api";

const initialForm = {
  name: "",
  email: "",
  phone: "",
  address: "",
  city: "",
  state: "",
  country: "India",
  pin: "",
  return_address: "",
  return_pin: "",
  return_city: "",
  return_state: "",
  return_country: "India",
};

const fields = [
  { name: "name", label: "Warehouse name", placeholder: "e.g. Jaipur Warehouse" },
  { name: "email", label: "Email", type: "email", placeholder: "warehouse@example.com" },
  { name: "phone", label: "Mobile number", type: "tel", placeholder: "10-digit mobile number", maxLength: 10, pattern: "\\d{10}" },
  { name: "address", label: "Pickup address", placeholder: "Street address" },
  { name: "pin", label: "Pickup pincode", placeholder: "6-digit pincode", maxLength: 6, pattern: "\\d{6}" },
  { name: "city", label: "Pickup city", placeholder: "City" },
  { name: "state", label: "Pickup state", placeholder: "State" },
  { name: "country", label: "Pickup country", placeholder: "Country" },
];

const returnFields = [
  { name: "return_address", label: "Return address", placeholder: "Street address" },
  { name: "return_pin", label: "Return pincode", placeholder: "6-digit pincode", maxLength: 6, pattern: "\\d{6}" },
  { name: "return_city", label: "Return city", placeholder: "City" },
  { name: "return_state", label: "Return state", placeholder: "State" },
  { name: "return_country", label: "Return country", placeholder: "Country" },
];

function FormField({ field, value, onChange, disabled = false }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">
        {field.label}
      </span>
      <input
        required
        name={field.name}
        type={field.type || "text"}
        value={value}
        onChange={onChange}
        placeholder={field.placeholder}
        maxLength={field.maxLength}
        inputMode={field.maxLength ? "numeric" : undefined}
        pattern={field.pattern}
        disabled={disabled}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
      />
    </label>
  );
}

export default function WarehousesPage() {
  const admin = useSelector((state) => state.auth.user);
  const defaults = {
    ...initialForm,
    email: admin?.email || "",
    phone: String(admin?.phone || "").replace(/\D/g, "").slice(-10),
  };
  const [form, setForm] = useState(defaults);
  const [sameReturnAddress, setSameReturnAddress] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [warehouses, setWarehouses] = useState([]);
  const [isLoadingWarehouses, setIsLoadingWarehouses] = useState(true);
  const [warehouseListError, setWarehouseListError] = useState("");
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    let isMounted = true;

    api
      .get("/delhivery/warehouses")
      .then((response) => {
        if (isMounted) {
          setWarehouses(
            Array.isArray(response.data?.data) ? response.data.data : [],
          );
        }
      })
      .catch((error) => {
        if (isMounted) {
          setWarehouseListError(
            error.response?.data?.message || "Could not load saved warehouses.",
          );
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoadingWarehouses(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
    setResult(null);
  };

  const handleSameAddressChange = (event) => {
    const checked = event.target.checked;
    setSameReturnAddress(checked);

    if (checked) {
      setForm((current) => ({
        ...current,
        return_address: current.address,
        return_pin: current.pin,
        return_city: current.city,
        return_state: current.state,
        return_country: current.country,
      }));
    }
    setResult(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setIsSubmitting(true);
    setResult(null);

    const payload = {
      ...form,
      ...(sameReturnAddress
        ? {
            return_address: form.address,
            return_pin: form.pin,
            return_city: form.city,
            return_state: form.state,
            return_country: form.country,
          }
        : {}),
    };

    try {
      const response = editingId
        ? await api.put(`/delhivery/warehouses/${editingId}`, payload)
        : await api.post("/delhivery/warehouses", payload);
      const savedWarehouse = response.data?.data;

      if (savedWarehouse) {
        setWarehouses((current) => [
          savedWarehouse,
          ...current.filter((warehouse) => warehouse.id !== savedWarehouse.id),
        ]);
      }

      setResult({
        success: true,
        message:
          response.data?.message ||
          (editingId
            ? "Warehouse updated successfully."
            : "Warehouse created successfully."),
        details: [],
        errorCode: [],
      });
      setForm(defaults);
      setSameReturnAddress(true);
      setEditingId(null);
    } catch (error) {
      const responseData = error.response?.data;
      const details =
        responseData?.details ??
        responseData?.error ??
        responseData?.errors ??
        responseData?.detail;
      setResult({
        success: false,
        message:
          responseData?.message ||
          (typeof responseData === "string" ? responseData : null) ||
          error.message ||
          "Unable to create the warehouse.",
        details: Array.isArray(details)
          ? details.map((detail) =>
              typeof detail === "string" ? detail : JSON.stringify(detail),
            )
          : details
            ? [typeof details === "string" ? details : JSON.stringify(details)]
            : [],
        errorCode: Array.isArray(responseData?.error_code)
          ? responseData.error_code
          : responseData?.error_code
            ? [responseData.error_code]
            : [],
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEditing = (warehouse) => {
    const savedData = warehouse.data || {};
    const nextForm = { ...initialForm, ...savedData };
    const sameAddress =
      nextForm.address === nextForm.return_address &&
      nextForm.pin === nextForm.return_pin &&
      nextForm.city === nextForm.return_city &&
      nextForm.state === nextForm.return_state &&
      nextForm.country === nextForm.return_country;

    setForm(nextForm);
    setSameReturnAddress(sameAddress);
    setEditingId(warehouse.id);
    setResult(null);
    document
      .getElementById("warehouse-form")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const cancelEditing = () => {
    setForm(defaults);
    setSameReturnAddress(true);
    setEditingId(null);
    setResult(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-blue-50 p-3 text-blue-600">
              <Warehouse size={24} />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[#2A4150] md:text-3xl">
                {editingId ? "Edit Delhivery warehouse" : "Add Delhivery warehouse"}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Create a pickup location for processing and shipping orders.
              </p>
            </div>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={cancelEditing}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancel edit
            </button>
          )}
        </header>

        <form
          id="warehouse-form"
          onSubmit={handleSubmit}
          className="space-y-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8"
        >
          <section>
            <h2 className="mb-4 text-lg font-semibold text-[#2A4150]">
              Warehouse details
            </h2>
            <div className="grid gap-5 md:grid-cols-2">
              {fields.map((field) => (
                <FormField
                  key={field.name}
                  field={field}
                  value={form[field.name]}
                  onChange={handleChange}
                  disabled={editingId !== null && field.name === "name"}
                />
              ))}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Make sure the address, city, state, and pincode refer to the same location.
            </p>
          </section>

          <section className="border-t border-slate-100 pt-6">
            <h2 className="mb-4 text-lg font-semibold text-[#2A4150]">
              Return address
            </h2>
            <label className="mb-5 flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={sameReturnAddress}
                onChange={handleSameAddressChange}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Return address is the same as pickup address
            </label>
            {!sameReturnAddress && (
              <div className="grid gap-5 md:grid-cols-2">
                {returnFields.map((field) => (
                  <FormField
                    key={field.name}
                    field={field}
                    value={form[field.name]}
                    onChange={handleChange}
                  />
                ))}
              </div>
            )}
          </section>

          {result && (
            <div
              role={result.success ? "status" : "alert"}
              className={`rounded-xl border p-4 ${
                result.success
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-800"
              }`}
            >
              <div className="flex items-start gap-2">
                {result.success ? (
                  <CheckCircle2 className="mt-0.5 shrink-0" size={18} />
                ) : (
                  <AlertCircle className="mt-0.5 shrink-0" size={18} />
                )}
                <div className="text-sm">
                  <p className="font-semibold">{result.message}</p>
                  {result.details.length > 0 && (
                    <ul className="mt-2 list-inside list-disc">
                      {result.details.map((detail, index) => (
                        <li key={`${detail}-${index}`}>{detail}</li>
                      ))}
                    </ul>
                  )}
                  {result.errorCode.length > 0 && (
                    <p className="mt-1 text-xs opacity-80">
                      Delhivery error code: {result.errorCode.join(", ")}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end border-t border-slate-100 pt-5">
            <button
              type="submit"
              disabled={
                isSubmitting || isLoadingWarehouses || Boolean(warehouseListError)
              }
              className="inline-flex min-w-48 items-center justify-center gap-2 rounded-lg bg-[#2A4150] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#1f3441] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="animate-spin" size={17} />}
              {isSubmitting
                ? editingId
                  ? "Updating warehouse..."
                  : "Creating warehouse..."
                : isLoadingWarehouses
                  ? "Loading warehouses..."
                  : warehouseListError
                  ? "Storage unavailable"
                  : editingId
                    ? "Update warehouse"
                    : "Create warehouse"}
            </button>
          </div>
        </form>

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-8">
          <div className="mb-5">
            <h2 className="text-xl font-bold text-[#2A4150]">
              Saved warehouses
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Warehouses successfully created with Delhivery appear here.
            </p>
          </div>

          {isLoadingWarehouses ? (
            <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
              <Loader2 className="animate-spin" size={18} />
              Loading warehouses...
            </div>
          ) : warehouseListError ? (
            <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
              {warehouseListError}
            </p>
          ) : warehouses.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
              No warehouses have been created yet.
            </p>
          ) : (
            <div className="space-y-3">
              {warehouses.map((warehouse) => {
                const details = warehouse.data || {};

                return (
                  <article
                    key={warehouse.id}
                    className="flex flex-col gap-4 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <h3 className="font-semibold text-[#2A4150]">
                        {warehouse.name}
                      </h3>
                      <p className="mt-1 flex items-start gap-1.5 text-sm text-slate-600">
                        <MapPin className="mt-0.5 shrink-0" size={15} />
                        <span>
                          {details.address}, {details.city}, {details.state}{" "}
                          {details.pin}
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {details.phone} · {details.email}
                      </p>
                      <p className="mt-2 text-xs text-slate-500">
                        Return: {details.return_address}, {details.return_city},{" "}
                        {details.return_state} {details.return_pin}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEditing(warehouse)}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-[#2A4150] px-4 py-2 text-sm font-semibold text-[#2A4150] transition hover:bg-slate-50"
                    >
                      <Pencil size={15} />
                      Edit
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
