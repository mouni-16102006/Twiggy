import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { config, CITY_COORDS } from "../config.js";
import { getDb } from "./database.js";
import { sanitizeUntrustedText } from "../services/guardrails.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function seedDatabase(force = false): { restaurants: number; dishes: number } {
  const db = getDb();
  const existing = db.prepare("SELECT COUNT(*) as c FROM restaurants").get() as { c: number };
  if (existing.c >= 120 && !force) {
    const dishCount = (db.prepare("SELECT COUNT(*) as c FROM dishes").get() as { c: number }).c;
    return { restaurants: existing.c, dishes: dishCount };
  }

  const restaurantsPath = path.join(config.datasetDir, "restaurants.json");
  const dishesPath = path.join(config.datasetDir, "dishes.json");

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf-8")) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, "utf-8")) as RawDish[];

  const upsertRestaurant = db.prepare(`
    INSERT OR REPLACE INTO restaurants
      (id, name, city, cuisine, description, sanitized_description, injection_flagged, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const upsertDish = db.prepare(`
    INSERT OR REPLACE INTO dishes
      (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec("BEGIN");
  try {
    for (const r of restaurants) {
      const { sanitized, flagged } = sanitizeUntrustedText(r.description);
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        sanitized,
        flagged ? 1 : 0,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify((d.allergens || []).map((a) => a.toLowerCase())),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Seed a demo user if missing so reviewers can log in immediately
    const demoExists = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get("demo@twiggy.in") as { id: string } | undefined;
    if (!demoExists) {
      const blr = CITY_COORDS.Bengaluru;
      db.prepare(`
        INSERT INTO users (id, email, name, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        "U_DEMO",
        "demo@twiggy.in",
        "Aarav Sharma",
        hashPassword("twiggy123"),
        "veg",
        JSON.stringify(["peanut"]),
        "Bengaluru",
        blr.defaultAddress,
        blr.lat,
        blr.lng,
        500,
        new Date().toISOString()
      );
    }

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return { restaurants: restaurants.length, dishes: dishes.length };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = seedDatabase(true);
  console.log(`Seeded ${result.restaurants} restaurants and ${result.dishes} dishes into ${config.dbPath}`);
}
