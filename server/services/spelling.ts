import { getDb } from "../db/database.js";

export interface SpellingCorrection {
  from: string;
  to: string;
}

export interface SpellingResult {
  original: string;
  corrected: string;
  corrections: SpellingCorrection[];
}

/**
 * Valid food terms (Indian & international) that must NEVER be altered by fuzzy matching.
 */
const VALID_FOOD_WORDS = new Set([
  "paneer", "biryani", "dosa", "idli", "vada", "uttapam", "upma", "sambar", "rasam",
  "parotta", "paratha", "chapati", "chapathi", "roti", "naan", "kulcha", "bhature", "poori", "puri",
  "pulao", "khichdi", "rice", "jeera", "lemon", "fried", "noodles", "hakka", "manchurian", "schezwan",
  "momo", "momos", "chaat", "bhel", "pani", "pav", "bhaji", "dabeli", "samosa", "pakora", "kachori",
  "tikka", "masala", "kadai", "makhani", "dal", "chole", "rajma", "korma", "curry", "thali",
  "kebab", "kabab", "tandoori", "shawarma", "roll", "kathi", "wrap", "sandwich", "burger", "pizza",
  "pasta", "sushi", "ramen", "salad", "quinoa", "bowl", "sprouts", "chicken", "mutton", "lamb",
  "fish", "prawn", "prawns", "crab", "seafood", "egg", "eggs", "chettinad", "hyderabadi", "mysore",
  "rava", "millet", "aloo", "gobi", "palak", "chilli", "kung", "pao", "grilled", "rogan", "josh",
  "dessert", "desserts", "sweet", "cake", "brownie", "chocolate", "custard", "fruit", "halwa",
  "gulab", "jamun", "rasmalai", "payasam", "kheer", "chikki", "peanut", "ice", "cream",
  "juice", "juices", "milkshake", "milkshakes", "smoothie", "smoothies", "lassi", "chai", "tea",
  "coffee", "beverage", "beverages", "drink", "drinks", "lime", "watermelon", "orange", "mango",
  "dum", "combo", "regular", "large", "special", "veg", "nonveg", "jain", "egg",
]);

const KNOWN_MISSPELLINGS: Record<string, string> = {
  panner: "paneer",
  panneer: "paneer",
  paner: "paneer",
  biriyani: "biryani",
  briyani: "biryani",
  biriyanis: "biryani",
  biryanis: "biryani",
  dosaa: "dosa",
  dosaaa: "dosa",
  dosai: "dosa",
  thosai: "dosa",
  burgur: "burger",
  burgar: "burger",
  barger: "burger",
  chiken: "chicken",
  chikn: "chicken",
  chicke: "chicken",
  shwarma: "shawarma",
  shawrma: "shawarma",
  shawerma: "shawarma",
  idly: "idli",
  pulav: "pulao",
  pulaov: "pulao",
  tika: "tikka",
  masla: "masala",
  massala: "masala",
  noodels: "noodles",
  noodls: "noodles",
  manchuriyan: "manchurian",
  paav: "pav",
  bhajji: "bhaji",
  parata: "paratha",
  naaan: "naan",
  samosaa: "samosa",
  pizaa: "pizza",
  pizzza: "pizza",
  sandwhich: "sandwich",
  sandwitch: "sandwich",
};

const STOP_WORDS = new Set([
  "i", "want", "need", "order", "get", "me", "a", "an", "the", "some", "something",
  "please", "pls", "plz", "for", "with", "without", "no", "not", "and", "or", "in",
  "under", "below", "within", "max", "less", "more", "than", "make", "it", "two",
  "one", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "add",
  "show", "find", "search", "food", "dish", "dishes", "eat", "hungry", "craving",
  "spicy", "mild", "light", "veg", "vegetarian", "nonveg", "jain", "eggetarian",
  "delivered", "arrives", "arrive", "minutes", "minute", "mins", "min", "from",
  "now", "today", "dinner", "lunch", "breakfast", "snack", "office", "home",
  "chahiye", "khana", "bhook", "lagi", "hai", "kuch", "acha", "teekha", "ek", "do",
]);

