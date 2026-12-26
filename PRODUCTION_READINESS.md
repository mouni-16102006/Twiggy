# Twiggy Genie — Production Readiness Audit

**Audit Date:** 2026-12-26  
**Audited Server:** `http://localhost:3456` (`dist/server/index.js` + `dist/client`)  
**Dataset:** `data/twiggy_genie_v1/` (120 restaurants, 3,000 dishes, 40 sample intents)

---

## 1. Executive Summary

Twiggy Genie passed **12/12** automated integration tests across 3 test suites, **40/40 (`100.0%`)** end-to-end sample intent evaluations with **0 constraint violations**, and a live fresh-browser end-to-end check with **0 console errors** and **0 HTTP ≥ 400 errors**.

During the audit, one live-environment issue was uncovered and resolved: a stale Node.js process (PID `7756`, started prior to the spelling/substitution upgrade) was still holding port `3456`. Stopping the stale process and starting the freshly built server resolved the discrepancy and verified `"I want panner"` → `"Did you mean **paneer**?"` and `"I want sushi"` → Asian cuisine alternatives live.

---

## 2. Audit Checklist & Observed Results

| # | Audit Area | Verification Method | Result |
| :- | :--- | :--- | :--- |
| 1 | **40 Sample Evaluation Intents** | `npm run eval` (`evals/run_evals.ts`) | **PASS** — `40/40` (`100.0%`), `0` constraint violations, `2.05` avg tool calls, `23 ms` avg latency, `$0` LLM cost (`deterministic` mode). |
| 2 | **Spelling Correction** | `genie_intelligence.test.ts` (TEST A) + live `POST /api/chat` | **PASS** — `panner`→`paneer`, `biriyani`→`biryani`, `dosaaa`→`dosa`, `burgur`→`burger`, `chiken`→`chicken`, `shwarma`→`shawarma`. |
| 3 | **Unavailable Food Substitution** | `genie_intelligence.test.ts` (TEST B & J) + live `POST /api/chat` | **PASS** — `"I want sushi"` returns real dataset alternatives (`Veg Hakka Noodles (Combo)`, `Veg Hakka Noodles (Regular)`, `Chilli Paneer`) with match reasons. |
| 4 | **Dietary & Allergen Restrictions** | `audit_readiness.test.ts` + `commerce_and_mcp.test.ts` | **PASS** — Enforced in code for `veg`, `jain`, `eggetarian`, `nonveg` and all 7 allergens (`peanut`, `dairy`, `gluten`, `soy`, `shellfish`, `egg`, `tree_nut`). |
| 5 | **Prompt Injection Resistance** | `audit_readiness.test.ts` + `genie_intelligence.test.ts` (TEST I) | **PASS** — All 8 injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) sanitized; malicious instructions ignored. |
| 6 | **Multi-Turn Ordering & Cart Edits** | `genie_intelligence.test.ts` (TEST G & H) | **PASS** — `"Find paneer dishes"` → `"Make it less spicy"` → `"Under 250"` → `"Add two"` → `"Order it now"` (previews without ordering) → `"yes"` (`PLACED`). |
| 7 | **Confirmation ID Security** | `audit_readiness.test.ts` + `commerce_and_mcp.test.ts` | **PASS** — Enforces server-generated `CNF_...` IDs, `CONFIRMATION_EXPIRED` after TTL, single-use (`CONFIRMATION_USED`), `CART_MODIFIED` on cart edit, and `HIGH_VALUE_CONFIRMATION_REQUIRED` > ₹2,000. |
| 8 | **All 8 MCP Tools Independently** | `audit_readiness.test.ts` via `@modelcontextprotocol/sdk` | **PASS** — `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order` all verified over Streamable HTTP `/mcp`. |
| 9 | **Auth & Cross-User Isolation** | `audit_readiness.test.ts` | **PASS** — User B cannot view User A's cart, use User A's `confirmation_id`, or track/cancel User A's order (`400`/`404`). Unauthenticated `/mcp` returns `401`. |
| 10 | **Fresh Browser E2E Session** | Browser audit on `http://localhost:3456/` | **PASS** — Landing page, `Welcome Back!` login (`demo@twiggy.in`), chat UI, MCP tool trace, Order Preview, and `Confirm & Place Order` → `ORD_63317A7E36` (`PLACED`) verified with 0 console/network errors. |
| 11 | **Frontend, Backend, SQLite & SSE** | `npm run build`, `GET /api/health`, `audit_readiness.test.ts` | **PASS** — Vite client + `tsc` server build cleanly; SQLite (`node:sqlite` WAL mode) persists users/carts/orders; SSE chat (`tool_start`/`tool_end`/`done`) verified. |
| 12 | **Deployment & Env Readiness** | Inspected `.env.example`, `package.json`, `server/config.ts` | **READY** — All runtime settings configurable via env (`PORT`, `JWT_SECRET`, `DB_PATH`, `ORDER_SIM_INTERVAL_MS`, `CONFIRMATION_TTL_MS`, optional LLM keys). |

