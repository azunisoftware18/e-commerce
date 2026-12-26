import { orderWeightGrams } from "../utils/shippingWeight.js";
import { cancelOrderShipment } from "./delhivery.controller.js";
import prisma from "../db/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import PDFDocument from "pdfkit";
import { checkPincodeServiceability } from "../services/delhivery.service.js";

// GET all orders
export const getAllOrders = asyncHandler(async (req, res) => {
  const { id, role } = req.user;

  if (role === "Admin") {
    const orders = await prisma.order.findMany({
      include: {
        customer: true,
        items: {
          include: {
            product: {
              include: {
                images: true,
                category: true,
              },
            },
          },
        },
        shipping: true,
        delhiveryShipment: {
          select: {
            waybill: true, warehouseId: true, weightGrams: true, shippingMode: true,
            status: true, updatedAt: true, providerResponse: true,
            lengthCm: true, breadthCm: true, heightCm: true,
          },
        },
        reverseShipment: {
          select: {
            waybill: true, status: true, shippingMode: true,
            weightGrams: true, updatedAt: true,
          },
        },
      },
    });

    for (const order of orders) {
      order.calculatedWeightGrams = orderWeightGrams(order.items);
      const shipment = order.delhiveryShipment;
      if (!shipment) continue;
      const result = JSON.stringify(shipment.providerResponse);
      delete shipment.providerResponse;
      if (shipment.status === "unknown" ||
          (shipment.status === "failed" && /partially saved|partial save/i.test(result))) {
        shipment.balanceRetry = /insufficient balance/i.test(result);
        shipment.reviewMessage = (shipment.balanceRetry
          ? "Check Delhivery wallet balance. " : "") +
          "Verify this AWB in Delhivery before retrying. The package may already exist.";
      }
    }
    return res.status(200).json(new ApiResponse(200, "Orders fetched", orders));
  }

  if (role === "Customer") {
    // Fetch orders where customerId matches the logged-in user's id
    const customerOrders = await prisma.order.findMany({
      where: {
        customerid: id,
      },
      include: {
        customer: true,
        items: {
          include: {
            product: {
              include: {
                images: true,
                category: true,
              },
            },
          },
        },
        shipping: true,
      },
    });

    return res
      .status(200)
      .json(new ApiResponse(200, "Customer orders fetched", customerOrders));
  }

  return res.status(403).json(new ApiResponse(403, "Unauthorized"));
});

export const getOrderById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      customer: true,
      items: {
        include: {
          product: {
            include: {
              images: true,
              category: true,
            },
          },
        },
      },
      shipping: true,
    },
  });

  if (!order) {
    return ApiError.send(res, 404, "Order not found");
  }

  return res.status(200).json(new ApiResponse(200, "Order fetched", order));
});

