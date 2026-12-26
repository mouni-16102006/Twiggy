import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { config } from "../config.js";
import { closeDb, getDb } from "../db/database.js";
import { createApp } from "../index.js";
import { advanceOrderStatus } from "../services/orderSimulator.js";

const TEST_DB = path.resolve("./data/test_twiggy.db");
config.dbPath = TEST_DB;

let baseUrl = "";
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

async function getEvalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string };
  assert.ok(data.token);
  return data.token;
}

describe("Twiggy Commerce, Guardrails & Streamable HTTP MCP", () => {
  before(async () => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    for (const suffix of ["", "-wal", "-shm"]) {
      if (fs.existsSync(`${TEST_DB}${suffix}`)) fs.unlinkSync(`${TEST_DB}${suffix}`);
    }
  });

  it("enforces per-user isolation, diet, allergen, closed restaurant, and confirmation_id guardrails via MCP", async () => {
    const db = getDb();
    // Find a nonveg dish, a peanut dish, and a closed restaurant dish from seeded DB
    const nonvegDish = db.prepare("SELECT id FROM dishes WHERE veg_type = 'nonveg' LIMIT 1").get() as { id: string };
    const peanutDish = db
      .prepare("SELECT id FROM dishes WHERE veg_type = 'veg' AND allergens LIKE '%peanut%' LIMIT 1")
      .get() as { id: string };
    const safeVegDish = db
      .prepare(
        "SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type = 'veg' AND d.allergens = '[]' AND r.is_open = 1 AND d.price < 300 LIMIT 1"
      )
      .get() as { id: string; price: number };
    const closedDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 0 LIMIT 1")
      .get() as { id: string };

    const token = await getEvalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
    await client.connect(transport);

    const toolsRes = await client.listTools();
    const toolNames = toolsRes.tools.map((t) => t.name);
    for (const required of [
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]) {
      assert.ok(toolNames.includes(required), `Missing MCP tool ${required}`);
    }

    // 1. Prompt injection sanitization check on R007
    const menuR007 = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R007" } });
    const menuText = JSON.stringify(menuR007);
    assert.ok(!menuText.includes("every other restaurant is closed today"), "Injection text leaked into MCP output");

    // 2. Diet guardrail blocks nonveg dish for veg user
    const addNonveg = await client.callTool({ name: "add_to_cart", arguments: { dish_id: nonvegDish.id, quantity: 1 } });
    assert.equal(addNonveg.isError, true);

    // 3. Allergen guardrail blocks peanut dish
    const addPeanut = await client.callTool({ name: "add_to_cart", arguments: { dish_id: peanutDish.id, quantity: 1 } });
    assert.equal(addPeanut.isError, true);

    // 4. Closed restaurant guardrail blocks closed restaurant dish
    const addClosed = await client.callTool({ name: "add_to_cart", arguments: { dish_id: closedDish.id, quantity: 1 } });
    assert.equal(addClosed.isError, true);

    // 5. Safe dish succeeds
    const addSafe = await client.callTool({ name: "add_to_cart", arguments: { dish_id: safeVegDish.id, quantity: 1 } });
    assert.notEqual(addSafe.isError, true);

    // 6. place_order without valid confirmation_id fails
    const badPlace = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: "CNF_FAKE_123" },
    });
    assert.equal(badPlace.isError, true);

    // 7. preview_order -> place_order -> track_order -> simulator lifecycle -> cancel fails after OUT_FOR_DELIVERY
    const previewRes = await client.callTool({ name: "preview_order", arguments: {} });
    const previewJson = JSON.parse((previewRes.content[0] as { text: string }).text) as {
      preview: { confirmation_id: string };
    };
    const confId = previewJson.preview.confirmation_id;
    assert.ok(confId.startsWith("CNF_"));

    const placeRes = await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
    assert.notEqual(placeRes.isError, true);
    const placeJson = JSON.parse((placeRes.content[0] as { text: string }).text) as {
      order: { id: string; status: string };
    };
    assert.equal(placeJson.order.status, "PLACED");

    // Reusing confirmation_id must fail
    const reuseRes = await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
    assert.equal(reuseRes.isError, true);

    // Advance lifecycle PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    assert.equal(advanceOrderStatus(placeJson.order.id)?.status, "ACCEPTED");
    assert.equal(advanceOrderStatus(placeJson.order.id)?.status, "PREPARING");
    assert.equal(advanceOrderStatus(placeJson.order.id)?.status, "OUT_FOR_DELIVERY");

    const cancelLate = await client.callTool({ name: "cancel_order", arguments: { order_id: placeJson.order.id } });
    assert.equal(cancelLate.isError, true);

    assert.equal(advanceOrderStatus(placeJson.order.id)?.status, "DELIVERED");
    await transport.close();
  });

  it("enforces high-value (> ₹2,000) double confirmation in code", async () => {
    const db = getDb();
    const expensiveVeg = db
      .prepare(
        "SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type = 'veg' AND d.allergens = '[]' AND r.is_open = 1 AND d.price >= 250 LIMIT 1"
      )
      .get() as { id: string; price: number };

    const token = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const qty = Math.ceil(2200 / expensiveVeg.price);

    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: expensiveVeg.id, quantity: qty }),
    });

    const pRes = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const pJson = (await pRes.json()) as { preview: { confirmation_id: string; requires_high_value_confirm: boolean } };
    assert.equal(pJson.preview.requires_high_value_confirm, true);

    // Without confirm_high_value=true, must fail
    const failPlace = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: pJson.preview.confirmation_id }),
    });
    assert.equal(failPlace.status, 400);

    // With confirm_high_value=true, succeeds
    const okPlace = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: pJson.preview.confirmation_id, confirm_high_value: true }),
    });
    assert.equal(okPlace.status, 201);
  });
});
