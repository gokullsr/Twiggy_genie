import { z } from "zod";
import { db } from "./store.js";
import { assertSafe, etaFor } from "./commerce.js";
import { addToCart, cancelOrder, cartDetails, findDish, findRestaurant, getOrder, placeOrder, previewOrder } from "./commerce.js";
import type { User } from "./types.js";

export const toolSchemas = {
  search_restaurants: {
    input: z.object({ city: z.string().optional(), cuisine: z.string().optional(), vegetarian: z.boolean().optional(), minRating: z.number().min(0).max(5).optional(), maxPrice: z.number().positive().optional(), maxEta: z.number().positive().optional() }),
    output: z.object({ result: z.string() }),
  },
  get_menu: { input: z.object({ restaurantId: z.string() }), output: z.object({ result: z.string() }) },
  add_to_cart: { input: z.object({ dishId: z.string(), quantity: z.number().int().min(1).max(20) }), output: z.object({ result: z.string() }) },
  view_cart: { input: z.object({}), output: z.object({ result: z.string() }) },
  preview_order: { input: z.object({ highBudgetConfirmed: z.boolean().optional().default(false) }), output: z.object({ result: z.string() }) },
  place_order: { input: z.object({ confirmationId: z.string() }), output: z.object({ result: z.string() }) },
  track_order: { input: z.object({ orderId: z.string() }), output: z.object({ result: z.string() }) },
  cancel_order: { input: z.object({ orderId: z.string() }), output: z.object({ result: z.string() }) },
};

export type ToolName = keyof typeof toolSchemas;
export type ToolInput<T extends ToolName> = z.infer<(typeof toolSchemas)[T]["input"]>;
export const toolNames = Object.keys(toolSchemas) as ToolName[];

export async function executeTool(user: User, name: ToolName, args: Record<string, unknown>, approveForOrder = false): Promise<unknown> {
  const parsed = toolSchemas[name].input.parse(args);
  switch (name) {
    case "search_restaurants": {
      const input = parsed as z.infer<typeof toolSchemas.search_restaurants.input>;
      const restaurants = db().restaurants.filter(restaurant => {
        const safeDishes = db().dishes.filter(dish => {
          if (dish.restaurant_id !== restaurant.id || (input.maxPrice !== undefined && dish.price > input.maxPrice) || (input.vegetarian && dish.veg_type !== "veg")) return false;
          try { assertSafe([dish], user); return true; } catch { return false; }
        });
        const etaMinutes = etaFor(restaurant, safeDishes, user);
        return safeDishes.length > 0 &&
        restaurant.city.toLowerCase() === (input.city ?? user.city).toLowerCase() &&
        (!input.cuisine || restaurant.cuisine.toLowerCase().includes(input.cuisine.toLowerCase())) &&
        (!input.minRating || restaurant.rating >= input.minRating) &&
        (!input.maxEta || etaMinutes <= input.maxEta);
      }).map(restaurant => {
        const dishes = db().dishes.filter(dish => dish.restaurant_id === restaurant.id && (input.maxPrice === undefined || dish.price <= input.maxPrice) && (!input.vegetarian || dish.veg_type === "veg"));
        return { id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine, rating: restaurant.rating, is_open: restaurant.is_open, etaMinutes: etaFor(restaurant, dishes, user) };
      });
      return restaurants.slice(0, 20);
    }
    case "get_menu": {
      const { restaurantId } = parsed as z.infer<typeof toolSchemas.get_menu.input>;
      findRestaurant(restaurantId);
      return db().dishes.filter(dish => dish.restaurant_id === restaurantId).filter(dish => {
        try { assertSafe([dish], user); return true; } catch { return false; }
      });
    }
    case "add_to_cart": {
      const input = parsed as z.infer<typeof toolSchemas.add_to_cart.input>;
      await addToCart(user, input.dishId, input.quantity);
      return cartDetails(user);
    }
    case "view_cart": return cartDetails(user);
    case "preview_order": {
      const input = parsed as z.infer<typeof toolSchemas.preview_order.input>;
      return previewOrder(user, input.highBudgetConfirmed);
    }
    case "place_order": {
      if (!approveForOrder) throw new Error("Explicit user approval is required before calling place_order");
      const { confirmationId } = parsed as z.infer<typeof toolSchemas.place_order.input>;
      return placeOrder(user, confirmationId);
    }
    case "track_order": {
      const { orderId } = parsed as z.infer<typeof toolSchemas.track_order.input>;
      return getOrder(user, orderId);
    }
    case "cancel_order": {
      const { orderId } = parsed as z.infer<typeof toolSchemas.cancel_order.input>;
      return cancelOrder(user, orderId);
    }
  }
}
