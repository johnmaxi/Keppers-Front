#!/usr/bin/env node
// Uso (SOLO contra el emulador):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/migrate-private-data.js --project demo-keepers [--apply]
// Se niega a correr sin FIRESTORE_EMULATOR_HOST o con un proyecto que no sea "demo-*".
// Ejecutarlo sobre datos reales requiere una decisión aparte y cambiar este guardia a propósito.
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { migratePrivateData } = require("../lib/migratePrivateData");

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const pIdx = args.indexOf("--project");
const projectId = pIdx >= 0 ? args[pIdx + 1] : process.env.GCLOUD_PROJECT;

if (!process.env.FIRESTORE_EMULATOR_HOST || !projectId || !projectId.startsWith("demo-")) {
  console.error("Bloqueado: este script solo corre contra el emulador con un proyecto demo-*.");
  process.exit(2);
}

initializeApp({ projectId });
migratePrivateData(getFirestore(), { apply })
  .then((r) => { console.log(JSON.stringify({ apply, ...r })); })
  .catch((e) => { console.error(e); process.exit(1); });
