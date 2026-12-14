// Pruebas de reglas de Firestore con el emulador.
// Ejecutar: npm run test:rules   (requiere Java 11+)
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  addDoc, collection, deleteDoc, doc, getDoc, setDoc, updateDoc,
} from "firebase/firestore";

let env;

const player = { role: "player", registrationStatus: "approved", rating: 5, reviews: 0, nombre: "P" };
const gk     = { role: "goalkeeper", registrationStatus: "approved", rating: 5, reviews: 0, nombre: "G", saldo: 10000 };
const gk2    = { ...gk, nombre: "G2" };
const admin  = { role: "admin", registrationStatus: "approved", rating: 5, reviews: 0, nombre: "A" };
const newPlayer = { ...player, email: "n@x.co" };
const pendingSvc = {
  playerId: "p1", status: "pending", total: 30000, ofertas: [], confirmedGkId: null, acceptedOffer: null,
};

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-keepers",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/p1"), player);
    await setDoc(doc(db, "users/g1"), { ...gk, adminNotification: { type: "approved", readAt: null } });
    await setDoc(doc(db, "users/g2"), gk2);
    await setDoc(doc(db, "users/a1"), admin);
    await setDoc(doc(db, "users/g1/private/datos"), { cedula: "123", banco: "B", numCuenta: "999" });
    await setDoc(doc(db, "services/s1"), { ...pendingSvc, ofertas: [{ id: "o1", gkId: "g1", status: "pending" }] });
    await setDoc(doc(db, "services/s2"), { ...pendingSvc, status: "confirmed", confirmedGkId: "g1" });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();

describe("users: registro", () => {
  test("registro como jugador permitido", async () => {
    await assertSucceeds(setDoc(doc(as("new"), "users/new"), newPlayer));
  });
  test("no se puede registrar como admin", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...newPlayer, role: "admin" }));
  });
  test("portero no puede registrarse ya aprobado", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...newPlayer, role: "goalkeeper" }));
  });
  test("no se puede registrar con saldo (ni siquiera 0)", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...newPlayer, saldo: 0 }));
  });
  test("datos sensibles no van en el perfil público", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...newPlayer, cedula: "1", banco: "B" }));
  });
});

describe("users: campos del servidor", () => {
  test("no puede escalar a admin", async () => {
    await assertFails(updateDoc(doc(as("p1"), "users/p1"), { role: "admin" }));
  });
  test("portero no puede auto-aprobarse", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), "users/g3"), { ...gk, registrationStatus: "pending" }));
    await assertFails(updateDoc(doc(as("g3"), "users/g3"), { registrationStatus: "approved" }));
  });
  test("no puede subir ni bajar su saldo", async () => {
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { saldo: 1000000 }));
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { saldo: 5500 }));
  });
  test("no puede editar su rating", async () => {
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { rating: 5, reviews: 500 }));
  });
  test("el admin tampoco escribe saldo ni estado desde el cliente", async () => {
    await assertFails(updateDoc(doc(as("a1"), "users/g2"), { saldo: 50000 }));
    await assertFails(updateDoc(doc(as("a1"), "users/g2"), { registrationStatus: "rejected" }));
  });
  test("puede actualizar pushToken, foto y disponibilidad", async () => {
    await assertSucceeds(updateDoc(doc(as("g1"), "users/g1"), { pushToken: "x", photoURL: "y", disponible: false }));
  });
  test("puede marcar como leída la notificación del admin, nada más", async () => {
    await assertSucceeds(updateDoc(doc(as("g1"), "users/g1"), { "adminNotification.readAt": 123 }));
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { "adminNotification.type": "x" }));
  });
  test("no puede editar a otro", async () => {
    await assertFails(updateDoc(doc(as("p1"), "users/g1"), { nombre: "hack" }));
  });
  test("elimina su propia cuenta, no la de otro", async () => {
    await assertSucceeds(deleteDoc(doc(as("p1"), "users/p1")));
    await assertFails(deleteDoc(doc(as("p2"), "users/g1")));
  });
  test("anónimo no lee usuarios", async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "users/p1")));
  });
});

