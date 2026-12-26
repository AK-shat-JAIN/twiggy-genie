const z = require("zod"),
  { randomUUID } = require("crypto");
const restaurants = require("./data/restaurants.json"),
  dishes = require("./data/dishes.json");
const centres = {
  Bengaluru: [12.972, 77.595],
  Mumbai: [19.076, 72.878],
  Delhi: [28.614, 77.209],
  Hyderabad: [17.385, 78.487],
  Pune: [18.52, 73.857],
  Chennai: [13.083, 80.271],
};
const str = z.string().trim().min(1).max(160),
  num = z.number(),
  opt = num.optional(),
  id = str.optional();
const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const profile = z.object({
  diet,
  city: z.enum(Object.keys(centres)),
  allergens: z.array(str).max(30).default([]),
  budget: num.int().positive().default(500),
  address: str.optional(),
  lat: num.min(-90).max(90).optional(),
  lng: num.min(-180).max(180).optional(),
});
const filters = {
  query: id,
  cuisine: id,
  city: id,
  diet: diet.optional(),
  veg: z.boolean().optional(),
  max_price: opt,
  min_rating: opt,
  max_eta: opt,
  max_eta_minutes: opt,
  min_spice: opt,
  max_spice: opt,
  exclude_allergens: z.array(str).optional(),
};
const input = {
  search_restaurants: z.object(filters),
  get_menu: z.object({ ...filters, restaurant_id: str }),
  add_to_cart: z.object({
    dish_id: str,
    restaurant_id: id,
    quantity: num.int().min(0).max(100).default(1),
    mode: z.enum(["add", "set", "swap"]).default("add"),
    replace_id: id,
  }),
  view_cart: z.object({}),
  preview_order: z.object({}),
  place_order: z.object({
    confirmation_id: str,
    confirm_high_value: z.boolean().optional(),
  }),
  track_order: z.object({ order_id: id }),
  cancel_order: z.object({ order_id: str }),
};
const item = z.object({
  id: str,
  name: str,
  price: num,
  restaurant_id: str,
  veg_type: str,
  jain_friendly: z.boolean(),
  allergens: z.array(str),
  spice_level: num,
  prep_minutes: num,
  rating: num,
  eta_minutes: num,
});
const shop = z.object({
  id: str,
  name: str,
  cuisine: str,
  city: str,
  rating: num,
  is_open: z.boolean(),
  eta_minutes: num.optional(),
});
const cart = z.object({
  items: z.array(item.extend({ quantity: num })),
  total: num,
  eta_minutes: num,
});
const order = cart.extend({
  order_id: str,
  status: str,
  created: num,
  address: str,
});
const output = {
  search_restaurants: z.object({
    restaurants: z.array(shop.extend({ best_match: item })),
  }),
  get_menu: z.object({ restaurant: shop, dishes: z.array(item) }),
  view_cart: cart,
  add_to_cart: cart,
  preview_order: cart.extend({
    confirmation_id: str,
    expires_at: num,
    requires_extra_confirmation: z.boolean(),
  }),
  place_order: order,
  track_order: order,
  cancel_order: order,
};
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/[ _-]/g, "")
    .replace(/s$/, "")
    .replace(/^(milk|lactose)$/, "dairy")
    .replace(/^soya$/, "soy")
    .replace(/^(prawn|crab|shrimp)$/, "shellfish")
    .replace(/^(almond|cashew|walnut|pistachio)$/, "treenut")
    .replace(/^groundnut$/, "peanut");
function safe(d, diet, avoid) {
  return (
    (diet === "nonveg" ||
      (diet === "eggetarian" && d.veg_type !== "nonveg") ||
      (d.veg_type === "veg" && (diet !== "jain" || d.jain_friendly))) &&
    !avoid.some((a) =>
      d.allergens.some(
        (b) =>
          norm(a) === norm(b) || (norm(a) === "nut" && norm(b).endsWith("nut")),
      ),
    )
  );
}
function eta(p, r, d) {
  const [a, b] = centres[p.city];
  return (
    d.prep_minutes +
    Math.ceil(
      2 *
        111 *
        Math.hypot(
          (p.lat ?? a) - r.lat,
          ((p.lng ?? b) - r.lng) * Math.cos((a * Math.PI) / 180),
        ),
    )
  );
}
const shops = new Map(restaurants.map((r) => [r.id, r])),
  menus = new Map(
    restaurants.map((r) => [
      r.id,
      dishes.filter((d) => d.restaurant_id === r.id),
    ]),
  );
