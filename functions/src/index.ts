// Cloud Functions de Keepers: todas las operaciones de dinero, estados de
// servicio sensibles, aprobaciones de admin y notificaciones push.
// Cada operación de dinero ocurre en UNA transacción junto con su walletMovement.
import { initializeApp } from "firebase-admin/app";
import {
  DocumentReference, FieldValue, Transaction, getFirestore,
} from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { CallableRequest, HttpsError, onCall } from "firebase-functions/v2/https";
import {
  RECARGA_MAX, RECARGA_MIN, SALDO_MINIMO, commissionFor, currentSaldo, isBlockedByDebt,
} from "./money";
import { fmtCOP, pushToUsers } from "./push";

initializeApp();
const db = getFirestore();

// App Check: se activa con ENFORCE_APP_CHECK=true (functions/.env) cuando la
// app con App Check esté publicada. Apagado por defecto para no romper
// versiones anteriores de la app ni el emulador.
const CALLABLE_OPTS = {
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true",
  cors: false,
};

type Offer = {
  id: string; gkId: string; gkName: string; gkRating: number;
  amount: number; status: "pending" | "accepted" | "rejected" | "countered";
  mensaje: string; counterAmount: number | null; counterHoras: number | null; counterMsg: string | null;
};

// ── Helpers ─────────────────────────────────────────────────────────────────
function uidOf(req: CallableRequest<unknown>): string {
  if (!req.auth?.uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  return req.auth.uid;
}

function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== "string" || v.length === 0 || v.length > max || v.includes("/")) {
    throw new HttpsError("invalid-argument", `Campo inválido: ${field}`);
  }
  return v;
}

function optText(v: unknown, max = 300): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new HttpsError("invalid-argument", "Texto inválido.");
  return v.trim().slice(0, max);
}

function intIn(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new HttpsError("invalid-argument", `${field} debe ser un entero entre ${min} y ${max}.`);
  }
  return v;
}

async function requireAdmin(uid: string): Promise<void> {
  const snap = await db.doc(`users/${uid}`).get();
  if (snap.get("role") !== "admin") throw new HttpsError("permission-denied", "Solo un administrador puede hacer esto.");
}

async function getOrThrow(tx: Transaction, ref: DocumentReference, what: string) {
  const snap = await tx.get(ref);
  if (!snap.exists) throw new HttpsError("not-found", `${what} no encontrado.`);
  return snap;
}

function addMovement(tx: Transaction, m: {
  userId: string; serviceId?: string; recargaId?: string;
  type: "comision" | "penalidad" | "recarga"; amount: number; description: string;
  saldoBefore: number; saldoAfter: number;
}) {
  tx.set(db.collection("walletMovements").doc(), {
    ...m,
    serviceId: m.serviceId ?? null,
    recargaId: m.recargaId ?? null,
    createdAt: FieldValue.serverTimestamp(),
  });
}

// ── Ofertas ─────────────────────────────────────────────────────────────────
/** Portero envía oferta o contraoferta. Valida en el servidor el bloqueo por deuda. */
export const submitOffer = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const serviceId = str(d.serviceId, "serviceId");
  const counter   = d.mode === "counter";
  const amount    = intIn(d.amount, "El valor", 1000, 5000000);
  const horas     = counter ? intIn(d.horas, "Las horas", 1, 12) : null;
  const mensaje   = optText(d.mensaje);

  const svcRef = db.doc(`services/${serviceId}`);
  const result = await db.runTransaction(async (tx) => {
    const gkSnap  = await getOrThrow(tx, db.doc(`users/${uid}`), "Usuario");
    const svcSnap = await getOrThrow(tx, svcRef, "Servicio");
    const gk = gkSnap.data()!;
    const svc = svcSnap.data()!;

    if (gk.role !== "goalkeeper" || gk.registrationStatus !== "approved") {
      throw new HttpsError("permission-denied", "Solo porteros aprobados pueden ofertar.");
    }
    if (isBlockedByDebt(gk.saldo)) {
      throw new HttpsError("failed-precondition",
        `Tu cuenta está bloqueada por deuda (saldo menor a ${fmtCOP(SALDO_MINIMO)}). Recarga para volver a ofertar.`);
    }
    if (svc.status !== "pending") throw new HttpsError("failed-precondition", "Esta solicitud ya no recibe ofertas.");
    if (svc.playerId === uid) throw new HttpsError("failed-precondition", "No puedes ofertar en tu propia solicitud.");

    const ofertas: Offer[] = Array.isArray(svc.ofertas) ? svc.ofertas : [];
    const prev = ofertas.find((o) => o.gkId === uid);
    if (prev && prev.status !== "rejected") {
      throw new HttpsError("already-exists", "Ya tienes una oferta activa en esta solicitud.");
    }
    const offer: Offer = {
      id:            prev?.id ?? db.collection("_ids").doc().id,
      gkId:          uid,
      gkName:        gk.nombre ?? "Portero",
      gkRating:      typeof gk.rating === "number" ? gk.rating : 5,
      amount,
      status:        counter ? "countered" : "pending",
      mensaje:       counter ? "" : mensaje,
      counterAmount: counter ? amount : null,
      counterHoras:  horas,
      counterMsg:    counter ? mensaje : null,
    };
    const next = prev ? ofertas.map((o) => (o.id === prev.id ? offer : o)) : [...ofertas, offer];
    tx.update(svcRef, { ofertas: next });
    return { offerId: offer.id, playerId: svc.playerId as string, gkName: offer.gkName };
  });

  await pushToUsers([result.playerId], counter
    ? { title: "🔄 Contraoferta recibida", body: `${result.gkName} propone ${fmtCOP(amount)}`,
        screen: "player/dashboard", sound: "contraoferta", channelId: "keepers-contraoferta" }
    : { title: "🧤 Nueva oferta recibida", body: `${result.gkName} quiere ser tu portero por ${fmtCOP(amount)}`,
        screen: "player/dashboard", sound: "oferta_recibida", channelId: "keepers-oferta" });
  return { offerId: result.offerId };
});

