// Pruebas de integración de las Cloud Functions en los emuladores.
// Ejecutar desde la raíz: npm run test:functions
const { after, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  db, makeUser, makeService, saldoOf, movementsOf, eventually, cleanup, errorCode,
} = require("./helpers");
const { migratePrivateData } = require("../lib/migratePrivateData");

after(cleanup);

const GK = { role: "goalkeeper", registrationStatus: "approved", disponible: true, saldo: 10000 };
const PLAYER = { role: "player", registrationStatus: "approved" };
const ADMIN = { role: "admin", registrationStatus: "approved" };

async function confirmedService(player, gk, extra = {}) {
  return makeService(player.uid, { status: "confirmed", confirmedGkId: gk.uid, confirmedGkName: "G", ...extra });
}

describe("completeService (comisión 15 %)", () => {
  test("descuenta la comisión y registra el movimiento en la misma operación", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const r = await g.call("completeService", { serviceId: sid });
    assert.deepEqual(r, { commission: 4500, saldo: 5500 });
    assert.equal(await saldoOf(g.uid), 5500);
    const svc = (await db.doc(`services/${sid}`).get()).data();
    assert.equal(svc.status, "completed");
    assert.equal(svc.gkPaymentConfirmed, true);
    const mv = await movementsOf(g.uid);
    assert.equal(mv.length, 1);
    assert.deepEqual(
      { type: mv[0].type, amount: mv[0].amount, before: mv[0].saldoBefore, after: mv[0].saldoAfter, svc: mv[0].serviceId },
      { type: "comision", amount: -4500, before: 10000, after: 5500, svc: sid });
  });

  test("no se puede completar dos veces", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    await g.call("completeService", { serviceId: sid });
    assert.equal(await errorCode(g.call("completeService", { serviceId: sid })), "functions/failed-precondition");
    assert.equal(await saldoOf(g.uid), 5500);
  });

  test("solo el portero confirmado puede completar", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK); const otro = await makeUser(GK);
    const sid = await confirmedService(p, g);
    assert.equal(await errorCode(otro.call("completeService", { serviceId: sid })), "functions/permission-denied");
    assert.equal(await errorCode(p.call("completeService", { serviceId: sid })), "functions/permission-denied");
  });

  test("portero sin saldo queda en negativo (deuda)", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    await db.doc(`users/${g.uid}`).update({ saldo: require("firebase-admin/firestore").FieldValue.delete() });
    const sid = await confirmedService(p, g);
    await g.call("completeService", { serviceId: sid });
    assert.equal(await saldoOf(g.uid), -4500);
  });

  test("notifica al jugador y al portero desde el servidor", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    await g.call("completeService", { serviceId: sid });
    const outbox = await eventually(async () => {
      const s = await db.collection("_emulatorPushOutbox").where("uid", "in", [p.uid, g.uid]).get();
      return s.size >= 2 ? s.docs.map((d) => d.data()) : null;
    });
    assert.ok(outbox, "se esperaban 2 notificaciones");
    assert.ok(outbox.some((n) => n.uid === p.uid && n.title.includes("finalizado")));
  });
});

describe("cancelService (penalidad 15 %)", () => {
  test("el portero que cancela paga penalidad", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const r = await g.call("cancelService", { serviceId: sid });
    assert.deepEqual(r, { penalty: 4500, saldo: 5500 });
    const mv = await movementsOf(g.uid);
    assert.equal(mv.length, 1);
    assert.equal(mv[0].type, "penalidad");
    assert.equal(mv[0].amount, -4500);
    const svc = (await db.doc(`services/${sid}`).get()).data();
    assert.equal(svc.status, "cancelled");
    assert.equal(svc.cancelledBy, "goalkeeper");
  });

  test("el jugador cancela sin penalidad", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const r = await p.call("cancelService", { serviceId: sid });
    assert.equal(r.penalty, 0);
    assert.equal(await saldoOf(g.uid), 10000);
    assert.equal((await movementsOf(g.uid)).length, 0);
  });

  test("no se cancela un servicio completado ni ajeno", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK); const otro = await makeUser(PLAYER);
    const sid = await confirmedService(p, g, { status: "completed" });
    assert.equal(await errorCode(g.call("cancelService", { serviceId: sid })), "functions/failed-precondition");
    const sid2 = await confirmedService(p, g);
    assert.equal(await errorCode(otro.call("cancelService", { serviceId: sid2 })), "functions/permission-denied");
  });
});

