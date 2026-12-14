// lib/storageRest.ts — subida y borrado en Firebase Storage por REST.
// Un solo lugar (antes estaba duplicado en 4 pantallas) que además envía el
// token de App Check, necesario cuando se active la verificación en Storage.
import { STORAGE_BUCKET, appCheckToken, auth } from "./firebase";

const BASE = `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET}/o`;

async function headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error("No hay sesión activa");
  const h: Record<string, string> = { Authorization: `Bearer ${await user.getIdToken()}`, ...extra };
  const ac = await appCheckToken();
  if (ac) h["X-Firebase-AppCheck"] = ac;
  return h;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Sube un archivo en base64 y devuelve su URL de descarga. */
export async function uploadBase64(path: string, base64: string, contentType: string): Promise<string> {
  const encoded = encodeURIComponent(path);
  const res = await fetch(`${BASE}/${encoded}?uploadType=media`, {
    method: "POST",
    headers: await headers({ "Content-Type": contentType }),
    body: base64ToBytes(base64) as any,
  });
  if (!res.ok) throw new Error(`Storage error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return `${BASE}/${encoded}?alt=media&token=${data.downloadTokens}`;
}

/** Borra un archivo. Un 404 (no existía) no es error. */
export async function deleteObject(path: string): Promise<void> {
  const res = await fetch(`${BASE}/${encodeURIComponent(path)}`, {
    method: "DELETE",
    headers: await headers(),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`No se pudo borrar ${path} (Storage ${res.status})`);
  }
}

/** Extrae la ruta del objeto de una URL de descarga de Firebase Storage. */
export function storagePathFromURL(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/\/o\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
