export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  budget: number;
}

export interface CartItem {
  id: string;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  eta_minutes: number;
}

export interface CartSummary {
  items: CartItem[];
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
}

export interface OrderPreview extends CartSummary {
  confirmation_id: string;
  expires_at: string;
  confirmation_required_message: string;
}

export interface OrderRecord {
  id: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    dish_name: string;
    restaurant_name: string;
    quantity: number;
    line_total: number;
  }>;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  created_at: string;
  updated_at: string;
  status_history: Array<{ status: OrderStatus; at: string }>;
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result_summary: string;
  ok: boolean;
  duration_ms: number;
}

export interface DishRecommendation {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  price: number;
  eta_minutes: number;
  rating: number;
  reason?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls?: ToolTrace[];
  preview?: OrderPreview | null;
  order?: OrderRecord | null;
  recommendations?: DishRecommendation[];
}
