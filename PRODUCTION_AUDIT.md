# Production Readiness Audit

**Audit date:** 2026-12-27  
**Project:** Twiggy Genie  
**Audited deployments:** Vercel frontend and Render API supplied in the audit request

## Executive summary

The existing application was audited in place; its architecture and required API/MCP names were preserved. The deployed frontend and backend were reachable, authenticated REST operations and all eight MCP tools were exercised, and a real order was placed only after explicit approval and then cancelled. The workspace changes add a production startup path, fail-fast production JWT validation, a CORS origin allowlist, frontend usability/error-handling fixes, and more truthful AI-cost reporting.

The workspace now builds and passes its automated tests. **The changes listed below are local and have not been pushed or deployed.** The currently deployed backend still returns wildcard CORS headers until these changes are deployed. Render environment variables and storage configuration could not be inspected from the public endpoints, and a successful live Gemini function call could not be verified.

## Findings, causes, and disposition

| Finding | Root cause / evidence | Disposition |
| --- | --- | --- |
| Deployed API responds with `Access-Control-Allow-Origin: *`. | The live Render service was still running the pre-audit application. | Source now allows only `CORS_ORIGINS` (default: localhost and the supplied Vercel origin), while allowing requests without an `Origin` header for native/MCP clients. The compiled app was verified locally. **Deploy this change and set `CORS_ORIGINS` in Render.** |
| Production startup/build path was not explicit. | The existing start/build configuration did not provide the verified compiled backend entry point. | TypeScript now emits backend and MCP output under `dist/`; `npm start` launches the compiled API, which listens on `process.env.PORT`. Verified below. |
| Production could fall back to a known development JWT secret. | The development fallback was usable if production omitted `JWT_SECRET`. | Startup now fails in production unless `JWT_SECRET` is at least 32 characters and is not the sample placeholder. Development behavior is unchanged. |
| Mobile users could not open the cart; Help did nothing. | The cart sidebar was desktop-only and the Help control had no action. | Added a mobile cart drawer/toggle, a working Help dialog, and Escape-key dismissal. |
| API errors could be obscured when the server returned non-JSON text. | The frontend assumed every response body was JSON and did not consistently surface server errors. | Shared response parsing now handles non-JSON errors and HTTP failures explicitly. |
| Repeatedly adding a dish did not reliably increase its quantity. | The frontend reused a non-incrementing quantity when adding an existing line. | Add now requests the current quantity plus one. |
| Keyboard and navigation affordances were incomplete. | The home/brand action, keyboard shortcuts, and profile control did not provide the expected accessible behavior. | Added home navigation, Ctrl/Cmd+K conversation reset, Escape dismissal, and keyboard-accessible profile interaction. |
| Evaluator could report zero cost when Gemini was configured but rejected requests. | The runner inferred zero cost without provider billing data. | It now reports cost as unavailable whenever Gemini is configured; zero is reported only for the explicitly no-key deterministic run. |
| `.env.example` was not included in Git. | A later `**/.env.*` ignore rule overrode the earlier exception for `.env.example`. | Moved the exception after the ignore rules so the safe environment template is visible to Git and can be pushed. |
| Gemini availability is not established. | The configured local provider returned HTTP 429; the deployed assistant reported deterministic mode. Render credentials, model settings, and logs were not available to diagnose quota/configuration. | Not represented as fixed. See measured results and deployment limitations. |
| Production data durability is unverified. | The public API does not reveal whether Render uses MongoDB or a persistent disk, and dashboard access was unavailable. | Not represented as fixed. Configure `MONGODB_URI` or mount a persistent disk and set `DATA_FILE` before relying on production orders. |
| The frontend has no signup/login screens. | Authentication endpoints exist, but the UI uses a passwordless guest evaluation token. | No UI auth flow was added; this is documented as a product limitation. |
| Public signup and evaluation-token routes have no application-level rate limiting. | No rate-limiting middleware was present in the inspected backend. | Not changed in this audit. Apply edge/API rate limits or add an appropriate production rate limiter before significant public traffic. |
| Authentication tokens are stored in browser `localStorage`. | The current client uses bearer-token authentication rather than cookies. | Preserved to avoid changing the authentication model. This remains an XSS-sensitive storage choice; use a reviewed HttpOnly-cookie design if the threat model requires it. |

## Verification performed and actual results

### Deployed services

- Vercel frontend loaded successfully. Its deployed bundle contained `https://twiggy-genie-in8i.onrender.com` as the API URL and no localhost API fallback.
- Render `/health` returned HTTP 200. A browser CORS preflight from the Vercel origin succeeded, but the deployed response used wildcard `Access-Control-Allow-Origin`; the source allowlist change is not live yet.
- The deployed UI was exercised at desktop and 390 px mobile widths. The page rendered without observed browser-console/page errors, failed requests, or horizontal overflow after reload. A suggested cuisine action returned recommendations and tool traces in deterministic mode.
- Registration, login, profile access, restaurant search, menu retrieval, SSE chat, cart changes, and user-scoped order access were exercised against the deployed API.
- Dietary, allergen, and budget protections were checked. A second user's cart was isolated; cross-user order access was rejected.
- Order preview required explicit approval; an unapproved placement was rejected. An approved order was placed, duplicate/reused confirmation was rejected, tracking worked, and cancellation succeeded. The MCP order followed the same approval rule and was also cancelled.
- The live Streamable HTTP `/mcp` endpoint rejected missing bearer authentication. Authenticated requests exercised all required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Official MCP Inspector CLI attempts were **inconclusive**. The current Inspector documentation requires Node 22.23.4+ (this workspace has Node 20.19.5); a Node-20-compatible Inspector 0.14.1 attempt returned a generic connection-closed error against the local server. Authenticated direct Streamable HTTP requests did succeed. Inspector-specific compatibility must be rechecked using a supported Node runtime and a verified Inspector configuration before claiming it passed.
- The assistant on the deployed service reported deterministic mode. No successful deployed Gemini function call was observed.
- Audit-created synthetic test accounts cannot be removed through the exposed API. The test orders were cancelled; no payment or delivery integration was involved.

