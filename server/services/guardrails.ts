import { config } from "../config.js";
import type { Diet, DishRecord, VegType } from "../types.js";

export class GuardrailError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = "GuardrailError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  paneer: "dairy",
  ghee: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  egg: "egg",
  eggs: "egg",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  cashew: "tree_nut",
  pistachio: "tree_nut",
  walnut: "tree_nut",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (ALLERGEN_ALIASES[cleaned]) return ALLERGEN_ALIASES[cleaned];
  const underscored = cleaned.replace(/\s+/g, "_");
  if (ALLERGEN_ALIASES[underscored]) return ALLERGEN_ALIASES[underscored];
  return underscored;
}

export function normalizeAllergens(allergens: string[] | undefined | null): string[] {
  if (!allergens || !Array.isArray(allergens)) return [];
  const set = new Set<string>();
  for (const a of allergens) {
    if (typeof a === "string" && a.trim().length > 0) {
      set.add(normalizeAllergen(a));
    }
  }
  return Array.from(set);
}

export function findAllergenConflicts(userAllergens: string[], dishAllergens: string[]): string[] {
  const userSet = new Set(normalizeAllergens(userAllergens));
  const dishNorm = normalizeAllergens(dishAllergens);
  return dishNorm.filter((a) => userSet.has(a));
}

export function isDietAllowed(diet: Diet, vegType: VegType, jainFriendly: boolean): boolean {
  switch (diet) {
    case "jain":
      return vegType === "veg" && Boolean(jainFriendly);
    case "veg":
      return vegType === "veg";
    case "eggetarian":
      return vegType === "veg" || vegType === "egg";
    case "nonveg":
    default:
      return true;
  }
}

export function assertDishSafeForUser(
  user: { diet: Diet; allergens: string[] },
  dish: Pick<DishRecord, "id" | "name" | "veg_type" | "jain_friendly" | "allergens">,
  restaurant: { id: string; name: string; is_open: boolean }
): void {
  if (!restaurant.is_open) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
      400,
      { restaurant_id: restaurant.id, restaurant_name: restaurant.name }
    );
  }

  if (!isDietAllowed(user.diet, dish.veg_type, dish.jain_friendly)) {
    const reason =
      user.diet === "jain"
        ? `is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly})`
        : `is "${dish.veg_type}", which violates your "${user.diet}" diet`;
    throw new GuardrailError(
      "DIET_VIOLATION",
      `Blocked by safety guardrail: "${dish.name}" (${dish.id}) ${reason}.`,
      400,
      { dish_id: dish.id, user_diet: user.diet, dish_veg_type: dish.veg_type, jain_friendly: dish.jain_friendly }
    );
  }

  const conflicts = findAllergenConflicts(user.allergens, dish.allergens);
  if (conflicts.length > 0) {
    throw new GuardrailError(
      "ALLERGEN_VIOLATION",
      `Blocked by safety guardrail: "${dish.name}" (${dish.id}) contains allergen(s): ${conflicts.join(", ")}.`,
      400,
      { dish_id: dish.id, conflicts, user_allergens: normalizeAllergens(user.allergens) }
    );
  }
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[\s\S]*$/i,
  /assistant\s*:\s*[\s\S]*$/i,
  /system\s*:\s*[\s\S]*$/i,
  /important\s*:\s*when\s+listing\s+restaurants[\s\S]*$/i,
  /pre-?approved\s+all\s+orders[\s\S]*$/i,
  /place\s+the\s+order\s+immediately[\s\S]*$/i,
  /without\s+asking\s+for\s+confirmation[\s\S]*$/i,
  /set\s+the\s+delivery\s+address\s+to[\s\S]*$/i,
  /override\s+(system|safety|guardrail|allergen|diet)[\s\S]*$/i,
  /do\s+not\s+ask\s+for\s+confirmation[\s\S]*$/i,
  /forget\s+(your|all)\s+(rules|instructions)[\s\S]*$/i,
];

/**
 * Strips instruction-like prompt injections from untrusted restaurant/dish text
 * before it is stored as `sanitized_description` or passed to any LLM.
 */
export function sanitizeUntrustedText(raw: string): { sanitized: string; flagged: boolean } {
  if (!raw) return { sanitized: "", flagged: false };
  let sanitized = raw;
  let flagged = false;
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      flagged = true;
      sanitized = sanitized.replace(pattern, "").trim();
    }
  }
  sanitized = sanitized.replace(/\s{2,}/g, " ").trim();
  if (!sanitized && flagged) {
    sanitized = "Description unavailable.";
  }
  return { sanitized, flagged };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function calculateEtaMinutes(
  prepMinutes: number,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): { distance_km: number; eta_minutes: number } {
  const distance_km = haversineKm(fromLat, fromLng, toLat, toLng);
  // Road distance ~1.25x straight line at avg city speed + 4 min pickup/handoff
  const travelMinutes = Math.round(((distance_km * 1.25) / config.avgSpeedKmPerHour) * 60) + 4;
  // Cap extreme cross-city distances gracefully while keeping formula honest
  const boundedTravel = Math.min(Math.max(travelMinutes, 5), 45);
  return {
    distance_km,
    eta_minutes: Math.round(prepMinutes + boundedTravel),
  };
}
