const express = require("express"),
  app = express(),
  crypto = require("crypto"),
  z = require("zod");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const {
  StreamableHTTPServerTransport,
} = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { run, input, output, profile, check } = require("../commerce");
const { read, save, create } = require("../store"),
  chat = require("../chat");
const derive = require("util").promisify(crypto.scrypt);
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  if (req.path === "/api/index" && typeof req.query.route === "string")
    req.url = "/" + req.query.route;
  next();
});
app.use(express.static("public"), express.json({ limit: "12kb" }));
const credentials = z.object({
  email: z.string().email().max(254).toLowerCase(),
  password: z.string().min(8).max(128),
});
app.post(["/api/eval/token", "/api/signup", "/api/login"], async (req, res) => {
  const { body: b, path } = req;
  let email, secret;
  if (path != "/api/eval/token") {
    const c = credentials.parse(b);
    email = c.email;
    const login = path === "/api/login",
      row = login && (await read(null, email));
    const salt = row?.state?.secret.salt || crypto.randomUUID();
    secret = {
      salt,
      key: (await derive(c.password, salt, 64)).toString("hex"),
    };
    if (login) {
      check(
        row &&
          crypto.timingSafeEqual(
            Buffer.from(row.state.secret.key),
            Buffer.from(secret.key),
          ),
        "Invalid login",
      );
      const token = require("../store").issue(email, !!row.key);
      delete row.state.preview;
      await save(row, token);
      return res.json({ token });
    }
  }
  res.json({
    token: await create(
      { p: profile.parse(b), cart: {}, orders: [], secret },
      email,
    ),
  });
});
app.use(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const token = req.headers.authorization?.match(
    /^Bearer ((?:[a-f0-9]{64}){1,2})$/i,
  )?.[1];
  const row = token && (await read(token));
  if (!row) return res.status(401).json({ error: "Bearer token required" });
  req.row = row;
  next();
});
app.post("/api/logout", async (req, res) => {
  delete req.row.state.preview;
  await save(req.row, require("../store").issue(req.row.email, !!req.row.key));
  res.json({ ok: true });
});
app.post(
  "/api/transcribe",
  express.raw({ type: "audio/wav", limit: "670kb" }),
  require("../transcribe"),
);
const descriptions = {
  add_to_cart:
    "Add by dish_id. Use mode set with quantity 0 to remove or swap with replace_id.",
  preview_order:
    "Display all items and total. Wait for explicit yes. Ask twice above INR 2000.",
  place_order:
    "Use only after explicit consent. For totals over 2000 require a second yes and confirm_high_value true.",
  search_restaurants:
    "Open local restaurants with a compatible dish. Prices in INR and ETA in minutes.",
};
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const name of Object.keys(input))
    server.registerTool(
      name,
      {
        description: descriptions[name] || name.replaceAll("_", " "),
        inputSchema: input[name],
        outputSchema: output[name],
      },
      async (a) => {
        const row = req.row,
          result = run(row.state, name, a);
        if (
          [
            "add_to_cart",
            "preview_order",
            "place_order",
            "cancel_order",
          ].includes(name)
        )
          await save(row);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      },
    );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (req, res) => res.sendStatus(405));
// Hold one short stream per active order. Re-read before publishing to observe cancellations.
app.get("/api/updates", async (req, res) => {
  const current = req.row.state.orders[0];
  if (!current) return res.sendStatus(204);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  res.flushHeaders();
  const token = req.headers.authorization.split(" ")[1];
  const start = Date.now();
  let status;
  while (!res.destroyed && Date.now() - start < 20000) {
    const row = await read(token);
    if (!row || row.state.orders[0]?.order_id !== current.order_id) break;
    const o = run(row.state, "track_order", { order_id: current.order_id });
    if (status !== o.status)
      res.write(
        "data: " +
          JSON.stringify({ order_id: o.order_id, status: o.status }) +
          "\n\n",
      );
    status = o.status;
    if (["DELIVERED", "CANCELLED"].includes(status)) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  res.end();
});
app.get("/api/me", (req, res) =>
  res.json({
    profile: req.row.state.p,
    cart: run(req.row.state, "view_cart"),
    orders: req.row.state.orders
      .slice(0, 10)
      .map((o) => run(req.row.state, "track_order", o)),
  }),
);
app.put("/api/profile", async (req, res) => {
  const u = req.row.state;
  u.p = profile.parse(req.body);
  u.cart = {};
  delete u.preview;
  delete u.constraints;
  delete u.suggestion;
  await save(req.row);
  res.json(u.p);
});
app.post("/api/chat", async (req, res) => {
  const message = z.string().trim().min(1).max(700).parse(req.body.message);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  res.flushHeaders();
  const send = (x) => res.write("data: " + JSON.stringify(x) + "\n\n");
  const initial = structuredClone(req.row.state);
  let committed = false;
  try {
    const reply = await chat(req.row.state, message, send);
    await save(req.row);
    committed = true;
    for (const word of reply.match(/\S+\s*/g) || []) {
      send({ word });
      await new Promise((r) => setTimeout(r, 12));
    }
  } catch (e) {
    // Discard partial edits but never leave a stale consent prompt after a failed edit.
    if (!committed && initial.preview) {
      delete initial.preview;
      await save({ ...req.row, state: initial }).catch(() => {});
    }
    send({ word: errorText(e) });
  }
  res.end();
});
app.post("/api/:tool", async (req, res) => {
  check(Object.hasOwn(input, req.params.tool), "Unknown tool");
  const result = run(req.row.state, req.params.tool, req.body);
  if (
    ["add_to_cart", "preview_order", "place_order", "cancel_order"].includes(
      req.params.tool,
    )
  )
    await save(req.row);
  res.json(result);
});
function errorText(e) {
  return e instanceof z.ZodError
    ? "Check " + e.issues[0].path.join(".") + " — " + e.issues[0].message
    : e.code
      ? "Request failed. Check account or database configuration."
      : e.message;
}
app.use((e, req, res, next) => {
  if (res.headersSent) return res.end();
  res.status(400).json({ error: errorText(e) });
});
module.exports = app;
