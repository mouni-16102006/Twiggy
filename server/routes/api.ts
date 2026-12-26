import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { runGenieTurn } from "../agent/genie.js";
import { getDb } from "../db/database.js";
import {
  authenticateBearer,
  createEvalUser,
  loginUser,
  signupUser,
  updateUserProfile,
} from "../services/auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  getOrder,
  getUsualOrderSummary,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchDishes,
  searchRestaurants,
  updateCartItem,
  viewCart,
} from "../services/commerce.js";
import { GuardrailError } from "../services/guardrails.js";
import { emitOrderUpdate, orderEvents } from "../services/orderSimulator.js";
import type { OrderRecord, PublicUser } from "../types.js";

interface AuthedRequest extends Request {
  user?: PublicUser;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const queryToken = typeof req.query.token === "string" ? `Bearer ${req.query.token}` : undefined;
  const user = authenticateBearer(req.headers.authorization || queryToken);
  if (!user) {
    res.status(401).json({ error: "UNAUTHORIZED", message: "Valid Bearer token required." });
    return;
  }
  req.user = user;
  next();
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof GuardrailError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message, details: err.details || null });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "VALIDATION_ERROR", message: err.errors[0]?.message || "Invalid request", issues: err.errors });
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  res.status(500).json({ error: "INTERNAL_ERROR", message: msg });
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get("/health", (_req, res) => {
    res.json({ ok: true, service: "twiggy-genie", timestamp: new Date().toISOString() });
  });

  // --- Automated test / eval token contract ---
  // POST /api/eval/token with {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
  router.post("/eval/token", (req, res) => {
    try {
      const schema = z.object({
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        allergens: z.array(z.string()).optional(),
        city: z.string().optional(),
        budget: z.number().positive().optional(),
        address: z.string().optional(),
        lat: z.number().optional(),
        lng: z.number().optional(),
        name: z.string().optional(),
      });
      const parsed = schema.parse(req.body || {});
      const { user, token } = createEvalUser(parsed);
      res.status(201).json({ token, user });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Auth & profile ---
  router.post("/auth/signup", (req, res) => {
    try {
      const strongPassword = z
        .string()
        .min(8, "Password must be at least 8 characters")
        .regex(/[A-Z]/, "Password must include at least one uppercase letter")
        .regex(/[a-z]/, "Password must include at least one lowercase letter")
        .regex(/[0-9]/, "Password must include at least one number")
        .regex(/[^A-Za-z0-9]/, "Password must include at least one special character");

      const schema = z.object({
        email: z.string().email(),
        password: strongPassword,
        name: z.string().optional(),
        phone: z.string().optional(),
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        allergens: z.array(z.string()).optional(),
        city: z.string().optional(),
        address: z.string().optional(),
        budget: z.number().positive().optional(),
      });
      const parsed = schema.parse(req.body);
      const result = signupUser(parsed);
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/auth/login", (req, res) => {
    try {
      const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
      const parsed = schema.parse(req.body);
      const result = loginUser(parsed.email, parsed.password);
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/auth/me", requireAuth, (req: AuthedRequest, res) => {
    const usual = getUsualOrderSummary(req.user!);
    res.json({ user: req.user, usual });
  });

  router.patch("/auth/profile", requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        name: z.string().optional(),
        phone: z.string().optional(),
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        allergens: z.array(z.string()).optional(),
        city: z.string().optional(),
        address: z.string().optional(),
        budget: z.number().positive().optional(),
      });
      const parsed = schema.parse(req.body);
      const user = updateUserProfile(req.user!.id, parsed);
      res.json({ user });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Restaurants & menus ---
  router.get("/restaurants", requireAuth, (req: AuthedRequest, res) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(req.user!, {
        query: typeof q.query === "string" ? q.query : undefined,
        city: typeof q.city === "string" ? q.city : undefined,
        cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
        veg_only: q.veg_only === "true",
        jain_only: q.jain_only === "true",
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        open_only: q.open_only === "true",
        limit: q.limit ? Number(q.limit) : undefined,
      });
      res.json({ restaurants });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/restaurants/:id/menu", requireAuth, (req: AuthedRequest, res) => {
    try {
      const safeOnly = req.query.safe_only === "true";
      const result = getMenu(req.user!, String(req.params.id), { safe_only: safeOnly });
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/dishes", requireAuth, (req: AuthedRequest, res) => {
    try {
      const q = req.query;
      const dishes = searchDishes(req.user!, {
        query: typeof q.query === "string" ? q.query : undefined,
        city: typeof q.city === "string" ? q.city : undefined,
        cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice: q.min_spice ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice ? Number(q.max_spice) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        safe_only: q.safe_only !== "false",
        open_only: q.open_only !== "false",
        limit: q.limit ? Number(q.limit) : undefined,
      });
      res.json({ dishes });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Cart ---
  router.get("/cart", requireAuth, (req: AuthedRequest, res) => {
    res.json({ cart: viewCart(req.user!) });
  });

  router.post("/cart/items", requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).default(1),
      });
      const parsed = schema.parse(req.body);
      const cart = addToCart(req.user!, parsed.dish_id, parsed.quantity, "add");
      res.json({ cart });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.patch("/cart/items/:dishId", requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({ quantity: z.number().int().min(0).max(50) });
      const parsed = schema.parse(req.body);
      const cart = updateCartItem(req.user!, String(req.params.dishId), parsed.quantity);
      res.json({ cart });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.delete("/cart/items/:dishId", requireAuth, (req: AuthedRequest, res) => {
    const cart = removeFromCart(req.user!, String(req.params.dishId));
    res.json({ cart });
  });

  router.delete("/cart", requireAuth, (req: AuthedRequest, res) => {
    const cart = clearCart(req.user!);
    res.json({ cart });
  });

  // --- Orders & Live SSE stream ---
  router.post("/orders/preview", requireAuth, (req: AuthedRequest, res) => {
    try {
      const preview = previewOrder(req.user!);
      res.json({ preview });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/orders", requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      const order = placeOrder(req.user!, parsed.confirmation_id, {
        confirm_high_value: parsed.confirm_high_value,
      });
      emitOrderUpdate(order);
      res.status(201).json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/orders/stream", requireAuth, (req: AuthedRequest, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const userId = req.user!.id;
    const send = (order: OrderRecord) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);
    };

    // Send initial snapshot of active orders
    for (const o of listOrders(req.user!).slice(0, 5)) {
      send(o);
    }

    const listener = (order: OrderRecord) => send(order);
    orderEvents.on(`user:${userId}`, listener);

    const heartbeat = setInterval(() => {
      res.write(`: ping\n\n`);
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      orderEvents.off(`user:${userId}`, listener);
    });
  });

  router.get("/orders", requireAuth, (req: AuthedRequest, res) => {
    res.json({ orders: listOrders(req.user!) });
  });

  router.get("/orders/:id", requireAuth, (req: AuthedRequest, res) => {
    try {
      const order = getOrder(req.user!, String(req.params.id));
      res.json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/orders/:id/cancel", requireAuth, (req: AuthedRequest, res) => {
    try {
      const order = cancelOrder(req.user!, String(req.params.id));
      emitOrderUpdate(order);
      res.json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Genie Chat (SSE streaming + history) ---
  router.get("/chat/history", requireAuth, (req: AuthedRequest, res) => {
    const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "default";
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT * FROM chat_messages WHERE user_id = ? AND session_id = ? ORDER BY created_at ASC LIMIT 100"
      )
      .all(req.user!.id, sessionId) as Record<string, unknown>[];

    const messages = rows.map((r) => ({
      id: String(r.id),
      role: String(r.role),
      content: String(r.content),
      tool_calls: r.tool_calls_json ? JSON.parse(String(r.tool_calls_json)) : [],
      preview: r.preview_json ? JSON.parse(String(r.preview_json)) : null,
      order: r.order_json ? JSON.parse(String(r.order_json)) : null,
      created_at: String(r.created_at),
    }));
    res.json({ messages });
  });

  router.post("/chat", requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      message: z.string().min(1),
      session_id: z.string().default("default"),
      stream: z.boolean().default(true),
    });

    let parsed: z.infer<typeof schema>;
    try {
      parsed = schema.parse(req.body);
    } catch (err) {
      sendError(res, err);
      return;
    }

    const user = req.user!;
    const db = getDb();

    // Load recent conversation history
    const histRows = db
      .prepare(
        "SELECT role, content FROM chat_messages WHERE user_id = ? AND session_id = ? ORDER BY created_at DESC LIMIT 10"
      )
      .all(user.id, parsed.session_id) as Array<{ role: "user" | "assistant"; content: string }>;
    const history = histRows.reverse();

    const userMsgId = `MSG_${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      "INSERT INTO chat_messages (id, user_id, session_id, role, content, created_at) VALUES (?, ?, ?, 'user', ?, ?)"
    ).run(userMsgId, user.id, parsed.session_id, parsed.message, new Date().toISOString());

    if (!parsed.stream) {
      try {
        const result = await runGenieTurn(user, parsed.session_id, parsed.message, history);
        const asstId = `MSG_${crypto.randomBytes(6).toString("hex")}`;
        db.prepare(
          `INSERT INTO chat_messages
            (id, user_id, session_id, role, content, tool_calls_json, preview_json, order_json, created_at)
           VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`
        ).run(
          asstId,
          user.id,
          parsed.session_id,
          result.reply,
          JSON.stringify(result.tool_calls),
          result.preview ? JSON.stringify(result.preview) : null,
          result.order ? JSON.stringify(result.order) : null,
          new Date().toISOString()
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendEvent = (type: string, data: unknown) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runGenieTurn(user, parsed.session_id, parsed.message, history, (ev) => {
        sendEvent(ev.type, ev.data);
      });

      const asstId = `MSG_${crypto.randomBytes(6).toString("hex")}`;
      db.prepare(
        `INSERT INTO chat_messages
          (id, user_id, session_id, role, content, tool_calls_json, preview_json, order_json, created_at)
         VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`
      ).run(
        asstId,
        user.id,
        parsed.session_id,
        result.reply,
        JSON.stringify(result.tool_calls),
        result.preview ? JSON.stringify(result.preview) : null,
        result.order ? JSON.stringify(result.order) : null,
        new Date().toISOString()
      );

      sendEvent("done", result);
      res.end();
    } catch (err) {
      sendEvent("error", { message: err instanceof Error ? err.message : String(err) });
      res.end();
    }
  });

  return router;
}
