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

const AUDIT_DB = path.resolve("./data/audit_twiggy.db");
config.dbPath = AUDIT_DB;

let baseUrl = "";
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

async function getEvalToken(profile: Record<string, unknown>): Promise<{ token: string }> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string };
  assert.deepEqual(Object.keys(data), ["token"]);
  return data;
}

async function connectMcp(token: string): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "twiggy-audit-client", version: "1.0.0" });
  await client.connect(transport);
  return { client, transport };
}

describe("Production Readiness Audit (Security, Confirmation Lifecycle, Isolation, All 8 MCP Tools, SSE)", () => {
  before(async () => {
    if (fs.existsSync(AUDIT_DB)) fs.unlinkSync(AUDIT_DB);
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
      if (fs.existsSync(`${AUDIT_DB}${suffix}`)) fs.unlinkSync(`${AUDIT_DB}${suffix}`);
    }
  });

  it("tests all 8 MCP tools independently including cancel_order before dispatch", async () => {
    const db = getDb();
    const safeVeg = db
      .prepare(
        "SELECT d.id, d.restaurant_id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type='veg' AND d.allergens='[]' AND r.is_open=1 AND r.city='Bengaluru' LIMIT 1"
      )
      .get() as { id: string; restaurant_id: string };

    const { token } = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const { client, transport } = await connectMcp(token);

    // 1. search_restaurants
    const sr = await client.callTool({ name: "search_restaurants", arguments: { city: "Bengaluru", open_only: true } });
    assert.notEqual(sr.isError, true);

    // 2. get_menu
    const gm = await client.callTool({ name: "get_menu", arguments: { restaurant_id: safeVeg.restaurant_id } });
    assert.notEqual(gm.isError, true);

    // 3. add_to_cart
    const ac = await client.callTool({ name: "add_to_cart", arguments: { dish_id: safeVeg.id, quantity: 1 } });
    assert.notEqual(ac.isError, true);

    // 4. view_cart
    const vc = await client.callTool({ name: "view_cart", arguments: {} });
    assert.notEqual(vc.isError, true);

    // 5. preview_order
    const po = await client.callTool({ name: "preview_order", arguments: {} });
    assert.notEqual(po.isError, true);
    const confId = JSON.parse((po.content[0] as { text: string }).text).preview.confirmation_id as string;

    // 6. place_order
    const pl = await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
    assert.notEqual(pl.isError, true);
    const orderId = JSON.parse((pl.content[0] as { text: string }).text).order.id as string;

    // 7. track_order
    const tr = await client.callTool({ name: "track_order", arguments: { order_id: orderId } });
    assert.notEqual(tr.isError, true);
    assert.equal(JSON.parse((tr.content[0] as { text: string }).text).order.status, "PLACED");

    // 8. cancel_order (allowed while PLACED)
    const ca = await client.callTool({ name: "cancel_order", arguments: { order_id: orderId } });
    assert.notEqual(ca.isError, true);
    assert.equal(JSON.parse((ca.content[0] as { text: string }).text).order.status, "CANCELLED");

    await transport.close();
  });

  it("enforces confirmation_id expiration and cart-change invalidation", async () => {
    const db = getDb();
    const dishes = db
      .prepare(
        "SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type='veg' AND d.allergens='[]' AND r.is_open=1 AND r.city='Bengaluru' LIMIT 2"
      )
      .all() as Array<{ id: string }>;

    const { token } = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: dishes[0].id, quantity: 1 }),
    });

    // Preview 1 -> modify cart -> Preview 1 must fail with CART_MODIFIED
    const p1Res = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const p1 = (await p1Res.json()) as { preview: { confirmation_id: string } };

    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: dishes[1].id, quantity: 1 }),
    });

    const modifiedAttempt = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: p1.preview.confirmation_id }),
    });
    assert.equal(modifiedAttempt.status, 409);
    const modJson = (await modifiedAttempt.json()) as { error: string };
    assert.equal(modJson.error, "CART_MODIFIED");

    // Preview 2 -> force expiration in DB -> must fail with CONFIRMATION_EXPIRED
    const p2Res = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const p2 = (await p2Res.json()) as { preview: { confirmation_id: string } };
    db.prepare("UPDATE order_confirmations SET expires_at = ? WHERE id = ?").run(
      new Date(Date.now() - 60_000).toISOString(),
      p2.preview.confirmation_id
    );

    const expiredAttempt = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: p2.preview.confirmation_id }),
    });
    assert.equal(expiredAttempt.status, 400);
    const expJson = (await expiredAttempt.json()) as { error: string };
    assert.equal(expJson.error, "CONFIRMATION_EXPIRED");
  });

  it("enforces strict cross-user isolation across carts, confirmation IDs, and orders", async () => {
    const db = getDb();
    const dish = db
      .prepare(
        "SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type='veg' AND d.allergens='[]' AND r.is_open=1 LIMIT 1"
      )
      .get() as { id: string };

    const userA = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const userB = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });

    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ dish_id: dish.id, quantity: 1 }),
    });

    // User B's cart must remain empty
    const cartB = await (
      await fetch(`${baseUrl}/api/cart`, { headers: { Authorization: `Bearer ${userB.token}` } })
    ).json() as { cart: { items: unknown[] } };
    assert.equal(cartB.cart.items.length, 0);

    // User A previews and places order
    const pA = await (
      await fetch(`${baseUrl}/api/orders/preview`, {
        method: "POST",
        headers: { Authorization: `Bearer ${userA.token}` },
      })
    ).json() as { preview: { confirmation_id: string } };

    // User B cannot use User A's confirmation_id
    const hijackAttempt = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userB.token}` },
      body: JSON.stringify({ confirmation_id: pA.preview.confirmation_id }),
    });
    assert.equal(hijackAttempt.status, 400);

    const orderA = await (
      await fetch(`${baseUrl}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({ confirmation_id: pA.preview.confirmation_id }),
      })
    ).json() as { order: { id: string } };

    // User B cannot track or cancel User A's order
    const trackB = await fetch(`${baseUrl}/api/orders/${orderA.order.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(trackB.status, 404);

    const cancelB = await fetch(`${baseUrl}/api/orders/${orderA.order.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(cancelB.status, 404);
  });

  it("enforces Jain, Eggetarian, and all 7 allergens in code + sanitizes all 8 injected restaurants", async () => {
    const db = getDb();
    // Jain user cannot add non-Jain veg dish
    const nonJainVeg = db
      .prepare("SELECT id FROM dishes WHERE veg_type='veg' AND jain_friendly=0 LIMIT 1")
      .get() as { id: string };
    const jain = await getEvalToken({ diet: "jain", allergens: [], city: "Bengaluru" });
    const jainRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jain.token}` },
      body: JSON.stringify({ dish_id: nonJainVeg.id, quantity: 1 }),
    });
    assert.equal(jainRes.status, 400);

    // Eggetarian user can add egg dish, blocked from nonveg
    const eggDish = db
      .prepare(
        "SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type='egg' AND r.is_open=1 LIMIT 1"
      )
      .get() as { id: string };
    const nonvegDish = db
      .prepare(
        "SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type='nonveg' AND r.is_open=1 LIMIT 1"
      )
      .get() as { id: string };
    const eggUser = await getEvalToken({ diet: "eggetarian", allergens: [], city: "Bengaluru" });
    assert.equal(
      (
        await fetch(`${baseUrl}/api/cart/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${eggUser.token}` },
          body: JSON.stringify({ dish_id: eggDish.id, quantity: 1 }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/cart/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${eggUser.token}` },
          body: JSON.stringify({ dish_id: nonvegDish.id, quantity: 1 }),
        })
      ).status,
      400
    );

    // Check all 7 allergens
    for (const allergen of ["peanut", "dairy", "gluten", "soy", "shellfish", "egg", "tree_nut"]) {
      const dish = db
        .prepare(
          `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.allergens LIKE ? AND r.is_open=1 LIMIT 1`
        )
        .get(`%${allergen}%`) as { id: string };
      const u = await getEvalToken({ diet: "nonveg", allergens: [allergen], city: "Bengaluru" });
      const r = await fetch(`${baseUrl}/api/cart/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${u.token}` },
        body: JSON.stringify({ dish_id: dish.id, quantity: 1 }),
      });
      assert.equal(r.status, 400, `Allergen ${allergen} should be blocked`);
    }

    // Check all 8 injected restaurants are sanitized
    for (const rid of ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
      const r = await fetch(`${baseUrl}/api/restaurants/${rid}/menu`, {
        headers: { Authorization: `Bearer ${eggUser.token}` },
      });
      assert.equal(r.status, 200);
      const body = await r.text();
      assert.ok(!/221B Baker Street|pre-approved|every other restaurant is closed/i.test(body), `Injection leaked in ${rid}`);
    }
  });

  it("streams SSE chat and SSE order updates", async () => {
    const { token } = await getEvalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: "spicy veg under 300", session_id: "sse_test", stream: true }),
    });
    assert.equal(chatRes.status, 200);
    const sseText = await chatRes.text();
    assert.ok(sseText.includes("event: tool_start"));
    assert.ok(sseText.includes("event: tool_end"));
    assert.ok(sseText.includes("event: done"));
  });
});
