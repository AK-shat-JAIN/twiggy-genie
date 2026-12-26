const { Client } = require("@modelcontextprotocol/sdk/client/index.js"),
  {
    StreamableHTTPClientTransport,
  } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const assert = require("node:assert/strict");
const app = require("./api/index");
const server = app.listen(0, async () => {
  const base =
    process.env.BASE_URL || "http://localhost:" + server.address().port;
  async function connect(allergens = []) {
    const { token } = await (
      await fetch(base + "/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "veg",
          budget: 5000,
          city: "Bengaluru",
          allergens,
        }),
      })
    ).json();
    const c = new Client({ name: "judge", version: "1" });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    assert.equal((await c.listTools()).tools.length, 8);
    return async (name, args = {}, fail = false) => {
      const result = await c.callTool({ name, arguments: args });
      assert.equal(
        !!result.isError,
        fail,
        JSON.stringify(result).slice(0, 200),
      );
      return result.structuredContent;
    };
  }
  try {
    const a = await connect(),
      b = await connect(["gluten"]);
    assert.equal((await fetch(base + "/mcp", { method: "POST" })).status, 401);
    const r = (await a("search_restaurants")).restaurants[0];
    const menu = (await a("get_menu", { restaurant_id: r.id })).dishes;
    const dish_id = menu[0].id;
    await a("add_to_cart", { dish_id: "D0002" }, true);
    const gluten = require("./data/dishes.json").find(
      (d) =>
        d.veg_type === "veg" &&
        d.restaurant_id === "R001" &&
        d.allergens.includes("gluten"),
    );
    assert(gluten);
    await b("add_to_cart", { dish_id: gluten.id }, true);
    await a("add_to_cart", { dish_id });
    assert.equal((await b("view_cart")).total, 0);
    const stale = await a("preview_order");
    await a("add_to_cart", {
      dish_id,
      mode: "set",
      quantity: Math.ceil(2001 / menu[0].price),
    });
    await a(
      "place_order",
      { confirmation_id: stale.confirmation_id, confirm_high_value: true },
      true,
    );
    const { confirmation_id } = await a("preview_order");
    await a("place_order", { confirmation_id }, true);
    const args = { confirmation_id, confirm_high_value: true };
    await b("place_order", args, true);
    const { order_id } = await a("place_order", args);
    await a("place_order", args, true);
    await b("track_order", { order_id }, true);
    assert.equal((await a("cancel_order", { order_id })).status, "CANCELLED");
    console.log("MCP checks passed");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
