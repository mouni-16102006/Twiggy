export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export type VegType = "veg" | "egg" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const ORDER_LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  phone: string;
  password_hash: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export type PublicUser = Omit<UserRecord, "password_hash">;

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  sanitized_description: string;
  injection_flagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantWithEta extends RestaurantRecord {
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  max_price: number;
  dish_count: number;
}

export interface DishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithRestaurant extends DishRecord {
  restaurant_name: string;
  restaurant_open: boolean;
  restaurant_city: string;
  cuisine: string;
  distance_km: number;
  eta_minutes: number;
  diet_allowed: boolean;
  allergen_conflict: string[];
}

export interface CartItemView {
  id: string;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_open: boolean;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  eta_minutes: number;
}

export interface CartSummary {
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  user_city: string;
  requires_high_value_confirm: boolean;
  budget: number;
  over_user_budget: boolean;
  cart_hash: string;
}

export interface OrderPreview extends CartSummary {
  confirmation_id: string;
  expires_at: string;
  confirmation_required_message: string;
}

export interface OrderItemRecord {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: VegType;
  quantity: number;
  unit_price: number;
  line_total: number;
  allergens: string[];
}

export interface OrderRecord {
  id: string;
  user_id: string;
  status: OrderStatus;
  items: OrderItemRecord[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
  status_history: Array<{ status: OrderStatus; at: string }>;
}

export interface ChatMessageRecord {
  id: string;
  user_id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order?: OrderRecord | null;
  created_at: string;
}

export interface ToolTraceEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result_summary: string;
  ok: boolean;
  duration_ms: number;
}
