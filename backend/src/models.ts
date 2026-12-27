import mongoose, { Schema } from "mongoose";

export const RestaurantModel = mongoose.models.Restaurant ?? mongoose.model("Restaurant", new Schema({
  id: { type: String, unique: true, index: true }, name: String, city: String, cuisine: String,
  description: String, lat: Number, lng: Number, rating: Number, open_hours: String, is_open: Boolean, price_band: Number,
}, { strict: false }));

export const DishModel = mongoose.models.Dish ?? mongoose.model("Dish", new Schema({
  id: { type: String, unique: true, index: true }, restaurant_id: String, name: String, veg_type: String,
  jain_friendly: Boolean, spice_level: Number, allergens: [String], price: Number, prep_minutes: Number, rating: Number,
}, { strict: false }));

export const UserModel = mongoose.models.User ?? mongoose.model("User", new Schema({
  id: { type: String, unique: true, index: true }, email: { type: String, unique: true }, passwordHash: String,
  diet: String, allergens: [String], city: String, budget: Number, address: Schema.Types.Mixed,
}, { timestamps: true }));

export const OrderModel = mongoose.models.Order ?? mongoose.model("Order", new Schema({
  id: { type: String, unique: true, index: true }, userId: { type: String, index: true }, restaurantId: String,
  items: [Schema.Types.Mixed], subtotal: Number, deliveryFee: Number, total: Number, etaMinutes: Number, status: String,
}, { timestamps: true }));

export const StoreStateModel = mongoose.models.StoreState ?? mongoose.model("StoreState", new Schema({
  id: { type: String, unique: true }, users: [Schema.Types.Mixed], carts: [Schema.Types.Mixed],
  orders: [Schema.Types.Mixed], confirmations: [Schema.Types.Mixed],
}, { versionKey: false }));
