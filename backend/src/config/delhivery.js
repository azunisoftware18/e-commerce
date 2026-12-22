export const getDelhiveryConfig = () => ({
  baseURL: process.env.DELHIVERY_BASE_URL || "https://track.delhivery.com",
  apiToken: process.env.DELHIVERY_API_TOKEN,
  timeout: 15000,
});
