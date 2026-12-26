import type { CartSummary, Diet, OrderPreview, OrderRecord, UserProfile } from "./types";

const TOKEN_KEY = "twiggy_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, { ...init, headers });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export async function login(email: string, password: string): Promise<{ user: UserProfile; token: string }> {
  return apiFetch("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function signup(payload: {
  email: string;
  password: string;
  name: string;
  phone: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  budget: number;
}): Promise<{ user: UserProfile; token: string }> {
  return apiFetch("/auth/signup", { method: "POST", body: JSON.stringify(payload) });
}

export async function getMe(): Promise<{
  user: UserProfile;
  usual: { dish_name: string; restaurant_name: string; count: number } | null;
}> {
  return apiFetch("/auth/me");
}

export async function updateProfile(payload: Partial<UserProfile>): Promise<{ user: UserProfile }> {
  return apiFetch("/auth/profile", { method: "PATCH", body: JSON.stringify(payload) });
}

export async function fetchCart(): Promise<{ cart: CartSummary }> {
  return apiFetch("/cart");
}

export async function updateCartQty(dishId: string, quantity: number): Promise<{ cart: CartSummary }> {
  return apiFetch(`/cart/items/${dishId}`, { method: "PATCH", body: JSON.stringify({ quantity }) });
}

export async function clearCartApi(): Promise<{ cart: CartSummary }> {
  return apiFetch("/cart", { method: "DELETE" });
}

export async function previewOrderApi(): Promise<{ preview: OrderPreview }> {
  return apiFetch("/orders/preview", { method: "POST" });
}

export async function placeOrderApi(
  confirmation_id: string,
  confirm_high_value = false
): Promise<{ order: OrderRecord }> {
  return apiFetch("/orders", {
    method: "POST",
    body: JSON.stringify({ confirmation_id, confirm_high_value }),
  });
}

export async function fetchOrders(): Promise<{ orders: OrderRecord[] }> {
  return apiFetch("/orders");
}

export async function cancelOrderApi(orderId: string): Promise<{ order: OrderRecord }> {
  return apiFetch(`/orders/${orderId}/cancel`, { method: "POST" });
}
