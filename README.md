

<img src="https://readme-typing-svg.demolab.com?font=Inter&weight=600&size=20&pause=1200&color=F07836&center=true&vCenter=true&width=700&lines=Discover.+Personalize.+Order.+Enjoy.;Your+cravings%2C+understood+by+AI.;A+smarter+way+to+order+food." alt="Twiggy Genie animated tagline"/>

**A conversational food-ordering experience powered by AI, structured tools, and personalized food preferences.**

<br/>

<img src="https://img.shields.io/badge/AI%20Powered-F07836?style=for-the-badge" alt="AI Powered"/>
<img src="https://img.shields.io/badge/MCP-Integrated-8B5CF6?style=for-the-badge" alt="MCP Integrated"/>
<img src="https://img.shields.io/badge/React-TypeScript-3178C6?style=for-the-badge&logo=react" alt="React and TypeScript"/>

</div>

---

## 🍽️ Meet Twiggy Genie

Twiggy Genie is an AI-assisted food-ordering application that lets users describe what they want in natural language. The experience brings restaurant discovery, menu exploration, cart actions, order confirmation, and order tracking into a conversational interface.

> **Tell Genie what you're craving. Let the assistant help you find it.**

## ✨ Highlights

- **Conversational food discovery** — search for dishes and restaurants using natural-language requests.
- **Restaurant and menu exploration** — browse the restaurant and dish catalogue.
- **Dietary preferences** — apply supported food preferences and restrictions.
- **Cart and checkout workflow** — review items and confirm an order before placement.
- **Order tracking** — follow the order through its supported lifecycle.
- **Voice input** — use browser speech input where supported.
- **MCP integration** — expose structured application actions to the AI agent.
- **Validation and guardrails** — validate order actions and configured constraints.

## 🌐 Live Deployment & Public MCP Endpoint

- **Live Genie Web App:** https://twiggy-wine-alpha.vercel.app
- **Public Remote MCP Endpoint (Streamable HTTP):** `https://twiggy-wine-alpha.vercel.app/mcp`
- **Demo Web Login:** `demo@twiggy.in` / `twiggy123` (Veg, Bengaluru, ₹500 budget)

### 1. Obtain a Bearer Token (`POST /api/eval/token`)

Every request creates a fresh isolated user with the submitted profile and returns `{"token": "..."}`:

```bash
curl -X POST https://twiggy-wine-alpha.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "<jwt_bearer_token>"
}
```

### 2. Connect a Real MCP Client (`/mcp`)

Point **MCP Inspector**, **Claude Desktop**, or **Cursor** to the Streamable HTTP endpoint:
- **URL:** `https://twiggy-wine-alpha.vercel.app/mcp` *(or `http://localhost:3000/mcp` locally)*
- **Header:** `Authorization: Bearer <token>`

Exposed MCP tools (8): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns `confirmation_id`), `place_order` (requires `confirmation_id`), `track_order`, `cancel_order`.

## 🛵 Order journey

<div align="center">
<img src="assets/order-flow.svg" alt="Order journey: Placed, Accepted, Preparing, Out for delivery, Delivered" width="100%"/>
</div>

## 🧠 How it works

1. The user describes a food request in the web application.
2. The AI layer interprets the request and selects an appropriate structured tool.
3. The MCP server communicates with the commerce API.
4. The API validates the request and reads or updates application data.
5. The result is returned to the assistant and shown in the interface.
6. Order placement follows the application's confirmation flow.

## 🏗️ Architecture

```mermaid
flowchart TD
    U["User"] --> UI["Twiggy Genie Web App"]
    UI --> AI["Conversational AI Layer"]
    AI --> MCP["MCP Server"]
    MCP --> API["Commerce API"]
    API --> DB[("Application Database")]
    API --> CAT["Restaurant & Menu Catalogue"]
    API --> CART["Cart & Orders"]
    CART --> TRACK["Order Status"]
    TRACK --> UI
```

## 🧰 Technology