export const createOrder = asyncHandler(async (req, res) => {
  const { items, shipping, couponCode, paymentMethod, useReward } = req.body;
  const createdby = req.user?.id ?? req.user?._id;

console.log("CREATE ORDER USER DEBUG:", {
  id: req.user?.id,
  _id: req.user?._id,
  role: req.user?.role,
  _role: req.user?._role,
  createdby,
});

  if (req.user?.role !== "Customer") {
    return ApiError.send(res, 403, "Only Customers can order products.");
  }

  if (!items || !items.length || !shipping) {
    return ApiError.send(res, 400, "Missing required fields.");
  }

  if (!["COD", "ONLINE"].includes(paymentMethod)) {
    return ApiError.send(res, 400, "Please select a valid payment method.");
  }

  const pinCode = String(shipping.pinCode || "").trim();
  if (!/^\d{6}$/.test(pinCode)) {
    return ApiError.send(res, 400, "Please enter a valid 6-digit pincode.");
  }

  let serviceability;
  try {
    serviceability = await checkPincodeServiceability(pinCode);
  } catch (error) {
    console.error("Order pincode serviceability check failed:", error.message);
    return ApiError.send(
      res,
      502,
      "Unable to verify delivery serviceability. Please try again.",
    );
  }

  if (!serviceability.available) {
    return ApiError.send(
      res,
      400,
      "Delivery is not available at the shipping pincode.",
    );
  }

  const paymentMethodAvailable =
    paymentMethod === "COD" ? serviceability.cod : serviceability.prepaid;
  if (!paymentMethodAvailable) {
    return ApiError.send(
      res,
      400,
      `${paymentMethod === "COD" ? "COD" : "Online payment"} is not available at the shipping pincode.`,
    );
  }

  // Fetch products to validate stock and price
  const productIds = items.map((item) => item.id);
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
  });

  if (products.length !== items.length) {
    return ApiError.send(res, 400, "Some products are invalid.");
  }

  // Check stock availability and calculate total
  let originalTotal = 0;
  for (const item of items) {
    const product = products.find((p) => p.id === item.id);
    if (!product) {
      return ApiError.send(res, 400, `Product ${item.id} not found.`);
    }
    if (product.stock < item.quantity) {
      return ApiError.send(
        res,
        400,
        `Insufficient stock for product ${product.name}`,
      );
    }
    originalTotal += product.price * item.quantity;
  }

  // FINAL TOTAL AFTER COUPON
  let total = originalTotal;
  // SECURE COUPON VALIDATION
  let finalDiscount = 0;
  let rewardDiscount = 0;
  let usableRewardPoints = 0;

  if (couponCode) {
    const coupon = await prisma.coupon.findUnique({
      where: {
        code: couponCode.toUpperCase(),
      },
    });

    // invalid coupon
    if (!coupon) {
      return ApiError.send(res, 400, "Invalid coupon");
    }

    // inactive coupon
    if (!coupon.isActive) {
      return ApiError.send(res, 400, "Coupon inactive");
    }

    // expired coupon
    if (new Date() > coupon.expiryDate) {
      return ApiError.send(res, 400, "Coupon expired");
    }

    // usage limit
    if (coupon.usedCount >= coupon.usageLimit) {
      return ApiError.send(res, 400, "Coupon usage limit exceeded");
    }

    // already used by user
    const alreadyUsed = await prisma.couponUsage.findFirst({
      where: {
        userId: createdby,
        couponId: coupon.id,
      },
    });

    if (alreadyUsed) {
      return ApiError.send(res, 400, "You already used this coupon");
    }

    // minimum order
    if (originalTotal < coupon.minOrderAmount) {
      return ApiError.send(
        res,
        400,
        `Minimum order should be ₹${coupon.minOrderAmount}`,
      );
    }

    // percentage discount
    if (coupon.discountType === "percentage") {
      finalDiscount = (Number(originalTotal) * coupon.discountValue) / 100;

      // max discount check
      if (
        coupon.maxDiscountAmount &&
        finalDiscount > coupon.maxDiscountAmount
      ) {
        finalDiscount = coupon.maxDiscountAmount;
      }
    }

    // flat discount
    if (coupon.discountType === "flat") {
      finalDiscount = coupon.discountValue;
    }

    total = Number(originalTotal) - Number(finalDiscount);
  }

  // ==============================
// APPLY REWARD POINTS
// ==============================

if (useReward) {

   

  

  const user = await prisma.user.findUnique({
    where: {
      id: createdby,
    },
    select: {
      rewardPoints: true,
    },
  });
  if (!user) {
    return ApiError.send(res, 404, "User not found.");
  }

  // Maximum reward points equal 10% of the order total.

const maxRewardPoints =
  Math.floor((Number(total) * 0.10) / 10) * 10;

// Limit the reward points that the user can redeem.

usableRewardPoints = Math.min(
  user.rewardPoints,
  maxRewardPoints
);

// Minimum 10 reward points required

if (usableRewardPoints >= 10) {

  // 10 Points = ₹1

  rewardDiscount = usableRewardPoints / 10;

  total -= rewardDiscount;

}

  

  


  total = Math.max(0, Number(total.toFixed(2)));
}

  // extra safety
  if (total < 0) {
    total = 0;
  }

  const newShipping = await prisma.shippingAddress.create({
    data: {
      firstName: shipping.firstName,
      lastName: shipping.lastName,
      email: shipping.email,
      address: shipping.address,
      state: shipping.state,
      city: shipping.city,
      pinCode: shipping.pinCode,
    },
  });

  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 7);

  const order = await prisma.$transaction(async (prisma) => {
    const orderCreated = await prisma.order.create({
      data: {
        customerid: createdby,

        total,
        discount: Number(finalDiscount) + Number(rewardDiscount),
        couponCode: couponCode || null,

        createdby,

        payment: "Pending",

        paymentMode: paymentMethod || "COD",

        shippingId: newShipping.id,

        duedate: dueDate,

        trackingId: req.body.trackingId,

        courierName: req.body.courierName,

        items: {
          create: items.map((item) => ({
            productid: item.id,
            quantity: item.quantity,
            price: item.price,
          })),
        },
      },

      include: {
        items: true,
        shipping: true,
      },
    });

    console.log("CREATED ORDER CUSTOMER DEBUG:", {
  orderId: orderCreated.id,
  customerId: orderCreated.customerId,
  createdBy: orderCreated.createdby,
});

    // Update stock
    for (const item of items) {
      await prisma.product.update({
        where: { id: item.id },
        data: {
          stock: { decrement: item.quantity },
        },
      });
    }
    // UPDATE COUPON USAGE
    // UPDATE COUPON USAGE
    if (couponCode && finalDiscount > 0) {
      // increment usage count
      await prisma.coupon.update({
        where: {
          code: couponCode,
        },
        data: {
          usedCount: {
            increment: 1,
          },
        },
      });

      // find coupon
      const coupon = await prisma.coupon.findUnique({
        where: {
          code: couponCode,
        },
      });

      // save coupon usage
      if (coupon) {
        await prisma.couponUsage.create({
          data: {
            userId: createdby,
            couponId: coupon.id,
          },
        });
      }
    }
    // ==============================
// REWARD REDEEM
// ==============================

if (useReward && usableRewardPoints >= 10) {

  await prisma.user.update({
    where: {
      id: createdby,
    },
    data: {
      rewardPoints: {
              decrement: usableRewardPoints,

      },
    },
  });

  await prisma.rewardTransaction.create({
    data: {
      userId: createdby,
      orderId: orderCreated.id,
      points: -usableRewardPoints,
      type: "REDEEMED",
      description: "Reward redeemed during checkout",
    },
  });

}
    return orderCreated;
  });

  return res
    .status(201)
    .json(new ApiResponse(201, "Order created Successfully", order));
});

