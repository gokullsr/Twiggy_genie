import { createHash, randomUUID } from "node:crypto";
import { db, persist } from "./store.js";
import type { Cart, CartLine, Confirmation, Dish, Order, OrderStatus, Restaurant, User } from "./types.js";

export class CommerceError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function normalizeAllergen(value: string): string {
  const normalized = value.toLowerCase().trim().replace(/[\s-]+/g, "_").replace(/s$/, "");
  return normalized === "nut" ? "tree_nut" : normalized;
}

export function getCart(userId: string): Cart {
  let cart = db().carts.find(entry => entry.userId === userId);
  if (!cart) {
    cart = { userId, restaurantId: null, items: [], updatedAt: new Date().toISOString() };
    db().carts.push(cart);
  }
  return cart;
}

export function findRestaurant(id: string): Restaurant {
  const restaurant = db().restaurants.find(row => row.id === id);
  if (!restaurant) throw new CommerceError("Restaurant not found", 404);
  return restaurant;
}

export function findDish(id: string): Dish {
  const dish = db().dishes.find(row => row.id === id);
  if (!dish) throw new CommerceError("Dish not found", 404);
  return dish;
}

export function etaFor(restaurant: Pick<Restaurant, "lat" | "lng">, dishes: Dish[], user: User): number {
  const cityCenters: Record<string, { lat: number; lng: number }> = {
    bengaluru: { lat: 12.9716, lng: 77.5946 },
    mumbai: { lat: 19.076, lng: 72.8777 },
    delhi: { lat: 28.6139, lng: 77.209 },
    hyderabad: { lat: 17.385, lng: 78.4867 },
    chennai: { lat: 13.0827, lng: 80.2707 },
    pune: { lat: 18.5204, lng: 73.8567 },
  };
  const destination = user.address ?? cityCenters[user.city.toLowerCase()] ?? cityCenters.bengaluru;
  const radians = (value: number) => value * Math.PI / 180;
  const a = Math.sin(radians(destination.lat - restaurant.lat) / 2) ** 2 +
    Math.cos(radians(restaurant.lat)) * Math.cos(radians(destination.lat)) * Math.sin(radians(destination.lng - restaurant.lng) / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(...dishes.map(dish => dish.prep_minutes), 0) + Math.ceil(distanceKm / 0.35);
}

export function assertSafe(dishes: Dish[], user: User): void {
  for (const dish of dishes) {
    const allowed = user.diet === "nonveg" ||
      (user.diet === "veg" && dish.veg_type === "veg") ||
      (user.diet === "jain" && dish.veg_type === "veg" && dish.jain_friendly) ||
      (user.diet === "eggetarian" && dish.veg_type !== "nonveg");
    if (!allowed) throw new CommerceError(`${dish.name} does not meet your ${user.diet} dietary preference`, 422);
    const blocked = dish.allergens.find(allergen => user.allergens.some(item => normalizeAllergen(item) === normalizeAllergen(allergen)));
    if (blocked) throw new CommerceError(`${dish.name} contains an allergen in your profile (${blocked})`, 422);
  }
}

export async function addToCart(user: User, dishId: string, quantity = 1): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new CommerceError("Quantity must be between 1 and 20");
  const dish = findDish(dishId);
  const restaurant = findRestaurant(dish.restaurant_id);
  if (!restaurant.is_open) throw new CommerceError("This restaurant is closed and cannot accept orders", 409);
  assertSafe([dish], user);
  const cart = getCart(user.id);
  if (cart.restaurantId && cart.restaurantId !== restaurant.id && cart.items.length) throw new CommerceError("Clear your cart before ordering from another restaurant", 409);
  const existing = cart.items.find(item => item.dishId === dishId);
  const projectedSubtotal = cart.items.reduce((sum, item) => sum + findDish(item.dishId).price * (item.dishId === dishId ? quantity : item.quantity), 0)
    + (existing ? 0 : dish.price * quantity);
  if (projectedSubtotal + 30 > user.budget) throw new CommerceError(`Cart total exceeds your ₹${user.budget} budget`, 422);
  cart.restaurantId = restaurant.id;
  if (existing) existing.quantity = quantity;
  else cart.items.push({ dishId, quantity });
  cart.updatedAt = new Date().toISOString();
  await persist();
  return cart;
}

