// Migración: mueve los datos sensibles de users/{uid} a users/{uid}/private/datos.
// Idempotente. Por defecto solo cuenta (dry-run). Ver scripts/migrate-private-data.js.
import { FieldValue, Firestore } from "firebase-admin/firestore";

export const PRIVATE_FIELDS = ["cedula", "cedulaURL", "banco", "numCuenta", "tipoCuenta"] as const;

export interface MigrationResult { scanned: number; toMigrate: number; migrated: number; }

export async function migratePrivateData(db: Firestore, opts: { apply: boolean }): Promise<MigrationResult> {
  const res: MigrationResult = { scanned: 0, toMigrate: 0, migrated: 0 };
  const users = await db.collection("users").get();
  for (const u of users.docs) {
    res.scanned++;
    const data = u.data();
    const present = PRIVATE_FIELDS.filter((f) => f in data);
    if (present.length === 0) continue;
    res.toMigrate++;
    if (!opts.apply) continue;

    const priv: Record<string, unknown> = {};
    const cleanup: Record<string, FirebaseFirestore.FieldValue> = {};
    for (const f of present) {
      priv[f] = data[f];
      cleanup[f] = FieldValue.delete();
    }
    const batch = db.batch();
    batch.set(u.ref.collection("private").doc("datos"), priv, { merge: true });
    batch.update(u.ref, cleanup);
    await batch.commit();
    res.migrated++;
  }
  return res;
}
