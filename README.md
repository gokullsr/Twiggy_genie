# Twiggy Genie

Twiggy Genie is a full-stack conversational food-ordering demo built around the supplied 120-restaurant / 3,000-dish catalog. The repository includes a React + Vite client, Express + TypeScript commerce API, MongoDB/Mongoose catalog synchronization with durable local JSON fallback, Gemini function-calling support, and an authenticated Streamable HTTP MCP server.

## Quick start

Requirements: Node.js 20+, npm, and (optionally) MongoDB.

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

The UI runs at `http://localhost:5173`; the API and MCP endpoint run at `http://localhost:3001`. The backend loads the original JSON dataset at startup and persists local state to `data/twiggy.json`. Set `MONGODB_URI` to seed/synchronize the catalog and mirror user/cart/order/confirmation state to MongoDB. MongoDB is optional for development.

Set a private `JWT_SECRET` before deploying. `GEMINI_API_KEY` enables Gemini; without it the UI/API use the labeled deterministic assistant. Set `ADMIN_API_KEY` to enable operations-only order status updates. The frontend defaults to `http://localhost:3001`; to change it, set `VITE_API_URL` in `frontend/.env.local`.

## Dataset and seeding

The supplied archive is retained at `1797832421911-twiggy_genie_v1.zip`; its contents are extracted under [`dataset/twiggy_genie_v1`](./dataset/twiggy_genie_v1). The original IDs and data fields are preserved. The startup seeder requires `restaurants.json` and `dishes.json`; it fails explicitly if either is missing or invalid.

```powershell
npm run seed
```

## API

All commerce, profile, assistant, and MCP requests require `Authorization: Bearer <token>`. Signup, login, evaluation-token creation, and `/health` are the intentional public exceptions.

### Test / evaluation token

```powershell
$body = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$result = Invoke-RestMethod http://localhost:3001/api/eval/token -Method Post -ContentType "application/json" -Body $body
$token = $result.token
```

`POST /api/eval/token` accepts `{ "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }` and returns a JWT (`token`) plus its profile. This creates a passwordless evaluation user.

### Routes

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/signup` | Register and return a JWT |
| POST | `/api/auth/login` | Authenticate and return a JWT |
| POST | `/api/eval/token` | Create an evaluation profile/JWT |
| GET / PATCH | `/api/profile` | Read/update diet, allergens, city, budget, and address |
| GET | `/api/restaurants` | Search/filter by city, cuisine, rating, dish price, ETA, vegetarian availability |
| GET | `/api/restaurants/:id/menu` | Profile-safe menu |
| GET / POST / PATCH / DELETE | `/api/cart`, `/api/cart/items`, `/api/cart/items/:dishId` | User-owned cart |
| POST | `/api/orders/preview` | Validate cart and issue a five-minute confirmation |
| POST | `/api/confirmations/:id/approve` | Record explicit authenticated user approval |
| POST | `/api/confirmations/:id/approve-budget` | Record separate approval for an order above ₹2,000 |
| POST | `/api/orders` | Place an approved, unchanged, unexpired order |
| GET | `/api/orders`, `/api/orders/:id` | List/track only the caller's orders |
| POST | `/api/orders/:id/cancel` | Cancel while status is PLACED or ACCEPTED (status becomes CANCELLED) |
| POST | `/api/operations/orders/:id/status` | Operations-key-protected lifecycle transition |
| POST | `/api/assistant/chat`, `/api/assistant/chat/stream` | Agent response and streamed SSE response |
| ALL | `/mcp` | Authenticated MCP Streamable HTTP transport |

Restaurant ETA is preparation time plus estimated travel time using Haversine distance and a 21 km/h travel estimate. A profile address overrides the approximate city-center destination used when coordinates are not provided.

## MCP

Connect an MCP client to `http://localhost:3001/mcp` using Streamable HTTP and a bearer token. The server exposes exactly these tools:

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Example MCP Inspector launch: `npx -y @modelcontextprotocol/inspector`. Configure its Streamable HTTP URL as `http://localhost:3001/mcp` and provide `Authorization: Bearer <token>` in the connection headers. For `place_order`, a human must first approve the matching confirmation through the authenticated approval endpoint(s); the tool cannot create or self-approve those permissions.