export async function updateCart(user: User, dishId: string, quantity: number): Promise<Cart> {
  const cart = getCart(user.id);
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) throw new CommerceError("Quantity must be between 0 and 20");
  if (quantity === 0) cart.items = cart.items.filter(line => line.dishId !== dishId);
  else {
    const line = cart.items.find(item => item.dishId === dishId);
    if (!line) return addToCart(user, dishId, quantity);
    const projectedTotal = cart.items.reduce((sum, item) => sum + findDish(item.dishId).price * (item.dishId === dishId ? quantity : item.quantity), 0) + 30;
    if (projectedTotal > user.budget) throw new CommerceError(`Cart total exceeds your ₹${user.budget} budget`, 422);
    line.quantity = quantity;
  }
  if (!cart.items.length) cart.restaurantId = null;
  cart.updatedAt = new Date().toISOString();
  await persist();
  return cart;
}

export function cartDetails(user: User): { cart: Cart; restaurant: Omit<Restaurant, "description"> | null; items: Array<CartLine & { dish: Dish; lineTotal: number }>; subtotal: number; deliveryFee: number; total: number; etaMinutes: number } {
  const cart = getCart(user.id);
  const restaurantRecord = cart.restaurantId ? findRestaurant(cart.restaurantId) : null;
  const restaurant = restaurantRecord ? (({ description: _description, ...safeRestaurant }) => safeRestaurant)(restaurantRecord) : null;
  const items = cart.items.map(line => {
    const dish = findDish(line.dishId);
    return { ...line, dish, lineTotal: dish.price * line.quantity };
  });
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee = subtotal ? 30 : 0;
  return { cart, restaurant, items, subtotal, deliveryFee, total: subtotal + deliveryFee, etaMinutes: restaurant ? etaFor(restaurant, items.map(item => item.dish), user) : 0 };
}

function cartHash(user: User): string {
  const snapshot = cartDetails(user);
  return createHash("sha256").update(JSON.stringify({
    restaurantId: snapshot.cart.restaurantId,
    items: [...snapshot.cart.items].sort((a, b) => a.dishId.localeCompare(b.dishId)),
  })).digest("hex");
}

export async function previewOrder(user: User, highBudgetConfirmed = false): Promise<{ confirmationId: string; expiresAt: string; preview: ReturnType<typeof cartDetails> }> {
  const preview = cartDetails(user);
  if (!preview.items.length || !preview.restaurant) throw new CommerceError("Your cart is empty");
  if (!preview.restaurant.is_open) throw new CommerceError("This restaurant is closed and cannot accept orders", 409);
  assertSafe(preview.items.map(item => item.dish), user);
  if (preview.total > user.budget) throw new CommerceError(`Total ₹${preview.total} exceeds your ₹${user.budget} budget`, 422);
  if (preview.total > 2000 && !highBudgetConfirmed) throw new CommerceError("Additional explicit confirmation is required for orders above ₹2,000", 428);
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const confirmation: Confirmation = {
    id: randomUUID(), userId: user.id, cartHash: cartHash(user), expiresAt,
    used: false, approved: false, highBudgetRequired: preview.total > 2000, highBudgetApproved: false,
  };
  db().confirmations.push(confirmation);
  await persist();
  return { confirmationId: confirmation.id, expiresAt: new Date(expiresAt).toISOString(), preview };
}

export async function approveConfirmation(user: User, confirmationId: string): Promise<void> {
  const confirmation = db().confirmations.find(item => item.id === confirmationId && item.userId === user.id);
  validateConfirmation(confirmation);
  confirmation.approved = true;
  await persist();
}

