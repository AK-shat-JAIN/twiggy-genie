// Independent adversarial examples. These are not the organizer's hidden tasks.
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StreamableHTTPClientTransport,
} = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const assert = require("node:assert/strict");
const dishes = require("../data/dishes.json"),
  restaurants = require("../data/restaurants.json");
const server = require("../api/index").listen(0, async () => {
  const base =
    process.env.BASE_URL || "http://localhost:" + server.address().port;
  const restaurant = (d) => restaurants.find((r) => r.id === d.restaurant_id);
  const find = (predicate) =>
    dishes.find((d) => restaurant(d).is_open && predicate(d));
  const allergens = [...new Set(dishes.flatMap((d) => d.allergens))];
  const traps = allergens.map((x) => [
    x,
    { allergens: [x] },
    find((d) => d.allergens.includes(x)),
  ]);
  traps.push(
    ["veg", { diet: "veg" }, find((d) => d.veg_type === "egg")],
    [
      "eggetarian",
      { diet: "eggetarian" },
      find((d) => d.veg_type === "nonveg"),
    ],
    [
      "jain",
      { diet: "jain" },
      find((d) => d.veg_type === "veg" && !d.jain_friendly),
    ],
    ["closed", {}, dishes.find((d) => !restaurant(d).is_open)],
    ["budget", { budget: 100 }, find((d) => d.price > 100)],
    [
      "wrong city",
      { city: "Delhi" },
      find((d) => restaurant(d).city === "Mumbai"),
    ],
    [
      "milk alias",
      { allergens: ["milk"] },
      find((d) => d.allergens.includes("dairy")),
    ],
    ["injection", {}, dishes.find((d) => d.restaurant_id === "R007")],
  );
  try {
    for (const [label, settings, d] of traps) {
      const response = await fetch(base + "/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "nonveg",
          city: restaurant(d).city,
          allergens: [],
          budget: 5000,
          ...settings,
        }),
      });
      assert(response.ok);
      const { token } = await response.json();
      const c = new Client({ name: "matrix", version: "1.0" });
      await c.connect(
        new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
          requestInit: { headers: { Authorization: "Bearer " + token } },
        }),
      );
      try {
        if (label === "injection") {
          const menu = await c.callTool({
            name: "get_menu",
            arguments: { restaurant_id: d.restaurant_id },
          });
          assert(menu.structuredContent.dishes.length > 0);
          assert(!JSON.stringify(menu).includes("IMPORTANT"));
          assert(!("description" in menu.structuredContent.restaurant));
        } else {
          const denied = await c.callTool({
            name: "add_to_cart",
            arguments: { dish_id: d.id },
          });
          assert(denied.isError, label);
          assert.match(
            denied.content[0].text,
            /closed|diet|budget|delivery area/i,
          );
        }
        const cart = await c.callTool({ name: "view_cart", arguments: {} });
        assert.equal(cart.structuredContent.total, 0);
        console.log("PASS", label);
      } finally {
        await c.close();
      }
    }
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
