import "dotenv/config";
import { app } from "./app.js";
import { validateAuthConfiguration } from "./auth.js";
import { initializeStore } from "./store.js";

const port = Number(process.env.PORT ?? 3001);
async function start(): Promise<void> {
  validateAuthConfiguration();
  await initializeStore();
  app.listen(port, () => console.info(`Twiggy Genie API listening on port ${port}`));
}

start().catch(error => {
  console.error("Startup failed:", error);
  process.exitCode = 1;
});
