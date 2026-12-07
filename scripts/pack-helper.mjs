// Zips extension/ into public/apply-helper.zip so the app can serve it. Run: node scripts/pack-helper.mjs
import JSZip from "jszip";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const zip = new JSZip();
for (const f of readdirSync("extension")) zip.file(`apply-helper/${f}`, readFileSync(`extension/${f}`));
writeFileSync("public/apply-helper.zip", await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", date: new Date("2026-01-01") }));
writeFileSync("public/gmail-connector.gs", readFileSync("scripts/gmail-connector.gs"));
console.log("wrote public/apply-helper.zip and public/gmail-connector.gs");
