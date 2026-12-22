import { useQuery } from "@tanstack/react-query";
import api from "../api";

export function useDeliveryPincode(value) {
  const pincode = String(value ?? "").trim();
  return useQuery({
    queryKey: ["delivery-pincode", pincode],
    enabled: /^\d{6}$/.test(pincode),
    staleTime: 60000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const { data } = await api.post("/delhivery/check-pincode", { pincode }, { signal });
      if (!data?.success || typeof data.available !== "boolean") {
        throw new Error(data?.message || "Unable to verify this pincode.");
      }
      return data;
    },
  });
}
