"use client";

import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Truck,
  Zap,
  ShieldCheck,
  Heart,
  Share2,
  Mail,
} from "lucide-react";
import {
  FaFacebookF,
  FaInstagram,
  FaLink,
  FaWhatsapp,
  FaXTwitter,
} from "react-icons/fa6";
import QuantitySelector from "@/components/common/QuantitySelector";
import ProductSection from "@/components/common/ProductSection";
import { useProduct, useProducts } from "@/lib/queries/useProducts";
import { useEffect, useRef, useState } from "react";
import { Poppins } from "next/font/google";
import { useCart } from "@/lib/queries/useCart";
import {
  useAddToCart,
  useRemoveCartItem,
  useUpdateCart,
} from "@/lib/mutations/useCart";
import { useWishlist } from "@/lib/queries/useWishlist";
import {
  useAddToWishlist,
  useRemoveWishlistItem,
} from "@/lib/mutations/useWishlist";
import toast from "react-hot-toast";
import { ProductDelivery } from "@/components/common/DeliveryEstimate";

// 1. Poppins font configured only for this page
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
});

export default function ViewProductPage() {
  const { id } = useParams();
  const { data: product, isLoading } = useProduct(id);
  const { data: allProducts = [] } = useProducts();
  // Cart
  const { data: cart } = useCart();

  const { mutate: addToCart } = useAddToCart();

  const { mutate: updateCart } = useUpdateCart();

  const { mutate: removeCartItem } = useRemoveCartItem();

  // Wishlist
  const { data: wishlist } = useWishlist();

  const { mutate: addToWishlist } = useAddToWishlist();

  const { mutate: removeWishlistItem } = useRemoveWishlistItem();

  const cartItems = cart?.items || [];

  const wishlistItems = wishlist?.items || [];
  const cartItem = cartItems.find(
    (item) =>
      item.productId === product?.id || item.product?.id === product?.id,
  );
  const isWishlisted = wishlistItems.some(
    (item) =>
      item.productId === product?.id || item.product?.id === product?.id,
  );
  const handleWishlist = () => {
    if (isWishlisted) {
      removeWishlistItem(product.id);
    } else {
      addToWishlist({
        productId: product.id,
      });
    }
  };

  const isOutOfStock =
    product?.status === "Out_of_Stock" || product?.stock === 0;
  const shareTitle = product?.name || product?.title || "Product";
  const numericPrice = Number(product?.price || 0);
  const numericMrp =
    product?.mrp == null || product?.mrp === ""
      ? numericPrice
      : Number(product.mrp);
  const discountPercent =
    numericMrp && numericMrp > numericPrice
      ? Math.round(((numericMrp - numericPrice) / numericMrp) * 100)
      : 0;
  const [selectedImage, setSelectedImage] = useState(0);
  const [zoomPosition, setZoomPosition] = useState(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const shareMenuRef = useRef(null);
  const imageOrder = ["1_front", "2_back", "3_left", "4_right"];

  const sortedImages = [...(product?.images || [])].sort((a, b) => {
    const aIndex = imageOrder.findIndex((item) => (a.key || "").includes(item));

    const bIndex = imageOrder.findIndex((item) => (b.key || "").includes(item));

    return aIndex - bIndex;
  });
  const activeImageUrl =
    sortedImages?.[selectedImage]?.signedUrl ||
    sortedImages?.[selectedImage]?.url ||
    "/placeholder-image.png";
  const relatedProducts = allProducts.filter(
    (item) => item.id !== product?.id,
  );

  useEffect(() => {
    if (!shareOpen) return;

    const handlePointerDown = (event) => {
      if (!shareMenuRef.current?.contains(event.target)) {
        setShareOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setShareOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [shareOpen]);

  const copyProductLink = async (message) => {
    setShareOpen(false);
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success(message);
    } catch {
      toast.error("Could not copy the product link.");
    }
  };

  if (isLoading)
    return (
      <div className="min-h-screen flex items-center justify-center font-bold text-slate-400">
        Loading Product...
      </div>
    );

  if (!product) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center bg-white p-10 rounded-3xl border border-slate-200 shadow-sm">
          <h2 className="text-2xl font-bold text-slate-800">
            Product Not Found
          </h2>
          <button
            onClick={() => window.history.back()}
            className="mt-6 text-blue-600 font-bold hover:underline"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white pb-20">
      {/* --- Top Navigation --- */}
      <div className="w-full mx-auto px-4 py-6">
        <button
          onClick={() => window.history.back()}
          className="flex items-center text-sm font-bold text-slate-500 hover:text-slate-900 transition-colors group"
        >
          <div className="p-2 bg-slate-100 rounded-full mr-3 group-hover:bg-blue-50 transition-colors">
            <ArrowLeft size={16} />
          </div>
          Back to Shop
        </button>
      </div>

      <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 xl:gap-12 items-start">
          <div className="lg:sticky lg:top-8">
            <div
              className={`grid ${
                sortedImages.length > 1
                  ? "grid-cols-1 lg:grid-cols-[4rem_minmax(0,1fr)]"
                  : "grid-cols-1"
              } gap-3 items-start`}
            >
              {sortedImages.length > 1 && (
                <div className="order-2 lg:order-1 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto lg:max-h-[600px]">
                  {sortedImages.map((img, index) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => setSelectedImage(index)}
                      aria-label={`View product image ${index + 1}`}
                      aria-pressed={selectedImage === index}
                      className={`w-14 h-14 shrink-0 rounded-xl overflow-hidden border-2 transition-colors ${
                        selectedImage === index
                          ? "border-[#2A4150]"
                          : "border-slate-200 hover:border-slate-400"
                      }`}
                    >
                      <img
                        src={img.signedUrl || img.url}
                        alt=""
                        className="w-full h-full object-contain p-1"
                      />
                    </button>
                  ))}
                </div>
              )}

              <div className="order-1 lg:order-2 relative">
                <div className="relative aspect-square">
                  <div
                    onMouseMove={(event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setZoomPosition({
                        x: Math.max(
                          0,
                          Math.min(
                            100,
                            ((event.clientX - bounds.left) / bounds.width) * 100,
                          ),
                        ),
                        y: Math.max(
                          0,
                          Math.min(
                            100,
                            ((event.clientY - bounds.top) / bounds.height) * 100,
                          ),
                        ),
                      });
                    }}
                    onMouseLeave={() => setZoomPosition(null)}
                    className="absolute inset-0 cursor-crosshair overflow-hidden rounded-3xl border border-slate-200 bg-white"
                  >
                    <img
                      src={activeImageUrl}
                      alt={product?.name}
                      className="w-full h-full object-contain p-4 sm:p-8"
                    />
                  </div>
                  <div className="absolute top-4 right-4 z-40 flex items-start gap-2">
                    <div ref={shareMenuRef} className="relative">
                      <button
                        type="button"
                        aria-label="Share product"
                        aria-expanded={shareOpen}
                        aria-controls="product-share-menu"
                        onClick={() => {
                          setShareUrl(window.location.href);
                          setShareOpen((open) => !open);
                        }}
                        className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-600 shadow-md transition hover:bg-slate-50 hover:text-[#2A4150]"
                      >
                        <Share2 size={20} />
                      </button>
                      {shareOpen && (
                        <div
                          id="product-share-menu"
                          role="group"
                          aria-label="Share options"
                          className="absolute right-0 top-full mt-2 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              copyProductLink(
                                "Link copied. Paste it into Instagram to share.",
                              )
                            }
                            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <FaInstagram className="text-pink-600" />
                            Instagram
                          </button>
                          <a
                            role="menuitem"
                            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setShareOpen(false)}
                            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <FaFacebookF className="text-blue-600" />
                            Facebook
                          </a>
                          <a
                            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareTitle)}&url=${encodeURIComponent(shareUrl)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setShareOpen(false)}
                            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <FaXTwitter className="text-slate-900" />
                            X
                          </a>
                          <a
                            href={`mailto:?subject=${encodeURIComponent(shareTitle)}&body=${encodeURIComponent(`${shareTitle}\n${shareUrl}`)}`}
                            onClick={() => setShareOpen(false)}
                            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <Mail size={16} className="text-slate-500" />
                            Email
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              copyProductLink("Product link copied.")
                            }
                            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <FaLink className="text-slate-500" />
                            Copy link
                          </button>
                          <a
                            href={`https://wa.me/?text=${encodeURIComponent(`${shareTitle} ${shareUrl}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setShareOpen(false)}
                            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                          >
                            <FaWhatsapp className="text-green-600" />
                            WhatsApp
                          </a>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleWishlist}
                      aria-label={
                        isWishlisted ? "Remove from wishlist" : "Add to wishlist"
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-500 shadow-md"
                    >
                      <Heart
                        size={22}
                        className={
                          isWishlisted
                            ? "fill-pink-500 text-pink-500"
                            : "text-slate-500"
                        }
                      />
                    </button>
                  </div>
                </div>
                {zoomPosition && activeImageUrl !== "/placeholder-image.png" && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-[calc(100%+1rem)] top-0 z-30 hidden aspect-square w-[min(40vw,560px)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl lg:block"
                    style={{
                      backgroundImage: `url("${activeImageUrl}")`,
                      backgroundRepeat: "no-repeat",
                      backgroundSize: "250% 250%",
                      backgroundPosition: `${zoomPosition.x}% ${zoomPosition.y}%`,
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          <div className="min-w-0 flex flex-col">
            <div className="border-b border-slate-100 pb-5">
              <div className="flex items-center gap-2 mb-4">
                <span
                  className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full ${
                    isOutOfStock
                      ? "bg-red-100 text-red-700"
                      : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  {isOutOfStock ? "• Out of Stock" : "• In Stock"}
                </span>
              </div>

              <h1
                className={`text-2xl md:text-[30px] font-semibold text-[#141516] leading-tight tracking-wide text-left break-words ${poppins.className}`}
              >
                {product.name || product.title}
              </h1>
            </div>

            <div className="pt-5 flex flex-col">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                {discountPercent > 0 && (
                  <span className="text-xl text-rose-600">
                    -{discountPercent}%
                  </span>
                )}
                <span
                  className={`text-3xl font-semibold text-[#141516] leading-tight ${poppins.className}`}
                >
                  Rs.{numericPrice.toLocaleString("en-IN")}
                </span>
              </div>
              {numericMrp !== null && Number.isFinite(numericMrp) && (
                <p className={`mt-1 text-sm text-slate-500 ${poppins.className}`}>
                  M.R.P.:{" "}
                  <span
                    className={
                      numericMrp > numericPrice ? "line-through" : ""
                    }
                  >
                    Rs.{numericMrp.toLocaleString("en-IN")}
                  </span>
                </p>
              )}
              <p
                className={`text-sm text-slate-600 font-normal mt-1 ${poppins.className}`}
              >
                Price Inclusive of All Taxes
              </p>
            </div>

            <ProductDelivery />
            <section className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/50 p-5 md:p-6">
              <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
                <Zap size={17} className="text-amber-500 fill-amber-500" />
                <h2 className="text-base font-bold text-slate-800">
                  Product Description
                </h2>
              </div>
              {product.description ? (
                <div
                  className={`product-description mt-4 ${poppins.className}`}
                  dangerouslySetInnerHTML={{
                    __html: product.description,
                  }}
                />
              ) : (
                <p className="mt-4 text-sm text-slate-500">
                  No product description available.
                </p>
              )}
            </section>

            <div className="mt-6 flex flex-col gap-4">
              {!cartItem ? (
                <button
                  disabled={isOutOfStock}
                  onClick={() => {
                    if (isOutOfStock) {
                      alert("This product is out of stock");
                      return;
                    }

                    addToCart({
                      productId: product.id,
                      quantity: 1,
                    });
                  }}
                  className={`w-full py-4 rounded-xl font-black text-lg transition-all active:scale-95 ${
                    isOutOfStock
                      ? "bg-slate-200 text-slate-400 cursor-not-allowed"
                      : "bg-[#2A4150] text-white hover:bg-[#1a2b36]"
                  }`}
                >
                  {isOutOfStock ? "OUT OF STOCK" : "ADD TO CART"}
                </button>
              ) : (
                <div className="w-full bg-[#2A4150] rounded-xl overflow-hidden shadow-lg">
                  <QuantitySelector
                    variant="button"
                    quantity={cartItem.quantity}
                    onIncrease={() => {
                      if (cartItem.quantity >= product.stock)
                        return alert("Out of stock!");
                      updateCart({
                        productId: product.id,
                        quantity: cartItem.quantity + 1,
                      });
                    }}
                    onDecrease={() => {
                      if (cartItem.quantity === 1) {
                        removeCartItem(product.id);
                      } else {
                        updateCart({
                          productId: product.id,
                          quantity: cartItem.quantity - 1,
                        });
                      }
                    }}
                  />
                </div>
              )}
            </div>

            <div className="mt-6 grid grid-cols-2 gap-4">
              <div className="flex items-center gap-3 p-4 rounded-2xl border border-slate-100 bg-white">
                <Truck className="text-blue-600" size={24} />
                <p className="text-xs font-bold text-slate-900 leading-tight">
                  Free Express Delivery
                </p>
              </div>
              <div className="flex items-center gap-3 p-4 rounded-2xl border border-slate-100 bg-white">
                <ShieldCheck className="text-emerald-600" size={24} />
                <div>
                  <p className="text-xs font-bold text-slate-900 leading-tight">
                    100% Authentic
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Direct Brand Origin
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <ProductSection
        title="More Products"
        description="Discover more products from our store."
        products={relatedProducts}
        isBestSeller
      />
    </div>
  );
}
