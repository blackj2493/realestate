/**
 * Make the push key pair, once. Run by the owner from the repo root:
 *
 *   node scripts/admin/makePushKeys.mjs
 *
 * The private key goes straight into the GitHub secret VAPID_PRIVATE_KEY and is never printed or
 * written to disk. The public key is printed and written to src/lib/push/publicKey.ts.
 * It refuses to replace an existing pair: a new pair disconnects every device.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import webpush from "web-push";

const FILE = "src/lib/push/publicKey.ts";
const SLOT = 'NEXT_PUBLIC_PUSH_KEY_OVERRIDE || ""';
const src = readFileSync(FILE, "utf8");
if (!src.includes(SLOT)) {
  console.error(`A public key is already in ${FILE}. Nothing changed.`);
  process.exit(1);
}
const { publicKey, privateKey } = webpush.generateVAPIDKeys();
execFileSync("gh", ["secret", "set", "VAPID_PRIVATE_KEY"], { input: privateKey, stdio: ["pipe", "inherit", "inherit"] });
writeFileSync(FILE, src.replace(SLOT, `NEXT_PUBLIC_PUSH_KEY_OVERRIDE || "${publicKey}"`));
console.log(`Done. Public key: ${publicKey}`);
