// Real-time smoke check using a new simulated guest.
const assert = require("node:assert/strict");
const base = process.env.BASE_URL || "http://localhost:3000";
async function test() {
  let token;
  async function post(name, body) {
    const response = await fetch(base + "/api/" + name, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200, name);
    return response.json();
  }
  token = (
    await post("eval/token", {
      city: "Bengaluru",
      diet: "veg",
      budget: 500,
      allergens: [],
    })
  ).token;
  await post("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await post("preview_order", {});
  const { order_id } = await post("place_order", { confirmation_id });
  const statuses = [],
    signal = AbortSignal.timeout(95000);
  while (!statuses.includes("DELIVERED")) {
    const response = await fetch(base + "/api/updates", {
      headers: { Authorization: "Bearer " + token },
      signal,
    });
    assert(response.ok);
    let buf = "";
    for await (const part of response.body.pipeThrough(
      new TextDecoderStream(),
    )) {
      buf += part;
      const frames = buf.split("\n\n");
      buf = frames.pop();
      for (const frame of frames) {
        const { status } = JSON.parse(frame.slice(6));
        if (status !== statuses.at(-1)) {
          statuses.push(status);
          console.log(status);
        }
      }
    }
  }
  assert.deepEqual(statuses, [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]);
  assert.equal((await post("track_order", { order_id })).status, "DELIVERED");
}
test();
