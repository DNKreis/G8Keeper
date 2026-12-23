/**
 * Has Mozilla sign the Firefox extension without publishing it ("unlisted"
 * channel): the signed .xpi installs in any Firefox.
 *
 * AMO API keys (https://addons.mozilla.org/developers/addon/api/key/)
 * read from the environment or from `.env.local` (ignored by git, template:
 * `.env.example`): WEB_EXT_API_KEY, WEB_EXT_API_SECRET.
 *
 * The built code is minified: the readable sources (archive produced by
 * `wxt zip`) are attached for Mozilla's review.
 */
import { execSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const missing = ["WEB_EXT_API_KEY", "WEB_EXT_API_SECRET"].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing variables: ${missing.join(", ")}.`);
  console.error("Create the keys at https://addons.mozilla.org/developers/addon/api/key/");
  console.error("then fill them in extension/.env.local (a copy of .env.example).");
  process.exit(1);
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const run = (command) => execSync(command, { stdio: "inherit" });

run("npx wxt zip -b firefox");
const sources = readdirSync(".output").find((f) => f.endsWith(`-${version}-sources.zip`));
if (!sources) throw new Error(`Source archive ${version} not found in .output/`);

run(
  [
    "npx web-ext sign",
    "--channel unlisted",
    "--source-dir .output/firefox-mv3",
    "--artifacts-dir .output/signed",
    `--upload-source-code .output/${sources}`,
  ].join(" "),
);
run("node scripts/firefox-updates.mjs");

console.log(`\nExtension ${version} signed: .output/signed/ (drag the .xpi into Firefox).`);
console.log("Next signature: first bump \"version\" in package.json (AMO refuses to sign the same one twice).");