/** Jugador acepta una oferta. Atómico: dos aceptaciones simultáneas no confirman dos porteros. */
export const acceptOffer = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const serviceId = str(d.serviceId, "serviceId");
  const offerId   = str(d.offerId, "offerId");
  const svcRef = db.doc(`services/${serviceId}`);

  const r = await db.runTransaction(async (tx) => {
    const svc = (await getOrThrow(tx, svcRef, "Servicio")).data()!;
    if (svc.playerId !== uid) throw new HttpsError("permission-denied", "Este servicio no es tuyo.");
    if (svc.status !== "pending") throw new HttpsError("failed-precondition", "Este servicio ya tiene portero o fue cancelado.");
    const ofertas: Offer[] = Array.isArray(svc.ofertas) ? svc.ofertas : [];
    const off = ofertas.find((o) => o.id === offerId);
    if (!off || !["pending", "countered"].includes(off.status)) {
      throw new HttpsError("failed-precondition", "La oferta ya no está disponible.");
    }
    const total = off.counterAmount || off.amount;
    tx.update(svcRef, {
      status:          "confirmed",
      acceptedOffer:   offerId,
      confirmedGkId:   off.gkId,
      confirmedGkName: off.gkName,
      total,
      ofertas: ofertas.map((o) => (o.id === offerId ? { ...o, status: "accepted" } : o)),
    });
    return { gkId: off.gkId, playerName: svc.playerName ?? "Jugador", tipo: svc.tipoPartido ?? "servicio", total };
  });

  await pushToUsers([r.gkId], {
    title: "✅ ¡Oferta aceptada!", body: `${r.playerName} aceptó tu oferta para ${r.tipo}`,
    screen: "goalkeeper/dashboard", sound: "aceptado", channelId: "keepers-aceptado",
  });
  return { total: r.total };
});

// ── Completar y cancelar ────────────────────────────────────────────────────
/** El portero confirma que recibió el pago: completa el servicio y descuenta 15 %. */
export const completeService = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  const serviceId = str((req.data as any)?.serviceId, "serviceId");
  const svcRef = db.doc(`services/${serviceId}`);
  const userRef = db.doc(`users/${uid}`);

  const r = await db.runTransaction(async (tx) => {
    const svc  = (await getOrThrow(tx, svcRef, "Servicio")).data()!;
    const user = (await getOrThrow(tx, userRef, "Usuario")).data()!;
    if (svc.confirmedGkId !== uid) throw new HttpsError("permission-denied", "Solo el portero confirmado puede completar el servicio.");
    if (!["confirmed", "in_progress"].includes(svc.status)) {
      throw new HttpsError("failed-precondition", "Este servicio no se puede completar (ya está completado o cancelado).");
    }
    const commission  = commissionFor(svc.total);
    const saldoBefore = currentSaldo(user);
    const saldoAfter  = saldoBefore - commission;

    tx.update(svcRef, {
      status: "completed", gkPaymentConfirmed: true,
      completedAt: new Date().toISOString(), commission,
    });
    tx.update(userRef, { saldo: saldoAfter });
    addMovement(tx, {
      userId: uid, serviceId, type: "comision", amount: -commission,
      description: "Comisión 15% servicio", saldoBefore, saldoAfter,
    });
    return { commission, saldo: saldoAfter, playerId: svc.playerId as string };
  });

  await Promise.all([
    pushToUsers([r.playerId], {
      title: "🏁 Servicio finalizado", body: "El portero confirmó el pago. ¡Califica tu experiencia!",
      screen: "player/dashboard", sound: "completado", channelId: "keepers-completado",
    }),
    pushToUsers([uid], {
      title: "🏁 Servicio completado", body: `Se descontaron ${fmtCOP(r.commission)} de comisión.`,
      screen: "profile", sound: "completado", channelId: "keepers-completado",
    }),
  ]);
  return { commission: r.commission, saldo: r.saldo };
});