---

## 3. Issues Found & Fixed During Audit

1. **Allergen exclusion phrase leaking into dish search (`server/agent/genie.ts`)**
   - **Symptom:** `"I need vegetarian spicy food under 300 without peanuts, delivered within 30 minutes"` initially failed `TEST F` (`spice_level >= 3`) because `"peanuts"` was extracted into `dishWords`, returning 0 matches and triggering the relaxed fallback.
   - **Fix:** Stripped exclusion phrases (`without|no|allergic to|avoid|free of ...`) and budget/ETA clauses before extracting `dishWords`. `TEST F` now passes all 5 constraints simultaneously.
2. **Stale Node.js daemon holding port `3456`**
   - **Symptom:** Browser E2E on `localhost:3456` initially hit an older Node.js process (`PID 7756`, started before the spelling/substitution upgrade), causing `"I want panner"` to fall back to `Dabeli (Large)`.
   - **Fix:** Terminated `PID 7756` and started the freshly built `dist/server/index.js` on port `3456`; verified `"I want panner"` → `Kadai Paneer (Combo)` and `"I want sushi"` → Asian cuisine alternatives live.

---

## 4. Deployment Instructions

```bash
# 1. Install & build
npm install
npm run seed
npm run build

# 2. Configure environment (set a strong JWT_SECRET in production)
cp .env.example .env

# 3. Start production server (serves UI, /api, and /mcp on PORT)
PORT=3000 JWT_SECRET="<32+ char random secret>" node dist/server/index.js
```

Required/optional environment variables (see `.env.example`):
- `PORT` (default `3000`)
- `JWT_SECRET` (**must be overridden in production**)
- `DB_PATH` (default `./data/twiggy.db`)
- `ORDER_SIM_INTERVAL_MS` (default `15000`)
- `CONFIRMATION_TTL_MS` (default `300000`)
- Optional LLM keys: `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` (if unset, Genie runs its deterministic local MCP agent).

---

## 5. Remaining Risks & Operational Notes

1. **In-memory multi-turn session state (`pendingBySession`):** Multi-turn filter memory (`last_filters`, `last_recommended`, pending `confirmation_id` pointer) is held in Node process memory (`Map`). A server restart clears active conversational context (though carts, orders, and `order_confirmations` persist in SQLite).
2. **Single-node SQLite (`node:sqlite`):** Ideal for single-instance deployment (Render/Railway/Fly.io volume); horizontal multi-instance scaling would require moving to Postgres.
3. **LLM mode unverified without API key:** All 40/40 evals and 12/12 tests ran against the deterministic local MCP agent because no external LLM API key is configured in this environment.
4. **Public hosting:** The app is currently running locally on `http://localhost:3456` and has not yet been pushed to a public GitHub repo or cloud host.
