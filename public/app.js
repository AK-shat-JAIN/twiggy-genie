const $ = (id) => document.getElementById(id);
let token = localStorage.token,
  me,
  busy = false,
  spoken = false;
async function api(path, body, method = body ? "POST" : "GET") {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (path === "chat" && r.ok) return r;
  const x = await r.json();
  if (!r.ok) throw Error(x.error);
  return x;
}
function el(parent, tag, text, cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
const hour = Number(
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date()),
);
const meal =
  hour < 5
    ? ["Late bite", "Suggest a mild snack under ₹250"]
    : hour < 11
      ? ["Breakfast", "Suggest a South Indian breakfast under ₹300"]
      : hour < 16
        ? ["Lunch", "Suggest a healthy lunch under ₹350"]
        : hour < 19
          ? ["Snack time", "Suggest street food under ₹250"]
          : ["Dinner", "Suggest a healthy dinner under ₹400"];
for (const [title, id, prompt] of [
  ["Spicy picks", "1512058564366-18510be2db19", "Something spicy under ₹300"],
  [meal[0], "1546069901-ba9599a7e63c", meal[1]],
  ["Street food", "1601050690597-df0568f70950", "Street food under ₹250"],
]) {
  const b = el($("cards"), "button", "");
  const img = el(b, "img", "");
  img.src = "/" + id + ".jpg";
  img.alt = "";
  el(b, "b", title + " →");
  b.onclick = () => ask(prompt);
}
function bubble(text, mine = false) {
  return el($("feed"), "div", text, "bubble " + (mine ? "mine" : ""));
}
async function refresh() {
  const old = me?.orders[0];
  me = await api("me");
  const { profile: p, cart: c, orders } = me;
  $("city").textContent = "⌖ " + p.city;
  $("user").textContent = localStorage.member ? "Log out" : "Sign in";
  $("pref").textContent =
    p.diet.toUpperCase() +
    " · ₹" +
    p.budget +
    " limit · " +
    (p.allergens.length
      ? "Avoid " + p.allergens.join(", ")
      : "No allergies listed");
  $("count").textContent = c.items.reduce((n, d) => n + d.quantity, 0);
  const a = $("basket");
  a.replaceChildren();
  if (!c.items.length)
    a.innerHTML =
      '<p class="empty"><svg viewBox="0 0 90 90"><circle cx="45" cy="45" r="45" fill="#fff0e7"/><path d="M25 34H65L69 69H21Z M36 40V28A9 9 0 0 1 54 28V40 M38 51Q45 60 52 51" fill="none" stroke="#ec5621" stroke-width="3" stroke-linecap="round"/></svg><b>Your bag is empty</b><br>Ask Genie for a recommendation.</p>';
  else {
    for (const d of c.items) {
      const line = el(a, "div", "", "line");
      el(line, "b", d.name + " · ₹" + d.price);
      el(
        a,
        "div",
        d.veg_type.toUpperCase() +
          " · Spice " +
          d.spice_level +
          "/5 · " +
          (d.allergens.length
            ? "Contains " + d.allergens.join(", ").replaceAll("_", " ")
            : "No listed allergens"),
        "metadata",
      );
      for (const delta of [-1, 1]) {
        if (delta === 1) el(line, "span", d.quantity);
        el(line, "button", delta === 1 ? "+" : "−").onclick = async () => {
          if (busy) return;
          try {
            await api("add_to_cart", {
              mode: "set",
              dish_id: d.id,
              quantity: d.quantity + delta,
            });
            document
              .querySelectorAll(".actions")
              .forEach((node) => node.remove());
            await refresh();
          } catch (e) {
            bubble(e.message);
          }
        };
      }
    }
    el(a, "p", "Total ₹" + c.total + " · " + c.eta_minutes + " min");
    el(a, "button", "Review order", "hot").onclick = () => ask("Review order");
  }
  const o = orders[0];
  $("orders").hidden = !o;
  if (o) {
    $("orders").replaceChildren();
    el($("orders"), "h2", "Latest order · ₹" + o.total);
    const status = o.status.replaceAll("_", " ");
    el(
      $("orders"),
      "p",
      status + " · " + o.items.map((i) => i.name).join(", "),
    );
    if (old?.order_id === o.order_id && old.status !== o.status)
      bubble("Order update · " + status);
    if (["PLACED", "ACCEPTED"].includes(o.status))
      el($("orders"), "button", "Cancel order").onclick = () =>
        ask("Cancel order");
    else if (o.status === "DELIVERED")
      el($("orders"), "button", "Order again").onclick = () => ask("Reorder");
  }
}
async function ask(message) {
  if (
    busy ||
    !message.trim() ||
    $("mic").getAttribute("aria-pressed") === "true"
  )
    return;
  $("voiceStatus").textContent = "";
  document.querySelectorAll(".actions").forEach((node) => node.remove());
  busy = true;
  $("msg").value = "";
  $("intro").hidden = true;
  bubble(message, true);
  const trace = el($("feed"), "details", ""),
    label = el(trace, "summary", "Thinking…"),
    answer = bubble("");
  let n = 0,
    buf = "";
  try {
    const r = await api("chat", { message });
    for await (const part of r.body.pipeThrough(new TextDecoderStream())) {
      buf += part;
      let frames = buf.split("\n\n");
      buf = frames.pop();
      for (const frame of frames) {
        const x = JSON.parse(frame.slice(6));
        if (x.tool) {
          label.textContent = ++n + " tool calls";
          el(
            trace,
            "div",
            x.tool.replaceAll("_", " ") +
              " " +
              JSON.stringify(x.args, (k, v) =>
                k === "confirmation_id" ? "hidden" : v,
              ),
          );
        }
        if (x.note) el(trace, "div", x.note);
        if (x.word) answer.textContent += x.word;
      }
      $("ask").scrollIntoView({ block: "nearest" });
    }
    if (spoken)
      speechSynthesis.speak(new SpeechSynthesisUtterance(answer.textContent));
    await refresh();
    if (answer.textContent.includes("Reply yes")) {
      const buttons = el(answer, "div", "", "actions");
      for (const choice of ["Yes", "No"]) {
        el(buttons, "button", choice, choice === "Yes" ? "hot" : "").onclick =
          () => {
            if (!busy) ask(choice);
          };
      }
    } else if (answer.textContent.includes("“add it”")) {
      el(el(answer, "div", "", "actions"), "button", "Add it", "hot").onclick =
        () => ask("add it");
    }
  } catch (e) {
    answer.textContent = e.message;
  } finally {
    busy = false;
  }
}
$("ask").onsubmit = (e) => {
  e.preventDefault();
  ask($("msg").value);
};
$("edit").onclick = $("city").onclick = () => openForm(false);
$("user").onclick = async () => {
  if (localStorage.member) {
    try {
      await api("logout", {});
    } catch {
      bubble("Unable to log out. Please retry.");
      return;
    }
    localStorage.removeItem("member");
    localStorage.removeItem("token");
    location.reload();
  } else openForm(true);
};
function openForm(auth) {
  $("auth").hidden = $("login").hidden = $("join").hidden = !auth;
  $("save").hidden = auth;
  $("warn").textContent = auth
    ? "Signing in replaces this guest session."
    : "Saving resets your cart.";
  for (const [k, v] of Object.entries(me?.profile || {}))
    if ($("settings").elements[k]) $("settings").elements[k].value = v;
  $("modal").showModal();
}
$("close").onclick = () => $("modal").close();
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const b = Object.fromEntries(new FormData(e.target)),
    path = e.submitter.value;
  b.allergens = b.allergens
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  b.budget = Number(b.budget);
  if (!b.address) delete b.address;
  try {
    if (path === "profile") {
      delete b.password;
      delete b.email;
      await api(path, b, "PUT");
    } else {
      localStorage.token = (await api(path, b)).token;
      localStorage.member = "1";
    }
    location.reload();
  } catch (e) {
    $("warn").textContent = e.message;
  }
};
$("voice").onclick = () => {
  $("voice").textContent = (spoken = !spoken) ? "Audio on" : "Audio off";
};
$("voice").hidden = !window.speechSynthesis;
async function start() {
  if (!token)
    token = localStorage.token = (
      await api("eval/token", { city: "Bengaluru", diet: "veg" })
    ).token;
  await refresh();
  watch();
}
async function watch() {
  try {
    const o = me.orders[0];
    if (o && !["DELIVERED", "CANCELLED"].includes(o.status)) {
      const response = await fetch("/api/updates", {
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok || !response.body) throw Error("Stream unavailable");
      let pending = "";
      for await (const part of response.body.pipeThrough(
        new TextDecoderStream(),
      )) {
        pending += part;
        const frames = pending.split("\n\n");
        pending = frames.pop();
        for (const frame of frames) {
          const event = JSON.parse(frame.slice(6));
          if (me.orders[0]?.order_id !== event.order_id) return;
          if (!busy && me.orders[0].status !== event.status) await refresh();
        }
      }
      if (!busy) await refresh();
    }
  } catch {
    if (!busy) await refresh().catch(() => {});
  } finally {
    setTimeout(watch, 2500);
  }
}
start().catch((e) => {
  bubble(e.message);
  if (e.message.includes("Bearer")) {
    localStorage.removeItem("token");
    localStorage.removeItem("member");
    location.reload();
  }
});
