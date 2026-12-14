// Utilidades para probar las Functions contra los emuladores
// (auth + firestore + functions). Las arranca `npm run test:functions` en la raíz.
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { initializeApp, deleteApp } = require("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = require("firebase/auth");
const { getFunctions, connectFunctionsEmulator, httpsCallable } = require("firebase/functions");

const PROJECT = "demo-keepers";
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Estas pruebas requieren los emuladores (npm run test:functions).");
}

if (!getApps().length) initAdmin({ projectId: PROJECT });
const db = getFirestore();

let counter = 0;
const clients = [];

/** Crea un usuario en el emulador de Auth, su documento en Firestore y un cliente con sesión. */
async function makeUser(profile) {
  const name = `c${Date.now()}_${counter++}`;
  const app = initializeApp({ projectId: PROJECT, apiKey: "demo-key", appId: "demo" }, name);
  clients.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const fns = getFunctions(app);
  connectFunctionsEmulator(fns, "127.0.0.1", 5001);
  const cred = await createUserWithEmailAndPassword(auth, `${name}@test.co`, "secret123");
  const uid = cred.user.uid;
  await db.doc(`users/${uid}`).set({ nombre: name, ciudad: "Medellín", rating: 5, reviews: 0, ...profile });
  const call = (fn, data) => httpsCallable(fns, fn)(data).then((r) => r.data);
  return { uid, call };
}

async function makeService(playerId, extra = {}) {
  const ref = db.collection("services").doc();
  await ref.set({
    playerId, playerName: "Jugador", ciudad: "Medellín", tipoPartido: "Fútbol 5",
    status: "pending", total: 30000, ofertas: [], acceptedOffer: null,
    confirmedGkId: null, confirmedGkName: null, createdAt: new Date(), ...extra,
  });
  return ref.id;
}

async function saldoOf(uid) {
  return (await db.doc(`users/${uid}`).get()).get("saldo");
}

async function movementsOf(uid) {
  const s = await db.collection("walletMovements").where("userId", "==", uid).get();
  return s.docs.map((d) => d.data());
}

/** Espera a que una condición asíncrona sea verdadera (triggers son asíncronos). */
async function eventually(fn, { timeout = 10000, every = 200 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, every));
  }
  return last;
}

async function cleanup() {
  await Promise.all(clients.map((a) => deleteApp(a)));
}

/** Devuelve el código de error de un callable (p. ej. "functions/permission-denied"). */
async function errorCode(promise) {
  try { await promise; return null; } catch (e) { return e.code; }
}

module.exports = { db, makeUser, makeService, saldoOf, movementsOf, eventually, cleanup, errorCode };
