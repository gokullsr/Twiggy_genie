import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { DishModel, RestaurantModel, StoreStateModel } from "./models.js";
import type { Database, Dish, Restaurant } from "./types.js";

const DATA_FILE = path.resolve(process.env.DATA_FILE ?? "./data/twiggy.json");
let database: Database;
let writeQueue: Promise<void> = Promise.resolve();

export async function initializeStore(): Promise<void> {
  let seededRestaurants: Restaurant[];
  let seededDishes: Dish[];
  try {
    const datasetPath = path.resolve("dataset/twiggy_genie_v1");
    [seededRestaurants, seededDishes] = await Promise.all([
      fs.readFile(path.join(datasetPath, "restaurants.json"), "utf8").then(JSON.parse),
      fs.readFile(path.join(datasetPath, "dishes.json"), "utf8").then(JSON.parse),
    ]);
  } catch (error) {
    throw new Error("Dataset files are missing or invalid under dataset/twiggy_genie_v1", { cause: error });
  }
  try {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
    const saved = JSON.parse(await fs.readFile(DATA_FILE, "utf8")) as Database;
    database = { ...saved, restaurants: seededRestaurants, dishes: seededDishes, users: saved.users ?? [], carts: saved.carts ?? [], orders: saved.orders ?? [], confirmations: saved.confirmations ?? [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    database = { restaurants: seededRestaurants, dishes: seededDishes, users: [], carts: [], orders: [], confirmations: [] };
    await persist();
  }
  if (process.env.MONGODB_URI) {
    try {
      await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 2500 });
      await Promise.all([
        RestaurantModel.bulkWrite(seededRestaurants.map(row => ({ updateOne: { filter: { id: row.id }, update: { $set: row }, upsert: true } }))),
        DishModel.bulkWrite(seededDishes.map(row => ({ updateOne: { filter: { id: row.id }, update: { $set: row }, upsert: true } }))),
      ]);
      const state = await StoreStateModel.findOne({ id: "primary" }).lean() as { users?: Database["users"]; carts?: Database["carts"]; orders?: Database["orders"]; confirmations?: Database["confirmations"] } | null;
      if (state) {
        database.users = state.users ?? database.users;
        database.carts = state.carts ?? database.carts;
        database.orders = state.orders ?? database.orders;
        database.confirmations = state.confirmations ?? database.confirmations;
      }
      await persist();
      console.info("MongoDB connected and seeded; commerce state is mirrored to MongoDB and persistent local JSON.");
    } catch (error) {
      console.warn("MongoDB unavailable; continuing with persistent local JSON storage.", error);
    }
  }
}

export function db(): Database {
  if (!database) throw new Error("Store has not been initialized");
  return database;
}

export async function persist(): Promise<void> {
  const snapshot = JSON.stringify(database, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
    const temp = `${DATA_FILE}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, snapshot, "utf8");
    await fs.rename(temp, DATA_FILE);
    if (mongoose.connection.readyState === 1) {
      try {
        await StoreStateModel.updateOne({ id: "primary" }, {
          $set: { id: "primary", users: database.users, carts: database.carts, orders: database.orders, confirmations: database.confirmations },
        }, { upsert: true });
      } catch (error) {
        console.error("MongoDB persistence failed; local JSON data was saved successfully.", error);
      }
    }
  });
  return writeQueue;
}

export function id(): string {
  return randomUUID();
}