export const updateOrder = asyncHandler(async (req, res) => {
  const { id } = req.params;
  let { status, payment, duedate, cancelReason, trackingId, courierName } =
    req.body;

  const existingOrder = await prisma.order.findUnique({
    where: { id },
    include: { delhiveryShipment: true },
  });
  if (!existingOrder) {
    return ApiError.send(res, 404, "Order not found");
  }
  if (status === "Cancelled" && req.user?.role === "Admin" &&
      existingOrder.delhiveryShipment?.status === "manifested") {
    return cancelOrderShipment(existingOrder, cancelReason, res);
  }

  // Convert formatted string (e.g., "June 21, 2025") to a Date object
  if (duedate) {
    const parsedDate = new Date(duedate);
    // Optional: check if it's a valid date
    if (isNaN(parsedDate.getTime())) {
      return ApiError.send(res, 400, "Invalid date format");
    }
    duedate = parsedDate;
  }

  const updatedOrder = await prisma.order.update({
    where: { id },
    data: {
  status: status || existingOrder.status,
  payment: payment || existingOrder.payment,

  deliveredAt:
    status === "Delivered" &&
    !existingOrder.deliveredAt
      ? new Date()
      : existingOrder.deliveredAt,

  duedate: duedate || existingOrder.duedate,
  cancelReason: cancelReason || existingOrder.cancelReason,
  trackingId: trackingId ?? existingOrder.trackingId,
  courierName: courierName ?? existingOrder.courierName,
},
  });

  return res
    .status(200)
    .json(new ApiResponse(200, "Order updated", updatedOrder));
});

// DELETE order
export const deleteOrder = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!id) {
    return ApiError.send(res, 400, "Order ID is required");
  }

  const existingOrder = await prisma.order.findUnique({
    where: { id },
    include: { items: true },
  });

  if (!existingOrder) {
    return ApiError.send(res, 404, "Order not found");
  }

  if (existingOrder.items.length > 0) {
    await prisma.orderItem.deleteMany({
      where: { orderid: id },
    });
  }

  await prisma.order.delete({ where: { id } });

  return res
    .status(200)
    .json(new ApiResponse(200, "Order deleted successfully"));
});