describe("users/{uid}/private/datos", () => {
  test("dueño y admin leen; otros no", async () => {
    await assertSucceeds(getDoc(doc(as("g1"), "users/g1/private/datos")));
    await assertSucceeds(getDoc(doc(as("a1"), "users/g1/private/datos")));
    await assertFails(getDoc(doc(as("p1"), "users/g1/private/datos")));
    await assertFails(getDoc(doc(as("g2"), "users/g1/private/datos")));
  });
  test("dueño escribe solo campos permitidos", async () => {
    await assertSucceeds(setDoc(doc(as("p1"), "users/p1/private/datos"), { banco: "B", numCuenta: "1", tipoCuenta: "Ahorros" }));
    await assertFails(setDoc(doc(as("p1"), "users/p1/private/datos"), { saldo: 1 }));
    await assertFails(setDoc(doc(as("p1"), "users/p1/private/otro"), { banco: "B" }));
  });
  test("nadie escribe los datos privados de otro", async () => {
    await assertFails(setDoc(doc(as("p1"), "users/g1/private/datos"), { banco: "X" }));
  });
  test("dueño borra sus datos privados", async () => {
    await assertSucceeds(deleteDoc(doc(as("g1"), "users/g1/private/datos")));
  });
});

describe("services", () => {
  test("jugador crea su servicio", async () => {
    await assertSucceeds(addDoc(collection(as("p1"), "services"), { ...pendingSvc }));
  });
  test("no se crea a nombre de otro ni con comisión", async () => {
    await assertFails(addDoc(collection(as("p1"), "services"), { ...pendingSvc, playerId: "g1" }));
    await assertFails(addDoc(collection(as("p1"), "services"), { ...pendingSvc, commission: 0 }));
  });
  test("portero ya no oferta desde el cliente (Function submitOffer)", async () => {
    await assertFails(updateDoc(doc(as("g2"), "services/s1"), { ofertas: [{ id: "o", gkId: "g2" }] }));
  });
  test("jugador rechaza ofertas mientras está publicado", async () => {
    await assertSucceeds(updateDoc(doc(as("p1"), "services/s1"), { ofertas: [{ id: "o1", gkId: "g1", status: "rejected" }] }));
  });
  test("jugador no se confirma un portero desde el cliente (Function acceptOffer)", async () => {
    await assertFails(updateDoc(doc(as("p1"), "services/s1"), { status: "confirmed", confirmedGkId: "g1" }));
  });
  test("jugador no cambia el total ni cancela desde el cliente", async () => {
    await assertFails(updateDoc(doc(as("p1"), "services/s2"), { total: 1 }));
    await assertFails(updateDoc(doc(as("p1"), "services/s2"), { status: "cancelled" }));
  });
  test("jugador confirma que pagó", async () => {
    await assertSucceeds(updateDoc(doc(as("p1"), "services/s2"), { playerPaymentConfirmed: true }));
  });
  test("portero confirmado inicia el servicio", async () => {
    await assertSucceeds(updateDoc(doc(as("g1"), "services/s2"), { status: "in_progress", startedAt: "t" }));
  });
  test("portero no completa ni cancela desde el cliente (evitaría la comisión)", async () => {
    await assertFails(updateDoc(doc(as("g1"), "services/s2"), { status: "completed", gkPaymentConfirmed: true }));
    await assertFails(updateDoc(doc(as("g1"), "services/s2"), { status: "cancelled" }));
  });
  test("portero confirmado no cambia el total", async () => {
    await assertFails(updateDoc(doc(as("g1"), "services/s2"), { total: 1 }));
  });
  test("otro jugador no edita servicio ajeno", async () => {
    await assertFails(updateDoc(doc(as("p2"), "services/s1"), { nota: "x" }));
  });
});

