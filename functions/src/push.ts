// Envío de notificaciones push desde el servidor (Expo Push API).
// El cliente ya no lee pushToken ajenos ni llama a exp.host.
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";

export interface PushMessage {
  title:     string;
  body:      string;
  screen?:   string;
  sound?:    string;
  channelId?: string;
  data?:     Record<string, unknown>;
}

const IN_EMULATOR = process.env.FUNCTIONS_EMULATOR === "true";

/**
 * Envía una push a uno o varios usuarios. Nunca lanza: un fallo de push no
 * debe deshacer una operación de dinero ya confirmada.
 * En el emulador no sale a internet: escribe en `_emulatorPushOutbox`
 * para que las pruebas puedan verificar qué se habría enviado.
 */
export async function pushToUsers(userIds: string[], msg: PushMessage): Promise<void> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return;
  const db = getFirestore();
  try {
    const snaps = await db.getAll(...ids.map((id) => db.doc(`users/${id}`)));
    const targets = snaps
      .map((s) => ({ uid: s.id, token: s.get("pushToken") as string | undefined }))
      .filter((t) => typeof t.token === "string" && t.token.startsWith("ExponentPushToken"));

    if (IN_EMULATOR) {
      const batch = db.batch();
      for (const uid of ids) {
        batch.set(db.collection("_emulatorPushOutbox").doc(), {
          uid, title: msg.title, body: msg.body, screen: msg.screen ?? null,
          hasToken: targets.some((t) => t.uid === uid), at: Date.now(),
        });
      }
      await batch.commit();
      return;
    }
    if (targets.length === 0) return;

    const payload = targets.map((t) => ({
      to:        t.token,
      title:     msg.title,
      body:      msg.body,
      data:      { ...(msg.data ?? {}), screen: msg.screen },
      sound:     msg.sound ?? "default",
      channelId: msg.channelId ?? "keepers-default",
      priority:  "high",
      ttl:       3600,
    }));
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    // Seguridad mejorada de Expo Push: si se configura el token, se exige.
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;

    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    if (!res.ok) logger.warn("expo push http error", { status: res.status });
    else {
      const out = await res.json() as { data?: { status: string; message?: string }[] };
      out.data?.forEach((r, i) => {
        if (r.status === "error") logger.warn("expo push ticket error", { uid: targets[i]?.uid, message: r.message });
      });
    }
  } catch (e) {
    logger.error("push failed", e);
  }
}

export const fmtCOP = (n: number) => `$${Math.round(n).toLocaleString("es-CO")} COP`;