describe("recargas (solo admin)", () => {
  async function recarga(uid, amount = 20000) {
    const ref = db.collection("recargas").doc();
    await ref.set({ userId: uid, userName: "G", amount, status: "pending", createdAt: new Date() });
    return ref.id;
  }

  test("admin aprueba: acredita saldo y registra movimiento", async () => {
    const a = await makeUser(ADMIN); const g = await makeUser(GK);
    const rid = await recarga(g.uid);
    await a.call("reviewRecarga", { recargaId: rid, approve: true });
    assert.equal(await saldoOf(g.uid), 30000);
    const mv = await movementsOf(g.uid);
    assert.equal(mv.length, 1);
    assert.equal(mv[0].type, "recarga");
    assert.equal(mv[0].amount, 20000);
    assert.equal((await db.doc(`recargas/${rid}`).get()).get("status"), "approved");
  });

  test("admin rechaza: no toca el saldo", async () => {
    const a = await makeUser(ADMIN); const g = await makeUser(GK);
    const rid = await recarga(g.uid);
    await a.call("reviewRecarga", { recargaId: rid, approve: false, note: "Ilegible" });
    assert.equal(await saldoOf(g.uid), 10000);
    assert.equal((await db.doc(`recargas/${rid}`).get()).get("adminNote"), "Ilegible");
  });

  test("un portero no puede aprobar su propia recarga", async () => {
    const g = await makeUser(GK);
    const rid = await recarga(g.uid);
    assert.equal(await errorCode(g.call("reviewRecarga", { recargaId: rid, approve: true })), "functions/permission-denied");
    assert.equal(await saldoOf(g.uid), 10000);
  });

  test("una recarga ya revisada no se acredita otra vez", async () => {
    const a = await makeUser(ADMIN); const g = await makeUser(GK);
    const rid = await recarga(g.uid);
    await a.call("reviewRecarga", { recargaId: rid, approve: true });
    assert.equal(await errorCode(a.call("reviewRecarga", { recargaId: rid, approve: true })), "functions/failed-precondition");
    assert.equal(await saldoOf(g.uid), 30000);
  });
});

describe("registro de porteros (solo admin)", () => {
  test("admin aprueba; un portero no puede auto-aprobarse", async () => {
    const a = await makeUser(ADMIN);
    const g = await makeUser({ ...GK, registrationStatus: "pending" });
    assert.equal(await errorCode(g.call("reviewRegistration", { userId: g.uid, approve: true })), "functions/permission-denied");
    await a.call("reviewRegistration", { userId: g.uid, approve: true });
    const u = (await db.doc(`users/${g.uid}`).get()).data();
    assert.equal(u.registrationStatus, "approved");
    assert.equal(u.adminNotification.type, "approved");
  });

  test("rechazo exige motivo", async () => {
    const a = await makeUser(ADMIN);
    const g = await makeUser({ ...GK, registrationStatus: "pending" });
    assert.equal(await errorCode(a.call("reviewRegistration", { userId: g.uid, approve: false })), "functions/invalid-argument");
  });
});

