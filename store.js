const { Pool } = require("pg"),
  crypto = require("crypto");
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const db = url && new Pool({ connectionString: url, max: 3 });
const hash = (x) => crypto.createHash("sha256").update(x).digest("hex");
const memory = new Map();
let ready;
async function init() {
  if (process.env.VERCEL && !db) throw Error("Connect Neon DATABASE_URL");
  if (db)
    await (ready ??= db.query(
      "CREATE TABLE IF NOT EXISTS genie (id text primary key, email text unique, state jsonb not null, version int default 0)",
    ));
}
async function create(state, email = null) {
  await init();
  const token = crypto.randomBytes(32).toString("hex"),
    id = hash(token);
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
  return db
    ? (
        await db.query(
          "SELECT * FROM genie WHERE " + (email ? "email" : "id") + "=$1",
          [email || id],
        )
      ).rows[0]
    : structuredClone(
        email
          ? [...memory.values()].find((r) => r.email === email)
          : memory.get(id),
      );
}
async function save(row, token) {
  const { id, state, version } = row,
    next = token ? hash(token) : id;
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
module.exports = { read, save, create };
