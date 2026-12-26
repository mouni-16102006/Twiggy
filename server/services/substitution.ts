import type { DishWithRestaurant, PublicUser } from "../types.js";
import { searchDishes } from "./commerce.js";

export interface DishAlternative {
  dish: DishWithRestaurant;
  reason: string;
  score: number;
}

export type FoodCategory =
  | "flatbread"
  | "rice"
  | "south_indian_breakfast"
  | "beverage"
  | "fast_food"
  | "italian"
  | "asian_noodles"
  | "curry_main"
  | "chaat_snack"
  | "dessert"
  | "salad_healthy"
  | "seafood_grill"
  | "other";

interface SemanticProfile {
  category: FoodCategory;
  subcategory: string;
  ingredients: string[];
  prepMethod: string;
  cuisineHint: string;
  typicalSpice: number;
}

function classifyText(text: string, cuisine = "", spice = 2): SemanticProfile {
  const t = `${text} ${cuisine}`.toLowerCase();

  if (/\b(juice|juices|milkshake|smoothie|lassi|chai|coffee|tea|drink|beverage|lime|watermelon|orange|cola|soda)\b/.test(t)) {
    return {
      category: "beverage",
      subcategory: /milkshake|smoothie|lassi/.test(t) ? "creamy_drink" : "fresh_juice",
      ingredients: ["fruit", "milk", "water"].filter((i) => t.includes(i)),
      prepMethod: "blended",
      cuisineHint: "Beverages",
      typicalSpice: 0,
    };
  }
  if (/\b(chaat|bhel|pani puri|bhel puri|dabeli|vada pav|pav bhaji|samosa)\b/.test(t)) {
    return {
      category: "chaat_snack",
      subcategory: "street_snack",
      ingredients: ["potato", "chickpea", "bread"].filter((i) => t.includes(i)),
      prepMethod: "fried_assembled",
      cuisineHint: "Street Food",
      typicalSpice: spice,
    };
  }
  if (/\b(parotta|paratha|chapati|chapathi|roti|naan|kulcha|bhature|poori|flatbread)\b/.test(t)) {
    return {
      category: "flatbread",
      subcategory: /parotta|paratha/.test(t) ? "layered_flatbread" : "indian_flatbread",
      ingredients: ["wheat", "flour", "aloo"].filter((i) => t.includes(i) || i === "wheat"),
      prepMethod: "griddled",
      cuisineHint: "North Indian",
      typicalSpice: spice,
    };
  }
  if (/\b(biryani|pulao|jeera rice|lemon rice|fried rice|khichdi|rice)\b/.test(t)) {
    return {
      category: "rice",
      subcategory: /biryani/.test(t) ? "spiced_rice" : /fried rice/.test(t) ? "stir_fried_rice" : "flavoured_rice",
      ingredients: ["rice", "paneer", "chicken", "egg", "mutton", "veg"].filter((i) => t.includes(i) || i === "rice"),
      prepMethod: /dum|biryani/.test(t) ? "dum_steamed" : "cooked_rice",
      cuisineHint: /fried rice/.test(t) ? "Chinese" : "Biryani",
      typicalSpice: spice,
    };
  }
  if (/\b(dosa|idli|uttapam|vada|upma|sambar)\b/.test(t)) {
    return {
      category: "south_indian_breakfast",
      subcategory: /dosa/.test(t) ? "crepe_dosa" : "steamed_savory",
      ingredients: ["lentil", "rice", "potato", "masala"].filter((i) => t.includes(i) || i === "rice"),
      prepMethod: "fermented_griddled",
      cuisineHint: "South Indian",
      typicalSpice: spice,
    };
  }
  if (/\b(burger|sandwich|wrap|roll|kathi|shawarma)\b/.test(t)) {
    return {
      category: "fast_food",
      subcategory: /burger|sandwich/.test(t) ? "bread_handheld" : "wrapped_roll",
      ingredients: ["bread", "chicken", "paneer", "veg"].filter((i) => t.includes(i)),
      prepMethod: "grilled",
      cuisineHint: "Street Food",
      typicalSpice: spice,
    };
  }
  if (/\b(pizza|pasta)\b/.test(t)) {
    return {
      category: "italian",
      subcategory: "baked_savory",
      ingredients: ["wheat", "cheese", "tomato"],
      prepMethod: "baked",
      cuisineHint: "Italian",
      typicalSpice: 1,
    };
  }
  if (/\b(sushi|ramen|noodle|hakka|manchurian|momo|kung pao)\b/.test(t)) {
    return {
      category: "asian_noodles",
      subcategory: "asian_savory",
      ingredients: ["noodles", "soy", "chicken", "veg"].filter((i) => t.includes(i)),
      prepMethod: "wok_tossed",
      cuisineHint: "Chinese",
      typicalSpice: spice,
    };
  }
  if (/\b(brownie|cake|custard|halwa|gulab|jamun|rasmalai|chikki|payasam|kheer|ice cream|dessert|sweet)\b/.test(t)) {
    return {
      category: "dessert",
      subcategory: /chikki/.test(t) ? "nut_sweet" : "sweet_dessert",
      ingredients: ["milk", "sugar", "chocolate", "fruit", "peanut"].filter((i) => t.includes(i)),
      prepMethod: "sweet_prepared",
      cuisineHint: "Desserts",
      typicalSpice: 0,
    };
  }
  if (/\b(salad|quinoa|sprouts|healthy)\b/.test(t)) {
    return {
      category: "salad_healthy",
      subcategory: "fresh_bowl",
      ingredients: ["greens", "paneer", "chicken", "quinoa"].filter((i) => t.includes(i)),
      prepMethod: "fresh_tossed",
      cuisineHint: "Healthy",
      typicalSpice: 1,
    };
  }
  if (/\b(paneer|dal|makhani|kadai|butter chicken|chettinad|rogan josh|kebab|tikka|curry|thali)\b/.test(t)) {
    return {
      category: "curry_main",
      subcategory: /kebab|tikka/.test(t) ? "grilled_starter" : "rich_curry",
      ingredients: ["paneer", "chicken", "mutton", "dal", "masala"].filter((i) => t.includes(i)),
      prepMethod: "simmered",
      cuisineHint: "North Indian",
      typicalSpice: spice,
    };
  }
  if (/\b(prawn|crab|fish|seafood)\b/.test(t)) {
    return {
      category: "seafood_grill",
      subcategory: "seafood_main",
      ingredients: ["seafood", "fish", "prawn", "crab"].filter((i) => t.includes(i)),
      prepMethod: "pan_seared",
      cuisineHint: "Seafood",
      typicalSpice: spice,
    };
  }

  return {
    category: "other",
    subcategory: "general",
    ingredients: [],
    prepMethod: "cooked",
    cuisineHint: cuisine || "Indian",
    typicalSpice: spice,
  };
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : inter / union;
}

