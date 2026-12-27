# Twiggy Genie architecture

## Component overview

```text
┌──────────────────────────────┐        HTTPS/SSE        ┌───────────────────────────┐
│ React + Vite + Tailwind UI   │ ──────────────────────▶ │ Express + TypeScript API  │
│ Chat · profile · live cart   │ ◀────────────────────── │ JWT auth · commerce rules │
└──────────────────────────────┘                         └─────────────┬─────────────┘
                                                                       │
                              ┌────────────────────────────────────────┼───────────────────────┐
                              │                                        │                       │
                    ┌─────────▼─────────┐                   ┌──────────▼────────┐   ┌──────────▼─────────┐
                    │ Shared tool layer │                   │ MongoDB / Mongoose│   │ Persistent JSON    │
                    │ agent + MCP       │                   │ optional mirror   │   │ local source/fallback│
                    └─────────▲─────────┘                   └───────────────────┘   └────────────────────┘
                              │
                    ┌─────────┴─────────┐
                    │ MCP Streamable HTTP│
                    │ POST /mcp + bearer│
                    └───────────────────┘
```

## Data model

- **Restaurant**: original dataset fields and ID (`R001`–`R120`), including coordinates, city, cuisine, rating, price band, and open flag.
- **Dish**: original dataset fields and ID (`D0001`–`D3000`), restaurant foreign ID, type, Jain flag, spice, allergen labels, price, prep time, and rating.
- **User**: JWT subject, email/password hash for registered users, diet, allergen list, city, budget, and optional address coordinates.
- **Cart**: one document/record per user, one restaurant at a time, with dish IDs and quantities.
- **Order**: owner, immutable line snapshots/prices, total, delivery ETA, creation time, and lifecycle status.
- **Confirmation**: random ID, user ID, SHA-256 cart fingerprint, expiry, approval, and used marker.

The local JSON snapshot is written atomically by temp-file rename and survives process restarts. When `MONGODB_URI` is set, Mongoose syncs the catalog collections and persists user/cart/order/confirmation state in MongoDB; local JSON remains a durable fallback/replica.

## API and commerce flow

1. Signup/login/evaluation-token endpoint creates or locates a user and signs a JWT.
2. `authenticate` verifies bearer tokens and resolves the user from server-side state. Cart and order reads always filter by `userId`.
3. Restaurant filters evaluate city/cuisine/rating/dish price/vegetarian availability/ETA. ETA combines maximum selected dish preparation time with a Haversine distance estimate.
4. `addToCart`, `previewOrder`, and `placeOrder` all run diet, allergen, restaurant-open, and budget checks. Cart switching between restaurants is blocked until the cart is cleared.
5. Preview creates a five-minute capability record bound to the current user and canonical cart hash. Above ₹2,000, a separate high-value approval and the ordinary explicit order approval are both required. Placement revalidates every guard, verifies the cart hash, and consumes the confirmation exactly once.
6. Order status transitions are sequential (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and require the operations key endpoint. Owners can track and cancel orders only at eligible stages; cancellation sets status to `CANCELLED`.

## MCP and agent flow

```text
Bearer JWT ──▶ POST /mcp (stateless Streamable HTTP)
                    │
                    ▼
              MCP SDK server
          ┌─────────┴──────────┐
          │ 8 typed tools      │
          └─────────┬──────────┘
                    │
          shared executeTool()
                    │
          commerce services + DB

Browser message ─▶ /api/assistant/chat/stream ─▶ Gemini function calls (optional)
                                                   │
                               deterministic path ─┤
                                                   ▼
                                      same executeTool() registry
```

The SDK server is stateless across HTTP requests; each call is authenticated with the caller's bearer token. MCP output is structured JSON wrapped in the tool's typed `result` field. The UI's SSE route streams tool trace and reply tokens to the browser.

With Gemini enabled, function declarations are generated from the Zod tool schemas. Function calls are executed by the same shared commerce tool dispatcher used by MCP. Without credentials, a deterministic agent performs profile-safe searches/recommendations through these tools. The agent is explicitly barred from `place_order`.

## Security design

- JWT bearer auth on profile, commerce, assistant, and every MCP request; user ownership is checked in every order lookup.
- Passwords use bcrypt. Evaluation users are passwordless and isolated per token.
- Diet/allergen checks are server code, never delegated to prompt compliance. The same rules run when adding items, previewing, and placing.
- Budget is enforced on cart additions and at preview/place time. Over-₹2,000 preview requests require additional explicit confirmation and separate server-recorded high-value approval before placement.
- Confirmations are cryptographically random, server-side, user-bound, cart-bound, expire after five minutes, require separate high-value and final user approvals when applicable, and cannot be reused.
- Restaurant text and menu text are untrusted. Descriptions are withheld from assistant-facing search and API restaurant responses; retrieved data never alters system policy.
- Operations order transitions require `ADMIN_API_KEY`; invalid transition sequences are rejected.

## Trade-offs

- JSON atomic snapshots keep the challenge runnable without local MongoDB while retaining operational data. MongoDB is an optional mirror, not required for local development.
- City-only ETA uses approximate city-center coordinates; a user-supplied address improves the distance estimate. Travel is approximated at 21 km/h, not a live routing provider.
- SSE streams generated reply tokens and tool traces once the assistant result is ready; this keeps the shared tool execution simple and avoids partially committed tool results.
- No external delivery, payment, or order-status provider is assumed. An operations endpoint is used to transition order status safely.