/**
 * Cancela un servicio.
 * - Jugador: solicitud publicada o confirmada, sin penalidad.
 * - Portero confirmado: penalidad del 15 % del total, descontada de su saldo.
 */
export const cancelService = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  const serviceId = str((req.data as any)?.serviceId, "serviceId");
  const svcRef = db.doc(`services/${serviceId}`);

  const r = await db.runTransaction(async (tx) => {
    const svc = (await getOrThrow(tx, svcRef, "Servicio")).data()!;
    const now = new Date().toISOString();

    if (svc.playerId === uid) {
      if (!["pending", "confirmed"].includes(svc.status)) {
        throw new HttpsError("failed-precondition", "Este servicio ya no se puede cancelar.");
      }
      tx.update(svcRef, { status: "cancelled", cancelledBy: "player", cancelledAt: now });
      return { by: "player" as const, penalty: 0, saldo: null as number | null,
               notify: svc.confirmedGkId as string | null };
    }

    if (svc.confirmedGkId === uid) {
      if (!["confirmed", "in_progress"].includes(svc.status)) {
        throw new HttpsError("failed-precondition", "Este servicio ya no se puede cancelar.");
      }
      const userRef = db.doc(`users/${uid}`);
      const user = (await getOrThrow(tx, userRef, "Usuario")).data()!;
      const penalty     = commissionFor(svc.total);
      const saldoBefore = currentSaldo(user);
      const saldoAfter  = saldoBefore - penalty;
      tx.update(svcRef, { status: "cancelled", cancelledBy: "goalkeeper", cancelledAt: now, penalty });
      tx.update(userRef, { saldo: saldoAfter });
      addMovement(tx, {
        userId: uid, serviceId, type: "penalidad", amount: -penalty,
        description: "Penalidad 15% por cancelación", saldoBefore, saldoAfter,
      });
      return { by: "goalkeeper" as const, penalty, saldo: saldoAfter as number | null,
               notify: svc.playerId as string | null };
    }

    throw new HttpsError("permission-denied", "No participas en este servicio.");
  });

  if (r.notify) {
    await pushToUsers([r.notify], {
      title: "❌ Servicio cancelado",
      body: r.by === "player" ? "El jugador canceló el servicio." : "El portero canceló el servicio. Puedes publicar una nueva solicitud.",
      screen: r.by === "player" ? "goalkeeper/dashboard" : "player/dashboard",
      sound: "rechazado", channelId: "keepers-rechazado",
    });
  }
  return { penalty: r.penalty, saldo: r.saldo };
});

// ── Admin ───────────────────────────────────────────────────────────────────
/** Admin aprueba o rechaza una recarga. Idempotente: una recarga se acredita una sola vez. */
export const reviewRecarga = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  await requireAdmin(uid);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const recargaId = str(d.recargaId, "recargaId");
  const approve   = d.approve === true;
  const note      = optText(d.note) || (approve ? "" : "Comprobante inválido o insuficiente");
  const recRef = db.doc(`recargas/${recargaId}`);

  const r = await db.runTransaction(async (tx) => {
    const rec = (await getOrThrow(tx, recRef, "Recarga")).data()!;
    if (rec.status !== "pending") throw new HttpsError("failed-precondition", "Esta recarga ya fue revisada.");
    const amount = rec.amount;
    if (approve && (typeof amount !== "number" || !Number.isInteger(amount) || amount < RECARGA_MIN || amount > RECARGA_MAX)) {
      throw new HttpsError("failed-precondition", "El monto de la recarga es inválido.");
    }
    const base = { reviewedAt: FieldValue.serverTimestamp(), reviewedBy: uid };
    if (!approve) {
      tx.update(recRef, { ...base, status: "rejected", adminNote: note });
      return { userId: rec.userId as string, amount: 0 };
    }
    const userRef = db.doc(`users/${rec.userId}`);
    const user = (await getOrThrow(tx, userRef, "Usuario")).data()!;
    const saldoBefore = currentSaldo(user);
    const saldoAfter  = saldoBefore + amount;
    tx.update(userRef, { saldo: saldoAfter });
    tx.update(recRef, { ...base, status: "approved" });
    addMovement(tx, {
      userId: rec.userId, recargaId, type: "recarga", amount,
      description: "Recarga aprobada por admin", saldoBefore, saldoAfter,
    });
    return { userId: rec.userId as string, amount: amount as number };
  });

  await pushToUsers([r.userId], approve
    ? { title: "💰 Recarga aprobada", body: `Se acreditaron ${fmtCOP(r.amount)} a tu cuenta`,
        screen: "recargar", sound: "recarga", channelId: "keepers-recarga" }
    : { title: "❌ Recarga rechazada", body: "Comprobante rechazado. Contacta soporte.",
        screen: "recargar", sound: "rechazado", channelId: "keepers-rechazado" });
  return { ok: true };
});

