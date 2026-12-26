const { run, restaurants, input } = require("./commerce");
const dishes = require("./data/dishes.json");
const names = [
  ...new Set(dishes.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);
async function interpret(text, send) {
  if (!process.env.GEMINI_API_KEY) return {};
  try {
    const model = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
    const r = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        model +
        ":generateContent",
      {
        method: "POST",
        signal: AbortSignal.timeout(7000),
        headers: {
          "x-goog-api-key": process.env.GEMINI_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          systemInstruction: {
            parts: [
              {
                text: "Translate English or Hinglish food requests into search filters. Omit unstated constraints. query must be a short English dish name, never generic words. Only search.",
              },
            ],
          },
          tools: [
            {
              functionDeclarations: [
                {
                  name: "search_restaurants",
                  description: "Find food",
                  parameters: {
                    type: "OBJECT",
                    properties: Object.fromEntries(
                      [
                        "query",
                        "cuisine",
                        "min_spice",
                        "max_spice",
                        "max_eta",
                        "max_price",
                      ].map((k, i) => [
                        k,
                        { type: i < 2 ? "STRING" : "NUMBER" },
                      ]),
                    ),
                  },
                },
              ],
            },
          ],
          toolConfig: { functionCallingConfig: { mode: "ANY" } },
        }),
      },
    );
    const data = await r.json();
    if (!r.ok) {
      send({
        note: "Gemini HTTP " + r.status + ". Using local language rules",
      });
      return {};
    }
    const args = data.candidates[0].content.parts.find((p) => p.functionCall)
      .functionCall.args;
    send({ usage: data.usageMetadata });
    return input.search_restaurants.parse(args);
  } catch {
    send({ note: "Using local language rules" });
    return {};
  }
}
module.exports = async function chat(u, message, send) {
  const t = message
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "");
  const call = (tool, args = {}) => {
    send({ tool, args });
    return run(u, tool, args);
  };
  const cart = call("view_cart"),
    last = cart.items.at(-1);
  const preview = () => {
    const v = call("preview_order");
    u.preview.chat = true;
    return (
      v.items.map((d) => d.quantity + " × " + d.name).join(", ") +
      " · ₹" +
      v.total +
      " · " +
      v.eta_minutes +
      " min. " +
      (v.requires_extra_confirmation
        ? "Over ₹2,000. Two confirmations required. "
        : "") +
      "Place this order? Reply yes to confirm."
    );
  };
  if (/^(yes|haan|ha|yes please|confirm)$/.test(t)) {
    if (!u.preview?.chat)
      return last ? preview() : "What would you like to eat?";
    if (u.preview.requires_extra_confirmation && !u.preview.again) {
      u.preview.again = true;
      return "Please confirm again. Spend ₹" + cart.total + "? Reply yes.";
    }
    const o = call("place_order", {
      confirmation_id: u.preview.confirmation_id,
      confirm_high_value: !!u.preview.again,
    });
    return "Order placed! ₹" + o.total + " · Follow its progress here.";
  }
  delete u.preview;
  if (t === "add it" && u.suggestion) {
    const { id, q, f, limit } = u.suggestion;
    const s = call("add_to_cart", { dish_id: id, quantity: q });
    if (s.total > limit) throw Error("Over requested budget");
    u.constraints = { filters: f, limit };
    delete u.suggestion;
    return preview();
  }
  delete u.suggestion;
  if (/^(no|nahi|stop)$/.test(t)) return "Nothing ordered. Your cart is saved.";
  if (/track|status|where.*order/.test(t))
    return "Latest order · " + call("track_order").status.replaceAll("_", " ");
  if (/^cancel (my |the )?(last )?order$/.test(t))
    return call("cancel_order", { order_id: u.orders[0]?.order_id }).status;
  if (/^(review|checkout|preview|order now)/.test(t)) return preview();
  if (/^(clear|empty|remove|delete)/.test(t)) {
    for (const d of /clear|empty/.test(t) ? cart.items : [last].filter(Boolean))
      call("add_to_cart", { dish_id: d.id, mode: "set", quantity: 0 });
    if (!u.cart || !Object.keys(u.cart).length) delete u.constraints;
    return "Cart updated.";
  }
  if (/usual|reorder/.test(t)) {
    const previous = u.orders.find((o) => o.status !== "CANCELLED");
    if (!previous || last)
      return "Start with an empty cart and a previous order. What would you like instead?";
    for (const d of previous.items)
      call("add_to_cart", { dish_id: d.id, quantity: d.quantity });
    return preview();
  }
  const count = t.match(
    /(?:order |make it |for |^)(\d+|two|do|three|one)\b/,
  )?.[1];
  const quantity = Number(count) || { two: 2, do: 2, three: 3 }[count] || 1;
  const clarify = "What dish or cuisine should I look for?";
  if (/^make it |^quantity /.test(t) && count) {
    if (!last) return clarify;
    if (
      cart.total + (quantity - last.quantity) * last.price >
      (u.constraints?.limit ?? Infinity)
    )
      return "That exceeds your requested budget. Try fewer items.";
    call("add_to_cart", { dish_id: last.id, quantity, mode: "set" });
    return preview();
  }
  const swap = /swap|replace|less spicy|milder/.test(t);
  if (swap && !last) return clarify;
  const raw = swap ? t.split(/ for | with /).at(-1) : t;
  const food = raw.replace("biryanis", "biryani");
  const query =
    names.find((n) => food.includes(n)) ||
    food.match(
      /chicken biryani|paneer|dosa|biryani|noodles|chicken|salad|prawn|rice|pizza|burger|pasta|thali|fish|idli|egg fried rice/,
    )?.[0];
  const cuisine = restaurants.find((r) =>
    food.includes(r.cuisine.toLowerCase().replace(/s$/, "")),
  )?.cuisine;
  const shop = t.match(/from (.+?)(?:,|$)/)?.[1];
  if (
    !query &&
    !cuisine &&
    !shop &&
    !swap &&
    /^(something (nice|good)|anything|hi|hello|food|order|i.m hungry)$/.test(t)
  )
    return clarify;
  const ai = await interpret(raw, send);
  const f = { ...u.constraints?.filters };
  const limit = Math.min(
    u.constraints?.limit ?? Infinity,
    Number(t.match(/(?:under|below|budget|within|₹)\s*₹?(\d+)/)?.[1]) ||
      u.p.budget,
  );
  const eta = Number(t.match(/(\d+)\s*min/)?.[1]) || ai.max_eta;
  if (eta) f.max_eta = eta;
  if (/jain/.test(t)) f.diet = "jain";
  else if (/\bveg(etarian)?\b/.test(t) && !t.includes("non")) f.diet = "veg";
  f.exclude_allergens = [
    ...new Set([
      ...(f.exclude_allergens || []),
      ...[
        "peanut",
        "tree_nut",
        "soy",
        "egg",
        "dairy",
        "gluten",
        "shellfish",
      ].filter((x) =>
        new RegExp(
          "(?:no |without |allergic to |avoid )[^,.]*" +
            x.replace("_", "[ _]") +
            "|" +
            x +
            "[- ]free",
        ).test(t),
      ),
    ]),
  ];
  const q = swap && !count ? last.quantity : quantity;
  const remaining =
    Math.min(limit, u.p.budget) -
    cart.total +
    (swap ? last.price * last.quantity : 0);
  // A broad craving is a filter, never a literal dish-name substring.
  const broad =
    /^(something |order something )?(spicy|teekha|tikha|light|vegetarian|veg|jain|healthy|quick|mild)\b/.test(
      food,
    ) &&
    !query &&
    !shop &&
    !cuisine &&
    !food.match(
      /bowl|roll|chai|soup|curry|paratha|vada|chaat|bhel|bhaji|upma|sambar|custard|brownie|jamun|rasmalai/,
    );
  const search = {
    ...f,
    query: shop || query || (broad ? undefined : ai.query),
    cuisine: cuisine || (broad ? undefined : ai.cuisine),
    max_price: Math.min(remaining / q, ai.max_price ?? Infinity),
    min_spice: /less spicy|milder/.test(t)
      ? undefined
      : /spicy|teekha|tikha/.test(t)
        ? 4
        : ai.min_spice,
    max_spice: /less spicy|milder/.test(t)
      ? last.spice_level - 1
      : ai.max_spice,
  };
  if (
    !search.query &&
    !search.cuisine &&
    !swap &&
    !/spicy|teekha|tikha|lunch|dinner|breakfast|jain|veg|under|quick|minutes|healthy|khana/.test(
      t,
    )
  )
    return clarify;
  const results = call("search_restaurants", search).restaurants;
  const found = results.find(
    (r) =>
      !last || (swap && cart.items.length === 1) || r.id === last.restaurant_id,
  );
  if (!found)
    return (
      "No compatible match within ₹" +
      remaining +
      " for " +
      q +
      " serving(s) in " +
      u.p.city +
      ". Would you like a different dish?"
    );
  const d = call("get_menu", {
    ...search,
    restaurant_id: found.id,
  }).dishes.find((d) => !swap || d.id !== last.id);
  if (!d) return "No suitable replacement. Try another cuisine?";
  if (/^(show|find|suggest|recommend)/.test(t)) {
    u.suggestion = { id: d.id, q, f, limit };
    return (
      d.name +
      " from " +
      found.name +
      " · ₹" +
      d.price +
      " each · " +
      d.eta_minutes +
      " min. Say “add it” to review."
    );
  }
  call("add_to_cart", {
    dish_id: d.id,
    quantity: q,
    mode: swap ? "swap" : "add",
    replace_id: last?.id,
  });
  u.constraints = { limit, filters: f };
  return found.name + " · " + preview();
};
