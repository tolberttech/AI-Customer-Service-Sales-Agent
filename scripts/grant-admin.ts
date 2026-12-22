import "dotenv/config";
import { audit } from "../src/server/audit";
import { systemDb } from "../src/server/db";

/** Platform admin rights can only be granted by someone with shell and database access. */
async function main() {
  const email = process.argv[2]?.toLowerCase();
  if (!email) throw new Error("Usage: npm run admin:grant -- person@example.com");
  const user = await systemDb.user.update({ where: { email }, data: { isSuperAdmin: true } });
  await audit({ action: "admin.grant", target: user.id, actorLabel: "shell" });
  console.log(`${user.email} is now a platform administrator.`);
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
