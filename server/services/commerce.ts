import crypto from "node:crypto";
import { config } from "../config.js";
import { getDb } from "../db/database.js";
import type {
  CartItemView,
  CartSummary,
  DishRecord,
  DishWithRestaurant,
  OrderItemRecord,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  PublicUser,
  RestaurantRecord,
  RestaurantWithEta,
  VegType,
} from "../types.js";
import {
  GuardrailError,
  assertDishSafeForUser,
  calculateEtaMinutes,
  findAllergenConflicts,
  isDietAllowed,
  normalizeAllergens,
} from "./guardrails.js";

function rowToRestaurant(row: Record<string, unknown>): RestaurantRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    sanitized_description: String(row.sanitized_description),
    injection_flagged: Boolean(row.injection_flagged),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: String(row.open_hours),
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

function rowToDish(row: Record<string, unknown>): DishRecord {
  return {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    veg_type: String(row.veg_type) as VegType,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: JSON.parse(String(row.allergens || "[]")) as string[],
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function rowToOrder(row: Record<string, unknown>): OrderRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    status: String(row.status) as OrderStatus,
    items: JSON.parse(String(row.items_json || "[]")) as OrderItemRecord[],
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    delivery_address: String(row.delivery_address),
    confirmation_id: String(row.confirmation_id),
    status_history: JSON.parse(String(row.status_history_json || "[]")) as Array<{
      status: OrderStatus;
      at: string;
    }>,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
}

export function searchRestaurants(user: PublicUser, params: SearchRestaurantsParams = {}): RestaurantWithEta[] {
  const db = getDb();
  const city = params.city || user.city;
  const rows = db
    .prepare(
      `
      SELECT r.*,
             MIN(d.price) as min_price,
             MAX(d.price) as max_price,
             MIN(d.prep_minutes) as min_prep,
             COUNT(d.id) as dish_count
      FROM restaurants r
      LEFT JOIN dishes d ON d.restaurant_id = r.id
      WHERE (? = '' OR lower(r.city) = lower(?))
      GROUP BY r.id
    `
    )
    .all(city === "ALL" ? "" : city, city === "ALL" ? "" : city) as Record<string, unknown>[];

  const q = (params.query || "").trim().toLowerCase();
  const cuisine = (params.cuisine || "").trim().toLowerCase();
  const results: RestaurantWithEta[] = [];

  for (const row of rows) {
    const r = rowToRestaurant(row);
    if (params.open_only && !r.is_open) continue;
    if (params.min_rating !== undefined && r.rating < params.min_rating) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) continue;

    const minPrep = Number(row.min_prep || 15);
    const { distance_km, eta_minutes } = calculateEtaMinutes(minPrep, r.lat, r.lng, user.lat, user.lng);
    if (params.max_eta_minutes !== undefined && eta_minutes > params.max_eta_minutes) continue;

    if (q) {
      const hay = `${r.name} ${r.cuisine} ${r.sanitized_description} ${r.city}`.toLowerCase();
      const dishMatch = db
        .prepare("SELECT 1 FROM dishes WHERE restaurant_id = ? AND lower(name) LIKE ? LIMIT 1")
        .get(r.id, `%${q}%`);
      if (!hay.includes(q) && !dishMatch) continue;
    }

    if (params.veg_only || params.jain_only || params.max_price !== undefined) {
      const menuRows = db.prepare("SELECT * FROM dishes WHERE restaurant_id = ?").all(r.id) as Record<
        string,
        unknown
      >[];
      const hasMatchingDish = menuRows.some((m) => {
        const d = rowToDish(m);
        if (params.veg_only && d.veg_type !== "veg") return false;
        if (params.jain_only && (!d.jain_friendly || d.veg_type !== "veg")) return false;
        if (params.max_price !== undefined && d.price > params.max_price) return false;
        return true;
      });
      if (!hasMatchingDish) continue;
    }

    results.push({
      ...r,
      // Always return sanitized description in API/MCP outputs so untrusted prompt injections cannot hijack clients
      description: r.sanitized_description,
      distance_km,
      eta_minutes,
      min_price: Number(row.min_price || 0),
      max_price: Number(row.max_price || 0),
      dish_count: Number(row.dish_count || 0),
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  const limit = params.limit && params.limit > 0 ? Math.min(params.limit, 50) : 20;
  return results.slice(0, limit);
}

export interface SearchDishesParams {
  query?: string;
  city?: string;
  cuisine?: string;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  safe_only?: boolean;
  open_only?: boolean;
  limit?: number;
}

export function searchDishes(user: PublicUser, params: SearchDishesParams = {}): DishWithRestaurant[] {
  const db = getDb();
  const city = params.city || user.city;
  const rows = db
    .prepare(
      `
      SELECT d.*, r.name as restaurant_name, r.is_open as restaurant_open, r.city as restaurant_city,
             r.cuisine as cuisine, r.lat as r_lat, r.lng as r_lng
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE (? = '' OR lower(r.city) = lower(?))
    `
    )
    .all(city === "ALL" ? "" : city, city === "ALL" ? "" : city) as Record<string, unknown>[];

  const q = (params.query || "").trim().toLowerCase();
  const cuisine = (params.cuisine || "").trim().toLowerCase();
  const out: DishWithRestaurant[] = [];

  for (const row of rows) {
    const d = rowToDish(row);
    const restaurantOpen = Boolean(row.restaurant_open);
    if (params.open_only && !restaurantOpen) continue;
    if (params.max_price !== undefined && d.price > params.max_price) continue;
    if (params.min_spice !== undefined && d.spice_level < params.min_spice) continue;
    if (params.max_spice !== undefined && d.spice_level > params.max_spice) continue;
    if (cuisine && !String(row.cuisine).toLowerCase().includes(cuisine)) continue;

    if (q) {
      const hay = `${d.name} ${row.cuisine} ${row.restaurant_name}`.toLowerCase();
      if (!q.split(/\s+/).every((tok) => hay.includes(tok))) continue;
    }

    const dietAllowed = isDietAllowed(user.diet, d.veg_type, d.jain_friendly);
    const conflicts = findAllergenConflicts(user.allergens, d.allergens);
    if (params.safe_only !== false && (!dietAllowed || conflicts.length > 0)) continue;

    const { distance_km, eta_minutes } = calculateEtaMinutes(
      d.prep_minutes,
      Number(row.r_lat),
      Number(row.r_lng),
      user.lat,
      user.lng
    );
    if (params.max_eta_minutes !== undefined && eta_minutes > params.max_eta_minutes) continue;

    out.push({
      ...d,
      restaurant_name: String(row.restaurant_name),
      restaurant_open: restaurantOpen,
      restaurant_city: String(row.restaurant_city),
      cuisine: String(row.cuisine),
      distance_km,
      eta_minutes,
      diet_allowed: dietAllowed,
      allergen_conflict: conflicts,
    });
  }

  out.sort((a, b) => {
    if (a.restaurant_open !== b.restaurant_open) return a.restaurant_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.price - b.price;
  });

  const limit = params.limit && params.limit > 0 ? Math.min(params.limit, 500) : 15;
  return out.slice(0, limit);
}

export function getMenu(
  user: PublicUser,
  restaurantId: string,
  options: { safe_only?: boolean } = {}
): { restaurant: RestaurantWithEta; dishes: DishWithRestaurant[] } {
  const db = getDb();
  const rRow = db.prepare("SELECT * FROM restaurants WHERE id = ?").get(restaurantId) as
    | Record<string, unknown>
    | undefined;
  if (!rRow) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", `Restaurant ${restaurantId} not found.`, 404);
  }
  const r = rowToRestaurant(rRow);
  const dishRows = db
    .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC")
    .all(restaurantId) as Record<string, unknown>[];

  const dishes: DishWithRestaurant[] = [];
  let minPrice = Infinity;
  let maxPrice = 0;
  let minPrep = 15;

  for (const row of dishRows) {
    const d = rowToDish(row);
    minPrice = Math.min(minPrice, d.price);
    maxPrice = Math.max(maxPrice, d.price);
    minPrep = Math.min(minPrep, d.prep_minutes);

    const dietAllowed = isDietAllowed(user.diet, d.veg_type, d.jain_friendly);
    const conflicts = findAllergenConflicts(user.allergens, d.allergens);
    if (options.safe_only && (!dietAllowed || conflicts.length > 0)) continue;

    const { distance_km, eta_minutes } = calculateEtaMinutes(d.prep_minutes, r.lat, r.lng, user.lat, user.lng);
    dishes.push({
      ...d,
      restaurant_name: r.name,
      restaurant_open: r.is_open,
      restaurant_city: r.city,
      cuisine: r.cuisine,
      distance_km,
      eta_minutes,
      diet_allowed: dietAllowed,
      allergen_conflict: conflicts,
    });
  }

  const { distance_km, eta_minutes } = calculateEtaMinutes(minPrep, r.lat, r.lng, user.lat, user.lng);
  return {
    restaurant: {
      ...r,
      description: r.sanitized_description,
      distance_km,
      eta_minutes,
      min_price: minPrice === Infinity ? 0 : minPrice,
      max_price: maxPrice,
      dish_count: dishRows.length,
    },
    dishes,
  };
}

export function addToCart(
  user: PublicUser,
  dishId: string,
  quantity = 1,
  mode: "add" | "set" = "add"
): CartSummary {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new GuardrailError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 50.", 400);
  }
  const db = getDb();
  const row = db
    .prepare(
      `
      SELECT d.*, r.id as r_id, r.name as r_name, r.is_open as r_open
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE d.id = ?
    `
    )
    .get(dishId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new GuardrailError("DISH_NOT_FOUND", `Dish ${dishId} not found.`, 404);
  }

  const dish = rowToDish(row);
  const restaurant = {
    id: String(row.r_id),
    name: String(row.r_name),
    is_open: Boolean(row.r_open),
  };

  // HARD GUARDRAIL IN CODE: closed restaurant, diet, and allergen enforcement
  assertDishSafeForUser(user, dish, restaurant);

  const now = new Date().toISOString();
  const existing = db
    .prepare("SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dishId) as { id: string; quantity: number } | undefined;

  if (existing) {
    const newQty = mode === "set" ? quantity : Math.min(existing.quantity + quantity, 50);
    db.prepare("UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?").run(newQty, now, existing.id);
  } else {
    db.prepare(
      "INSERT INTO cart_items (id, user_id, dish_id, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(`CI_${crypto.randomBytes(6).toString("hex")}`, user.id, dishId, quantity, now, now);
  }

  return viewCart(user);
}

export function updateCartItem(user: PublicUser, dishId: string, quantity: number): CartSummary {
  const db = getDb();
  if (quantity <= 0) {
    db.prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?").run(user.id, dishId);
    return viewCart(user);
  }
  return addToCart(user, dishId, quantity, "set");
}

export function removeFromCart(user: PublicUser, dishId: string): CartSummary {
  const db = getDb();
  db.prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?").run(user.id, dishId);
  return viewCart(user);
}

export function clearCart(user: PublicUser): CartSummary {
  const db = getDb();
  db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
  return viewCart(user);
}

function computeCartHash(userId: string, items: Array<{ dish_id: string; quantity: number; unit_price: number }>): string {
  const canonical = items
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .sort()
    .join("|");
  return crypto.createHash("sha256").update(`${userId}::${canonical}`).digest("hex").slice(0, 24);
}

export function viewCart(user: PublicUser): CartSummary {
  const db = getDb();
  const rows = db
    .prepare(
      `
      SELECT c.id as cart_item_id, c.quantity,
             d.*, r.name as r_name, r.is_open as r_open, r.lat as r_lat, r.lng as r_lng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.created_at ASC
    `
    )
    .all(user.id) as Record<string, unknown>[];

  const items: CartItemView[] = [];
  let subtotal = 0;
  let itemCount = 0;
  let maxEta = 0;

  for (const row of rows) {
    const d = rowToDish(row);
    const qty = Number(row.quantity);
    const lineTotal = Math.round(d.price * qty * 100) / 100;
    const { eta_minutes } = calculateEtaMinutes(
      d.prep_minutes,
      Number(row.r_lat),
      Number(row.r_lng),
      user.lat,
      user.lng
    );
    subtotal += lineTotal;
    itemCount += qty;
    maxEta = Math.max(maxEta, eta_minutes);

    items.push({
      id: String(row.cart_item_id),
      dish_id: d.id,
      dish_name: d.name,
      restaurant_id: d.restaurant_id,
      restaurant_name: String(row.r_name),
      restaurant_open: Boolean(row.r_open),
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      unit_price: d.price,
      quantity: qty,
      line_total: lineTotal,
      prep_minutes: d.prep_minutes,
      eta_minutes,
    });
  }

  const deliveryFee = items.length > 0 ? config.deliveryFeeInr : 0;
  const taxes = items.length > 0 ? Math.round(subtotal * 0.05) : 0;
  const total = Math.round((subtotal + deliveryFee + taxes) * 100) / 100;

  return {
    items,
    item_count: itemCount,
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: maxEta,
    delivery_address: user.address,
    user_city: user.city,
    requires_high_value_confirm: total > config.highValueThresholdInr,
    budget: user.budget,
    over_user_budget: total > user.budget,
    cart_hash: computeCartHash(user.id, items),
  };
}

export function previewOrder(user: PublicUser): OrderPreview {
  const cart = viewCart(user);
  if (cart.items.length === 0) {
    throw new GuardrailError("EMPTY_CART", "Your cart is empty. Add at least one dish before previewing.", 400);
  }

  // Re-validate every item against closed restaurants, diet, and allergens
  for (const item of cart.items) {
    assertDishSafeForUser(
      user,
      {
        id: item.dish_id,
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      {
        id: item.restaurant_id,
        name: item.restaurant_name,
        is_open: item.restaurant_open,
      }
    );
  }

  const db = getDb();
  const confirmationId = `CNF_${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlMs);

  db.prepare(
    `
    INSERT INTO order_confirmations
      (id, user_id, cart_hash, subtotal, delivery_fee, taxes, total, eta_minutes, delivery_address, requires_high_value_confirm, used, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `
  ).run(
    confirmationId,
    user.id,
    cart.cart_hash,
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    cart.eta_minutes,
    cart.delivery_address,
    cart.requires_high_value_confirm ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString()
  );

  const msg = cart.requires_high_value_confirm
    ? `Total is ₹${cart.total} (above ₹${config.highValueThresholdInr}). Please explicitly confirm this high-value order before placing it.`
    : `Ready to place your order of ₹${cart.total} (ETA ~${cart.eta_minutes} mins) to ${cart.delivery_address}. Confirm with "yes" to place it.`;

  return {
    ...cart,
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    confirmation_required_message: msg,
  };
}

export function placeOrder(
  user: PublicUser,
  confirmationId: string,
  options: { confirm_high_value?: boolean } = {}
): OrderRecord {
  if (!confirmationId || typeof confirmationId !== "string") {
    throw new GuardrailError(
      "CONFIRMATION_REQUIRED",
      "place_order requires a valid confirmation_id returned by preview_order.",
      400
    );
  }

  const db = getDb();
  const conf = db
    .prepare("SELECT * FROM order_confirmations WHERE id = ?")
    .get(confirmationId) as Record<string, unknown> | undefined;

  if (!conf || String(conf.user_id) !== user.id) {
    throw new GuardrailError(
      "INVALID_CONFIRMATION_ID",
      "Invalid confirmation_id. Call preview_order first to generate a confirmation_id for your cart.",
      400
    );
  }

  if (Boolean(conf.used)) {
    throw new GuardrailError(
      "CONFIRMATION_USED",
      "This confirmation_id has already been used. Call preview_order again for a new order.",
      400
    );
  }

  if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
    throw new GuardrailError(
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Call preview_order again to get a fresh confirmation_id.",
      400
    );
  }

  const cart = viewCart(user);
  if (cart.items.length === 0) {
    throw new GuardrailError("EMPTY_CART", "Your cart is empty.", 400);
  }

  if (cart.cart_hash !== String(conf.cart_hash)) {
    throw new GuardrailError(
      "CART_MODIFIED",
      "Your cart changed after preview_order was called. Please call preview_order again.",
      409
    );
  }

  // Re-check all guardrails atomically right before placing order
  for (const item of cart.items) {
    assertDishSafeForUser(
      user,
      {
        id: item.dish_id,
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      {
        id: item.restaurant_id,
        name: item.restaurant_name,
        is_open: item.restaurant_open,
      }
    );
  }

  // High-value guardrail (> ₹2,000 requires explicit second confirmation)
  if (cart.total > config.highValueThresholdInr && !options.confirm_high_value) {
    throw new GuardrailError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${cart.total} exceeds ₹${config.highValueThresholdInr}. Ask the user to confirm this high-value order again, then call place_order with confirm_high_value=true.`,
      400,
      { total: cart.total, threshold: config.highValueThresholdInr }
    );
  }

  const orderId = `ORD_${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const now = new Date().toISOString();
  const orderItems: OrderItemRecord[] = cart.items.map((i) => ({
    dish_id: i.dish_id,
    dish_name: i.dish_name,
    restaurant_id: i.restaurant_id,
    restaurant_name: i.restaurant_name,
    veg_type: i.veg_type,
    quantity: i.quantity,
    unit_price: i.unit_price,
    line_total: i.line_total,
    allergens: normalizeAllergens(i.allergens),
  }));

  const history = [{ status: "PLACED" as OrderStatus, at: now }];

  db.exec("BEGIN");
  try {
    const updateConf = db
      .prepare("UPDATE order_confirmations SET used = 1 WHERE id = ? AND used = 0")
      .run(confirmationId);
    if (updateConf.changes === 0) {
      throw new GuardrailError("CONFIRMATION_USED", "This confirmation_id has already been used.", 400);
    }

    db.prepare(
      `
      INSERT INTO orders
        (id, user_id, status, items_json, subtotal, delivery_fee, taxes, total, eta_minutes, delivery_address, confirmation_id, status_history_json, created_at, updated_at)
      VALUES (?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      orderId,
      user.id,
      JSON.stringify(orderItems),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      cart.eta_minutes,
      cart.delivery_address,
      confirmationId,
      JSON.stringify(history),
      now,
      now
    );

    db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return getOrder(user, orderId);
}

export function getOrder(user: PublicUser, orderId: string): OrderRecord {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId, user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new GuardrailError("ORDER_NOT_FOUND", `Order ${orderId} not found.`, 404);
  }
  return rowToOrder(row);
}

export function listOrders(user: PublicUser): OrderRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30")
    .all(user.id) as Record<string, unknown>[];
  return rows.map(rowToOrder);
}

export function cancelOrder(user: PublicUser, orderId: string): OrderRecord {
  const order = getOrder(user, orderId);
  if (order.status === "CANCELLED") return order;
  if (order.status === "OUT_FOR_DELIVERY" || order.status === "DELIVERED") {
    throw new GuardrailError(
      "CANNOT_CANCEL",
      `Order ${orderId} is already ${order.status} and cannot be cancelled.`,
      400
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  const history = [...order.status_history, { status: "CANCELLED" as OrderStatus, at: now }];
  db.prepare("UPDATE orders SET status = 'CANCELLED', status_history_json = ?, updated_at = ? WHERE id = ?").run(
    JSON.stringify(history),
    now,
    orderId
  );

  return getOrder(user, orderId);
}

export function getUsualOrderSummary(user: PublicUser): {
  dish_name: string;
  dish_id: string;
  restaurant_name: string;
  restaurant_id: string;
  count: number;
} | null {
  const orders = listOrders(user).filter((o) => o.status !== "CANCELLED");
  if (orders.length === 0) return null;
  const freq = new Map<
    string,
    { dish_name: string; dish_id: string; restaurant_name: string; restaurant_id: string; count: number }
  >();
  for (const o of orders) {
    for (const item of o.items) {
      const prev = freq.get(item.dish_id);
      if (prev) {
        prev.count += item.quantity;
      } else {
        freq.set(item.dish_id, {
          dish_id: item.dish_id,
          dish_name: item.dish_name,
          restaurant_id: item.restaurant_id,
          restaurant_name: item.restaurant_name,
          count: item.quantity,
        });
      }
    }
  }
  const sorted = Array.from(freq.values()).sort((a, b) => b.count - a.count);
  return sorted[0] || null;
}

export function getAllActiveOrdersForSimulator(): OrderRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')")
    .all() as Record<string, unknown>[];
  return rows.map(rowToOrder);
}

export function updateOrderStatusInternal(orderId: string, nextStatus: OrderStatus): OrderRecord | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const order = rowToOrder(row);
  if (order.status === "DELIVERED" || order.status === "CANCELLED") return order;
  const now = new Date().toISOString();
  const history = [...order.status_history, { status: nextStatus, at: now }];
  db.prepare("UPDATE orders SET status = ?, status_history_json = ?, updated_at = ? WHERE id = ?").run(
    nextStatus,
    JSON.stringify(history),
    now,
    orderId
  );
  const updated = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as Record<string, unknown>;
  return rowToOrder(updated);
}
