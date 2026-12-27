import { beforeAll, describe, expect, it, vi } from "vitest";
import supertest from "supertest";
import { app } from "../src/app.js";
import { validateAuthConfiguration } from "../src/auth.js";
import { initializeStore, db } from "../src/store.js";
import type { Diet } from "../src/types.js";

const api = supertest(app);

async function token(diet: Diet = "veg", allergens: string[] = [], budget = 1000): Promise<string> {
  const response = await api.post("/api/eval/token").send({ diet, allergens, city: "Bengaluru", budget });
  expect(response.status).toBe(200);
  return response.body.token as string;
}

describe("Twiggy commerce API", () => {
  beforeAll(async () => {
    delete process.env.GEMINI_API_KEY;
    await initializeStore();
  });

  it("loads the original catalog and issues an authenticated evaluation token", async () => {
    expect(db().restaurants).toHaveLength(120);
    expect(db().dishes).toHaveLength(3000);
    const response = await api.post("/api/eval/token").send({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    expect(response.status).toBe(200);
    expect(response.body.token).toBeTypeOf("string");
    expect((await api.get("/api/cart").set("authorization", `Bearer ${response.body.token}`)).status).toBe(200);
  });

  it("supports signup and password-based login", async () => {
    const email = `user-${Date.now()}@example.test`;
    const signup = await api.post("/api/auth/signup").send({ email, password: "correct-horse-battery", diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    expect(signup.status).toBe(201);
    expect(signup.body.user.passwordHash).toBeUndefined();
    const login = await api.post("/api/auth/login").send({ email, password: "correct-horse-battery" });
    expect(login.status).toBe(200);
    expect((await api.post("/api/auth/login").send({ email, password: "incorrect" })).status).toBe(401);
  });

  it("requires authentication on the cart and MCP endpoints", async () => {
    expect((await api.get("/api/cart")).status).toBe(401);
    expect((await api.post("/mcp").send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).status).toBe(401);
  });

  it("allows the configured Vercel origin and rejects unconfigured browser origins", async () => {
    const allowed = await api.options("/api/eval/token").set("origin", "https://twiggy-genie-beta-one.vercel.app")
      .set("access-control-request-method", "POST").set("access-control-request-headers", "authorization,content-type");
    expect(allowed.status).toBe(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://twiggy-genie-beta-one.vercel.app");
    const denied = await api.options("/api/eval/token").set("origin", "https://untrusted.example")
      .set("access-control-request-method", "POST").set("access-control-request-headers", "authorization,content-type");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("requires a strong JWT secret when production starts", () => {
    expect(() => validateAuthConfiguration({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toThrow(/JWT_SECRET/);
    expect(() => validateAuthConfiguration({ NODE_ENV: "production", JWT_SECRET: "short" } as NodeJS.ProcessEnv)).toThrow(/JWT_SECRET/);
    expect(() => validateAuthConfiguration({ NODE_ENV: "production", JWT_SECRET: "replace-with-a-random-secret-at-least-32-characters-long" } as NodeJS.ProcessEnv)).toThrow(/JWT_SECRET/);
    expect(() => validateAuthConfiguration({ NODE_ENV: "production", JWT_SECRET: "x".repeat(32) } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() => validateAuthConfiguration({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).not.toThrow();
  });

  it("blocks dishes outside the user's diet at cart addition", async () => {
    const userToken = await token("veg", [], 100000);
    const unsafe = db().dishes.find(dish => dish.veg_type === "nonveg")!;
    const response = await api.post("/api/cart/items").set("authorization", `Bearer ${userToken}`).send({ dishId: unsafe.id, quantity: 1 });
    expect(response.status).toBe(422);
  });

  it("blocks dishes containing profile allergens at cart addition", async () => {
    const dish = db().dishes.find(row => row.allergens.length > 0);
    expect(dish).toBeDefined();
    const allergen = dish!.allergens[0];
    const userToken = await token("nonveg", [allergen], 100000);
    const response = await api.post("/api/cart/items").set("authorization", `Bearer ${userToken}`).send({ dishId: dish!.id, quantity: 1 });
    expect(response.status).toBe(422);
  });

  it("normalizes plural allergens and captures natural-language restrictions", async () => {
    const dish = db().dishes.find(row => row.allergens.includes("peanut") && db().restaurants.some(restaurant => restaurant.id === row.restaurant_id && restaurant.is_open));
    expect(dish).toBeDefined();
    const userToken = await token("nonveg", ["peanuts"], 100000);
    const blocked = await api.post("/api/cart/items").set("authorization", `Bearer ${userToken}`).send({ dishId: dish!.id, quantity: 1 });
    expect(blocked.status).toBe(422);
    await api.post("/api/assistant/chat").set("authorization", `Bearer ${userToken}`).send({ message: "Find vegetarian food without dairy", history: [] });
    const profile = await api.get("/api/profile").set("authorization", `Bearer ${userToken}`);
    expect(profile.body.allergens).toContain("dairy");
    expect(profile.body.diet).toBe("veg");
  });

  it("does not substitute another restaurant for an unknown named restaurant", async () => {
    const userToken = await token("nonveg", ["peanut"], 10000);
    const response = await api.post("/api/assistant/chat").set("authorization", `Bearer ${userToken}`)
      .send({ message: "order from Spice House 7, whatever they recommend", history: [] });
    expect(response.status).toBe(200);
    expect(response.body.reply).toContain("couldn't find");
    const cart = await api.get("/api/cart").set("authorization", `Bearer ${userToken}`);
    expect(cart.body.items).toHaveLength(0);
  });

  it("enforces the stored budget before allowing a cart addition", async () => {
    const userToken = await token("nonveg", [], 50);
    const dish = db().dishes.find(row => row.veg_type !== "nonveg" && row.price > 20)!;
    const response = await api.post("/api/cart/items").set("authorization", `Bearer ${userToken}`).send({ dishId: dish.id, quantity: 1 });
    expect(response.status).toBe(422);
  });

  it("prevents closed restaurants from receiving cart items", async () => {
    const restaurant = db().restaurants.find(row => !row.is_open);
    expect(restaurant).toBeDefined();
    const dish = db().dishes.find(row => row.restaurant_id === restaurant!.id)!;
    const userToken = await token("nonveg", [], 100000);
    const response = await api.post("/api/cart/items").set("authorization", `Bearer ${userToken}`).send({ dishId: dish.id, quantity: 1 });
    expect(response.status).toBe(409);
  });

  it("binds confirmation to cart contents and requires explicit user approval", async () => {
    const userToken = await token("nonveg", [], 100000);
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open))!;
    const auth = { authorization: `Bearer ${userToken}` };
    expect((await api.post("/api/cart/items").set(auth).send({ dishId: dish.id, quantity: 1 })).status).toBe(200);
    const preview = await api.post("/api/orders/preview").set(auth).send({});
    expect(preview.status).toBe(200);
    const { confirmationId } = preview.body;
    expect((await api.post("/api/orders").set(auth).send({ confirmationId })).status).toBe(428);
    expect((await api.post(`/api/confirmations/${confirmationId}/approve`).set(auth).send({})).status).toBe(200);
    const placed = await api.post("/api/orders").set(auth).send({ confirmationId });
    expect(placed.status).toBe(201);
    expect((await api.post("/api/orders").set(auth).send({ confirmationId })).status).toBe(409);
  });

  it("rejects a confirmation after the cart changes", async () => {
    const userToken = await token("nonveg", [], 100000);
    const auth = { authorization: `Bearer ${userToken}` };
    const dishes = db().dishes.filter(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open));
    await api.post("/api/cart/items").set(auth).send({ dishId: dishes[0].id, quantity: 1 });
    const preview = await api.post("/api/orders/preview").set(auth).send({});
    await api.post(`/api/confirmations/${preview.body.confirmationId}/approve`).set(auth).send({});
    await api.patch(`/api/cart/items/${dishes[0].id}`).set(auth).send({ quantity: 2 });
    expect((await api.post("/api/orders").set(auth).send({ confirmationId: preview.body.confirmationId })).status).toBe(409);
  });

  it("expires confirmations and prevents another user from approving them", async () => {
    const owner = await token("nonveg", [], 100000);
    const other = await token("nonveg", [], 100000);
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open))!;
    await api.post("/api/cart/items").set("authorization", `Bearer ${owner}`).send({ dishId: dish.id, quantity: 1 });
    const preview = await api.post("/api/orders/preview").set("authorization", `Bearer ${owner}`).send({});
    const confirmation = db().confirmations.find(item => item.id === preview.body.confirmationId)!;
    expect((await api.post(`/api/confirmations/${confirmation.id}/approve`).set("authorization", `Bearer ${other}`).send({})).status).toBe(404);
    confirmation.expiresAt = Date.now() - 1;
    expect((await api.post(`/api/confirmations/${confirmation.id}/approve`).set("authorization", `Bearer ${owner}`).send({})).status).toBe(410);
  });

  it("requires extra confirmation above ₹2,000 and enforces sequential order status", async () => {
    const userToken = await token("nonveg", [], 10000);
    const auth = { authorization: `Bearer ${userToken}` };
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price > 0 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open))!;
    const quantity = Math.ceil(2030 / dish.price);
    await api.post("/api/cart/items").set(auth).send({ dishId: dish.id, quantity });
    expect((await api.post("/api/orders/preview").set(auth).send({})).status).toBe(428);
    const preview = await api.post("/api/orders/preview").set(auth).send({ highBudgetConfirmed: true });
    expect(preview.status).toBe(200);
    await api.post(`/api/confirmations/${preview.body.confirmationId}/approve`).set(auth).send({});
    expect((await api.post("/api/orders").set(auth).send({ confirmationId: preview.body.confirmationId })).status).toBe(428);
    await api.post(`/api/confirmations/${preview.body.confirmationId}/approve-budget`).set(auth).send({});
    const placed = await api.post("/api/orders").set(auth).send({ confirmationId: preview.body.confirmationId });
    expect(placed.status).toBe(201);
    process.env.ADMIN_API_KEY = "test-operations-key";
    for (const status of ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]) {
      const next = await api.post(`/api/operations/orders/${placed.body.id}/status`).set(auth)
        .set("x-operations-key", process.env.ADMIN_API_KEY!).send({ status });
      expect(next.status).toBe(200);
      expect(next.body.status).toBe(status);
    }
    expect((await api.post(`/api/operations/orders/${placed.body.id}/status`).set(auth)
      .set("x-operations-key", process.env.ADMIN_API_KEY!).send({ status: "PREPARING" })).status).toBe(409);
    delete process.env.ADMIN_API_KEY;
  });

  it("isolates carts between users", async () => {
    const first = await token("nonveg", [], 100000);
    const second = await token("nonveg", [], 100000);
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open))!;
    await api.post("/api/cart/items").set("authorization", `Bearer ${first}`).send({ dishId: dish.id, quantity: 1 });
    const response = await api.get("/api/cart").set("authorization", `Bearer ${second}`);
    expect(response.body.items).toHaveLength(0);
  });

  it("cancels a placed order and exposes the cancelled status", async () => {
    const userToken = await token("nonveg", [], 100000);
    const auth = { authorization: `Bearer ${userToken}` };
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 && db().restaurants.some(r => r.id === row.restaurant_id && r.is_open))!;
    await api.post("/api/cart/items").set(auth).send({ dishId: dish.id, quantity: 1 });
    const preview = await api.post("/api/orders/preview").set(auth).send({});
    await api.post(`/api/confirmations/${preview.body.confirmationId}/approve`).set(auth).send({});
    const placed = await api.post("/api/orders").set(auth).send({ confirmationId: preview.body.confirmationId });
    const cancelled = await api.post(`/api/orders/${placed.body.id}/cancel`).set(auth).send({});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");
    expect(cancelled.body.cancelledAt).toBeTypeOf("string");
  });

  it("serves the MCP tools using Streamable HTTP", async () => {
    const userToken = await token();
    const response = await api.post("/mcp").set("authorization", `Bearer ${userToken}`).set("accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    expect(response.status).toBe(200);
    const initialize = response.body.result ? response.body : JSON.parse(response.text.match(/data: (.+)/)?.[1] ?? "{}");
    expect(initialize.result.serverInfo.name).toBe("twiggy-genie");
    const tools = await api.post("/mcp").set("authorization", `Bearer ${userToken}`).set("accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(tools.status).toBe(200);
    const listing = tools.body.result ? tools.body : JSON.parse(tools.text.match(/data: (.+)/)?.[1] ?? "{}");
    expect(listing.result.tools.map((item: { name: string }) => item.name)).toEqual([
      "search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order",
    ]);
  });

  it("keeps MCP text and structured results consistent and excludes restaurant descriptions", async () => {
    const userToken = await token("nonveg", [], 10000);
    const auth = { authorization: `Bearer ${userToken}` };
    const dish = db().dishes.find(row => row.veg_type === "veg" && row.allergens.length === 0 && row.price < 1000 &&
      db().restaurants.some(restaurant => restaurant.id === row.restaurant_id && restaurant.is_open))!;
    await api.post("/api/cart/items").set(auth).send({ dishId: dish.id, quantity: 1 });
    const cart = await api.get("/api/cart").set(auth);
    expect(cart.body.restaurant.description).toBeUndefined();

    const response = await api.post("/mcp").set(auth).set("accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "view_cart", arguments: {} } });
    expect(response.status).toBe(200);
    const call = response.body.result ? response.body : JSON.parse(response.text.match(/data: (.+)/)?.[1] ?? "{}");
    const result = call.result;
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(JSON.parse(result.structuredContent.result).restaurant.description).toBeUndefined();
  });

  it("streams assistant text as server-sent events", async () => {
    const userToken = await token();
    const response = await api.post("/api/assistant/chat/stream").set("authorization", `Bearer ${userToken}`)
      .send({ message: "something nice", history: [] });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.text).toContain("event: token");
    expect(response.text).toContain("event: done");
  });

  it("falls back deterministically when Gemini is temporarily unavailable", async () => {
    const userToken = await token();
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 })));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await api.post("/api/assistant/chat").set("authorization", `Bearer ${userToken}`)
        .send({ message: "something nice", history: [] });
      expect(response.status).toBe(200);
      expect(response.body.mode).toBe("deterministic");
      expect(response.body.reply).toContain("What kind of food");
      expect(warning).toHaveBeenCalledOnce();
    } finally {
      delete process.env.GEMINI_API_KEY;
      vi.unstubAllGlobals();
      warning.mockRestore();
    }
  });
});