/** Admin aprueba o rechaza el registro de un portero. */
export const reviewRegistration = onCall(CALLABLE_OPTS, async (req) => {
  const uid = uidOf(req);
  await requireAdmin(uid);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const userId  = str(d.userId, "userId");
  const approve = d.approve === true;
  const note    = optText(d.note);
  if (!approve && !note) throw new HttpsError("invalid-argument", "Escribe el motivo del rechazo.");

  const ref = db.doc(`users/${userId}`);
  await db.runTransaction(async (tx) => {
    const u = (await getOrThrow(tx, ref, "Usuario")).data()!;
    if (u.role !== "goalkeeper") throw new HttpsError("failed-precondition", "Solo se revisan registros de porteros.");
    tx.update(ref, {
      registrationStatus: approve ? "approved" : "rejected",
      registrationNote:   approve ? "" : note,
      disponible:         approve,
      adminNotification: {
        type: approve ? "approved" : "rejected",
        message: approve
          ? "¡Tu registro fue aprobado! Ya puedes recibir solicitudes."
          : `Tu registro fue rechazado. Motivo: ${note}`,
        readAt: null,
        createdAt: Date.now(),
      },
    });
  });

  await pushToUsers([userId], {
    title: approve ? "✅ Registro aprobado" : "❌ Registro rechazado",
    body:  approve ? "¡Tu cuenta fue aprobada! Ya puedes recibir solicitudes." : `Motivo: ${note}`,
    screen: "goalkeeper/dashboard",
    sound: approve ? "aprobado" : "rechazado",
    channelId: approve ? "keepers-aprobado" : "keepers-rechazado",
  });
  return { ok: true };
});

// ── Triggers de notificación ────────────────────────────────────────────────
/** Nueva solicitud: avisar a porteros aprobados y disponibles de la ciudad. */
export const onServiceCreated = onDocumentCreated("services/{serviceId}", async (event) => {
  const svc = event.data?.data();
  if (!svc || svc.status !== "pending" || !svc.ciudad) return;
  const gks = await db.collection("users")
    .where("role", "==", "goalkeeper")
    .where("registrationStatus", "==", "approved")
    .where("disponible", "==", true)
    .where("ciudad", "==", svc.ciudad)
    .get();
  const ids = gks.docs
    .filter((d) => d.id !== svc.playerId && !isBlockedByDebt(d.get("saldo")))
    .map((d) => d.id);
  await pushToUsers(ids, {
    title: "⚽ Nueva solicitud disponible", body: `${svc.tipoPartido ?? "Partido"} en ${svc.ciudad}`,
    screen: "goalkeeper/dashboard", sound: "nueva_solicitud", channelId: "keepers-solicitud",
    data: { serviceId: event.params.serviceId },
  });
});

/** Portero inicia el servicio: avisar al jugador. */
export const onServiceUpdated = onDocumentUpdated("services/{serviceId}", async (event) => {
  const before = event.data?.before.data();
  const after  = event.data?.after.data();
  if (!before || !after) return;
  if (before.status === "confirmed" && after.status === "in_progress") {
    await pushToUsers([after.playerId], {
      title: "🧤 Portero en camino", body: `${after.confirmedGkName ?? "Tu portero"} está dirigiéndose a la cancha`,
      screen: "player/dashboard", sound: "aceptado", channelId: "keepers-aceptado",
      data: { serviceId: event.params.serviceId },
    });
  }
});