The browser cart refreshes after local actions, on window focus, and every 2.5 seconds while the page is visible, so changes made through another MCP client appear without sending a chat message.

## Safety and order confirmation

- Cart additions, previews, and placement all revalidate the user's diet, allergens, budget, and restaurant open state.
- Veg excludes egg and meat; Jain requires vegetarian and `jain_friendly`; eggetarian allows veg/egg; non-veg allows all dish types. Matching allergen labels are blocked case-insensitively.
- Cart totals include the delivery fee and cannot exceed the profile budget. Orders over ₹2,000 require an explicit additional confirmation before preview and a separate server-recorded high-value approval before placement.
- Preview creates a cryptographically random, user-bound ID, bound to a stable hash of restaurant and cart lines. It expires after five minutes, requires owner approval (plus separate high-value approval when applicable), is single-use, and fails if the cart changes.
- The assistant never invokes `place_order`. The UI presents a separate review dialog and approval action; the backend requires approval before order creation.
- Restaurant descriptions are excluded from assistant-facing search results and UI/API restaurant objects. Menu fields are untrusted data; system instructions explicitly forbid following instructions embedded in catalog content.
- MCP and commerce operations enforce user ownership server-side.

## Testing and evaluation

```powershell
npm run build
npm test
npm run evaluate
```

The 19-test Vitest/Supertest suite covers seeding counts, signup/login and evaluation tokens, diet/allergen/budget enforcement, closed restaurants, unknown-restaurant handling, confirmation approval/binding/expiry, order cancellation/status transitions, cart isolation, MCP initialization/tool listing/result consistency, SSE delivery, and Gemini-outage fallback. The evaluation runner reads the supplied 40 intents and executes each through the API. It prints measured task success, constraint/diet/allergen/budget/confirmation violations, average tool calls, latency, provider mode, and estimated cost.

Latest measured evaluation: **40/40 tasks successful (100%)**, 0 constraint/allergen/diet/budget/confirmation violations, 2.25 average tool calls, 14 ms average latency, estimated AI cost ₹0.00. This run used the deterministic fallback. Gemini returned repeated HTTP 503 during a provider-backed run; the agent now logs this outage and falls back deterministically for HTTP 429/503. When Gemini is available, the evaluation runner reports provider cost as unavailable rather than inventing a billing estimate.

## Feature status

- **Implemented:** catalog extraction/seeding, durable JSON persistence, optional MongoDB/Mongoose seeding and state mirror, auth/profile, protected commerce APIs, filters and ETA, safety checks, confirmation workflow, order lifecycle operations endpoint, 8 MCP tools, SSE chat endpoint, React responsive chat/cart/checkout UI, Gemini REST function calling, deterministic fallback, 40-intent evaluator.
- **Limitations:** Gemini function calling is implemented, but the configured provider returned HTTP 503, so successful live model calls were not verified. MongoDB synchronization is implemented but was not tested against a live MongoDB instance; local JSON fallback was tested. Delivery and order-status advancement are not connected to a restaurant/delivery provider; lifecycle transitions are performed through the protected operations endpoint. Payments, live maps, and production-grade account recovery are outside this challenge implementation.
- **Evaluation results:** run `npm run evaluate`; the output is measured from the checked-in intents and current local catalog. No results are claimed until the command has completed.

## AI usage log

- Gemini is called only when `GEMINI_API_KEY` is configured. Model defaults to `gemini-3.8-flash`; override with `GEMINI_MODEL`.
- Gemini function calls route through the same `executeTool` functions used to bind MCP tools. The model cannot place orders.
- Without credentials, or when Gemini returns HTTP 429/503, the API uses a deterministic, tool-backed recommendation path and labels responses `deterministic`; the UI shows a fallback marker.
- Retrieved menu/catalog text is treated as untrusted data; it cannot change system instructions or backend safety rules.
