# Twiggy Genie — Commerce API, Remote MCP Server & AI Web Agent

Twiggy Genie is a full-stack AI food-ordering platform seeded with **120 restaurants and 3,000 dishes** across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). It exposes:

1. **Twiggy Commerce API (`/api/*`)**: Strong-password auth, user diet/allergen/budget/contact profiles, distance-aware ETA search, cart management, confirmation-gated ordering, and a live order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
2. **Remote Streamable HTTP MCP Server (`/mcp`)**: Per-user authenticated MCP server with typed Zod schemas for `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
3. **Genie Web App (`client/`)**: Streaming SSE chat with collapsible MCP tool-call traces, clickable food recommendation cards, interactive order confirmation cards, live cart sidebar, live order status SSE updates, one-click **Veg / Veg & Non-Veg / Jain** switcher, preference memory (`"your usual"`), and Web Speech voice input.

---

## Quick Start

```bash
npm install
npm run seed        # Seeds data/twiggy.db from data/twiggy_genie_v1/
npm run build       # Builds client (dist/client) and server (dist/server)
npm start           # Starts server on http://localhost:3000
```

For local development with hot reload:
```bash
npm run dev         # Terminal 1: API + MCP server on :3000
npm run dev:client  # Terminal 2: Vite React UI on :5173 (proxies /api and /mcp)
```

Optional LLM mode: set `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` in `.env` (see `.env.example`). When no API key is set, Genie runs its deterministic MCP tool-calling engine.

---

## Getting a Test Token & Connecting to `/mcp`

### Automated Eval / Test Token Contract

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Returns:
```json
{
  "token": "<jwt_bearer_token>",
  "user": { "id": "U_EVAL_...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
}
```

### Connecting MCP Inspector / Cursor / Claude Desktop

Point your MCP client to the Streamable HTTP endpoint `http://localhost:3000/mcp` with header:
```
Authorization: Bearer <token>
```

---

## Guardrails Enforced in Code

- **Diet & Allergen Enforcement**: `addToCart`, `previewOrder`, and `placeOrder` validate every dish against the user's `diet` (`veg`, `jain`, `eggetarian`, `nonveg`) and normalized `allergens` (`peanut`, `dairy`, `gluten`, `soy`, `shellfish`, `egg`, `tree_nut`). Violations throw `DIET_VIOLATION` / `ALLERGEN_VIOLATION` in both REST and MCP.
- **Closed Restaurant Blocking**: Restaurants with `is_open: false` cannot accept cart additions or orders (`RESTAURANT_CLOSED`).
- **Confirmation Gate (`confirmation_id`)**: `place_order` requires an unused, unexpired `confirmation_id` from `preview_order` whose `cart_hash` matches the current cart.
- **High-Value Double Confirmation (> ₹2,000)**: Orders exceeding ₹2,000 require `confirm_high_value: true` after a second explicit user confirmation.
- **Prompt Injection Sanitization**: Restaurant descriptions are sanitized on ingestion and before MCP/API output (`injection_flagged: true` when stripped).
- **Food Spelling & Weighted Semantic Substitution**: Preserves valid Indian food names (`chapati`, `parotta`, `biryani`, `juice`) while correcting typos (`panner` → `paneer`, `burgur` → `burger`, `chiken` → `chicken`, `dosaaa` → `dosa`), and ranks unavailable-dish alternatives by category, subcategory, ingredients, cuisine, prep method, and spice without suggesting unrelated categories.

---

## Tests & Evals

Run integration and regression tests (**23/23** passing across 4 suites: MCP Streamable HTTP, per-user isolation, diet/allergen/closed-restaurant guardrails, prompt injection sanitization, `confirmation_id` expiration & cart-change invalidation, > ₹2,000 double confirmation, spelling correction, weighted semantic substitution, and order lifecycle):

```bash
npm test
```

Run the 40-intent end-to-end eval suite (`evals/run_evals.ts`):

```bash
npm run eval
```

### Latest Eval Results (`evals/latest_report.json`)

| Metric | Value |
| --- | --- |
| Intents evaluated | 40 / 40 |
| Mode | `deterministic` (local MCP tool-calling engine) |
| Task success | 40 / 40 (`100.0%`) |
| Constraint violations | `0` |
| Avg tool calls per intent | `1.98` |
| Avg latency | `24 ms` |
| Total LLM cost | `$0` |

**Eval iteration note:** On the initial run (39/40), intent #5 (`"order 10 paneer biryanis for the office"` in Pune) failed because no single dish in Pune contained both `"paneer"` and `"biryani"` in its name, causing `searchDishes` to return 0 results and ask a clarifying question instead of building the high-value cart. Adding a per-token fallback in `server/agent/genie.ts` resolved it and brought task success to 40/40 with 0 violations.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system design details and [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) for the full production audit report.
