const { Pool } = require("pg"),
  crypto = require("crypto");
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const db = url && new Pool({ connectionString: url, max: 3 });
const hash = (x) => crypto.createHash("sha256").update(x).digest("hex");
const memory = new Map();
const blob = process.env.BLOB_READ_WRITE_TOKEN && require("@vercel/blob");
const pathFor = (key) => "users/" + key + ".json";
function issue(email, legacy = false) {
  const secret = crypto.randomBytes(32).toString("hex");
  return blob && (!db || legacy) ? hash(email || secret) + secret : secret;
}
let ready;
async function init() {
  if (process.env.VERCEL && !db && !blob)
    throw Error("Connect Neon DATABASE_URL");
  if (db)
    await (ready ??= db.query(
      "CREATE TABLE IF NOT EXISTS genie (id text primary key, email text unique, state jsonb not null, version int default 0)",
    ));
}
async function create(state, email = null) {
  await init();
  const token = issue(email),
    id = hash(token);
  if (!db && blob) {
    await blob.put(pathFor(token.slice(0, 64)), JSON.stringify({ id, state }), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return token;
  }
  if (db && blob && email && (await read(null, email)))
    throw Error("Email taken");
  if (db)
    await db.query("INSERT INTO genie(id,email,state) VALUES($1,$2,$3)", [
      id,
      email,
      state,
    ]);
  else {
    if (email && [...memory.values()].some((r) => r.email === email))
      throw Error("Email taken");
    memory.set(id, { id, email, state, version: 0 });
  }
  return token;
}
async function read(token, email) {
  await init();
  const id = hash(token || "");
  // Older Blob sessions keep using their original store until they expire.
  if (db && (email || token.length === 64)) {
    const row = (
      await db.query(
        "SELECT * FROM genie WHERE " + (email ? "email" : "id") + "=$1",
        [email || id],
      )
    ).rows[0];
    if (row || !email) return row;
  }
  if (blob) {
    const key = email ? hash(email) : token.slice(0, 64);
    const result = await blob.get(pathFor(key), {
      access: "private",
      useCache: false,
    });
    if (!result) return;
    const row = await new Response(result.stream).json();
    if (email || row.id === id)
      return { ...row, key, version: result.blob.etag };
    return;
  }
  if (db) return;
  return structuredClone(
    email
      ? [...memory.values()].find((r) => r.email === email)
      : memory.get(id),
  );
}
async function save(row, token) {
  const { id, state, version } = row,
    next = token ? hash(token) : id;
  if (row.key && blob) {
    if (!version) throw Error("Missing state version");
    await blob.put(pathFor(row.key), JSON.stringify({ id: next, state }), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      ifMatch: version,
    });
    return;
  }
  if (db) {
    if (
      (
        await db.query(
          "UPDATE genie SET state=$1,version=version+1,id=$2 WHERE id=$3 AND version=$4",
          [state, next, id, version],
        )
      ).rowCount
    )
      return;
  } else if (memory.get(id)?.version === version) {
    memory.delete(id);
    memory.set(
      next,
      structuredClone({ ...row, id: next, version: version + 1 }),
    );
    return;
  }
  throw Error("Session changed. Please retry.");
}
module.exports = { read, save, create, issue };
