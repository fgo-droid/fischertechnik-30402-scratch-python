/**
 * Assemble les sources modulaires de fbd_studio/ en un fichier unique autonome
 * fbd_studio_30402.html à la racine (100 % hors-ligne, prêt pour CoderDojo & SCADA).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

let html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");

html = html.replace(
  /<link rel="stylesheet" href="\.\/style\.css">/,
  () => `<style>\n${css}\n  </style>`
);

const scripts = [
  { tag: "../codesys_studio/ft30402_serial.js", filePath: path.join(rootDir, "codesys_studio", "ft30402_serial.js") },
  { tag: "./fbd_engine.js", filePath: path.join(__dirname, "fbd_engine.js") },
  { tag: "./fbd_presets.js", filePath: path.join(__dirname, "fbd_presets.js") },
  { tag: "./app.js", filePath: path.join(__dirname, "app.js") },
];

for (const s of scripts) {
  const code = fs.readFileSync(s.filePath, "utf8").replace(/<\/script>/gi, "<\\/script>");
  const escapedTag = s.tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<script src="${escapedTag}"><\\/script>`);
  if (!re.test(html)) {
    throw new Error(`Balise introuvable pour ${s.tag}`);
  }
  html = html.replace(re, () => `<script>\n${code}\n  </script>`);
}

const outPath = path.join(rootDir, "fbd_studio_30402.html");
fs.writeFileSync(outPath, html, "utf8");
console.log(`✅ Fichier autonome généré : ${outPath} (${(html.length / 1024).toFixed(1)} Ko)`);
