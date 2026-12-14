// Reglas de negocio de dinero. Puras: se prueban sin emulador.

/** Comisión y penalidad: 15 % del total del servicio, en pesos enteros. */
export const COMMISSION_RATE = 0.15;

/** Un portero con saldo menor a esto no puede ofertar (deuda > $5.000). */
export const SALDO_MINIMO = -5000;

/** Límites de una recarga (COP). Coinciden con la app y las reglas. */
export const RECARGA_MIN = 10000;
export const RECARGA_MAX = 5000000;

export function commissionFor(total: unknown): number {
  const t = typeof total === "number" && Number.isFinite(total) && total > 0 ? total : 0;
  return Math.round(t * COMMISSION_RATE);
}

export function isBlockedByDebt(saldo: unknown): boolean {
  const s = typeof saldo === "number" && Number.isFinite(saldo) ? saldo : 0;
  return s < SALDO_MINIMO;
}

export function currentSaldo(data: FirebaseFirestore.DocumentData | undefined): number {
  const s = data?.saldo;
  return typeof s === "number" && Number.isFinite(s) ? s : 0;
}