function buildExplanation(target: SemanticProfile, dish: DishWithRestaurant, cand: SemanticProfile): string {
  if (target.category === "flatbread" && cand.category === "flatbread") {
    return `${dish.name} is another Indian flatbread with a similar meal accompaniment role.`;
  }
  if (target.category === "rice" && cand.category === "rice") {
    return `${dish.name} is another seasoned rice dish.`;
  }
  if (target.category === "beverage" && cand.category === "beverage") {
    return `${dish.name} is another refreshing drink.`;
  }
  if (target.category === "south_indian_breakfast" && cand.category === "south_indian_breakfast") {
    return `${dish.name} is another South Indian breakfast staple from ${dish.restaurant_name}.`;
  }
  if (target.category === "fast_food" && cand.category === "fast_food") {
    return `${dish.name} is a similar handheld savoury option.`;
  }
  if (target.category === "asian_noodles" && cand.category === "asian_noodles") {
    return `${dish.name} shares a similar Asian wok-tossed flavour profile.`;
  }
  if (target.category === "dessert" && cand.category === "dessert") {
    return `${dish.name} is another sweet dessert option.`;
  }
  return `${dish.name} shares ${cand.cuisineHint} flavours and preparation style.`;
}

/**
 * Weighted semantic substitution engine:
 * - Category (30%), Subcategory (25%), Ingredients (20%), Cuisine (10%), Prep method (10%), Spice (5%)
 * - Diet, allergens, open status, city, budget, and ETA are HARD FILTERS.
 * - Never returns unrelated categories (e.g. desserts for flatbreads or snacks for juice).
 */
export function findClosestAlternatives(
  user: PublicUser,
  requestedQuery: string,
  options: {
    cuisine?: string;
    max_price?: number;
    max_spice?: number;
    min_spice?: number;
    max_eta_minutes?: number;
    limit?: number;
  } = {}
): DishAlternative[] {
  const safePool = searchDishes(user, {
    max_price: options.max_price,
    max_spice: options.max_spice,
    min_spice: options.min_spice,
    max_eta_minutes: options.max_eta_minutes,
    safe_only: true,
    open_only: true,
    limit: 500,
  });

  if (safePool.length === 0) return [];

  const target = classifyText(requestedQuery, options.cuisine || "", options.min_spice ?? 2);

  // Compatible category pairs when exact category has few/zero dishes
  const COMPATIBLE: Record<FoodCategory, FoodCategory[]> = {
    flatbread: ["flatbread"],
    rice: ["rice"],
    south_indian_breakfast: ["south_indian_breakfast"],
    beverage: ["beverage"],
    fast_food: ["fast_food", "chaat_snack", "curry_main"],
    italian: ["italian", "fast_food", "curry_main"],
    asian_noodles: ["asian_noodles", "rice"],
    curry_main: ["curry_main", "flatbread"],
    chaat_snack: ["chaat_snack", "fast_food"],
    dessert: ["dessert"],
    salad_healthy: ["salad_healthy", "south_indian_breakfast"],
    seafood_grill: ["seafood_grill", "curry_main"],
    other: ["curry_main", "rice", "south_indian_breakfast", "chaat_snack"],
  };

  const allowedCategories = new Set(COMPATIBLE[target.category]);

  const scored: DishAlternative[] = [];
  for (const dish of safePool) {
    const cand = classifyText(dish.name, dish.cuisine, dish.spice_level);
    if (!allowedCategories.has(cand.category)) continue;

    const categorySim = cand.category === target.category ? 1.0 : 0.45;
    const subSim = cand.subcategory === target.subcategory ? 1.0 : cand.category === target.category ? 0.5 : 0.2;
    const ingSim = jaccard(target.ingredients, cand.ingredients);
    const cuisineSim = cand.cuisineHint.toLowerCase() === target.cuisineHint.toLowerCase() ? 1.0 : 0.2;
    const prepSim = cand.prepMethod === target.prepMethod ? 1.0 : 0.2;
    const spiceSim = 1 - Math.min(Math.abs(dish.spice_level - target.typicalSpice), 5) / 5;

    const score =
      0.30 * categorySim +
      0.25 * subSim +
      0.20 * ingSim +
      0.10 * cuisineSim +
      0.10 * prepSim +
      0.05 * spiceSim;

    scored.push({
      dish,
      reason: buildExplanation(target, dish, cand),
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score || b.dish.rating - a.dish.rating);
  return scored.slice(0, options.limit || 3);
}
