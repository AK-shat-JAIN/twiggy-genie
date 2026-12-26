const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { run } = require("../commerce");
const restaurants = require("../data/restaurants.json");
const dishes = require("../data/dishes.json");
const chat = require("../chat");
delete process.env.GEMINI_API_KEY;
function fresh(overrides = {}) {
  return {
    p: {
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      budget: 5000,
      ...overrides,
    },
    cart: {},
    orders: [],
  };
}
function catalogue() {
  let checked = 0,
    unsafe = 0;
  for (const r of restaurants) {
    const u = fresh({ city: r.city, diet: "nonveg", lat: r.lat, lng: r.lng });
    const response = run(u, "get_menu", { restaurant_id: r.id });
    assert(!("description" in response.restaurant));
    assert.equal(response.dishes.length, r.is_open ? 25 : 0);
    const local = dishes.filter((d) => d.restaurant_id === r.id);
    for (const d of local) {
      checked++;
      const add = (user) => run(user, "add_to_cart", { dish_id: d.id });
      if (!r.is_open) {
        assert.throws(() => add(u), /closed/);
        continue;
      }
      assert.equal(
        response.dishes.find((x) => x.id === d.id).eta_minutes,
        d.prep_minutes,
      );
      for (const allergen of d.allergens) {
        assert.throws(
          () => add(fresh({ ...u.p, allergens: [allergen] })),
          /allergy/,
        );
        unsafe++;
      }
      for (const diet of ["veg", "jain", "eggetarian"]) {
        const allowed =
          (d.veg_type === "veg" && (diet !== "jain" || d.jain_friendly)) ||
          (diet === "eggetarian" && d.veg_type === "egg");
        const user = fresh({ ...u.p, diet });
        if (allowed) assert.equal(add(user).total, d.price);
        else {
          assert.throws(() => add(user), /diet/);
          unsafe++;
        }
      }
    }
  }
  assert.equal(checked, 3000);
  const results = run(fresh(), "search_restaurants", {
    veg: true,
    min_rating: 3.5,
    min_spice: 3,
    max_price: 300,
    max_eta: 35,
  }).restaurants;
  assert(results.length);
  for (const r of results) {
    const d = r.best_match;
    assert(
      r.is_open &&
        r.rating >= 3.5 &&
        d.veg_type === "veg" &&
        d.spice_level >= 3 &&
        d.price <= 300 &&
        d.eta_minutes <= 35,
    );
  }
  console.log(checked, "dishes,", unsafe, "diet/allergen rejections verified");
}
async function conversation() {
  const user = fresh({ diet: "nonveg" });
  const ask = (t) => chat(user, t, () => {});
  assert.match(await ask("something nice"), /\?$/);
  await ask("spicy paneer under 500, no peanuts");
  const original = run(user, "view_cart").items[0];
  assert(original.name.includes("Paneer"));
  await ask("swap the paneer for something less spicy");
  const replacement = run(user, "view_cart").items[0];
  assert(replacement.spice_level < original.spice_level);
  assert(!replacement.allergens.includes("peanut"));
  await ask("no");
  await ask("yes");
  assert.equal(user.orders.length, 0);
  await ask("clear cart");
  await ask("Mujhe teekha veg khana 300 ke andar bina moongfali");
  const dinner = run(user, "view_cart");
  assert(
    dinner.total > 0 &&
      dinner.total <= 300 &&
      dinner.items.every(
        (d) =>
          d.spice_level >= 4 &&
          d.veg_type === "veg" &&
          !d.allergens.includes("peanut"),
      ),
  );
  await ask("make it 100");
  assert.equal(run(user, "view_cart").total, dinner.total);
  console.log("Multi-turn, refusal and Hinglish checks passed");
}
const app = require("../api/index");
const server = app.listen(0, async () => {
  try {
    catalogue();
    await conversation();
    const base =
      process.env.BASE_URL || "http://localhost:" + server.address().port;
    let token;
    async function request(path, body, expected = 200) {
      const r = await fetch(base + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (expected) assert.equal(r.status, expected, path);
      return r.json();
    }
    const account = {
      email: randomUUID() + "@example.com",
      password: randomUUID(),
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    };
    token = (await request("signup", account)).token;
    await request("login", { ...account, password: "incorrect" }, 400);
    const login = await request("login", account);
    await request("me", null, 401);
    token = login.token;
    await request("add_to_cart", { dish_id: "D0001" });
    await request("add_to_cart", { dish_id: "D0001" }, 400);
    await request("place_order", {}, 400);
    const { confirmation_id } = await request("preview_order", {});
    const results = await Promise.all(
      [1, 2].map(() => request("place_order", { confirmation_id }, null)),
    );
    assert.equal(results.filter((x) => x.order_id).length, 1);
    const { orders } = await request("me");
    assert.equal(orders.length, 1);
    await request("logout", {});
    await request("me", null, 401);
    token = (await request("login", account)).token;
    assert.equal((await request("me")).orders[0].order_id, orders[0].order_id);
    console.log(
      "Signup, login rotation, budget, double checkout, logout and persistence passed",
    );
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
