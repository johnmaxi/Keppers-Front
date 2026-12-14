// services/walletService.ts
// Maneja el saldo del portero en la app
import {
  addDoc, collection, serverTimestamp, query, where, orderBy, onSnapshot,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { recordError } from "../lib/telemetry";

export interface RecargarRequest {
  id:        string;
  userId:    string;
  userName:  string;
  amount:    number;
  status:    "pending" | "approved" | "rejected";
  proofURL:  string | null;
  note:      string;
  createdAt: any;
  reviewedAt?: any;
  adminNote?: string;
}

// Saldo, comisiones, penalidades y aprobación de recargas se calculan en el
// servidor (Cloud Functions: completeService, cancelService, reviewRecarga).
// El cliente solo solicita recargas y lee su historial.

// ── Solicitar recarga ─────────────────────────────────────────────────────────
export async function solicitarRecarga(
  userId:   string,
  userName: string,
  amount:   number,
  proofURL: string | null,
  note:     string,
): Promise<void> {
  await addDoc(collection(db, "recargas"), {
    userId,
    userName,
    amount,
    proofURL,
    note,
    status:    "pending",
    createdAt: serverTimestamp(),
  });
}

// ── Escuchar recargas pendientes (admin) ──────────────────────────────────────
export function listenRecargas(
  status:   "pending" | "approved" | "rejected",
  callback: (recargas: RecargarRequest[]) => void,
): () => void {
  const q = query(
    collection(db, "recargas"),
    where("status", "==", status),
    orderBy("createdAt", "desc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RecargarRequest));
  }, (err) => recordError(err, "listenRecargas"));
}

// ── Escuchar movimientos del portero ──────────────────────────────────────────
export function listenMovements(
  userId:   string,
  callback: (movements: any[]) => void,
): () => void {
  const q = query(
    collection(db, "walletMovements"),
    where("userId", "==", userId),
    orderBy("createdAt", "desc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, (err) => recordError(err, "listenMovements"));
}