let cachedVocab: Set<string> | null = null;

function getDishVocabulary(): Set<string> {
  if (cachedVocab) return cachedVocab;
  const vocab = new Set<string>(VALID_FOOD_WORDS);
  try {
    const db = getDb();
    const rows = db.prepare("SELECT DISTINCT name FROM dishes").all() as Array<{ name: string }>;
    for (const r of rows) {
      for (const tok of r.name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)) {
        if (tok.length >= 3) vocab.add(tok);
      }
    }
    const cuisines = db.prepare("SELECT DISTINCT cuisine FROM restaurants").all() as Array<{ cuisine: string }>;
    for (const c of cuisines) {
      for (const tok of c.cuisine.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)) {
        if (tok.length >= 3) vocab.add(tok);
      }
    }
  } catch {
    // DB not initialized yet
  }
  cachedVocab = vocab;
  return vocab;
}

export function resetSpellingCache(): void {
  cachedVocab = null;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function collapseRepeats(word: string): string {
  return word.replace(/([a-z])\1{2,}/g, "$1");
}

export function correctFoodSpelling(input: string): SpellingResult {
  const vocab = getDishVocabulary();
  const corrections: SpellingCorrection[] = [];
  const tokens = input.split(/(\s+)/);

  const correctedTokens = tokens.map((rawTok) => {
    if (/^\s+$/.test(rawTok)) return rawTok;
    const match = rawTok.match(/^([^a-zA-Z]*)([a-zA-Z]+)([^a-zA-Z]*)$/);
    if (!match) return rawTok;
    const [, prefix, word, suffix] = match;
    const rawLower = word.toLowerCase();
    const collapsed = collapseRepeats(rawLower);

    if (STOP_WORDS.has(rawLower) || rawLower.length < 3) {
      return rawTok;
    }

    // 1. Preserve valid food names (exact or plural) BEFORE any fuzzy matching
    if (VALID_FOOD_WORDS.has(rawLower) || (rawLower.endsWith("s") && VALID_FOOD_WORDS.has(rawLower.slice(0, -1)))) {
      return rawTok;
    }

    // 2. Direct misspelling dictionary
    if (KNOWN_MISSPELLINGS[rawLower] || KNOWN_MISSPELLINGS[collapsed]) {
      const target = KNOWN_MISSPELLINGS[rawLower] || KNOWN_MISSPELLINGS[collapsed];
      if (target !== rawLower) {
        corrections.push({ from: word, to: target });
      }
      return `${prefix}${target}${suffix}`;
    }

    // 3. Exact dataset vocabulary match
    if (vocab.has(rawLower) || (rawLower.endsWith("s") && vocab.has(rawLower.slice(0, -1)))) {
      return rawTok;
    }
    if (collapsed !== rawLower && vocab.has(collapsed)) {
      corrections.push({ from: word, to: collapsed });
      return `${prefix}${collapsed}${suffix}`;
    }

    // 4. High-confidence fuzzy match only when exact match fails
    let bestWord: string | null = null;
    let bestDist = Infinity;
    const maxAllowed = collapsed.length <= 5 ? 1 : 2;

    for (const candidate of vocab) {
      if (Math.abs(candidate.length - collapsed.length) > maxAllowed) continue;
      // Require same starting character and minimum length similarity to avoid false swaps like chapati -> chaat
      if (candidate[0] !== collapsed[0]) continue;
      if (collapsed.length >= 6 && Math.abs(candidate.length - collapsed.length) > 1) continue;
      const dist = levenshtein(collapsed, candidate);
      if (dist <= maxAllowed && dist < bestDist) {
        bestDist = dist;
        bestWord = candidate;
      }
    }

    if (bestWord && bestWord !== rawLower) {
      corrections.push({ from: word, to: bestWord });
      return `${prefix}${bestWord}${suffix}`;
    }

    return rawTok;
  });

  return {
    original: input,
    corrected: correctedTokens.join(""),
    corrections,
  };
}