### Workspace checks

| Command / check | Result |
| --- | --- |
| `npm test` | **21 passed**. Includes catalog counts (120 restaurants / 3,000 dishes), auth, CORS, production JWT configuration, cart isolation, safety rules, confirmation approval/binding/expiry/reuse, order lifecycle, MCP initialization/tool behavior, SSE, and Gemini-outage fallback. |
| `npm run build` | **Passed**; emitted backend/MCP JavaScript and built the Vite frontend. |
| Fresh install: `npm ci --include=dev`, `npm run build`, `npm start` in an isolated copy without `.env` or existing `node_modules` | **Passed**. Install added 386 packages; build succeeded; the fresh production process returned `/health` 200, evaluation token 200, and authenticated cart 200. |
| `npm run evaluate` with `GEMINI_API_KEY` unset | **40/40 (100%)**; 0 constraint, allergen, diet, budget, or confirmation violations; 2.25 average tool calls; 21 ms average latency; deterministic mode; estimated model cost ₹0.00. |
| Evaluation with Gemini configured | **40/40 (100%)**; 0 measured violations; 2.25 average tool calls; 2,513 ms average latency. Gemini returned HTTP 429 and the deterministic fallback handled the intents. Provider cost was unavailable, not assumed to be zero. |
| `npm audit --omit=dev --audit-level=high` | **0 vulnerabilities reported** in production dependencies. |
| Compiled production startup (`npm start`, custom port) | **Passed** with `NODE_ENV=production`, a temporary strong secret, isolated temporary data path, and explicit Vercel CORS origin. `/health` returned 200, `/api/eval/token` returned 200, Bengaluru restaurant search returned 20 results, and preflight returned 204 with the exact allowed origin. |
| Invalid production JWT configuration | **Rejected** by focused tests for missing, short, and placeholder secrets; a 32-character secret was accepted. |
| Local frontend at 390 px | **Passed**; document width equalled viewport width (390 px), with no console errors, page errors, or failed requests. Help and mobile cart interactions were also manually exercised. |

The compiled-start smoke test used temporary local JSON storage and did **not** verify MongoDB connectivity or persistence across a Render restart. The local data file `data/twiggy.json` was not used as test state and remains excluded from Git.

## Files changed in this audit

- `.env.example` — production mode, JWT secret guidance, and CORS allowlist configuration.
- `.gitignore` — ensures the safe root `.env.example` template is not masked by the later environment-file ignore rule.
- `README.md` — production deployment instructions, current evaluation results, and known feature limitations.
- `backend/src/app.ts` — CORS allowlist.
- `backend/src/auth.ts` — production JWT-secret validation.
- `backend/src/index.ts` — startup validation, initialization, and `PORT`-based listener.
- `backend/tsconfig.json` — compiled output layout for deployment.
- `backend/tests/commerce.test.ts` — CORS and production-secret regression tests.
- `frontend/src/App.tsx` — response/error handling, mobile cart, Help, keyboard/navigation improvements, and quantity increment.
- `frontend/src/styles.css` — Help and mobile cart presentation.
- `package.json` — production build/start scripts.
- `scripts/evaluate.ts` — accurate configured-provider cost reporting.
- `PRODUCTION_AUDIT.md` — this report.

No required REST routes or MCP tool names were changed.

## Remaining deployment limitations and release checklist

1. Push and deploy the workspace changes; the deployed services currently run the previous version.
2. In Render, set `NODE_ENV=production`, a private random `JWT_SECRET` of at least 32 characters, and `CORS_ORIGINS=https://twiggy-genie-beta-one.vercel.app` (include any required preview origins explicitly).
3. Render build command: `npm ci --include=dev && npm run build`. Start command: `npm start`. Render supplies `PORT`.
4. Configure durable storage: either set `MONGODB_URI` to a reachable MongoDB deployment, or attach a persistent disk and set `DATA_FILE` to a path on its mount (for example `/var/data/twiggy.json`). Do not rely on the default JSON path on an ephemeral filesystem.
5. Keep `dataset/twiggy_genie_v1` present at the repository root for backend startup/seeding.
6. In Vercel, use `frontend` as the project root, set build-time `VITE_API_URL=https://twiggy-genie-in8i.onrender.com`, and use `dist` as the output directory; redeploy after changing it.
7. Configure `GEMINI_API_KEY`/`GEMINI_MODEL` only with valid provider access and sufficient quota. Verify a successful function-calling response in deployment logs; deterministic fallback is not proof that Gemini works.
8. After deployment, verify `/health`, an allowed and a denied browser preflight, a protected API call, MCP initialization/tool listing with a bearer token, and storage persistence across a restart.
9. Re-run MCP Inspector against `/mcp` from a supported Node runtime and verify initialization plus all eight tools.
10. Add edge/application rate limits for public signup and evaluation-token creation before opening the service to substantial traffic.

Payments, restaurant dispatch, delivery tracking, and production order-status automation are not integrated. Order lifecycle changes currently require the protected operations endpoint.
