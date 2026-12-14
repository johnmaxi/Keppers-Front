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
const pendingSvc = {
  playerId: "p1", status: "pending", total: 30000, ofertas: [], confirmedGkId: null,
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
    await setDoc(doc(db, "users/g1"), gk);
    await setDoc(doc(db, "users/g2"), gk2);
    await setDoc(doc(db, "users/a1"), admin);
    await setDoc(doc(db, "services/s1"), pendingSvc);
    await setDoc(doc(db, "services/s2"), { ...pendingSvc, status: "confirmed", confirmedGkId: "g1" });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();

describe("users", () => {
  test("registro como jugador permitido", async () => {
    await assertSucceeds(setDoc(doc(as("new"), "users/new"), { ...player }));
  });
  test("no se puede registrar como admin", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...admin }));
  });
  test("portero no puede registrarse ya aprobado", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"), { ...gk, saldo: 0 }));
  });
  test("no se puede registrar con saldo", async () => {
    await assertFails(setDoc(doc(as("new"), "users/new"),
      { ...gk, registrationStatus: "pending", saldo: 999999 }));
  });
  test("usuario no puede escalar a admin", async () => {
    await assertFails(updateDoc(doc(as("p1"), "users/p1"), { role: "admin" }));
  });
  test("portero no puede auto-aprobarse", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), "users/g3"), { ...gk, registrationStatus: "pending" }));
    await assertFails(updateDoc(doc(as("g3"), "users/g3"), { registrationStatus: "approved" }));
  });
  test("usuario no puede subir su saldo", async () => {
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { saldo: 1000000 }));
  });
  test("usuario puede bajar su saldo (comisión)", async () => {
    await assertSucceeds(updateDoc(doc(as("g1"), "users/g1"), { saldo: 5500 }));
  });
  test("usuario no puede editar su rating", async () => {
    await assertFails(updateDoc(doc(as("g1"), "users/g1"), { rating: 5, reviews: 500 }));
  });
  test("usuario puede actualizar su pushToken y foto", async () => {
    await assertSucceeds(updateDoc(doc(as("p1"), "users/p1"), { pushToken: "x", photoURL: "y" }));
  });
  test("usuario no puede editar a otro", async () => {
    await assertFails(updateDoc(doc(as("p1"), "users/g1"), { nombre: "hack" }));
  });
  test("admin aprueba portero", async () => {
    await assertSucceeds(updateDoc(doc(as("a1"), "users/g1"), { registrationStatus: "approved", saldo: 50000 }));
  });
  test("usuario elimina su propia cuenta", async () => {
    await assertSucceeds(deleteDoc(doc(as("p1"), "users/p1")));
  });
  test("usuario no elimina la cuenta de otro", async () => {
    await assertFails(deleteDoc(doc(as("p1"), "users/g1")));
  });
  test("anónimo no lee usuarios", async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "users/p1")));
  });
});

describe("services", () => {
  test("jugador crea su servicio", async () => {
    await assertSucceeds(addDoc(collection(as("p1"), "services"), { ...pendingSvc }));
  });
  test("no se crea servicio a nombre de otro", async () => {
    await assertFails(addDoc(collection(as("p1"), "services"), { ...pendingSvc, playerId: "g1" }));
  });
  test("portero aprobado puede ofertar (solo ofertas)", async () => {
    await assertSucceeds(updateDoc(doc(as("g2"), "services/s1"), { ofertas: [{ id: "o", gkId: "g2" }] }));
  });
  test("portero no puede auto-confirmarse", async () => {
    await assertFails(updateDoc(doc(as("g2"), "services/s1"), { status: "confirmed", confirmedGkId: "g2" }));
  });
  test("portero confirmado inicia y completa", async () => {
    await assertSucceeds(updateDoc(doc(as("g1"), "services/s2"), { status: "in_progress", startedAt: "t" }));
  });
  test("portero confirmado no cambia el total", async () => {
    await assertFails(updateDoc(doc(as("g1"), "services/s2"), { total: 1 }));
  });
  test("jugador acepta oferta en su servicio", async () => {
    await assertSucceeds(updateDoc(doc(as("p1"), "services/s1"), { status: "confirmed", confirmedGkId: "g1" }));
  });
  test("otro jugador no edita servicio ajeno", async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "users/p2"), player));
    await assertFails(updateDoc(doc(as("p2"), "services/s1"), { status: "cancelled" }));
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
  test("portero no aprueba recargas", async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), "recargas/r1"), { userId: "g1", amount: 20000, status: "pending" }));
    await assertFails(updateDoc(doc(as("g1"), "recargas/r1"), { status: "approved" }));
    await assertSucceeds(updateDoc(doc(as("a1"), "recargas/r1"), { status: "approved" }));
  });
  test("movimiento positivo solo admin", async () => {
    await assertFails(addDoc(collection(as("g1"), "walletMovements"),
      { userId: "g1", type: "recarga", amount: 100000 }));
    await assertSucceeds(addDoc(collection(as("g1"), "walletMovements"),
      { userId: "g1", type: "comision", amount: -4500 }));
  });
});