describe("calificaciones", () => {
  const seedCompleted = () => env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), "services/s3"),
      { ...pendingSvc, status: "completed", confirmedGkId: "g1", gkRatingGiven: null, playerRatingGiven: null }));

  test("jugador califica al portero 1–5 en servicio completado", async () => {
    await seedCompleted();
    await assertSucceeds(updateDoc(doc(as("p1"), "services/s3"), { gkRatingGiven: 4, gkRatingComment: "ok" }));
  });
  test("calificación fuera de rango rechazada", async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(as("p1"), "services/s3"), { gkRatingGiven: 50 }));
    await assertFails(updateDoc(doc(as("p1"), "services/s3"), { gkRatingGiven: 0 }));
  });
  test("no se puede calificar dos veces", async () => {
    await seedCompleted();
    await assertSucceeds(updateDoc(doc(as("p1"), "services/s3"), { gkRatingGiven: 5 }));
    await assertFails(updateDoc(doc(as("p1"), "services/s3"), { gkRatingGiven: 1 }));
  });
  test("no se califica un servicio no completado", async () => {
    await assertFails(updateDoc(doc(as("p1"), "services/s2"), { gkRatingGiven: 5 }));
  });
  test("jugador no se califica a sí mismo", async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(as("p1"), "services/s3"), { playerRatingGiven: 5 }));
  });
  test("portero califica al jugador una vez", async () => {
    await seedCompleted();
    await assertSucceeds(updateDoc(doc(as("g1"), "services/s3"), { playerRatingGiven: 3 }));
    await assertFails(updateDoc(doc(as("g1"), "services/s3"), { playerRatingGiven: 5 }));
  });
});

describe("chats y GPS", () => {
  test("participante escribe en el chat", async () => {
    await assertSucceeds(addDoc(collection(as("p1"), "chats/s2/messages"),
      { senderId: "p1", senderName: "P", text: "hola" }));
  });
  test("no participante no lee el chat", async () => {
    await assertFails(getDoc(doc(as("g2"), "chats/s2/messages/x")));
  });
  test("no se suplanta al remitente", async () => {
    await assertFails(addDoc(collection(as("p1"), "chats/s2/messages"),
      { senderId: "g1", senderName: "G", text: "hola" }));
  });
  test("solo el portero confirmado escribe GPS", async () => {
    await assertSucceeds(setDoc(doc(as("g1"), "gpsTracking/s2"), { lat: 1, lng: 2, gkId: "g1", active: true }));
    await assertFails(setDoc(doc(as("g2"), "gpsTracking/s2"), { lat: 1, lng: 2, gkId: "g2", active: true }));
  });
  test("jugador del servicio lee GPS, otro no", async () => {
    await assertSucceeds(getDoc(doc(as("p1"), "gpsTracking/s2")));
    await assertFails(getDoc(doc(as("g2"), "gpsTracking/s2")));
  });
});

describe("billetera", () => {
  test("portero solicita recarga pendiente", async () => {
    await assertSucceeds(addDoc(collection(as("g1"), "recargas"),
      { userId: "g1", amount: 20000, status: "pending" }));
  });
  test("no se crea recarga ya aprobada", async () => {
    await assertFails(addDoc(collection(as("g1"), "recargas"),
      { userId: "g1", amount: 20000, status: "approved" }));
  });
  test("nadie aprueba recargas desde el cliente, ni el admin", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), "recargas/r1"), { userId: "g1", amount: 20000, status: "pending" }));
    await assertFails(updateDoc(doc(as("g1"), "recargas/r1"), { status: "approved" }));
    await assertFails(updateDoc(doc(as("a1"), "recargas/r1"), { status: "approved" }));
  });
  test("el cliente no crea movimientos de saldo", async () => {
    await assertFails(addDoc(collection(as("g1"), "walletMovements"),
      { userId: "g1", type: "comision", amount: -4500 }));
    await assertFails(addDoc(collection(as("a1"), "walletMovements"),
      { userId: "g1", type: "recarga", amount: 100000 }));
  });
  test("cada uno lee solo sus movimientos", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), "walletMovements/m1"), { userId: "g1", amount: -1 }));
    await assertSucceeds(getDoc(doc(as("g1"), "walletMovements/m1")));
    await assertSucceeds(getDoc(doc(as("a1"), "walletMovements/m1")));
    await assertFails(getDoc(doc(as("g2"), "walletMovements/m1")));
  });
});
