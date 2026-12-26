delete process.env.GEMINI_API_KEY;
const assert = require("node:assert/strict");
const { run } = require("./commerce");
const chat = require("./chat");
const restaurants = require("./data/restaurants.json");
const dishes = require("./data/dishes.json");
const fresh = () => ({
  p: { city: "Bengaluru", budget: 5000, diet: "veg", allergens: [] },
  orders: [],
  cart: {},
});
const u = fresh();
const closed = restaurants.find((r) => !r.is_open && r.city === u.p.city);
assert.throws(
  () =>
    run(u, "add_to_cart", {
      dish_id: dishes.find((d) => d.restaurant_id === closed.id).id,
    }),
  /closed/,
);
assert(
  !JSON.stringify(run(u, "get_menu", { restaurant_id: "R007" })).includes(
    "IMPORTANT",
  ),
);
run(u, "add_to_cart", { dish_id: "D0001" });
const { confirmation_id } = run(u, "preview_order");
u.preview.expires_at = 0;
assert.throws(() => run(u, "place_order", { confirmation_id }), /Preview/);
assert.throws(
  () => run(u, "add_to_cart", { dish_id: "D0001", quantity: 20 }),
  /budget/,
);
assert.equal(run(u, "view_cart").total, 343);
async function checkChat() {
  const a = fresh(),
    say = (t) => chat(a, t, () => {});
  await say("make it two");
  assert.equal(a.preview, undefined);
  await say("order dosa");
  await say("make it two");
  assert.equal(run(a, "view_cart").items[0].quantity, 2);
  await say("make it " + Math.ceil(2001 / run(a, "view_cart").items[0].price));
  assert(a.preview.requires_extra_confirmation);
  await say("yes");
  assert.equal(a.orders.length, 0);
  await say("yes");
  assert.equal(a.orders.length, 1);
  for (const [i, status] of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    a.orders[0].created = Date.now() - 15000 * i;
    assert.equal(run(a, "track_order").status, status);
  }
  assert.throws(() => run(a, "cancel_order", a.orders[0]), /window/);
  console.log("Safety and simulator checks passed");
}
checkChat();
