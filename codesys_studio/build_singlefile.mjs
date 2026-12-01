/**
 * Assemble les sources modulaires de codesys_studio/ en un fichier unique autonome
 * codesys_studio_30402.html à la racine (100 % hors-ligne, double-clic prêt pour CoderDojo).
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
  "st_engine.js",
  "hmi_visu.js",
  "virtual_models.js",
  "ft30402_serial.js",
  "presets.js",
  "app.js"
];

for (const file of scripts) {
  const code = fs.readFileSync(path.join(__dirname, file), "utf8");
  // Échappe toute séquence </script> éventuelle dans les chaînes
  const safeCode = code.replace(/<\/script>/gi, "<\\/script>");
  const tagRe = new RegExp(`<script src="\\./${file.replace(".", "\\.")}"><\\/script>`);
  if (!tagRe.test(html)) {
    throw new Error(`Balise introuvable pour ${file}`);
  }
  html = html.replace(tagRe, () => `<script>\n${safeCode}\n  </script>`);
}

const outPath = path.join(rootDir, "codesys_studio_30402.html");
fs.writeFileSync(outPath, html, "utf8");
console.log(`✅ Fichier autonome généré : ${outPath} (${(html.length / 1024).toFixed(1)} Ko)`);
