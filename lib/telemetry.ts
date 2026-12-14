// lib/telemetry.ts — reporte de errores con Firebase Crashlytics.
// Los crashes nativos y las excepciones JS no capturadas los registra
// @react-native-firebase/crashlytics automáticamente; aquí se registran los
// errores capturados que antes se tragaban con catch {}.
// En Expo Go (sin módulo nativo) todo esto es un no-op que solo escribe en consola.
import Constants from "expo-constants";

type CrashlyticsModule = typeof import("@react-native-firebase/crashlytics");

let mod: CrashlyticsModule | null | undefined;
let instance: ReturnType<CrashlyticsModule["getCrashlytics"]> | null = null;

function crashlytics() {
  if (mod !== undefined) return mod && instance ? { mod, instance } : null;
  if (Constants.appOwnership === "expo") { mod = null; return null; }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("@react-native-firebase/crashlytics") as CrashlyticsModule;
    instance = mod.getCrashlytics();
    return { mod, instance };
  } catch {
    mod = null;
    return null;
  }
}

/** Registra un error no fatal con contexto. Nunca lanza. */
export function recordError(error: unknown, context?: string): void {
  const err = error instanceof Error ? error : new Error(String((error as any)?.message ?? error));
  console.error(context ? `[${context}]` : "", err);
  try {
    const c = crashlytics();
    if (!c) return;
    if (context) c.mod.log(c.instance, context);
    const code = (error as any)?.code;
    if (code) c.mod.setAttribute(c.instance, "error_code", String(code)).catch(() => {});
    c.mod.recordError(c.instance, err);
  } catch {
    // La telemetría nunca debe romper la app.
  }
}

/** Asocia los reportes al usuario (solo el uid, nunca datos personales). */
export function setTelemetryUser(uid: string | null): void {
  try {
    const c = crashlytics();
    if (c) c.mod.setUserId(c.instance, uid ?? "").catch(() => {});
  } catch {}
}

export function breadcrumb(message: string): void {
  try {
    const c = crashlytics();
    if (c) c.mod.log(c.instance, message);
  } catch {}
}
