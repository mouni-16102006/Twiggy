import "dotenv/config";
import path from "node:path";

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: "MG Road, Indiranagar, Bengaluru" },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: "Linking Road, Bandra West, Mumbai" },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: "Jubilee Hills, Road No. 36, Hyderabad" },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: "T. Nagar, Chennai" },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: "Koregaon Park, Pune" },
};

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  jwtSecret: process.env.JWT_SECRET || "twiggy-dev-secret-change-in-production-32chars",
  dbPath: path.resolve(
    process.env.DB_PATH || (process.env.VERCEL ? "/tmp/twiggy.db" : "./data/twiggy.db")
  ),
  datasetDir: path.resolve(process.env.DATASET_DIR || "./data/twiggy_genie_v1"),
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS || 15000),
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_MS || 5 * 60 * 1000),
  highValueThresholdInr: 2000,
  deliveryFeeInr: 35,
  avgSpeedKmPerHour: 22,
};
