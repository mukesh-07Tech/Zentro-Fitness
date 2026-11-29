// Tiny .env loader + shared DB config. Put DATABASE_URL in .env (never commit it).
const fs = require('fs');
const path = require('path');
try {
  fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  });
} catch (_) { /* no .env */ }

const dbConfig = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }
  : { host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'postgres', ssl: { rejectUnauthorized: false } };
if (!dbConfig.connectionString && !dbConfig.password) {
  console.error('Set DATABASE_URL in .env (Supabase > Project Settings > Database > Connection string > URI).');
  process.exit(1);
}
module.exports = { dbConfig };
