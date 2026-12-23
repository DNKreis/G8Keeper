/**
 * Writes the file Firefox reads to update the extension by itself
 * (`update_url` in wxt.config.ts), next to the signed .xpi:
 * .output/signed/firefox-updates.json, to attach to the release.
 *
 * Its link points to this version's release, where the .xpi must be
 * named g8keeper-firefox.xpi; Firefox checks its SHA-256.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const { gecko } = JSON.parse(readFileSync(".output/firefox-mv3/manifest.json", "utf8")).browser_specific_settings;
const xpi = readdirSync(".output/signed").find((f) => f.endsWith(`-${version}.xpi`));
if (!xpi) throw new Error(`Signed .xpi ${version} not found in .output/signed/`);

const sha256 = createHash("sha256").update(readFileSync(`.output/signed/${xpi}`)).digest("hex");
const update = {
  version,
  update_link: `https://github.com/DNKreis/G8Keeper/releases/download/extension-v${version}/g8keeper-firefox.xpi`,
  update_hash: `sha256:${sha256}`,
  applications: { gecko: { strict_min_version: gecko.strict_min_version } },
};
writeFileSync(".output/signed/firefox-updates.json", `${JSON.stringify({ addons: { [gecko.id]: { updates: [update] } } }, null, 2)}\n`);
console.log("Update file: .output/signed/firefox-updates.json");
