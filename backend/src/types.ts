export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface User {
  id: string;
  email: string;
  passwordHash?: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address?: { lat: number; lng: number; text: string };
}

export interface CartLine {
  dishId: string;
  quantity: number;
}

export interface Cart {
  userId: string;
  restaurantId: string | null;
  items: CartLine[];
  updatedAt: string;
}

export type OrderStatus = "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
export interface Order {
  id: string;
  userId: string;
  restaurantId: string;
  items: Array<CartLine & { name: string; price: number }>;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  status: OrderStatus;
  createdAt: string;
  cancelledAt?: string;
}

export interface Confirmation {
  id: string;
  userId: string;
  cartHash: string;
  expiresAt: number;
  used: boolean;
  approved: boolean;
  highBudgetRequired: boolean;
  highBudgetApproved: boolean;
}

export interface Database {
  restaurants: Restaurant[];
  dishes: Dish[];
  users: User[];
  carts: Cart[];
  orders: Order[];
  confirmations: Confirmation[];
}
