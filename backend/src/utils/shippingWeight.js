export const validGrams = (value) =>
  ["number", "string"].includes(typeof value) &&
  Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647;

export function orderWeightGrams(items) {
  if (!items?.length || items.some(({ product }) => !validGrams(product?.weightGrams))) return null;
  const total = items.reduce((sum, { product, quantity }) => sum + product.weightGrams * quantity, 0);
  return validGrams(total) ? total : null;
}