function menu(p, r, f) {
  if (
    !r ||
    !r.is_open ||
    r.city !== p.city ||
    (f.city && f.city !== p.city) ||
    (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase()))
  )
    return [];
  return menus
    .get(r.id)
    .map((d) => ({ ...d, eta_minutes: eta(p, r, d) }))
    .filter(
      (d) =>
        safe(d, p.diet, p.allergens) &&
        safe(d, f.diet || "nonveg", f.exclude_allergens || []) &&
        (!f.veg || d.veg_type === "veg") &&
        d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
        d.eta_minutes <= (f.max_eta_minutes ?? f.max_eta ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 1) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        d.rating >= (f.min_rating ?? 0) &&
        (!f.query ||
          [r.name, r.cuisine, d.name].some((n) =>
            n.toLowerCase().includes(f.query.toLowerCase()),
          )),
    )
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
}
function summary(u) {
  const items = Object.entries(u.cart).map(([id, quantity]) => {
    const d = dishes.find((x) => x.id === id),
      r = shops.get(d.restaurant_id);
    check(
      r.is_open && r.city === u.p.city,
      "Restaurant closed or outside delivery area",
    );
    check(
      safe(d, u.p.diet, u.p.allergens),
      "Blocked by diet or allergy settings",
    );
    return { ...d, quantity, eta_minutes: eta(u.p, r, d) };
  });
  const total = items.reduce((n, d) => n + d.price * d.quantity, 0);
  check(
    total <= u.p.budget,
    "Total ₹" +
      total +
      " exceeds your ₹" +
      u.p.budget +
      " budget. Try fewer items.",
  );
  return {
    items,
    total,
    eta_minutes: Math.max(0, ...items.map((d) => d.eta_minutes)),
  };
}
function run(u, name, args = {}) {
  const a = input[name].parse(args),
    p = u.p;
  switch (name) {
    case "search_restaurants":
      return {
        restaurants: restaurants
          .flatMap((r) => {
            const best_match = menu(p, r, a)[0];
            return best_match && r.rating >= (a.min_rating ?? 0)
              ? [
                  {
                    ...shop.parse(r),
                    eta_minutes: best_match.eta_minutes,
                    best_match,
                  },
                ]
              : [];
          })
          .sort((a, b) => b.best_match.rating - a.best_match.rating),
      };
    case "get_menu": {
      const r = shops.get(a.restaurant_id);
      check(r && r.city === p.city, "Unknown local restaurant");
      return { restaurant: shop.parse(r), dishes: menu(p, r, a) };
    }
    case "add_to_cart": {
      const d = dishes.find((d) => d.id === a.dish_id),
        cart = { ...u.cart };
      check(
        d && (!a.restaurant_id || d.restaurant_id === a.restaurant_id),
        "Unknown dish",
      );
      if (a.mode === "swap") {
        check(Object.hasOwn(cart, a.replace_id), "Missing original item");
        delete cart[a.replace_id];
      }
      const q = a.quantity + (a.mode === "add" ? cart[d.id] || 0 : 0);
      check(q <= 100, "Maximum quantity is 100");
      if (!q && !cart[d.id]) throw Error("Item not in cart");
      if (q) cart[d.id] = q;
      else delete cart[d.id];
      const s = summary({ ...u, cart });
      check(
        s.total <= (u.constraints?.limit ?? Infinity),
        "Exceeds your chat budget. Clear the cart to start over.",
      );
      const f = u.constraints?.filters;
      if (f && q)
        check(
          safe(d, f.diet || "nonveg", f.exclude_allergens || []) &&
            s.eta_minutes <= (f.max_eta ?? Infinity),
          "Outside the requested preferences",
        );
      check(
        s.items.every((x) => x.restaurant_id === d.restaurant_id),
        "Use one restaurant per cart",
      );
      if (!s.total) delete u.constraints;
      u.cart = cart;
      delete u.preview;
      delete u.suggestion;
      return s;
    }
    case "view_cart":
      return summary(u);
    case "preview_order": {
      const s = summary(u);
      check(s.total, "Your cart is empty");
      delete u.suggestion;
      u.preview = {
        confirmation_id: randomUUID(),
        expires_at: Date.now() + 300000,
        requires_extra_confirmation: s.total > 2000,
      };
      return { ...s, ...u.preview };
    }
    case "place_order": {
      const v = u.preview,
        s = summary(u);
      check(
        v &&
          v.confirmation_id === a.confirmation_id &&
          v.expires_at > Date.now(),
        "Preview again before ordering",
      );
      check(
        s.total <= 2000 || a.confirm_high_value,
        "Confirm again above ₹2,000",
      );
      const o = {
        ...s,
        address: p.address || p.city,
        order_id: randomUUID(),
        created: Date.now(),
        status: "PLACED",
      };
      u.orders.unshift(o);
      u.cart = {};
      delete u.preview;
      delete u.constraints;
      delete u.suggestion;
      return o;
    }
    default: {
      const o = a.order_id
        ? u.orders.find((x) => x.order_id === a.order_id)
        : u.orders[0];
      check(o, "No such order");
      const status =
        o.status === "CANCELLED"
          ? o.status
          : [
              "PLACED",
              "ACCEPTED",
              "PREPARING",
              "OUT_FOR_DELIVERY",
              "DELIVERED",
            ][Math.min(4, Math.floor((Date.now() - o.created) / 15000))];
      if (name === "cancel_order") {
        check(
          ["PLACED", "ACCEPTED"].includes(status),
          "Cancellation window closed",
        );
        o.status = "CANCELLED";
        return o;
      }
      return { ...o, status };
    }
  }
}
module.exports = { input, output, profile, run, check, restaurants, safe };
