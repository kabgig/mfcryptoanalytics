// TEMPORARY: repair ownership regression (rotation 2026-11-08 left all tables
// owned by neondb_owner), then apply + verify the weekend-killzone migration.
// Steps echo OK/FAIL; aborts at the first failure. Delete after.
import { neon } from "@neondatabase/serverless"

const sql = neon(process.env.MIGRATION_DATABASE_URL)

async function step(name, fn) {
  try {
    await fn()
    console.log(`OK   ${name}`)
    return true
  } catch (err) {
    console.log(`FAIL ${name}: ${String(err.message).split("\n")[0]}`)
    return false
  }
}

// 1. Temporary membership in the old owner role (needed to reassign FROM it).
if (!await step("grant neondb_owner to sneondb_owner", () =>
  sql`GRANT neondb_owner TO sneondb_owner`
)) process.exit(1)

// 2. Hand every object in this database to the role the repo migrates with.
if (!await step("reassign ownership neondb_owner -> sneondb_owner", () =>
  sql`REASSIGN OWNERSHIP FROM neondb_owner TO sneondb_owner`
)) {
  await step("cleanup: revoke", () => sql`REVOKE neondb_owner FROM sneondb_owner`)
  process.exit(1)
}

// 3. Restore least privilege immediately.
await step("revoke neondb_owner from sneondb_owner", () =>
  sql`REVOKE neondb_owner FROM sneondb_owner`
)

// 4. Confirm the end state the rotation intended.
const owner = await sql`
  SELECT tableowner, count(*) AS n FROM pg_tables
  WHERE schemaname = 'public' GROUP BY tableowner
`
for (const r of owner) console.log(`owned by ${r.tableowner}: ${r.n} tables`)

const sappGrants = await sql`
  SELECT count(*)::int AS n FROM information_schema.role_table_grants
  WHERE grantee = 'sapp_frontend' AND table_schema = 'public'
`
console.log(`sapp_frontend table grants still present: ${sappGrants[0].n}`)