describe("ofertas", () => {
  test("portero aprobado oferta; no puede duplicar la oferta", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await makeService(p.uid);
    await g.call("submitOffer", { serviceId: sid, amount: 35000, mensaje: "Listo" });
    const ofertas = (await db.doc(`services/${sid}`).get()).get("ofertas");
    assert.equal(ofertas.length, 1);
    assert.equal(ofertas[0].gkId, g.uid);
    assert.equal(ofertas[0].amount, 35000);
    assert.equal(await errorCode(g.call("submitOffer", { serviceId: sid, amount: 30000 })), "functions/already-exists");
  });

  test("bloqueo por deuda validado en el servidor (< -5.000)", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser({ ...GK, saldo: -5001 });
    const sid = await makeService(p.uid);
    assert.equal(await errorCode(g.call("submitOffer", { serviceId: sid, amount: 30000 })), "functions/failed-precondition");
    const ok = await makeUser({ ...GK, saldo: -5000 });
    await ok.call("submitOffer", { serviceId: sid, amount: 30000 });
  });

  test("portero pendiente de aprobación no oferta", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser({ ...GK, registrationStatus: "pending" });
    const sid = await makeService(p.uid);
    assert.equal(await errorCode(g.call("submitOffer", { serviceId: sid, amount: 30000 })), "functions/permission-denied");
  });

  test("contraoferta y aceptación fijan el total", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await makeService(p.uid);
    const { offerId } = await g.call("submitOffer", { serviceId: sid, amount: 40000, mode: "counter", horas: 2 });
    const r = await p.call("acceptOffer", { serviceId: sid, offerId });
    assert.equal(r.total, 40000);
    const svc = (await db.doc(`services/${sid}`).get()).data();
    assert.equal(svc.status, "confirmed");
    assert.equal(svc.confirmedGkId, g.uid);
  });

  test("nueva solicitud notifica a porteros disponibles de la ciudad (trigger)", async () => {
    const g = await makeUser({ ...GK, ciudad: "Pereira-test" });
    const p = await makeUser({ ...PLAYER, ciudad: "Pereira-test" });
    await makeService(p.uid, { ciudad: "Pereira-test" });
    const n = await eventually(async () => {
      const s = await db.collection("_emulatorPushOutbox").where("uid", "==", g.uid).get();
      return s.size > 0 ? s.docs[0].data() : null;
    });
    assert.ok(n, "el portero debía recibir la notificación");
    assert.match(n.title, /Nueva solicitud/);
  });
});