| Area | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Styling | Tailwind CSS |
| Backend | Node.js, Express |
| Data | SQLite |
| AI integration | Model Context Protocol (MCP) |
| Validation | Zod |
| Communication | REST, Streamable HTTP, Server-Sent Events |
| Voice | Web Speech API |

## 🚀 Run locally

### Prerequisites

- Node.js and npm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/mouni-16102006/Twiggy.git
cd Twiggy
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Copy the example environment file:

**Windows PowerShell**
```powershell
Copy-Item .env.example .env
```

**macOS / Linux**
```bash
cp .env.example .env
```

Set optional provider credentials only if required by your chosen AI configuration. Check `.env.example` for the exact variable names.

### 4. Seed and run

```bash
npm run seed
npm run build
npm start
```

Open the local URL printed by the application. If the project uses the default configuration, this may be `http://localhost:3000`.

### Development

Use the scripts defined in `package.json`. For example:

```bash
npm run dev
```

## 🧪 Tests & Evals

Run the automated integration tests and 40-intent evaluation script:

```bash
npm test      # 24/24 tests passing across 4 suites
npm run eval  # 40/40 intents (100.0% task success, 0 violations, 1.98 avg tool calls, 23ms avg latency)
```

### Feature Status

| Requirement | Status | Implementation |
| :--- | :--- | :--- |
| M1 Auth & Profile | Complete | Strong-password signup, `scrypt` hashing, HMAC-SHA256 Bearer tokens, `POST /api/eval/token` |
| M2 Commerce API | Complete | 120 restaurants, 3,000 dishes, filters, Haversine ETA, closed-restaurant blocking, order simulator |
| M3 MCP Server (`/mcp`) | Complete | Streamable HTTP, per-user Bearer auth, all 8 Zod-typed tools, `confirmation_id` enforcement |
| M4 Genie Agent | Complete | Multi-turn edits, clarifying questions, spelling correction, semantic substitution, preview gate |
| M5 Code Guardrails | Complete | Diet (`veg`/`jain`/`eggetarian`/`nonveg`), 7 allergens, >₹2,000 double confirm, injection sanitizer |
| M6 Evals | Complete | `evals/run_evals.ts` (40/40 intents, 0 violations, 23ms avg latency) |
| G1–G3 & Bonus | Complete | SSE streaming tool traces, `"my usual"` memory, live SSE order tracking, voice input, Hinglish |

## 🤖 AI Usage Log

- Used an AI coding assistant during development to scaffold TypeScript boilerplate, generate the food hero illustrations, design the 24-case integration/regression test suites, and iterate on eval failure #5 (`"order 10 paneer biryanis for the office"`) and multi-turn edge cases (`"peanut allergy"` exclusion parsing and `₹2,500` comma handling).
- All safety guardrails (`guardrails.ts`), `confirmation_id` transactions (`commerce.ts`), MCP schemas (`server/mcp/server.ts`), and 24/24 + 40/40 automated verifications were directly executed and verified against the running codebase.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram, data model, and trade-offs, and [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) for the full audit report.

## 🔐 Responsible ordering

Twiggy's ordering workflow is designed around validation and explicit confirmation. Dietary and allergen handling depends on the data supplied by the menu and the application's configured rules. Users should always verify important dietary information with the restaurant.

## 📁 Repository layout

```text
Twiggy/
├── client/       # Web application
├── server/       # API and MCP server
├── data/         # Seed data
├── evals/        # Evaluation suite
├── assets/       # README illustrations
├── README.md
└── package.json
```

## 👩‍💻 Author

<div align="center">

**Mounisha P**

AI & Data Science Engineering Student · AI Developer · Full-Stack Enthusiast

<a href="https://github.com/mouni-16102006">
<img src="https://img.shields.io/badge/GitHub-mouni--16102006-181717?style=for-the-badge&logo=github" alt="GitHub profile"/>
</a>

<br/><br/>

*Built with curiosity, code, and a love for making everyday experiences smarter.*

</div>
