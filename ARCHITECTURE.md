# Architecture

~~~mermaid
flowchart TD
 Browser -->|chat + status SSE| Express
 Browser -->|profile + cart REST| Express
 Client[MCP client] -->|Bearer POST /mcp| SDK[Official MCP SDK]
 Express --> Genie
 Genie -->|request text| Gemini[Optional Gemini filter extraction]
 Genie --> Registry
 Express --> Registry
 SDK --> Registry
 Registry[Zod contracts and commerce.run] --> Catalogue[Read-only JSON]
 Registry --> State[Per-user state]
 State -->|ETag precondition| Blob[Private Vercel Blob]
 State -->|optional versioned write| Neon[(PostgreSQL)]
~~~

The Vercel function serves Express and a stateless MCP transport. Genie invokes the same tool implementations in process to avoid HTTP loopback and commit each chat turn atomically. The model may propose search filters. It cannot place orders. Restaurant descriptions never enter tool results or model context. The browser renders user and tool content as text.

## Data and concurrency

Restaurant IDs link to dishes via restaurant_id. Menus are indexed on cold start. The dataset is immutable. is_open is the simulated availability flag. Coordinates default to city centres. Clients can pass lat and lng in a profile for a precise destination. Street address text is stored without geocoding. ETA is prep plus rounded-up travel at 30 km/h using a local planar approximation. Cart ETA uses the slowest item at one restaurant. Prices have no added fees.

When both stores are configured new users go to PostgreSQL. Old 128-character tokens and accounts continue using Blob. On Hobby with private Blob, one JSON document per user holds the bearer digest and state. A 64-character lookup prefix identifies the object and a random 256-bit suffix authenticates access. Reads bypass the CDN. Writes use the last ETag to reject races. Signup uses create-only writes.

With PostgreSQL, the genie table has id (SHA-256 digest of a random bearer), unique nullable email, state JSONB and version. State holds salted scrypt credentials for registered users, profile, quantities by dish ID, active constraints, one preview and order snapshots. Login rotates the bearer. Logout rotates the stored digest to invalidate the old session and clears browser storage. Login and logout invalidate pending previews. Updates match both id and version, rejecting concurrent stale writes. Local memory emulates this with cloned rows. A single user row keeps checkout atomic at demo scale. Long histories would require separate order tables and pagination.

Cart edits invalidate previews. Profile changes clear cart and preview. Checkout revalidates the cart and consumes a UUID scoped to that user within five minutes. Above ₹2,000 chat requires a second explicit yes. External clients must collect consent and set the extra flag. The service cannot observe consent outside its own UI.

The simulator derives PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from elapsed time, with CANCELLED persisted as an override. Short authenticated SSE connections reconnect within the function time limit. No background worker is required.

## Voice and privacy

The microphone button asks for consent and browser permission. A MediaRecorder captures a maximum of 20 seconds. The browser decodes the recording, converts it to mono 16 kHz PCM, rejects silence, and posts a size-limited WAV to the authenticated transcription endpoint. Gemini returns a draft, and the user chooses whether to send it. The transcription handler has no commerce tools. The app does not persist clips to PostgreSQL or Blob. The retry button keeps a failed recording in browser memory for up to one minute. Voice playback uses browser speech synthesis when supported. Google processes voice and natural-language inputs under the configured API plan.

## Limits

Guest issuance is intentionally public for evaluation. For commercial use add rate limits, guest expiry, email verification, CSP, protected cookies for browser sessions and audit logs. Browser bearer storage currently depends on script integrity. The deterministic parser handles common templates and can miss complex exclusions. Persist medically important restrictions in the profile. Only dataset allergen categories are guaranteed to be comparable.