describe("concurrencia: dos operaciones a la vez no pierden dinero", () => {
  test("recarga y comisión simultáneas sobre el mismo portero", async () => {
    const a = await makeUser(ADMIN); const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const rref = db.collection("recargas").doc();
    await rref.set({ userId: g.uid, amount: 20000, status: "pending" });
    await Promise.all([
      a.call("reviewRecarga", { recargaId: rref.id, approve: true }),
      g.call("completeService", { serviceId: sid }),
    ]);
    assert.equal(await saldoOf(g.uid), 10000 + 20000 - 4500);
    const mv = await movementsOf(g.uid);
    assert.equal(mv.length, 2);
    // La cadena de saldos es consistente: un movimiento parte de donde terminó el otro.
    const [m1, m2] = mv.sort((x, y) => x.saldoAfter === y.saldoBefore ? -1 : 1);
    assert.equal(m1.saldoAfter, m2.saldoBefore);
  });

  test("cinco comisiones en paralelo sobre el mismo portero", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const ids = await Promise.all(Array.from({ length: 5 }, () => confirmedService(p, g)));
    await Promise.all(ids.map((serviceId) => g.call("completeService", { serviceId })));
    assert.equal(await saldoOf(g.uid), 10000 - 5 * 4500);
    assert.equal((await movementsOf(g.uid)).length, 5);
  });

  test("la misma recarga aprobada dos veces a la vez se acredita una sola vez", async () => {
    const a = await makeUser(ADMIN); const g = await makeUser(GK);
    const rref = db.collection("recargas").doc();
    await rref.set({ userId: g.uid, amount: 50000, status: "pending" });
    const results = await Promise.allSettled([
      a.call("reviewRecarga", { recargaId: rref.id, approve: true }),
      a.call("reviewRecarga", { recargaId: rref.id, approve: true }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await saldoOf(g.uid), 60000);
    assert.equal((await movementsOf(g.uid)).length, 1);
  });

  test("completar dos veces a la vez cobra una sola comisión", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const results = await Promise.allSettled([
      g.call("completeService", { serviceId: sid }),
      g.call("completeService", { serviceId: sid }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await saldoOf(g.uid), 5500);
    assert.equal((await movementsOf(g.uid)).length, 1);
  });

  test("completar y cancelar a la vez: solo una gana", async () => {
    const p = await makeUser(PLAYER); const g = await makeUser(GK);
    const sid = await confirmedService(p, g);
    const results = await Promise.allSettled([
      g.call("completeService", { serviceId: sid }),
      g.call("cancelService", { serviceId: sid }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await saldoOf(g.uid), 5500);
    assert.equal((await movementsOf(g.uid)).length, 1);
  });

  test("dos porteros ofertan a la vez: no se pierde ninguna oferta", async () => {
    const p = await makeUser(PLAYER);
    const gks = await Promise.all([makeUser(GK), makeUser(GK), makeUser(GK)]);
    const sid = await makeService(p.uid);
    await Promise.all(gks.map((g, i) => g.call("submitOffer", { serviceId: sid, amount: 30000 + i * 1000 })));
    const ofertas = (await db.doc(`services/${sid}`).get()).get("ofertas");
    assert.equal(ofertas.length, 3);
    assert.deepEqual(new Set(ofertas.map((o) => o.gkId)), new Set(gks.map((g) => g.uid)));
  });

  test("dos aceptaciones simultáneas confirman un solo portero", async () => {
    const p = await makeUser(PLAYER); const g1 = await makeUser(GK); const g2 = await makeUser(GK);
    const sid = await makeService(p.uid);
    const o1 = await g1.call("submitOffer", { serviceId: sid, amount: 30000 });
    const o2 = await g2.call("submitOffer", { serviceId: sid, amount: 32000 });
    const results = await Promise.allSettled([
      p.call("acceptOffer", { serviceId: sid, offerId: o1.offerId }),
      p.call("acceptOffer", { serviceId: sid, offerId: o2.offerId }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const ofertas = (await db.doc(`services/${sid}`).get()).get("ofertas");
    assert.equal(ofertas.filter((o) => o.status === "accepted").length, 1);
  });
});

describe("migración de datos privados (solo emulador)", () => {
  test("dry-run no cambia nada; --apply mueve los campos; es idempotente", async () => {
    const uid = `mig_${Date.now()}`;
    await db.doc(`users/${uid}`).set({
      nombre: "M", role: "goalkeeper", cedula: "1017", cedulaURL: "https://x/o/cedulas%2Fm.jpg?alt=media",
      banco: "Bancolombia", numCuenta: "123456", tipoCuenta: "Ahorros",
    });
    const dry = await migratePrivateData(db, { apply: false });
    assert.ok(dry.toMigrate >= 1);
    assert.equal((await db.doc(`users/${uid}`).get()).get("cedula"), "1017");
    assert.equal((await db.doc(`users/${uid}/private/datos`).get()).exists, false);

    await migratePrivateData(db, { apply: true });
    const pub = (await db.doc(`users/${uid}`).get()).data();
    const priv = (await db.doc(`users/${uid}/private/datos`).get()).data();
    for (const f of ["cedula", "cedulaURL", "banco", "numCuenta", "tipoCuenta"]) assert.equal(f in pub, false, f);
    assert.deepEqual(priv, {
      cedula: "1017", cedulaURL: "https://x/o/cedulas%2Fm.jpg?alt=media",
      banco: "Bancolombia", numCuenta: "123456", tipoCuenta: "Ahorros",
    });
    assert.equal(pub.nombre, "M");

    const again = await migratePrivateData(db, { apply: true });
    assert.equal(again.toMigrate, 0);
  });
});