// invoice generation
export const downloadInvoice = async (req, res) => {
  try {
    const { id } = req.params;

    const formatDate = (date) => {
      if (!date) return "N/A";

      const d = new Date(date);
      if (isNaN(d.getTime())) return "N/A";

      return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
    };

    const formatAmount = (value) => {
      const amount = Number(value);
      return `Rs. ${
        Number.isFinite(amount)
          ? amount.toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })
          : "0.00"
      }`;
    };

    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        customer: true,
        items: {
          include: { product: true },
        },
        shipping: true,
      },
    });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const setting = await prisma.setting.findFirst();
    const doc = new PDFDocument({ margin: 42, size: "A4" });
    const pageWidth = doc.page.width;
    const left = 42;
    const right = pageWidth - 42;
    const contentWidth = right - left;
    const pageBottom = doc.page.height - 42;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=invoice-${order.id}.pdf`,
    );

    doc.pipe(res);

    const primaryColor = "#2A4150";
    const textColor = "#1F2937";
    const mutedColor = "#64748B";
    const borderColor = "#94A3B8";
    const sellerName = setting?.companyName || "ALPHANUTRAPHARM";
    const sellerDetails = [setting?.address, setting?.email, setting?.phone]
      .filter(Boolean)
      .join("  |  ");
    const orderDate = formatDate(order.date || order.createdAt);
    const invoiceDate = formatDate(new Date());
    const shipping = order.shipping;
    const shipToName = [shipping?.firstName, shipping?.lastName]
      .filter(Boolean)
      .join(" ");
    const shipToAddress = [
      shipping?.address,
      [shipping?.city, shipping?.state].filter(Boolean).join(", "),
      shipping?.pinCode,
    ]
      .filter(Boolean)
      .join("\n");

    doc
      .fillColor(primaryColor)
      .font("Helvetica-Bold")
      .fontSize(19)
      .text(sellerName, left, 36, { width: 330 });
    doc
      .fillColor(primaryColor)
      .font("Helvetica")
      .fontSize(19)
      .text("INVOICE", left + 345, 36, {
        width: contentWidth - 345,
        align: "right",
      });

    doc
      .fillColor(mutedColor)
      .font("Helvetica")
      .fontSize(9)
      .text(sellerDetails || "Premium E-commerce Solutions", left, 62, {
        width: 235,
      })
      .text(`Invoice No: ${order.id}`, left + 250, 66, {
        width: contentWidth - 250,
        align: "right",
      })
      .text(`Invoice Date: ${invoiceDate}`, left + 250, 80, {
        width: contentWidth - 250,
        align: "right",
      });

    doc
      .moveTo(left, 105)
      .lineTo(right, 105)
      .lineWidth(0.7)
      .strokeColor(borderColor)
      .stroke();

    const infoTop = 120;
    const infoColumns = [
      {
        title: "ORDER DETAILS",
        x: left,
        width: 165,
        lines: [
          `Order ID: ${order.id}`,
          `Order Date: ${orderDate}`,
          `Payment: ${order.payment || "Pending"} (${order.paymentMode || "N/A"})`,
          ...(order.courierName ? [`Courier: ${order.courierName}`] : []),
          ...(order.trackingId ? [`AWB: ${order.trackingId}`] : []),
        ],
      },
      {
        title: "BILL TO",
        x: left + 175,
        width: 155,
        lines: [
          order.customer?.name || "Customer",
          shipToAddress,
          order.customer?.email,
          order.customer?.phone ? `Phone: ${order.customer.phone}` : null,
        ].filter(Boolean),
      },
      {
        title: "SHIP TO",
        x: left + 340,
        width: contentWidth - 340,
        lines: [shipToName || "Shipping address", shipToAddress, shipping?.email]
          .filter(Boolean),
      },
    ];

    let infoBottom = infoTop;
    infoColumns.forEach(({ title, x, width, lines }) => {
      doc
        .fillColor(textColor)
        .font("Helvetica-Bold")
        .fontSize(9)
        .text(title, x, infoTop, { width });

      let lineY = infoTop + 17;
      lines.forEach((line) => {
        doc
          .fillColor(textColor)
          .font("Helvetica")
          .fontSize(8.5)
          .text(line, x, lineY, { width });
        lineY = doc.y + 3;
      });
      infoBottom = Math.max(infoBottom, lineY);
    });

    doc
      .moveTo(left, infoBottom + 6)
      .lineTo(right, infoBottom + 6)
      .lineWidth(0.7)
      .strokeColor(borderColor)
      .stroke();

    const tableTop = infoBottom + 16;
    doc
      .fillColor(textColor)
      .font("Helvetica")
      .fontSize(9)
      .text(`Total items: ${order.items.reduce((sum, item) => sum + item.quantity, 0)}`, left, tableTop - 1);

    const columns = {
      product: { x: left + 8, width: 235 },
      quantity: { x: left + 248, width: 34 },
      price: { x: left + 286, width: 72 },
      discount: { x: left + 363, width: 65 },
      total: { x: left + 433, width: 72 },
    };
    const tableHeaderY = tableTop + 19;
    const tableHeaderHeight = 32;

    const drawTableHeader = (y) => {
      doc
        .moveTo(left, y)
        .lineTo(right, y)
        .lineWidth(0.7)
        .strokeColor(borderColor)
        .stroke();
      doc
        .fillColor(textColor)
        .font("Helvetica-Bold")
        .fontSize(8)
        .text("Product", columns.product.x, y + 6, { width: columns.product.width })
        .text("Qty", columns.quantity.x, y + 6, {
          width: columns.quantity.width,
          align: "center",
        })
        .text("Unit Price", columns.price.x, y + 2, {
          width: columns.price.width,
          align: "right",
          height: 24,
        })
        .text("Discount", columns.discount.x, y + 2, {
          width: columns.discount.width,
          align: "right",
          height: 24,
        })
        .text("Amount", columns.total.x, y + 6, {
          width: columns.total.width,
          align: "right",
        });
      doc
        .moveTo(left, y + tableHeaderHeight)
        .lineTo(right, y + tableHeaderHeight)
        .lineWidth(0.7)
        .strokeColor(borderColor)
        .stroke();
    };

    drawTableHeader(tableHeaderY);
    let currentY = tableHeaderY + tableHeaderHeight;
    const grossTotal = order.items.reduce(
      (sum, item) => sum + Number(item.price) * Number(item.quantity),
      0,
    );
    order.items.forEach((item, index) => {
      const itemPrice = Number(item.price);
      const quantity = Number(item.quantity);
      const itemTotal = itemPrice * quantity;
      const productName = item.product?.name || "Product";
      doc.font("Helvetica").fontSize(9);
      const productHeight = doc.heightOfString(productName, {
        width: columns.product.width,
      });
      const rowHeight = Math.max(30, productHeight + 12);

      if (currentY + rowHeight > pageBottom - 95) {
        doc.addPage();
        currentY = 42;
        drawTableHeader(currentY);
        currentY += tableHeaderHeight;
      }

      if (index % 2 === 0) {
        doc.rect(left, currentY, contentWidth, rowHeight).fill("#F8FAFC");
      }

      const discountForRow =
        grossTotal > 0 && Number(order.discount) > 0
          ? (itemTotal / grossTotal) * Number(order.discount)
          : 0;
      doc
        .fillColor(textColor)
        .font("Helvetica")
        .fontSize(9)
        .text(productName, columns.product.x, currentY + 6, {
          width: columns.product.width,
        })
        .text(String(item.quantity), columns.quantity.x, currentY + 6, {
          width: columns.quantity.width,
          align: "center",
        })
        .text(formatAmount(item.price), columns.price.x, currentY + 6, {
          width: columns.price.width,
          align: "right",
        })
        .text(
          discountForRow > 0 ? formatAmount(discountForRow) : "-",
          columns.discount.x,
          currentY + 6,
          { width: columns.discount.width, align: "right" },
        )
        .text(formatAmount(itemTotal), columns.total.x, currentY + 6, {
          width: columns.total.width,
          align: "right",
        });
      currentY += rowHeight;
    });

    const summaryHeight = Number(order.discount) > 0 ? 85 : 65;
    if (currentY + summaryHeight > pageBottom) {
      doc.addPage();
      currentY = 42;
    }

    doc
      .moveTo(left, currentY + 3)
      .lineTo(right, currentY + 3)
      .lineWidth(0.7)
      .strokeColor(borderColor)
      .stroke();

    let summaryY = currentY + 15;
    doc
      .fillColor(textColor)
      .font("Helvetica")
      .fontSize(9)
      .text("Subtotal", right - 225, summaryY, { width: 120, align: "right" })
      .text(formatAmount(grossTotal), right - 100, summaryY, {
        width: 100,
        align: "right",
      });

    if (Number(order.discount) > 0) {
      summaryY += 17;
      doc
        .fillColor(textColor)
        .font("Helvetica")
        .fontSize(9)
        .text(
          `Discount${order.couponCode ? ` (${order.couponCode})` : ""}`,
          right - 225,
          summaryY,
          { width: 120, align: "right" },
        )
        .text(`-${formatAmount(order.discount)}`, right - 100, summaryY, {
          width: 100,
          align: "right",
        });
    }

    summaryY += 21;
    doc
      .fillColor(primaryColor)
      .font("Helvetica-Bold")
      .fontSize(13)
      .text("Grand Total", right - 225, summaryY, {
        width: 120,
        align: "right",
      })
      .text(formatAmount(order.total), right - 100, summaryY, {
        width: 100,
        align: "right",
      });

    doc
      .fillColor(mutedColor)
      .font("Helvetica")
      .fontSize(9)
      .text("Thank you for your order.", left, summaryY + 32, {
        width: contentWidth,
        align: "center",
      });

    doc.end();
  } catch (error) {
    console.error("Invoice generation failed:", error);
    if (!res.headersSent) {
      res.status(500).json({ message: "Error generating invoice" });
    } else {
      res.destroy(error);
    }
  }
};
