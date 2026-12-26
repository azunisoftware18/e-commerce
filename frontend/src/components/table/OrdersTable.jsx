"use client";

import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
} from "react";

import { useQueryClient } from "@tanstack/react-query";

import {
  TableShell,
  TableHead,
  TableBody,
  TablePagination,
} from "./core";

import { useUpdateOrder } from "@/lib/mutations/useOrders";

import api from "@/lib/api";
import toast from "react-hot-toast";
import { ShipmentEstimate } from "@/components/common/DeliveryEstimate";
import ConfirmationDialog from "../common/ConfirmationDialog";

import {
  Eye,
  Package,
  Plus,
  Download,
  Loader2,
  CheckSquare,
  Square,
  X,
  Printer,
  Pencil,
  MoreHorizontal,
} from "lucide-react";

import Link from "next/link";
import * as XLSX from "xlsx";
import Button from "../ui/Button";

const formatEstimateAmount = (value) => {
  const amount = Number(value);
  return `₹${(Number.isFinite(amount) ? amount : 0).toFixed(2)}`;
};

const getEstimateTax = (taxData, taxCode) => {
  const code = taxCode.toUpperCase();
  const lowerCode = code.toLowerCase();
  const taxEntries = Array.isArray(taxData)
    ? taxData
    : taxData
      ? [taxData]
      : [];
  const matchingTax = taxEntries.find(
    (entry) =>
      String(entry?.tax_type || entry?.type || "").toUpperCase() === code,
  );

  if (matchingTax) {
    return Number(matchingTax.tax_amount ?? matchingTax.amount) || 0;
  }

  return (
    Number(
      taxData?.[code] ??
        taxData?.[lowerCode] ??
        taxData?.[`tax_${code}`] ??
        taxData?.[`charge_${code}`] ??
        taxData?.[`${lowerCode}_amount`] ??
        taxData?.[`${lowerCode}Amount`],
    ) || 0
  );
};

const packageKey = (order) =>
  order.items?.map(({ productid, quantity }) => productid + ":" + quantity).sort().join("|");