export async function approveHighBudgetConfirmation(user: User, confirmationId: string): Promise<void> {
  const confirmation = db().confirmations.find(item => item.id === confirmationId && item.userId === user.id);
  validateConfirmation(confirmation);
  if (!confirmation.highBudgetRequired) throw new CommerceError("This order does not require high-value approval", 409);
  confirmation.highBudgetApproved = true;
  await persist();
}

function validateConfirmation(confirmation: Confirmation | undefined): asserts confirmation is Confirmation {
  if (!confirmation) throw new CommerceError("Confirmation not found for this user", 404);
  if (confirmation.used) throw new CommerceError("Confirmation has already been used", 409);
  if (confirmation.expiresAt < Date.now()) throw new CommerceError("Confirmation has expired; preview your order again", 410);
}

export async function placeOrder(user: User, confirmationId: string): Promise<Order> {
  const confirmation = db().confirmations.find(item => item.id === confirmationId && item.userId === user.id);
  validateConfirmation(confirmation);
  if (!confirmation.approved) throw new CommerceError("Explicit user approval is required before placing the order", 428);
  if (confirmation.highBudgetRequired && !confirmation.highBudgetApproved) throw new CommerceError("Explicit high-value approval is required before placing this order", 428);
  const details = cartDetails(user);
  if (!details.items.length || !details.restaurant) throw new CommerceError("Your cart is empty");
  if (confirmation.cartHash !== cartHash(user)) throw new CommerceError("Cart changed after preview; preview it again", 409);
  if (!details.restaurant.is_open) throw new CommerceError("This restaurant is closed and cannot accept orders", 409);
  assertSafe(details.items.map(item => item.dish), user);
  if (details.total > user.budget) throw new CommerceError("Order exceeds your budget", 422);
  if (details.total > 2000 && !confirmation.highBudgetApproved) throw new CommerceError("Additional confirmation required", 428);
  const order: Order = {
    id: `ORD-${randomUUID().slice(0, 8).toUpperCase()}`, userId: user.id, restaurantId: details.restaurant.id,
    items: details.items.map(item => ({ dishId: item.dishId, quantity: item.quantity, name: item.dish.name, price: item.dish.price })),
    subtotal: details.subtotal, deliveryFee: details.deliveryFee, total: details.total, etaMinutes: details.etaMinutes,
    status: "PLACED", createdAt: new Date().toISOString(),
  };
  confirmation.used = true;
  db().orders.push(order);
  const cart = getCart(user.id);
  cart.items = [];
  cart.restaurantId = null;
  await persist();
  return order;
}

export async function cancelOrder(user: User, orderId: string): Promise<Order> {
  const order = db().orders.find(item => item.id === orderId && item.userId === user.id);
  if (!order) throw new CommerceError("Order not found", 404);
  if (!["PLACED", "ACCEPTED"].includes(order.status)) throw new CommerceError("This order can no longer be cancelled", 409);
  order.cancelledAt = new Date().toISOString();
  order.status = "CANCELLED";
  await persist();
  return order;
}

export function getOrder(user: User, orderId: string): Order {
  const order = db().orders.find(item => item.id === orderId && item.userId === user.id);
  if (!order) throw new CommerceError("Order not found", 404);
  return order;
}

export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<Order> {
  const order = db().orders.find(item => item.id === orderId);
  if (!order) throw new CommerceError("Order not found", 404);
  const transitions: Record<OrderStatus, OrderStatus | null> = {
    PLACED: "ACCEPTED", ACCEPTED: "PREPARING", PREPARING: "OUT_FOR_DELIVERY",
    OUT_FOR_DELIVERY: "DELIVERED", DELIVERED: null, CANCELLED: null,
  };
  if (transitions[order.status] !== status) throw new CommerceError(`Invalid order status transition: ${order.status} → ${status}`, 409);
  order.status = status;
  await persist();
  return order;
}
