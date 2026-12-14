// services/backend.ts — llamadas a las Cloud Functions (functions/src/index.ts).
// Todo lo que mueve dinero o cambia estados sensibles pasa por aquí.
import { httpsCallable } from "firebase/functions";
import { functions } from "../lib/firebase";
import { recordError } from "../lib/telemetry";

function call<Req, Res>(name: string) {
  const fn = httpsCallable<Req, Res>(functions, name);
  return async (data: Req): Promise<Res> => {
    try {
      return (await fn(data)).data;
    } catch (e: any) {
      // Errores de negocio esperados (HttpsError) no son crashes.
      const expected = ["functions/failed-precondition", "functions/already-exists",
        "functions/permission-denied", "functions/invalid-argument", "functions/not-found"];
      if (!expected.includes(e?.code)) recordError(e, `callable:${name}`);
      throw new Error(friendlyMessage(e));
    }
  };
}

/** El mensaje de un HttpsError ya viene en español desde el servidor. */
export function friendlyMessage(e: any): string {
  switch (e?.code) {
    case "functions/unavailable":
    case "functions/deadline-exceeded":
      return "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";
    case "functions/unauthenticated":
      return "Tu sesión expiró. Vuelve a iniciar sesión.";
    case "functions/internal":
      return "Ocurrió un error en el servidor. Inténtalo de nuevo.";
    default:
      return e?.message || "Ocurrió un error. Inténtalo de nuevo.";
  }
}

export const submitOffer = call<
  { serviceId: string; amount: number; mode: "offer" | "counter"; horas?: number; mensaje?: string },
  { offerId: string }
>("submitOffer");

export const acceptOffer = call<{ serviceId: string; offerId: string }, { total: number }>("acceptOffer");

export const completeService = call<{ serviceId: string }, { commission: number; saldo: number }>("completeService");

export const cancelService = call<{ serviceId: string }, { penalty: number; saldo: number | null }>("cancelService");

export const reviewRecarga = call<{ recargaId: string; approve: boolean; note?: string }, { ok: boolean }>("reviewRecarga");

export const reviewRegistration = call<{ userId: string; approve: boolean; note?: string }, { ok: boolean }>("reviewRegistration");
