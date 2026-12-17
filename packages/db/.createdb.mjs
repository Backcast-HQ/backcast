// Creates or drops a scratch database through the admin URL in .env.local's directory env.
import pg from "pg";

const [, , action, db] = process.argv;
if (!/^backcast_e2e_[a-z0-9_]+$/.test(db)) throw new Error("scratch databases only");
const c = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await c.connect();
if (action === "drop") await c.query(`drop database if exists ${db} with (force)`);
else await c.query(`create database ${db}`);
await c.end();
console.log(action, db);