function EwaybillDialog({ order, close }) {
  const dialog = React.useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const shipments = [order.delhiveryShipment, order.reverseShipment]
    .filter(item => item?.status === "manifested");
  useEffect(() => {
    dialog.current.showModal();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    setSaving(true);
    setError("");
    try {
      const response = await api.put(`/delhivery/orders/${order.id}/ewaybill`, payload);
      toast.success(response.data.message);
      close();
    } catch (err) {
      setError(err.response?.data?.message || "Update not confirmed. Check Delhivery before retrying.");
      setSaving(false);
    }
  }

  const field = "mt-1.5 block w-full rounded-lg border border-slate-300 bg-white p-2.5 font-normal";
  return (
    <dialog ref={dialog} aria-labelledby="ewb-title" className="m-auto w-[92%] max-w-md rounded-2xl p-6 text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50"
      onCancel={event => saving ? event.preventDefault() : close()}>
      <h2 id="ewb-title" className="text-lg font-bold">Update E-Way Bill</h2>
      <p className="mt-1 text-slate-500">Delhivery applies the update based on the shipment’s current direction.</p>
      <form onSubmit={submit} className="mt-5">
        <fieldset disabled={saving} className="space-y-4 font-medium">
          <label className="block">Shipment AWB
            <select name="waybill" required className={field}>
              {shipments.map(item => <option key={item.waybill} value={item.waybill}>
                {item === order.reverseShipment ? "Reverse" : "Original"} · {item.waybill}
              </option>)}
            </select>
          </label>
          <label className="block">Invoice number (DCN)
            <input className={field} required name="dcn" maxLength={255} defaultValue={order.id} />
          </label>
          <label className="block">E-way bill number
            <input className={field} required name="ewbn" inputMode="numeric" pattern="[0-9]{12}" maxLength={12} placeholder="12-digit EWB number" />
          </label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={close} className="rounded-lg border px-4 py-2">Cancel</button>
            <button className="rounded-lg bg-[#2A4150] px-4 py-2 text-white disabled:opacity-60">{saving ? "Updating..." : "Update E-Way Bill"}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

export default function OrdersTable({ data = [] }) {
  // ==============================
  // States
  // ==============================

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [date, setDate] = useState("");

  const [isExporting, setIsExporting] = useState(false);
  const [showExportDialog, setShowExportDialog] =
    useState(false);

  const [selectedPages, setSelectedPages] = useState([]);
  const [exportMode, setExportMode] = useState("filtered");

  const [openDialog, setOpenDialog] = useState(false);
  const [selectedOrderId, setSelectedOrderId] =
    useState(null);

  const [actionType, setActionType] = useState("");
  const [pendingValue, setPendingValue] = useState("");
  const [loading, setLoading] = useState(false);

  const [trackingDialog, setTrackingDialog] =
    useState(false);

  const [trackingData, setTrackingData] = useState({
    trackingId: "",
    courierName: "",
  });

  const [isFetchingWaybill, setIsFetchingWaybill] =
    useState(false);
  const [printingLabelOrderId, setPrintingLabelOrderId] =
    useState(null);
  const [shipmentDialogOrder, setShipmentDialogOrder] = useState(null);
  const [shipmentWarehouses, setShipmentWarehouses] = useState([]);
  const [isLoadingShipmentWarehouses, setIsLoadingShipmentWarehouses] =
    useState(false);
  const [shipmentWarehouseError, setShipmentWarehouseError] = useState("");
  const [isCreatingShipment, setIsCreatingShipment] = useState(false);
  const [shipmentEditOrder, setShipmentEditOrder] = useState(null);
  const [isUpdatingShipment, setIsUpdatingShipment] = useState(false);
  const [shipmentEditForm, setShipmentEditForm] = useState({
    weightGrams: "",
    shipmentHeight: "",
    shipmentWidth: "",
    shipmentLength: "",
    phone: "",
    paymentMode: "",
    codAmount: "",
    name: "",
    address: "",
    productsDesc: "",
    cancel: false,
  });
  const [reverseDialogOrder, setReverseDialogOrder] = useState(null);
  const [reverseWarehouses, setReverseWarehouses] = useState([]);
  const [reverseForm, setReverseForm] = useState({ warehouseId: "", weightGrams: "", shippingMode: "Surface" });
  const [isCreatingReverseShipment, setIsCreatingReverseShipment] = useState(false);
  const [openShipmentActionsOrderId, setOpenShipmentActionsOrderId] = useState(null);
  const [ewaybillOrder, setEwaybillOrder] = useState(null);
  const [trackingResult, setTrackingResult] = useState(null);
  const [trackingOrder, setTrackingOrder] = useState(null);
  const [isLoadingTracking, setIsLoadingTracking] = useState(false);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [shippingCostEstimate, setShippingCostEstimate] = useState(null);
  const [shippingCostError, setShippingCostError] = useState("");
  const [shipmentForm, setShipmentForm] = useState({
    warehouseId: "",
    weightGrams: "",
    shippingMode: "",
    shippingStatus: "Delivered",
  });

  const { mutate: updateOrder } = useUpdateOrder();

  const queryClient = useQueryClient();

  const itemsPerPage = 10;
  const selectedShipmentWarehouse = shipmentWarehouses.find(
    (warehouse) => warehouse.id === shipmentForm.warehouseId,
  );
  const destinationPin = shipmentDialogOrder?.shipping?.pinCode || "";
  const estimatePaymentMode =
    shipmentDialogOrder?.paymentMode === "COD" &&
    shipmentDialogOrder?.payment !== "Paid"
      ? "COD"
      : "Pre-paid";
  const estimateCodAmount =
    estimatePaymentMode === "COD"
      ? Number(shipmentDialogOrder?.total) || 0
      : 0;

  // ==============================
  // Status Options
  // ==============================

  const STATUS_OPTIONS = [
    "Pending",
    "Processing",
    "Shipped",
    "Delivered",
    "Cancelled",
  ];

  const PAYMENT_OPTIONS = [
    "Pending",
    "Paid",
    "Processing",
    "Cancelled",
    "Refunded",
  ];

  const handleShipmentFormChange = (event) => {
    const { name, value } = event.target;
    setShipmentForm((current) => ({ ...current, [name]: value }));
    setShippingCostEstimate(null);
    setShippingCostError("");
  };

  // ==============================
  // Delhivery Fetch Waybill
  // ==============================

  const handleFetchWaybill = async () => {
    if (!selectedOrderId) {
      toast.error("Please select an order");
      return;
    }

    if (isFetchingWaybill || loading) return;

    setIsFetchingWaybill(true);

    try {
      const response = await api.post(
        `/delhivery/orders/${selectedOrderId}/waybill`
      );

      const waybill = response.data?.data?.waybill;

      if (!waybill) {
        throw new Error(
          "Delhivery did not return a waybill number."
        );
      }

      setTrackingData({
        trackingId: String(waybill),
        courierName: "Delhivery",
      });

      queryClient.invalidateQueries({
        queryKey: ["orders"],
      });

      toast.success(
        "Waybill fetched and assigned to this order."
      );
    } catch (error) {
      const issuedWaybill =
        error.response?.data?.data?.waybill;

      if (issuedWaybill) {
        setTrackingData({
          trackingId: String(issuedWaybill),
          courierName: "Delhivery",
        });

        queryClient.invalidateQueries({
          queryKey: ["orders"],
        });
      }

      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Could not fetch a waybill."
      );
    } finally {
      setIsFetchingWaybill(false);
    }
  };

  const openShipmentSetup = async (order) => {
    const key = packageKey(order);
    const previous = key && data
      .filter((row) => row.delhiveryShipment?.status === "manifested" && packageKey(row) === key)
      .sort((a, b) => Date.parse(b.delhiveryShipment.updatedAt) - Date.parse(a.delhiveryShipment.updatedAt))[0];
    const saved = order.delhiveryShipment || previous?.delhiveryShipment;
    setShipmentDialogOrder({ ...order, reusedWeight: Boolean(order.delhiveryShipment || (!order.calculatedWeightGrams && saved)) });
    setShipmentWarehouses([]);
    setShipmentWarehouseError("");
    setShipmentForm({
      warehouseId: "",
      weightGrams: order.delhiveryShipment?.weightGrams ?? order.calculatedWeightGrams ?? saved?.weightGrams ?? "",
      shippingMode: saved?.shippingMode || "Surface",
      shippingStatus: "Delivered",
    });
    setShippingCostEstimate(null);
    setShippingCostError("");
    setIsLoadingShipmentWarehouses(true);

    try {
      const response = await api.get("/delhivery/warehouses");
      const warehouses = response.data?.data;
      if (!Array.isArray(warehouses)) {
        throw new Error("The warehouse response was invalid.");
      }
      setShipmentWarehouses(warehouses);
      const pickup = warehouses.find((item) => item.id === saved?.warehouseId)
        || (warehouses.length === 1 ? warehouses[0] : null);
      setShipmentForm((current) => ({ ...current, warehouseId: pickup?.id || "" }));
    } catch (error) {
      setShipmentWarehouseError(
        error.response?.data?.message ||
          error.message ||
          "Could not load pickup warehouses.",
      );
    } finally {
      setIsLoadingShipmentWarehouses(false);
    }
  };

  const openShipmentEdit = (order) => {
    const shipment = order.delhiveryShipment || {};
    setShipmentEditOrder(order);
    setShipmentEditForm({
      weightGrams: shipment.weightGrams || "",
      shipmentHeight: shipment.heightCm || "",
      shipmentWidth: shipment.breadthCm || "",
      shipmentLength: shipment.lengthCm || "",
      phone: order.customer?.phone || "",
      paymentMode: order.paymentMode === "COD" && order.payment !== "Paid" ? "COD" : "Prepaid",
      codAmount: order.paymentMode === "COD" ? order.total || "" : "",
      name: [order.shipping?.firstName, order.shipping?.lastName].filter(Boolean).join(" "),
      address: order.shipping?.address || "",
      productsDesc: order.items?.map((item) => `${item.product?.name || "Product"} x ${item.quantity}`).join(", ") || "",
      cancel: false,
    });
  };

  const handleUpdateShipment = async (event) => {
    event.preventDefault();
    if (!shipmentEditOrder || isUpdatingShipment) return;

    setIsUpdatingShipment(true);
    try {
      const response = await api.put(`/delhivery/orders/${shipmentEditOrder.id}/shipment`, shipmentEditForm.cancel ? { cancel: true } : {
        weightGrams: shipmentEditForm.weightGrams,
        shipment_height: shipmentEditForm.shipmentHeight,
        shipment_width: shipmentEditForm.shipmentWidth,
        shipment_length: shipmentEditForm.shipmentLength,
        phone: shipmentEditForm.phone,
        paymentMode: shipmentEditForm.paymentMode,
        codAmount: shipmentEditForm.codAmount,
        name: shipmentEditForm.name,
        add: shipmentEditForm.address,
        products_desc: shipmentEditForm.productsDesc,
      });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      setShipmentEditOrder(null);
      toast.success(response.data.message);
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Could not update the Delhivery shipment.",
      );
    } finally {
      setIsUpdatingShipment(false);
    }
  };

  const openReverseShipment = async (order) => {
    setReverseDialogOrder(order);
    setReverseForm({
      warehouseId: "",
      weightGrams: order.delhiveryShipment?.weightGrams || order.calculatedWeightGrams || "",
      shippingMode: order.delhiveryShipment?.shippingMode || "Surface",
    });
    try {
      const response = await api.get("/delhivery/warehouses");
      const warehouses = Array.isArray(response.data?.data) ? response.data.data : [];
      setReverseWarehouses(warehouses);
      if (warehouses.length === 1) {
        setReverseForm((current) => ({ ...current, warehouseId: warehouses[0].id }));
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load return warehouses.");
    }
  };

  const handleCreateReverseShipment = async (event) => {
    event.preventDefault();
    if (!reverseDialogOrder || isCreatingReverseShipment) return;
    setIsCreatingReverseShipment(true);
    try {
      await api.post(`/delhivery/orders/${reverseDialogOrder.id}/reverse-shipment`, reverseForm);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      setReverseDialogOrder(null);
      toast.success("Reverse shipment created successfully.");
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || "Could not create reverse shipment.");
    } finally {
      setIsCreatingReverseShipment(false);
    }
  };

  const handleTrackShipment = async (order) => {
    setOpenShipmentActionsOrderId(null);
    setTrackingOrder(order);
    setTrackingResult(null);
    setIsLoadingTracking(true);
    try {
      const response = await api.get(`/delhivery/orders/${order.id}/tracking`);
      setTrackingResult(response.data?.data || response.data);
    } catch (error) {
      setTrackingResult({
        error: error.response?.data?.message || error.message || "Could not track shipment.",
      });
    } finally {
      setIsLoadingTracking(false);
    }
  };

  const handlePrintShippingLabel = async (
    order,
    existingWindow = null,
  ) => {
    if (printingLabelOrderId !== null) return;

    const printWindow =
      existingWindow || window.open("about:blank", "_blank");
    if (!printWindow) {
      toast.error("Allow pop-ups to open the shipping label.");
      return;
    }

    printWindow.opener = null;
    printWindow.document.write("<p>Generating shipping label...</p>");
    setPrintingLabelOrderId(order.id);

    try {
      const response = await api.get(
        `/delhivery/orders/${order.id}/shipping-label`,
        { responseType: "blob" },
      );
      const label = response.data;
      const signature = await label.slice(0, 5).text();

      if (signature !== "%PDF-") {
        const text = await label.text();
        let message = "Delhivery did not return a valid PDF shipping label.";
        let responseData = null;
        try {
          responseData = JSON.parse(text);
          message = responseData.message || message;
        } catch {
          // Keep the readable fallback when the response is not JSON.
        }
        const labelError = new Error(message);
        labelError.responseData = responseData;
        throw labelError;
      }

      const labelUrl = URL.createObjectURL(label);
      printWindow.location.replace(labelUrl);
      printWindow.focus();
      window.setTimeout(() => URL.revokeObjectURL(labelUrl), 300000);
      toast.success("Shipping label opened in a new tab.");
    } catch (error) {
      if (!printWindow.closed) printWindow.close();

      const responseData = error.response?.data;
      let payload = error.responseData || responseData;
      if (responseData instanceof Blob) {
        const text = await responseData.text();
        try {
          payload = JSON.parse(text);
        } catch {
          payload = null;
        }
      }

      toast.error(
          payload?.message ||
            error.message ||
            "Could not generate the shipping label.",
        );
    } finally {
      setPrintingLabelOrderId(null);
    }
  };

  const handleCreateShipmentAndPrintLabel = async (event) => {
    event.preventDefault();
    if (
      !shipmentDialogOrder ||
      isCreatingShipment
    ) {
      return;
    }

    const printWindow = window.open("about:blank", "_blank");
    if (!printWindow) {
      toast.error("Allow pop-ups to open the shipping label.");
      return;
    }
    printWindow.opener = null;
    printWindow.document.write("<p>Creating Delhivery shipment...</p>");
    setIsCreatingShipment(true);

    try {
      await api.post(
        `/delhivery/orders/${shipmentDialogOrder.id}/shipment`,
        {
          confirmBalanceRetry: shipmentDialogOrder.delhiveryShipment?.balanceRetry === true,
          warehouseId: shipmentForm.warehouseId,
          weightGrams: shipmentForm.weightGrams,
          shippingMode: shipmentForm.shippingMode,
        },
      );
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      setShipmentDialogOrder(null);
      toast.success("Delhivery shipment created. Generating its label...");
      await handlePrintShippingLabel(
        shipmentDialogOrder,
        printWindow,
      );
    } catch (error) {
      if (error.response?.data?.code === "EXISTING_LABEL") {
        setShipmentDialogOrder(null);
        await handlePrintShippingLabel(shipmentDialogOrder, printWindow);
        return;
      }
      if (!printWindow.closed) printWindow.close();
      if (error.response?.status === 502 || error.response?.status === 409) setShipmentDialogOrder(null);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Could not create the Delhivery shipment.",
      );
    } finally {
      setIsCreatingShipment(false);
    }
  };

  useEffect(() => {
    if (!shipmentDialogOrder || !shipmentForm.warehouseId || !shipmentForm.shippingMode ||
        !Number.isInteger(Number(shipmentForm.weightGrams)) || Number(shipmentForm.weightGrams) < 1) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await api.post(
          "/delhivery/orders/" + shipmentDialogOrder.id + "/shipping-cost",
          shipmentForm,
          { signal: controller.signal, timeout: 75000 },
        );
        if (!controller.signal.aborted) setShippingCostEstimate(response.data.data);
      } catch (error) {
        if (!controller.signal.aborted) setShippingCostError(error.response?.data?.message || "Rate unavailable. Retry below.");
      }
    }, 650);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shipmentDialogOrder, shipmentForm, quoteRetry]);


  // ==============================
  // Order Status Change
  // ==============================

  const handleStatusChange = (id, value) => {
    if (value === "Cancelled") {
      setSelectedOrderId(id);
      setActionType("status");
      setPendingValue(value);
      setOpenDialog(true);
      return;
    }

    updateOrder({
      id,
      data: {
        status: value,
      },
    });
  };

  // ==============================
  // Payment Status Change
  // ==============================

  const handlePaymentChange = (id, value) => {
    if (value === "Cancelled" || value === "Refunded") {
      setSelectedOrderId(id);
      setActionType("payment");
      setPendingValue(value);
      setOpenDialog(true);
      return;
    }

    updateOrder({
      id,
      data: {
        payment: value,
      },
    });
  };

  // ==============================
  // Status Styles
  // ==============================

  const getStatusStyle = (value) => {
    switch (value?.toLowerCase()) {
      case "pending":
        return "bg-yellow-100 text-yellow-700 border-yellow-200";

      case "processing":
        return "bg-blue-100 text-blue-700 border-blue-200";

      case "shipped":
        return "bg-purple-100 text-purple-700 border-purple-200";

      case "delivered":
      case "paid":
        return "bg-green-100 text-green-700 border-green-200";

      case "cancelled":
        return "bg-red-100 text-red-700 border-red-200";

      case "refunded":
        return "bg-orange-100 text-orange-700 border-orange-200";

      default:
        return "bg-slate-100 text-slate-600 border-slate-200";
    }
  };

  // ==============================
  // Format Date
  // ==============================

  const formatDate = (value) => {
    if (!value) return "-";

    const parsedDate = new Date(value);

    if (Number.isNaN(parsedDate.getTime())) {
      return "-";
    }

    return parsedDate
      .toLocaleDateString("en-GB")
      .replaceAll("/", "-");
  };

  // ==============================
  // Table Columns
  // ==============================

  const columns = [
    {
      label: "Products",
      accessor: "products",
      render: (_, row) => (
        <Link
          href={`/dashboard/orders/${row.id}/products`}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 transition"
        >
          <Eye className="w-4 h-4" />
          View
        </Link>
      ),
    },

    {
      label: "Order ID",
      accessor: "id",
      render: (id) => `${id}`,
    },

    {
      label: "Customer",
      accessor: "customer",
      render: (customer) => customer?.name || "-",
    },

    {
      label: "Shipping Address",
      accessor: "shipping",
      render: (shipping) => (
        <div className="text-xs text-slate-600 max-w-50 line-clamp-2">
          {[
            shipping?.firstName,
            shipping?.lastName,
            shipping?.address,
            shipping?.city,
            shipping?.state,
            shipping?.pinCode,
          ]
            .filter(Boolean)
            .join(", ") || "-"}
        </div>
      ),
    },

    {
      label: "Total",
      accessor: "total",
      render: (value) => `₹${value ?? 0}`,
    },

    {
      label: "Status",
      accessor: "status",
      render: (value, row) => (
        <select
          value={value}
          onChange={(e) =>
            handleStatusChange(row.id, e.target.value)
          }
          className={`text-sm rounded-md px-2 py-1 border focus:outline-none ${getStatusStyle(
            value
          )}`}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ),
    },

    {
      label: "Payment",
      accessor: "payment",
      render: (value, row) => (
        <select
          value={value}
          onChange={(e) =>
            handlePaymentChange(row.id, e.target.value)
          }
          className={`text-sm rounded-md px-2 py-1 border focus:outline-none ${getStatusStyle(
            value
          )}`}
        >
          {PAYMENT_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ),
    },

    {
      label: "Tracking ID",
      accessor: "trackingId",
      render: (value, row) => (
        <button
          type="button"
          onClick={() => {
            setSelectedOrderId(row.id);

            setTrackingData({
              trackingId: String(row.trackingId || ""),
              courierName: row.courierName || "",
            });

            setTrackingDialog(true);
          }}
          className={`
            inline-flex items-center gap-1.5
            px-3 py-1.5 rounded-md text-xs font-semibold
            transition-all duration-200 border
            ${
              value
                ? "bg-blue-50 text-black border-blue-200 hover:bg-slate-100"
                : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200"
            }
          `}
        >
          {value ? (
            <>
              <Package className="w-3.5 h-3.5" />
              {value}
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              Add
            </>
          )}
        </button>
      ),
    },

    {
      label: "Courier Name",
      accessor: "courierName",
      render: (value) => value || "-",
    },

    {
      label: "Shipping Label",
      accessor: "trackingId",
      render: (value, row) => {
        const isDelhiveryOrder =
          Boolean(value) &&
          String(row.courierName || "").trim().toLowerCase() ===
            "delhivery";
        const reviewMessage = row.delhiveryShipment?.reviewMessage;
        const canCreate = (!reviewMessage || row.delhiveryShipment?.balanceRetry) && (!value || isDelhiveryOrder) &&
          ["Pending", "Processing"].includes(row.status) &&
          (row.payment === "Paid" || (row.paymentMode === "COD" && ["Pending", "Processing"].includes(row.payment))) &&
          (!row.delhiveryShipment || row.delhiveryShipment.status === "failed" || row.delhiveryShipment.balanceRetry);
        const isPrinting = printingLabelOrderId === row.id;
        if (!canCreate && !reviewMessage && row.delhiveryShipment?.status !== "manifested" &&
            !(isDelhiveryOrder && ["Shipped", "Delivered"].includes(row.status))) {
          return <span className="text-xs text-slate-500">No confirmed shipment</span>;
        }
        if (row.delhiveryShipment?.balanceRetry) {
          if (!canCreate) return <span className="text-xs text-slate-500">Booking failed - {row.status}</span>;
          return <div className="w-48 whitespace-normal text-xs text-amber-800">
            Last booking: low balance
            <a href="https://one.delhivery.com/" target="_blank" rel="noopener noreferrer"
              className="block underline">Open Delhivery One</a>
            <button type="button" className="mt-2 rounded bg-[#2A4150] px-3 py-2 font-semibold text-white"
              onClick={() => openShipmentSetup(row)}>Retry & Print</button>
          </div>;
        }
        if (reviewMessage) {
          return <div className="w-56 whitespace-normal text-xs text-amber-800">
            {reviewMessage}
            {canCreate && (
              <button type="button" className="block font-semibold underline"
                onClick={() => openShipmentSetup(row)}>
                Review & retry booking
              </button>
            )}
            <button type="button" className="block font-semibold underline"
              disabled={!isDelhiveryOrder || printingLabelOrderId !== null}
              onClick={() => handlePrintShippingLabel(row)}>
              Check existing label
            </button>
          </div>;
        }

        return (
          <div className="relative">
            <button
              type="button"
              aria-label="Shipment actions"
              onClick={() => setOpenShipmentActionsOrderId((current) => current === row.id ? null : row.id)}
              className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {openShipmentActionsOrderId === row.id && (
              <div className="absolute bottom-full right-0 z-50 mb-2 w-48 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl">
                <button type="button" onClick={() => { setOpenShipmentActionsOrderId(null); canCreate ? openShipmentSetup(row) : handlePrintShippingLabel(row); }}
                  disabled={(!isDelhiveryOrder && !canCreate) || printingLabelOrderId !== null}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  {isPrinting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
                  {isPrinting ? "Generating..." : canCreate ? "Ship & Print" : "Print Shipping Label"}
                </button>
                {isDelhiveryOrder && (
                  <button type="button" onClick={() => handleTrackShipment(row)}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Package className="h-3.5 w-3.5" /> Track shipment
                  </button>
                )}
                {isDelhiveryOrder && row.delhiveryShipment?.status === "manifested" && (
                  <button type="button" onClick={() => { setOpenShipmentActionsOrderId(null); openShipmentEdit(row); }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Pencil className="h-3.5 w-3.5" /> Edit shipment
                  </button>
                )}
                {Number(row.total) > 50000 && [row.delhiveryShipment, row.reverseShipment].some(item => item?.status === "manifested") && (
                  <button type="button" onClick={() => { setOpenShipmentActionsOrderId(null); setEwaybillOrder(row); }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Pencil className="h-3.5 w-3.5" /> Update E-Way Bill
                  </button>
                )}
                {isDelhiveryOrder && row.delhiveryShipment?.status === "manifested" && !row.reverseShipment && (
                  <button type="button" onClick={() => { setOpenShipmentActionsOrderId(null); openReverseShipment(row); }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-amber-800 hover:bg-amber-50">
                    <Package className="h-3.5 w-3.5" /> Reverse shipment
                  </button>
                )}
              </div>
            )}
          </div>
        );
      },
    },

    {
      label: "Payment Mode",
      accessor: "paymentMode",
      render: (value) => (
        <span className="text-xs font-medium text-slate-600">
          {value || "-"}
        </span>
      ),
    },

    {
      label: "Order Date",
      accessor: "date",
      render: (value) => formatDate(value),
    },

    {
      label: "Cancel Reason",
      accessor: "cancelReason",
      render: (value) => {
        if (!value) return "-";

        if (value.startsWith("STATUS:")) {
          return (
            <span className="text-blue-600 text-xs">
              {value}
            </span>
          );
        }

        if (value.startsWith("PAYMENT:")) {
          return (
            <span className="text-purple-600 text-xs">
              {value}
            </span>
          );
        }

        if (value.startsWith("USER:")) {
          return (
            <span className="text-red-600 text-xs">
              {value}
            </span>
          );
        }

        return (
          <span className="text-slate-600 text-xs">
            {value}
          </span>
        );
      },
    },
  ];

  // ==============================
  // Filtered Data
  // ==============================

  const filteredData = useMemo(() => {
    const searchValue = search.trim().toLowerCase();

    return data.filter((item) => {
      const matchesSearch =
        !searchValue ||
        item.items?.some((orderItem) =>
          orderItem.product?.name
            ?.toLowerCase()
            .includes(searchValue)
        ) ||
        String(item.id || "")
          .toLowerCase()
          .includes(searchValue) ||
        item.customer?.name
          ?.toLowerCase()
          .includes(searchValue) ||
        String(item.trackingId || "")
          .toLowerCase()
          .includes(searchValue) ||
        item.courierName
          ?.toLowerCase()
          .includes(searchValue);

      const matchesStatus =
        status === "All" || item.status === status;

      let matchesDate = true;

      if (date) {
        const orderDate = new Date(item.date);

        matchesDate =
          Boolean(item.date) &&
          !Number.isNaN(orderDate.getTime()) &&
          orderDate.toISOString().split("T")[0] === date;
      }

      return (
        matchesSearch &&
        matchesStatus &&
        matchesDate
      );
    });
  }, [data, search, status, date]);

  // ==============================
  // Pagination
  // ==============================

  const totalPages = Math.ceil(
    filteredData.length / itemsPerPage
  );

  const paginatedData = useMemo(() => {
    const start = (page - 1) * itemsPerPage;

    return filteredData.slice(
      start,
      start + itemsPerPage
    );
  }, [filteredData, page]);

  useEffect(() => {
    setPage(1);
    setSelectedPages([]);
  }, [search, status, date]);

  useEffect(() => {
    setPage((previousPage) =>
      Math.min(
        previousPage,
        Math.max(1, totalPages)
      )
    );

    setSelectedPages((previousPages) =>
      previousPages.filter(
        (pageNumber) => pageNumber <= totalPages
      )
    );
  }, [totalPages]);

  // ==============================
  // Reset Filters
  // ==============================

  const handleReset = () => {
    setSearch("");
    setStatus("All");
    setDate("");
    setPage(1);
    setSelectedPages([]);
  };

  // ==============================
  // Selected Pages Data
  // ==============================

  const getSelectedPagesData = useCallback(() => {
    if (selectedPages.length === 0) {
      return [];
    }

    return selectedPages.flatMap((pageNumber) => {
      const start =
        (pageNumber - 1) * itemsPerPage;

      return filteredData.slice(
        start,
        start + itemsPerPage
      );
    });
  }, [selectedPages, filteredData]);

  // ==============================
  // Prepare Excel Export Data
  // ==============================

  const prepareExportData = useCallback(
    (dataToExport) => {
      return dataToExport.map((item) => ({
        "Order ID": item.id || "",

        "Customer Name":
          item.customer?.name || "",

        "Customer Email":
          item.customer?.email || "",

        "Customer Phone":
          item.customer?.phone || "",

        "Shipping Address": item.shipping
          ? [
              item.shipping.firstName,
              item.shipping.lastName,
              item.shipping.address,
              item.shipping.city,
              item.shipping.state,
              item.shipping.pinCode,
            ]
              .filter(Boolean)
              .join(", ")
          : "",

        "Total Amount": item.total ?? 0,

        Status: item.status || "",

        "Payment Status": item.payment || "",

        "Payment Mode": item.paymentMode || "",

        "Tracking ID": String(
          item.trackingId || ""
        ),

        "Courier Name": item.courierName || "",

        "Order Date": item.date
          ? formatDate(item.date)
          : "",

        "Cancel Reason":
          item.cancelReason || "",

        Products:
          item.items
            ?.map(
              (orderItem) =>
                `${orderItem.product?.name || "Product"} (Qty: ${orderItem.quantity})`
            )
            .join(", ") || "",
      }));
    },
    []
  );

  // ==============================
  // Handle Excel Export
  // ==============================

  const handleExportExcel = useCallback(
    async (exportData, label) => {
      if (exportData.length === 0) {
        toast.error("No data to export");
        return;
      }

      setIsExporting(true);

      try {
        const excelData =
          prepareExportData(exportData);

        const workbook = XLSX.utils.book_new();

        const worksheet =
          XLSX.utils.json_to_sheet(excelData);

        worksheet["!cols"] = [
          { wch: 20 },
          { wch: 20 },
          { wch: 25 },
          { wch: 15 },
          { wch: 40 },
          { wch: 15 },
          { wch: 12 },
          { wch: 15 },
          { wch: 15 },
          { wch: 20 },
          { wch: 20 },
          { wch: 25 },
          { wch: 25 },
          { wch: 15 },
          { wch: 30 },
          { wch: 40 },
        ];

        XLSX.utils.book_append_sheet(
          workbook,
          worksheet,
          "Orders"
        );

        const timestamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, -5);

        const dateSuffix = date
          ? `_${date}`
          : "";

        const fileName =
          `orders_${label}${dateSuffix}_${timestamp}.xlsx`;

        XLSX.writeFile(workbook, fileName);

        toast.success(
          `Exported ${exportData.length} orders successfully`
        );

        setShowExportDialog(false);
        setSelectedPages([]);
        setExportMode("filtered");
      } catch (error) {
        console.error("Export failed:", error);

        toast.error("Failed to export data");
      } finally {
        setIsExporting(false);
      }
    },
    [date, prepareExportData]
  );

  // ==============================
  // Export Handlers
  // ==============================

  const handleQuickExport = () => {
    handleExportExcel(filteredData, "all");
  };

  const handleCurrentPageExport = () => {
    handleExportExcel(
      paginatedData,
      `page_${page}`
    );
  };

  const handleSelectedPagesExport = () => {
    const selectedData =
      getSelectedPagesData();

    if (selectedData.length === 0) {
      toast.error("No pages selected");
      return;
    }

    handleExportExcel(
      selectedData,
      `pages_${selectedPages.join("_")}`
    );
  };

  // ==============================
  // Page Selection
  // ==============================

  const togglePageSelection = (pageNumber) => {
    setSelectedPages((previousPages) =>
      previousPages.includes(pageNumber)
        ? previousPages.filter(
            (item) => item !== pageNumber
          )
        : [...previousPages, pageNumber].sort(
            (a, b) => a - b
          )
    );
  };

  const selectAllPages = () => {
    if (selectedPages.length === totalPages) {
      setSelectedPages([]);
    } else {
      setSelectedPages(
        Array.from(
          { length: totalPages },
          (_, index) => index + 1
        )
      );
    }
  };

  const handleCloseExportDialog = () => {
    if (isExporting) return;

    setShowExportDialog(false);
    setExportMode("filtered");
    setSelectedPages([]);
  };

  // ==============================
  // Confirm Cancellation / Refund
  // ==============================

  const handleConfirmCancellation = (remark) => {
    if (!selectedOrderId || loading) return;

    const reason = String(remark || "").trim();

    if (!reason) {
      toast.error("Please provide a reason");
      return;
    }

    setLoading(true);

    const payload =
      actionType === "status"
        ? {
            status: pendingValue,
            cancelReason: `STATUS: ${reason}`,
          }
        : {
            payment: pendingValue,
            cancelReason: `PAYMENT: ${reason}`,
          };

    updateOrder(
      {
        id: selectedOrderId,
        data: payload,
      },
      {
        onSuccess: () => {
          toast.success(
            pendingValue === "Refunded"
              ? "Payment status updated to Refunded"
              : "Cancelled with reason"
          );

          setOpenDialog(false);
          setSelectedOrderId(null);
          setActionType("");
          setPendingValue("");
        },

        onError: (error) => {
          toast.error(
            error.response?.data?.message ||
              "Failed to update order"
          );
        },

        onSettled: () => {
          setLoading(false);
        },
      }
    );
  };

  // ==============================
  // Update Tracking Details
  // ==============================

  const handleUpdateTracking = () => {
    if (
      !selectedOrderId ||
      loading ||
      isFetchingWaybill
    ) {
      return;
    }

    const trackingId =
      trackingData.trackingId.trim();

    const courierName =
      trackingData.courierName.trim();

    if (!trackingId) {
      toast.error("Please enter Tracking ID");
      return;
    }

    if (!courierName) {
      toast.error("Please enter Courier Name");
      return;
    }

    setLoading(true);

    updateOrder(
      {
        id: selectedOrderId,
        data: {
          trackingId,
          courierName,
        },
      },
      {
        onSuccess: () => {
          toast.success(
            "Tracking details updated successfully"
          );

          setTrackingDialog(false);
          setSelectedOrderId(null);

          setTrackingData({
            trackingId: "",
            courierName: "",
          });

          queryClient.invalidateQueries({
            queryKey: ["orders"],
          });
        },

        onError: (error) => {
          toast.error(
            error.response?.data?.message ||
              "Failed to update tracking details"
          );
        },

        onSettled: () => {
          setLoading(false);
        },
      }
    );
  };

  // ==============================
  // Render
  // ==============================

  return (
    <>
      {/* Orders Table */}

      <TableShell
        pagination={
          <TablePagination
            currentPage={page}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        }
      >
        <TableHead
          columns={columns}
          actions={[]}
          onReset={handleReset}
          searchProps={{
            value: search,
            placeholder: "Search orders...",
            onChange: (e) =>
              setSearch(e.target.value),
          }}
          filterProps={{
            value: status,
            options: [
              {
                label: "All",
                value: "All",
              },
              {
                label: "Pending",
                value: "Pending",
              },
              {
                label: "Processing",
                value: "Processing",
              },
              {
                label: "Shipped",
                value: "Shipped",
              },
              {
                label: "Delivered",
                value: "Delivered",
              },
              {
                label: "Cancelled",
                value: "Cancelled",
              },
            ],
            onChange: setStatus,
          }}
          dateProps={{
            value: date,
            onChange: (e) =>
              setDate(e.target.value),
          }}
          showSearch={true}
          showFilter={true}
          showDate={true}
          showReset={true}
          showExport={true}
          exportProps={{
            onExport: () => {
              setExportMode("filtered");
              setSelectedPages([]);
              setShowExportDialog(true);
            },
            isExporting,
            exportLabel: "Export Excel",
            exportDisabled:
              filteredData.length === 0 ||
              isExporting,
          }}
        />

        <TableBody
          data={paginatedData}
          columns={columns}
          actions={[]}
        />
      </TableShell>

      {/* ==============================
          Excel Export Dialog
      ============================== */}

      {showExportDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-dialog-title"
            className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6"
          >
            {/* Dialog Header */}

            <div className="flex items-center justify-between mb-6">
              <h3
                id="export-dialog-title"
                className="text-lg font-bold text-slate-800"
              >
                Export Orders
              </h3>

              <button
                type="button"
                aria-label="Close export dialog"
                disabled={isExporting}
                onClick={handleCloseExportDialog}
                className="p-1 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50"
              >
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            {/* Export Options */}

            <div className="space-y-3 mb-6">
              {/* All Filtered Data */}

              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setExportMode("filtered");
                  handleQuickExport();
                }}
                className="w-full text-left p-4 rounded-xl border-2 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50 transition-all group disabled:opacity-50"
              >
                <div className="flex items-center gap-3">
                  <Download className="h-5 w-5 text-slate-400 group-hover:text-emerald-600" />

                  <div>
                    <p className="font-semibold text-slate-700">
                      All Filtered Data
                    </p>

                    <p className="text-xs text-slate-500 mt-0.5">
                      Export {filteredData.length}{" "}
                      records with current filters
                      {date && " (date filter applied)"}
                    </p>
                  </div>
                </div>
              </button>

              {/* Current Page */}

              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setExportMode("current");
                  handleCurrentPageExport();
                }}
                className="w-full text-left p-4 rounded-xl border-2 border-slate-200 hover:border-blue-300 hover:bg-blue-50 transition-all group disabled:opacity-50"
              >
                <div className="flex items-center gap-3">
                  <Download className="h-5 w-5 text-slate-400 group-hover:text-blue-600" />

                  <div>
                    <p className="font-semibold text-slate-700">
                      Current Page Only
                    </p>

                    <p className="text-xs text-slate-500 mt-0.5">
                      Export page {page} (
                      {paginatedData.length} records)
                    </p>
                  </div>
                </div>
              </button>

              {/* Select Pages */}

              <button
                type="button"
                disabled={isExporting}
                onClick={() =>
                  setExportMode("selected")
                }
                className={`
                  w-full text-left p-4 rounded-xl
                  border-2 transition-all group
                  disabled:opacity-50
                  ${
                    exportMode === "selected"
                      ? "border-indigo-300 bg-indigo-50"
                      : "border-slate-200 hover:border-indigo-300 hover:bg-indigo-50"
                  }
                `}
              >
                <div className="flex items-center gap-3">
                  <CheckSquare className="h-5 w-5 text-slate-400 group-hover:text-indigo-600" />

                  <div>
                    <p className="font-semibold text-slate-700">
                      Select Pages
                    </p>

                    <p className="text-xs text-slate-500 mt-0.5">
                      Choose specific pages to export
                    </p>
                  </div>
                </div>
              </button>
            </div>

            {/* Page Selection */}

            {exportMode === "selected" && (
              <div className="border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-medium text-slate-600">
                    Select pages (
                    {selectedPages.length} selected)
                  </p>

                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={selectAllPages}
                    className="text-xs text-indigo-600 hover:text-indigo-700 font-medium"
                  >
                    {selectedPages.length ===
                    totalPages
                      ? "Deselect All"
                      : "Select All"}
                  </button>
                </div>

                {/* Pages List */}

                <div className="max-h-48 overflow-y-auto space-y-1 mb-4">
                  {Array.from(
                    { length: totalPages },
                    (_, index) => index + 1
                  ).map((pageNumber) => {
                    const start =
                      (pageNumber - 1) *
                        itemsPerPage +
                      1;

                    const end = Math.min(
                      pageNumber * itemsPerPage,
                      filteredData.length
                    );

                    const isSelected =
                      selectedPages.includes(
                        pageNumber
                      );

                    return (
                      <button
                        type="button"
                        key={pageNumber}
                        disabled={isExporting}
                        onClick={() =>
                          togglePageSelection(
                            pageNumber
                          )
                        }
                        className={`
                          w-full flex items-center
                          justify-between p-2
                          rounded-lg transition-colors
                          ${
                            isSelected
                              ? "bg-indigo-50 border border-indigo-200"
                              : "hover:bg-slate-50 border border-transparent"
                          }
                        `}
                      >
                        <div className="flex items-center gap-2">
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 text-indigo-600" />
                          ) : (
                            <Square className="h-4 w-4 text-slate-300" />
                          )}

                          <span className="text-sm text-slate-700">
                            Page {pageNumber}
                          </span>
                        </div>

                        <span className="text-xs text-slate-400">
                          {start}-{end} of{" "}
                          {filteredData.length}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Export Selected Pages Button */}

                <Button
                  text={
                    isExporting
                      ? "Exporting..."
                      : selectedPages.length > 0
                        ? `Export ${getSelectedPagesData().length} Records`
                        : "Export Selected Pages"
                  }
                  icon={
                    isExporting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )
                  }
                  iconPosition="left"
                  onClick={
                    handleSelectedPagesExport
                  }
                  disabled={
                    selectedPages.length === 0 ||
                    isExporting
                  }
                  className="w-full"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==============================
          Cancellation / Refund Dialog
      ============================== */}

      <ConfirmationDialog
        open={openDialog}
        title={
          pendingValue === "Refunded"
            ? "Refund Payment"
            : actionType === "payment"
              ? "Cancel Payment"
              : "Cancel Order"
        }
        description={
          pendingValue === "Refunded"
            ? "Please provide a reason for marking the payment as refunded."
            : "Please provide a reason for cancellation."
        }
        confirmText="Submit"
        cancelText="Close"
        variant="danger"
        showRemark={true}
        loading={loading}
        onCancel={() => {
          if (loading) return;

          setOpenDialog(false);
          setSelectedOrderId(null);
          setActionType("");
          setPendingValue("");
        }}
        onConfirm={handleConfirmCancellation}
      />

      {/* ==============================
          Delhivery Tracking Dialog
      ============================== */}

      <ConfirmationDialog
        open={trackingDialog}
        title="Update Tracking Details"
        description="Enter Tracking ID and Courier Name or fetch a Delhivery waybill."
        confirmText="Update"
        cancelText="Cancel"
        variant="info"
        loading={loading || isFetchingWaybill}
        onCancel={() => {
          if (loading || isFetchingWaybill) {
            return;
          }

          setTrackingDialog(false);
          setSelectedOrderId(null);
        }}
        onConfirm={handleUpdateTracking}
      >
        <div className="space-y-4">
          {/* Tracking ID */}

          <div className="space-y-1.5">
            <label
              htmlFor="order-tracking-id"
              className="text-sm font-medium text-slate-700"
            >
              Tracking ID
            </label>

            <div className="flex gap-2">
              <input
                id="order-tracking-id"
                type="text"
                placeholder="Enter Tracking ID"
                value={trackingData.trackingId}
                disabled={
                  loading || isFetchingWaybill
                }
                onChange={(e) =>
                  setTrackingData((previous) => ({
                    ...previous,
                    trackingId: e.target.value,
                  }))
                }
                className="min-w-0 flex-1 border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-slate-50"
              />

              {/* Delhivery Fetch Waybill Button */}

              <button
                type="button"
                onClick={handleFetchWaybill}
                disabled={
                  loading ||
                  isFetchingWaybill ||
                  Boolean(
                    trackingData.trackingId.trim()
                  )
                }
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#2A4150] px-3 py-2 text-sm font-semibold text-white hover:bg-[#203440] transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isFetchingWaybill && (
                  <Loader2
                    className="animate-spin"
                    size={16}
                  />
                )}

                {isFetchingWaybill
                  ? "Fetching..."
                  : trackingData.trackingId
                    ? "Tracking ID set"
                    : "Fetch Waybill"}
              </button>
            </div>
          </div>

          {/* Courier Name */}

          <div className="space-y-1.5">
            <label
              htmlFor="order-courier-name"
              className="text-sm font-medium text-slate-700"
            >
              Courier Name
            </label>

            <input
              id="order-courier-name"
              type="text"
              placeholder="Enter Courier Name"
              value={trackingData.courierName}
              disabled={
                loading || isFetchingWaybill
              }
              onChange={(e) =>
                setTrackingData((previous) => ({
                  ...previous,
                  courierName: e.target.value,
                }))
              }
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-slate-50"
            />
          </div>

          {/* Delhivery Information */}

          <div className="flex items-start gap-2 rounded-lg border border-blue-100 bg-blue-50 p-3">
            <Package className="h-4 w-4 shrink-0 text-blue-600 mt-0.5" />

            <p className="text-xs leading-relaxed text-blue-700">
              Click Fetch Waybill to automatically
              generate and assign a Delhivery
              tracking number to this order.
            </p>
          </div>
        </div>
      </ConfirmationDialog>

      {trackingOrder && (
        <div className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/50 p-4">
          <section className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl" role="dialog" aria-modal="true">
            <div className="flex items-start justify-between border-b border-slate-200 p-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Delhivery Tracking</h2>
                <p className="mt-1 text-sm text-slate-500">AWB: {trackingOrder.trackingId}</p>
              </div>
              <button type="button" onClick={() => { setTrackingOrder(null); setTrackingResult(null); }}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="max-h-[65vh] overflow-auto p-6">
              {isLoadingTracking ? (
                <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading tracking details...</div>
              ) : (
                (() => {
                  const shipment = trackingResult?.ShipmentData?.[0]?.Shipment || trackingResult?.[0]?.Shipment || trackingResult?.ShipmentData?.[0];
                  const status = shipment?.Status?.Status || shipment?.Status || "Unknown";
                  const scans = Array.isArray(shipment?.Scans) ? shipment.Scans : [];
                  const scanDetails = scans.map((scan) => scan?.ScanDetail || scan).filter(Boolean);
                  const statusText = String(status).toLowerCase();
                  const expectedDate = shipment?.ExpectedDeliveryDate || shipment?.PromisedDeliveryDate;
                  const statusStyle = statusText.includes("deliver")
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : statusText.includes("cancel") || statusText.includes("not picked")
                      ? "bg-red-50 text-red-700 border-red-200"
                      : "bg-blue-50 text-blue-700 border-blue-200";
                  return shipment ? (
                    <div className="space-y-5">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-black uppercase tracking-widest text-slate-400">AWB Number</p>
                            <p className="mt-1 font-mono text-lg font-bold text-slate-900">{shipment.AWB || trackingOrder?.trackingId}</p>
                          </div>
                          <span className={`rounded-full border px-3 py-1 text-xs font-bold ${statusStyle}`}>{status}</span>
                        </div>
                        {expectedDate && Number.isFinite(Date.parse(expectedDate)) && !["delivered", "cancelled", "canceled"].includes(statusText) && (
                          <p className="mt-3 text-sm font-semibold text-slate-700">
                            Expected delivery by {new Date(expectedDate).toLocaleDateString("en-IN", {
                              day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata",
                            })}
                          </p>
                        )}
                        <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
                          <div><p className="text-slate-400">Consignee</p><p className="font-semibold text-slate-700">{shipment.Consignee?.Name || "-"}</p></div>
                          <div><p className="text-slate-400">Destination</p><p className="font-semibold text-slate-700">{shipment.Destination || shipment.Consignee?.City || "-"}</p></div>
                          <div><p className="text-slate-400">Pickup location</p><p className="font-semibold text-slate-700">{shipment.PickupLocation || shipment.Origin || "-"}</p></div>
                        </div>
                      </div>
                      <div>
                        <p className="mb-4 text-xs font-black uppercase tracking-widest text-slate-400">Shipment History</p>
                        {scanDetails.length ? (
                          <div className="relative ml-2 space-y-5 border-l-2 border-slate-200 pl-6">
                            {scanDetails.map((scan, index) => (
                              <div key={`${scan.ScanDateTime || index}-${index}`} className="relative">
                                <span className={`absolute -left-[34px] top-0 flex h-5 w-5 items-center justify-center rounded-full ${index === 0 ? "bg-[#2A4150] text-white" : "bg-emerald-500 text-white"}`}>
                                  <Package className="h-3 w-3" />
                                </span>
                                <p className="font-bold text-slate-800">{scan.Scan || scan.Status || "Shipment update"}</p>
                                <p className="mt-0.5 text-xs text-slate-500">{scan.ScannedLocation || scan.Location || ""}</p>
                                {scan.Instructions && <p className="mt-1 text-xs text-slate-400">{scan.Instructions}</p>}
                                {scan.ScanDateTime && <p className="mt-1 text-[11px] text-slate-400">{new Date(scan.ScanDateTime).toLocaleString("en-IN")}</p>}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-slate-500">No scan history available yet.</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-700">Tracking details were not found for this AWB.</div>
                  );
                })()
              )}
            </div>
          </section>
        </div>
      )}

      {reverseDialogOrder && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4">
          <section className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Create Reverse Shipment</h2>
                <p className="mt-1 text-sm text-slate-500">Customer address will be used as pickup and the warehouse as return destination.</p>
              </div>
              <button type="button" onClick={() => setReverseDialogOrder(null)} disabled={isCreatingReverseShipment}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
            </div>
            <form onSubmit={handleCreateReverseShipment} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-slate-700">Return warehouse</span>
                <select required value={reverseForm.warehouseId}
                  onChange={(event) => setReverseForm((current) => ({ ...current, warehouseId: event.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm">
                  <option value="">Select a return warehouse</option>
                  {reverseWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">Weight (grams)</span>
                  <input required min="1" step="1" type="number" value={reverseForm.weightGrams}
                    onChange={(event) => setReverseForm((current) => ({ ...current, weightGrams: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">Shipping mode</span>
                  <select value={reverseForm.shippingMode}
                    onChange={(event) => setReverseForm((current) => ({ ...current, shippingMode: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm">
                    <option value="Surface">Surface</option><option value="Express">Express</option>
                  </select>
                </label>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Delhivery payment mode will be sent as <strong>Pickup</strong>. A new reverse AWB will be generated; the forward AWB will remain unchanged.
              </div>
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setReverseDialogOrder(null)} disabled={isCreatingReverseShipment}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700">Cancel</button>
                <button type="submit" disabled={isCreatingReverseShipment || reverseWarehouses.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2A4150] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {isCreatingReverseShipment && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isCreatingReverseShipment ? "Creating..." : "Create Reverse Shipment"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {shipmentEditOrder && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/50 p-4">
          <section className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Edit Delhivery Shipment</h2>
                <p className="mt-1 text-sm text-slate-500">
                  AWB: {shipmentEditOrder.trackingId}
                </p>
              </div>
              <button type="button" onClick={() => setShipmentEditOrder(null)} disabled={isUpdatingShipment}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleUpdateShipment} className="space-y-4">
              <fieldset disabled={shipmentEditForm.cancel || isUpdatingShipment} className="space-y-4 disabled:opacity-50">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-slate-700">Packed weight (grams)</span>
                <input required min="1" step="1" type="number" value={shipmentEditForm.weightGrams}
                  onChange={(event) => setShipmentEditForm((current) => ({ ...current, weightGrams: event.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">Consignee name</span>
                  <input value={shipmentEditForm.name}
                    onChange={(event) => setShipmentEditForm((current) => ({ ...current, name: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">Phone</span>
                  <input value={shipmentEditForm.phone}
                    onChange={(event) => setShipmentEditForm((current) => ({ ...current, phone: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
                </label>
              </div>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-slate-700">Consignee address</span>
                <input value={shipmentEditForm.address}
                  onChange={(event) => setShipmentEditForm((current) => ({ ...current, address: event.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              </label>
              <div className="grid grid-cols-3 gap-3">
                {[["shipmentLength", "Length (cm)"], ["shipmentWidth", "Width (cm)"], ["shipmentHeight", "Height (cm)"]].map(([name, label]) => (
                  <label key={name} className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">{label}</span>
                    <input min="0.1" step="0.1" type="number" value={shipmentEditForm[name]}
                      onChange={(event) => setShipmentEditForm((current) => ({ ...current, [name]: event.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">Payment mode</span>
                  <select value={shipmentEditForm.paymentMode}
                    onChange={(event) => setShipmentEditForm((current) => ({ ...current, paymentMode: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm">
                    <option value="Prepaid">Prepaid</option>
                    <option value="COD">COD</option>
                  </select>
                </label>
                {shipmentEditForm.paymentMode === "COD" && (
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">COD amount</span>
                    <input required min="0.01" step="0.01" type="number" value={shipmentEditForm.codAmount}
                      onChange={(event) => setShipmentEditForm((current) => ({ ...current, codAmount: event.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
                  </label>
                )}
              </div>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-slate-700">Product details</span>
                <textarea rows={2} value={shipmentEditForm.productsDesc}
                  onChange={(event) => setShipmentEditForm((current) => ({ ...current, productsDesc: event.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              </label>
              </fieldset>
              <label className="flex items-center gap-2 text-sm font-medium text-red-700">
                <input type="checkbox" checked={shipmentEditForm.cancel}
                  onChange={(event) => setShipmentEditForm((current) => ({ ...current, cancel: event.target.checked }))} />
                Cancel this Delhivery shipment
              </label>
              <p className="text-xs text-slate-500">{shipmentEditForm.cancel
                ? "This cancels the shipment and order. Other edits will not be saved. No refund is issued here."
                : "Only editable Delhivery fields are sent. The AWB remains unchanged."}</p>
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setShipmentEditOrder(null)} disabled={isUpdatingShipment}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700">Cancel</button>
                <button type="submit" disabled={isUpdatingShipment}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2A4150] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {isUpdatingShipment && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isUpdatingShipment ? "Please wait..." : shipmentEditForm.cancel ? "Cancel Shipment & Order" : "Update Shipment"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {ewaybillOrder && <EwaybillDialog order={ewaybillOrder} close={() => setEwaybillOrder(null)} />}
      {shipmentDialogOrder && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delhivery-shipment-title"
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2
                  id="delhivery-shipment-title"
                  className="text-lg font-bold text-slate-900"
                >
                  Create Delhivery Shipment
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Order {shipmentDialogOrder.id.slice(0, 8)} | {shipmentDialogOrder.shipping?.firstName} {shipmentDialogOrder.shipping?.lastName}
                  {" | "}{shipmentDialogOrder.shipping?.city}, {destinationPin}
                  <br />
                  {estimatePaymentMode === "COD" ? "Collect " + formatEstimateAmount(estimateCodAmount) : "Prepaid"}
                  {" | "}{shipmentDialogOrder.trackingId || "Waybill assigned on confirmation"}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close shipment form"
                disabled={isCreatingShipment}
                onClick={() => setShipmentDialogOrder(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {isLoadingShipmentWarehouses ? (
              <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading pickup warehouses...
              </div>
            ) : (
              <form
                className="space-y-4"
                onSubmit={handleCreateShipmentAndPrintLabel}
              >
                {shipmentDialogOrder.delhiveryShipment?.balanceRetry && (
                  <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    Last booking failed due to low balance. After recharging, retry below.
                    We will check the existing AWB first and open its label if available.
                    <a href="https://one.delhivery.com/" target="_blank" rel="noopener noreferrer"
                      className="block font-semibold underline">
                      Open Delhivery One: Finances / Wallet / Recharge Wallet
                    </a>
                  </div>
                )}
                {shipmentWarehouseError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                  >
                    {shipmentWarehouseError}{" "}
                    <Link
                      href="/dashboard/warehouses"
                      className="font-semibold underline"
                    >
                      Manage warehouses
                    </Link>
                  </div>
                )}

                {!shipmentWarehouseError &&
                  shipmentWarehouses.length === 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                      Add a Delhivery pickup warehouse before creating a
                      shipment.{" "}
                      <Link
                        href="/dashboard/warehouses"
                        className="font-semibold underline"
                      >
                        Manage warehouses
                      </Link>
                    </div>
                  )}

                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-slate-700">
                    Pickup warehouse
                  </span>
                  <select
                    required
                    name="warehouseId"
                    value={shipmentForm.warehouseId}
                    onChange={handleShipmentFormChange}
                    disabled={
                      isCreatingShipment ||
                      shipmentWarehouses.length === 0
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm disabled:bg-slate-100"
                  >
                    <option value="">Select a pickup warehouse</option>
                    {shipmentWarehouses.map((warehouse) => (
                      <option key={warehouse.id} value={warehouse.id}>
                        {warehouse.name}
                      </option>
                    ))}
                  </select>
                </label>

                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold text-slate-900">Calculate Shipping Cost</legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">
                      Billing Mode
                    </span>
                    <select
                      required
                      name="shippingMode"
                      value={shipmentForm.shippingMode}
                      onChange={handleShipmentFormChange}
                      disabled={isCreatingShipment}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm disabled:bg-slate-100"
                    >
                      <option value="">Select billing mode</option>
                      <option value="Express">Express</option>
                      <option value="Surface">Surface</option>
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">Status</span>
                    <select name="shippingStatus" value={shipmentForm.shippingStatus}
                      onChange={handleShipmentFormChange} disabled={isCreatingShipment}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm">
                      <option value="Delivered">Delivered</option>
                      <option value="RTO">RTO</option>
                      <option value="DTO">DTO</option>
                    </select>
                  </label>
                  {[
                    ["Origin Pincode", selectedShipmentWarehouse?.data?.pin],
                    ["Destination Pincode", destinationPin],
                  ].map(([label, pin]) => (
                    <label key={label} className="block space-y-1.5">
                      <span className="text-sm font-medium text-slate-700">{label}</span>
                      <input readOnly value={pin || ""} placeholder="Not available"
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
                    </label>
                  ))}
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">
                      Weight (grams)
                    </span>
                    <input
                      required
                      type="number"
                      min="1"
                      step="1"
                      name="weightGrams"
                      value={shipmentForm.weightGrams}
                      placeholder="e.g. 500"
                      onChange={handleShipmentFormChange}
                      disabled={isCreatingShipment}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm disabled:bg-slate-100"
                    />
                    <span className="block text-xs text-slate-500">
                      {shipmentDialogOrder.reusedWeight
                        ? "Verify the saved weight against the packed parcel."
                        : shipmentDialogOrder.calculatedWeightGrams
                          ? "Product weight x quantity. Adjust for packaging."
                          : "Weigh the packed parcel including packaging."}
                    </span>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-slate-700">Payment Mode</span>
                    <input readOnly value={estimatePaymentMode}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
                  </label>
                  </div>
                  <p className="text-xs text-slate-500">
                    Status is for estimates only. It does not change the order status. Actual charges may vary.
                  </p>
                </fieldset>

                {shipmentForm.warehouseId && (
                  <ShipmentEstimate pincode={destinationPin} warehouseId={shipmentForm.warehouseId}
                    shippingMode={shipmentForm.shippingMode} />
                )}
                {shipmentForm.warehouseId && Number(shipmentForm.weightGrams) > 0 &&
                  !shippingCostEstimate && !shippingCostError && (
                    <p role="status" className="text-sm text-slate-500">
                      Estimating shipping cost...
                    </p>
                  )}
                {shippingCostError && (
                  <button type="button" className="text-sm font-medium underline"
                    onClick={() => {
                      setShippingCostError("");
                      setQuoteRetry((current) => current + 1);
                    }}>
                    Retry shipping estimate
                  </button>
                )}

                {shippingCostError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                  >
                    {shippingCostError}
                  </div>
                )}

                {shippingCostEstimate && (
                  <section
                    aria-label="Estimated shipping charges"
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="font-semibold text-slate-900">
                        Estimated Shipping Charges
                      </h3>
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
                        {shipmentForm.shippingMode} / {shipmentForm.shippingStatus}
                      </span>
                    </div>
                    <dl className="space-y-2 text-sm">
                      {[
                        ["Shipping Cost", shippingCostEstimate.grossAmount],
                        ["COD Charges", shippingCostEstimate.codCharges],
                        ["Pickup Charges", shippingCostEstimate.pickupCharges],
                        ["Fuel Charges", shippingCostEstimate.fuelCharges],
                        ["CGST", getEstimateTax(shippingCostEstimate.tax, "CGST")],
                        ["SGST", getEstimateTax(shippingCostEstimate.tax, "SGST")],
                        ["IGST", getEstimateTax(shippingCostEstimate.tax, "IGST")],
                      ].map(([label, amount]) => (
                        <div
                          key={label}
                          className="flex justify-between gap-4 text-slate-600"
                        >
                          <dt>{label}</dt>
                          <dd>{formatEstimateAmount(amount)}</dd>
                        </div>
                      ))}
                      <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 text-slate-600">
                        <dt>Charged Weight</dt>
                        <dd>
                          {shippingCostEstimate.chargedWeightGrams ?? "—"} g
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-600">
                        <dt>Zone</dt>
                        <dd>{shippingCostEstimate.zone || "—"}</dd>
                      </div>
                      <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 font-bold text-slate-900">
                        <dt>Total Estimated Amount</dt>
                        <dd>
                          {formatEstimateAmount(
                            shippingCostEstimate.estimatedCost,
                          )}
                        </dd>
                      </div>
                    </dl>
                  </section>
                )}

                <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    disabled={isCreatingShipment}
                    onClick={() => setShipmentDialogOrder(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      isCreatingShipment ||
                      isLoadingShipmentWarehouses ||
                      shipmentWarehouses.length === 0
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-[#2A4150] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#203440] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isCreatingShipment && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    {isCreatingShipment
                      ? "Creating shipment..."
                      : shipmentDialogOrder.delhiveryShipment?.balanceRetry ? "Retry & Print" : "Create Shipment & Print"}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
