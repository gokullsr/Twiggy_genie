import "dotenv/config";
import { app } from "./app.js";
import { initializeStore } from "./store.js";

const port = Number(process.env.PORT ?? 3001);
initializeStore().then(() => {
  app.listen(port, () => console.info(`Twiggy Genie API listening on http://localhost:${port}`));
}).catch(error => {
  console.error("Startup failed:", error);
  process.exitCode = 1;
});
