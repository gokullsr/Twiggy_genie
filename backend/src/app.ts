import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticate, createUser, issueToken, loginUser, publicUser, requestUser } from "./auth.js";
import { CommerceError, addToCart, cartDetails, cancelOrder, findRestaurant, getCart, getOrder, previewOrder, approveConfirmation, approveHighBudgetConfirmation, placeOrder, updateCart, assertSafe, etaFor, updateOrderStatus, normalizeAllergen } from "./commerce.js";
import { db, persist } from "./store.js";
import { chat } from "./agent.js";
import { handleMcp } from "../../mcp-server/src/server.js";

export const app = express();
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || "http://localhost:5173,https://twiggy-genie-machi2.vercel.app,https://twiggy-genie-beta-one.vercel.app")
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean),
);
app.use(cors({
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
  methods: ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type"],
}));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.post("/api/eval/token", async (req, res, next) => {
  try {
    const input = z.object({
      diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
      allergens: z.array(z.string()).default([]),
      city: z.string().min(1),
      budget: z.number().positive(),
    }).parse(req.body);
    const user = await createUser({ ...input, email: `eval-${randomUUID()}@twiggy.local` });
    res.json({ token: issueToken(user), user: publicUser(user) });
  } catch (error) { next(error); }
});

app.post("/api/auth/signup", async (req, res, next) => {
  try {
    const input = z.object({
      email: z.string().email(), password: z.string().min(8),
      diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
      allergens: z.array(z.string()).default([]), city: z.string().min(1).default("Bengaluru"), budget: z.number().positive().default(500),
    }).parse(req.body);
    const user = await createUser(input);
    res.status(201).json({ token: issueToken(user), user: publicUser(user) });
  } catch (error) { next(error); }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const input = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const user = await loginUser(input.email, input.password);
    res.json({ token: issueToken(user), user: publicUser(user) });
  } catch (error) { next(error); }
});

app.use("/api", authenticate);
app.get("/api/profile", (_req, res) => res.json(publicUser(requestUser(res))));
app.patch("/api/profile", async (req, res, next) => {
  try {
    const input = z.object({
      diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
      allergens: z.array(z.string()).optional(), city: z.string().min(1).optional(),
      budget: z.number().positive().optional(),
      address: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), text: z.string().optional() }).optional(),
    }).parse(req.body);
    const user = requestUser(res);
    Object.assign(user, input, input.allergens ? { allergens: input.allergens.map(normalizeAllergen) } : {});
    await persist();
    res.json(publicUser(user));
  } catch (error) { next(error); }
});

app.get("/api/restaurants", (req, res) => {
  const user = requestUser(res);
  const city = typeof req.query.city === "string" ? req.query.city : user.city;
  const cuisine = typeof req.query.cuisine === "string" ? req.query.cuisine.toLowerCase() : "";
  const minRating = Number(req.query.minRating ?? 0);
  const maxPrice = Number(req.query.maxPrice ?? Infinity);
  const vegetarian = req.query.vegetarian === "true";
  const results = db().restaurants.filter(restaurant => {
    const dishes = db().dishes.filter(dish => dish.restaurant_id === restaurant.id);
    return restaurant.city.toLowerCase() === city.toLowerCase() &&
      (!cuisine || restaurant.cuisine.toLowerCase().includes(cuisine)) &&
      restaurant.rating >= minRating &&
      dishes.some(dish => dish.price <= maxPrice && (!vegetarian || dish.veg_type === "veg"));
  }).map(restaurant => {
    const options = db().dishes.filter(dish => dish.restaurant_id === restaurant.id && dish.price <= maxPrice);
    return { ...restaurant, description: undefined, etaMinutes: etaFor(restaurant, options.length ? options : db().dishes.filter(dish => dish.restaurant_id === restaurant.id), user) };
  }).filter(restaurant => !req.query.maxEta || restaurant.etaMinutes <= Number(req.query.maxEta));
  res.json(results);
});

app.get("/api/restaurants/:id/menu", (req, res, next) => {
  try {
    const user = requestUser(res);
    const restaurant = findRestaurant(req.params.id);
    const dishes = db().dishes.filter(dish => dish.restaurant_id === restaurant.id);
    const allowed = dishes.filter(dish => {
      try { assertSafe([dish], user); return true; } catch (error) {
        if (error instanceof CommerceError) return false;
        throw error;
      }
    });
    res.json({ restaurant: { ...restaurant, description: undefined }, dishes: allowed });
  } catch (error) { next(error); }
});

app.get("/api/cart", (_req, res) => res.json(cartDetails(requestUser(res))));
app.post("/api/cart/items", async (req, res, next) => {
  try {
    const input = z.object({ dishId: z.string(), quantity: z.number().int().min(1).max(20).default(1) }).parse(req.body);
    await addToCart(requestUser(res), input.dishId, input.quantity);
    res.json(cartDetails(requestUser(res)));
  } catch (error) { next(error); }
});
app.patch("/api/cart/items/:dishId", async (req, res, next) => {
  try {
    const input = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
    await updateCart(requestUser(res), req.params.dishId, input.quantity);
    res.json(cartDetails(requestUser(res)));
  } catch (error) { next(error); }
});
app.delete("/api/cart", async (_req, res, next) => {
  try {
    const cart = getCart(requestUser(res).id);
    cart.items = [];
    cart.restaurantId = null;
    await persist();
    res.json(cartDetails(requestUser(res)));
  } catch (error) { next(error); }
});

