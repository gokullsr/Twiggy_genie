import "dotenv/config";
import { initializeStore, db } from "./store.js";

initializeStore().then(() => {
  console.info(`Seeded ${db().restaurants.length} restaurants and ${db().dishes.length} dishes.`);
}).catch(error => {
  console.error("Seeding failed:", error);
  process.exitCode = 1;
});
