// services/accountService.ts
// Eliminación de cuenta iniciada por el usuario (requisito de Google Play).
// Borra: users/{uid}, foto de perfil, cédula y comprobantes en Storage, y la
// cuenta de Firebase Auth. Conserva: services, chats, recargas y
// walletMovements (historial contable y de servicios).
import {
  EmailAuthProvider, deleteUser, reauthenticateWithCredential,
} from "firebase/auth";
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, updateDoc, where,
} from "firebase/firestore";
import { auth, db } from "../lib/firebase";

const BUCKET = "keepersapp-6b982.firebasestorage.app";

export interface DeletionCheck {
  activeServices:  number; // confirmados o en progreso (bloquean el borrado)
  pendingServices: number; // solicitudes publicadas por el jugador (se cancelan)
  saldo:           number; // saldo del portero (≠ 0 se advierte)
}

const ACTIVE = ["confirmed", "in_progress"];

async function servicesOf(field: "playerId" | "confirmedGkId", uid: string) {
  const snap = await getDocs(query(collection(db, "services"), where(field, "==", uid)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
}

// Revisa qué impide o condiciona el borrado. No modifica nada.
export async function checkAccountDeletion(uid: string): Promise<DeletionCheck> {
  const [asPlayer, asGk, userSnap] = await Promise.all([
    servicesOf("playerId", uid),
    servicesOf("confirmedGkId", uid),
    getDoc(doc(db, "users", uid)),
  ]);
  const all = [...asPlayer, ...asGk];
  const saldo = userSnap.exists() ? userSnap.data().saldo : 0;
  return {
    activeServices:  all.filter((s) => ACTIVE.includes(s.status)).length,
    pendingServices: asPlayer.filter((s) => s.status === "pending").length,
    saldo:           typeof saldo === "number" ? saldo : 0,
  };
}

// Extrae la ruta del objeto de una URL de descarga de Firebase Storage.
export function storagePathFromURL(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/\/o\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

async function deleteStorageObject(path: string, idToken: string): Promise<void> {
  const url = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`;
  const res = await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${idToken}` } });
  // 404 = no existía; cualquier otro error se propaga para no dejar archivos huérfanos.
  if (!res.ok && res.status !== 404) {
    throw new Error(`No se pudo borrar ${path} (Storage ${res.status})`);
  }
}

export class DeletionBlockedError extends Error {}

export async function deleteAccount(password: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error("No hay sesión activa");
  const uid = user.uid;

  // 1. Reautenticación (Firebase exige login reciente para deleteUser).
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));

  // 2. Revalidar que no haya servicios activos.
  const check = await checkAccountDeletion(uid);
  if (check.activeServices > 0) {
    throw new DeletionBlockedError(
      "Tienes servicios confirmados o en progreso. Finalízalos o cancélalos antes de eliminar tu cuenta.",
    );
  }

  // 3. Cancelar solicitudes publicadas que nadie ha tomado.
  const own = await servicesOf("playerId", uid);
  await Promise.all(
    own.filter((s) => s.status === "pending")
       .map((s) => updateDoc(doc(db, "services", s.id), { status: "cancelled" })),
  );

  // 4. Archivos en Storage: foto, cédula y comprobantes de recarga.
  const idToken  = await user.getIdToken();
  const userSnap = await getDoc(doc(db, "users", uid));
  const data: any = userSnap.exists() ? userSnap.data() : {};
  const recargas = await getDocs(query(collection(db, "recargas"), where("userId", "==", uid)));

  const paths = new Set<string>([
    `profiles/${uid}.jpg`,
    `cedulas/${uid}.jpg`,
    `cedulas/${uid}.pdf`,
  ]);
  [data.photoURL, data.cedulaURL].forEach((u) => {
    const p = storagePathFromURL(u);
    if (p) paths.add(p);
  });
  recargas.docs.forEach((r) => {
    const p = storagePathFromURL(r.data().proofURL);
    if (p) paths.add(p);
  });
  for (const p of paths) await deleteStorageObject(p, idToken);

  // 5. Documento de usuario y 6. cuenta de Auth.
  await deleteDoc(doc(db, "users", uid));
  await deleteUser(user);
}
