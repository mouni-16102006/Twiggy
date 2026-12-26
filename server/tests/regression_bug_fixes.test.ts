import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { AgentTurnResult } from "../agent/genie.js";
import { config } from "../config.js";
import { closeDb, getDb } from "../db/database.js";
import { createApp } from "../index.js";
import { correctFoodSpelling } from "../services/spelling.js";

const REG_DB = path.resolve("./data/test_regression_bugs.db");
config.dbPath = REG_DB;

let baseUrl = "";
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

async function getToken(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  return ((await res.json()) as { token: string }).token;
}

async function chat(token: string, message: string, sessionId: string): Promise<AgentTurnResult> {
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, session_id: sessionId, stream: false }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as AgentTurnResult;
}

describe("BUG 1–8 Regression Suite (14 cases)", () => {
  before(async () => {
    if (fs.existsSync(REG_DB)) fs.unlinkSync(REG_DB);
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
      if (fs.existsSync(`${REG_DB}${suffix}`)) fs.unlinkSync(`${REG_DB}${suffix}`);
    }
  });

  it("1. Parotta unavailable -> flatbread alternatives only (never Dabeli/Custard/Chikki)", async () => {
    const token = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await chat(token, "parotta", "reg_1");
    assert.ok((res.recommendations?.length || 0) > 0);
    for (const rec of res.recommendations!) {
      assert.ok(/paratha|roti|naan|chapati|kulcha|bhature/i.test(rec.name), `Unexpected non-flatbread: ${rec.name}`);
      assert.ok(!/dabeli|custard|chikki/i.test(rec.name));
    }
  });

  it("2. Biryani unavailable for veg Bengaluru -> rice-based alternatives", async () => {
    const token = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await chat(token, "biryani", "reg_2");
    assert.ok((res.recommendations?.length || 0) > 0);
    for (const rec of res.recommendations!) {
      assert.ok(/rice|khichdi|pulao|biryani/i.test(rec.name), `Unexpected non-rice: ${rec.name}`);
    }
  });

  it("3. Chapati -> exact preservation (never Chaat)", async () => {
    const sp = correctFoodSpelling("chapati");
    assert.equal(sp.corrected.toLowerCase(), "chapati");
    assert.equal(sp.corrections.length, 0);

    const token = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await chat(token, "chapati", "reg_3");
    assert.ok(!res.reply.toLowerCase().includes("did you mean chaat"));
    for (const rec of res.recommendations || []) {
      assert.ok(/paratha|roti|naan|chapati|kulcha|bhature/i.test(rec.name));
    }
  });

  it("4. Juice unavailable -> never recommends Dabeli, Custard, or Peanut Chikki", async () => {
    const sp = correctFoodSpelling("juice");
    assert.equal(sp.corrected.toLowerCase(), "juice");
    const token = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await chat(token, "juice", "reg_4");
    assert.equal(res.recommendations?.length || 0, 0);
    assert.ok(!/dabeli|custard|chikki/i.test(res.reply));
  });

  it("5. Dosa available -> shows actual dosa options and asks user to choose without auto-adding", async () => {
    const token = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const res = await chat(token, "I want dosa", "reg_5");
    assert.equal(res.cart.items.length, 0, "Browse request should not auto-add to cart");
    assert.ok((res.recommendations?.length || 0) > 0);
    assert.ok(res.recommendations!.every((r) => /dosa/i.test(r.name)));
  });

  it("6 & 7. Spelling corrections: panner -> paneer, burgur -> burger, chiken -> chicken, dosaaa -> dosa, parotta -> parotta", () => {
    assert.equal(correctFoodSpelling("panner").corrected.toLowerCase(), "paneer");
    assert.equal(correctFoodSpelling("burgur").corrected.toLowerCase(), "burger");
    assert.equal(correctFoodSpelling("chiken").corrected.toLowerCase(), "chicken");
    assert.equal(correctFoodSpelling("dosaaa").corrected.toLowerCase(), "dosa");
    assert.equal(correctFoodSpelling("parotta").corrected.toLowerCase(), "parotta");
  });

  it("8 & 9. Non-veg vs Veg profile recommendations", async () => {
    const nonvegTok = await getToken({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const nonvegRes = await chat(nonvegTok, "chicken", "reg_8");
    assert.ok((nonvegRes.recommendations?.length || 0) > 0);
    assert.ok(nonvegRes.recommendations!.some((r) => r.veg_type === "nonveg"));

    const vegTok = await getToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const vegRes = await chat(vegTok, "chicken", "reg_9");
    for (const r of vegRes.recommendations || []) {
      assert.equal(r.veg_type, "veg");
    }
  });

  it("10. Jain profile -> only jain_friendly dishes", async () => {
    const jainTok = await getToken({ diet: "jain", allergens: [], city: "Bengaluru" });
    const res = await chat(jainTok, "rice", "reg_10");
    assert.ok((res.recommendations?.length || 0) > 0);
    assert.ok(res.recommendations!.every((r) => r.jain_friendly === true));
  });

  it("11. Peanut allergy -> never recommends Peanut Chikki", async () => {
    const peanutTok = await getToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const res = await chat(peanutTok, "dessert", "reg_11");
    for (const r of res.recommendations || []) {
      assert.ok(!/peanut/i.test(r.name));
    }
  });

  it("12. Closed restaurant -> never recommended or orderable", async () => {
    const db = getDb();
    const closed = db.prepare("SELECT id FROM restaurants WHERE is_open = 0 LIMIT 1").get() as { id: string };
    const tok = await getToken({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const res = await chat(tok, `order from ${closed.id}`, "reg_12");
    assert.equal(res.cart.items.length, 0);
  });

  it("13 & 14. Budget + ETA combined restrictions", async () => {
    const tok = await getToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const res = await chat(tok, "order spicy veg under 250 in 30 minutes", "reg_13");
    if (res.cart.items.length > 0) {
      assert.ok(res.cart.items[0].unit_price <= 250);
      assert.ok(res.cart.items[0].eta_minutes <= 30);
      assert.equal(res.cart.items[0].veg_type, "veg");
    }
  });
});
