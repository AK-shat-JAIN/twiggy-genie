# Twiggy Genie

[Web app](https://twiggy-genie-mu-azure.vercel.app) · [Architecture](ARCHITECTURE.md) · [Walkthrough](INTERVIEW_PREP.md)

A simulated Indian food delivery service for chat and MCP clients. The supplied v1 catalogue includes 120 restaurants, 3,000 dishes and 40 test prompts across six cities. Orders have no payment or real delivery.

## Run locally

Use Node 24 and npm. Run `npm ci`, then `npm start` and open http://localhost:3000. Without environment variables, users live in process memory and the assistant uses deterministic language rules. Restarting clears local data. For persistent development copy .env.example to .env and run `node --env-file=.env local.js`. Use a dedicated development database.

- DATABASE_URL is a pooled PostgreSQL URL with TLS. The server creates the genie table on first use. Production uses DATABASE_URL or POSTGRES_URL when available. Otherwise connect a private Vercel Blob store with BLOB_READ_WRITE_TOKEN. New sessions use Neon when both are configured. Existing Blob users remain in Blob.
- GEMINI_API_KEY enables Gemini function calling for search filters. Only the request text goes to Google. Keep keys server-side and avoid sensitive information in chat.
- GEMINI_MODEL overrides the default gemini-3.1-flash-lite. Choose an available free-tier model with function calling. Timeouts and quota errors trigger a visible fallback in the tool trace.

**Test login** — open a private window for a fresh guest (Bengaluru, vegetarian, ₹500). To test login, use Sign in → Sign up with your own test email and a unique password of at least eight characters, then log out and back in. No shared password. Edit profile before filling your bag. Profile changes reset the cart.

Try “spicy vegetarian food under ₹300 in 30 minutes, no peanuts”, “make it two”, “swap for something less spicy”, “review order”, then “yes”. “No” dismisses confirmation. “Clear cart” starts over. Tracking advances every 15 seconds. Cancel during the first 30 seconds. “My usual” copies the last non-cancelled order for review.

## Connect an MCP client

~~~sh
BASE=https://twiggy-genie-mu-azure.vercel.app
curl -sS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
~~~

Each call creates a separate user and returns a token. Use Streamable HTTP at `$BASE/mcp` with `Authorization: Bearer YOUR_TOKEN` in Inspector or another client. Locally set BASE to http://localhost:3000. The SDK negotiates JSON responses over stateless POST. GET streams are optional in this transport and return 405. All commerce operations also accept POST /api/{tool_name} with the same JSON and authorization.

| Tool | Example arguments or behavior |
|---|---|
| search_restaurants | `{"veg":true,"max_price":300,"min_spice":4,"max_eta":30}` returns restaurants with best_match |
| get_menu | `{"restaurant_id":"R001"}` returns profile-compatible dishes |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` or mode set with zero to remove. Swap uses mode swap and replace_id |
| view_cart | {} returns items, total and ETA |
| preview_order | {} returns confirmation_id and expiry in Unix milliseconds |
| place_order | Pass confirmation_id only after yes. Above ₹2,000 ask again and include confirm_high_value true |
| track_order | Optional order_id defaults to latest |
| cancel_order | Required order_id |

## Verification

Run `npm test` for simulator, guardrails and an official MCP SDK client over HTTP. `BASE_URL=https://twiggy-genie-mu-azure.vercel.app npm test` runs the client portion remotely against fresh simulated users.

Run `npm run eval` for all 40 supplied prompts via HTTP including the SSE response and a readback of cart and orders. Each case starts fresh. Results for Node 24, local memory and deterministic mode, December 26, 2026:

| Task success | Detected constraint violations | Mean tool calls | Mean chat latency | Model cost |
|---|---|---|---|---|
| 35/40 (87.5%) | 0 | 3.125 | 215 ms | USD 0 |

The timing includes reply streaming and excludes account creation and readback. The scorer checks preview, refusal or clarification as appropriate, plus selected diet, allergen, amount and ETA constraints. This is a first-turn regression check, not an independent semantic judge. The dataset repeats several prompts across cities. Live Gemini performance is unmeasured. For model runs the script reports usage tokens and refers to provider billing.

Failures were #5 (ten biryanis, ₹400 limit), #15 and #29 (two chicken biryanis), #20 and #34 (dessert under ₹150). The agent found no matching offer within the active budget. The scorer counts missing previews as failures even for safe refusals. A separate high-budget test exercises the two yes responses.

## Deployment and feature status

Use Vercel Hobby, preset Other, repository root, Node 24 and the included vercel.json. Connect private Vercel Blob or a free Neon database in Storage, set Production environment variables and redeploy. Verify the token endpoint and run remote tests before judging. Monitor free quotas and database availability.

Implemented signup, login, guest mode, catalogue, cart, checkout, cancellation, status simulator, eight typed tools, streamed chat, traces, order updates over SSE and reorder. Browser speech recognition and playback depend on device support. Hinglish coverage is partial. No group links, weather integration or payment. Allergy checks rely on catalogue labels. The app cannot verify kitchen cross-contact.

## AI usage log

OpenAI Codex assisted with planning, implementation, UI, deployment, documentation, automated checks and interpreting failed cases. Gemini is an optional runtime component. Dataset supplied by the challenge. Illustrative photos from Unsplash via images.unsplash.com/photo-1512058564366-18510be2db19, photo-1546069901-ba9599a7e63c and photo-1601050690597-df0568f70950.