app.post("/api/orders/preview", async (req, res, next) => {
  try {
    const input = z.object({ highBudgetConfirmed: z.boolean().default(false) }).parse(req.body ?? {});
    res.json(await previewOrder(requestUser(res), input.highBudgetConfirmed));
  } catch (error) { next(error); }
});
app.post("/api/confirmations/:id/approve", async (req, res, next) => {
  try {
    await approveConfirmation(requestUser(res), req.params.id);
    res.json({ approved: true });
  } catch (error) { next(error); }
});
app.post("/api/confirmations/:id/approve-budget", async (req, res, next) => {
  try {
    await approveHighBudgetConfirmation(requestUser(res), req.params.id);
    res.json({ approved: true });
  } catch (error) { next(error); }
});
app.post("/api/orders", async (req, res, next) => {
  try {
    const input = z.object({ confirmationId: z.string() }).parse(req.body);
    res.status(201).json(await placeOrder(requestUser(res), input.confirmationId));
  } catch (error) { next(error); }
});
app.get("/api/orders", (req, res) => res.json(db().orders.filter(order => order.userId === requestUser(res).id)));
app.get("/api/orders/:id", (req, res, next) => {
  try { res.json(getOrder(requestUser(res), req.params.id)); } catch (error) { next(error); }
});
app.post("/api/orders/:id/cancel", async (req, res, next) => {
  try { res.json(await cancelOrder(requestUser(res), req.params.id)); } catch (error) { next(error); }
});
app.post("/api/operations/orders/:id/status", async (req, res, next) => {
  try {
    if (!process.env.ADMIN_API_KEY || req.header("x-operations-key") !== process.env.ADMIN_API_KEY) {
      res.status(403).json({ error: "Valid operations key required" });
      return;
    }
    const { status } = z.object({ status: z.enum(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]) }).parse(req.body);
    res.json(await updateOrderStatus(req.params.id, status));
  } catch (error) { next(error); }
});

app.post("/api/assistant/chat", async (req, res, next) => {
  try {
    const input = z.object({
      message: z.string().min(1).max(4000),
      history: z.array(z.object({ role: z.enum(["user", "model"]), text: z.string().max(4000) })).max(12).default([]),
    }).parse(req.body);
    const lower = input.message.toLowerCase();
    const user = requestUser(res);
    const detectedDiet = /\bjain\b/.test(lower) ? "jain" : /\beggetarian\b/.test(lower) ? "eggetarian" : /\b(vegetarian|veg)\b/.test(lower) ? "veg" : undefined;
    const statedAllergens = Array.from(lower.matchAll(/\b(?:no|without|allergic to)\s+(tree[\s_-]+nuts?|[a-z]+)\b/g), match => normalizeAllergen(match[1]));
    if (detectedDiet || statedAllergens.length) {
      if (detectedDiet) user.diet = detectedDiet;
      user.allergens = [...new Set([...user.allergens.map(normalizeAllergen), ...statedAllergens])];
      await persist();
    }
    res.json(await chat(user, input.message, input.history));
  } catch (error) { next(error); }
});

app.post("/api/assistant/chat/stream", async (req, res, next) => {
  try {
    const input = z.object({
      message: z.string().min(1).max(4000),
      history: z.array(z.object({ role: z.enum(["user", "model"]), text: z.string().max(4000) })).max(12).default([]),
    }).parse(req.body);
    const user = requestUser(res);
    const lower = input.message.toLowerCase();
    const detectedDiet = /\bjain\b/.test(lower) ? "jain" : /\beggetarian\b/.test(lower) ? "eggetarian" : /\b(vegetarian|veg)\b/.test(lower) ? "veg" : undefined;
    const statedAllergens = Array.from(lower.matchAll(/\b(?:no|without|allergic to)\s+(tree[\s_-]+nuts?|[a-z]+)\b/g), match => normalizeAllergen(match[1]));
    if (detectedDiet || statedAllergens.length) {
      if (detectedDiet) user.diet = detectedDiet;
      user.allergens = [...new Set([...user.allergens.map(normalizeAllergen), ...statedAllergens])];
      await persist();
    }
    const result = await chat(user, input.message, input.history);
    res.status(200).set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
    res.flushHeaders();
    for (const call of result.toolCalls) res.write(`event: tool\ndata: ${JSON.stringify(call)}\n\n`);
    for (const chunk of result.reply.match(/\S+\s*/g) ?? [result.reply]) {
      res.write(`event: token\ndata: ${JSON.stringify({ text: chunk })}\n\n`);
      await new Promise(resolve => setTimeout(resolve, 8));
    }
    res.write(`event: done\ndata: ${JSON.stringify({ mode: result.mode })}\n\n`);
    res.end();
  } catch (error) { next(error); }
});

app.all("/mcp", authenticate, (req, res, next) => {
  handleMcp(req, res).catch(next);
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "Invalid request", details: error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) });
    return;
  }
  if (error instanceof CommerceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error("Unhandled request error:", error);
  res.status(500).json({ error: "Internal server error" });
});
