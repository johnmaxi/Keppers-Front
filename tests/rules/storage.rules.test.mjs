// Pruebas de reglas de Storage con el emulador (usa Firestore para el rol admin).
// Ejecutar: npm run test:rules   (requiere Java 11+)
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, setDoc } from "firebase/firestore";

let env;
const bytes = new Uint8Array([1, 2, 3]);
const jpg = { contentType: "image/jpeg" };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-keepers",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
    storage:   { rules: readFileSync("storage.rules", "utf8") },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "users/a1"), { role: "admin" });
    await setDoc(doc(ctx.firestore(), "users/g1"), { role: "goalkeeper" });
    const st = ctx.storage();
    await st.ref("profiles/g1.jpg").put(bytes, jpg);
    await st.ref("cedulas/g1.pdf").put(bytes, { contentType: "application/pdf" });
    await st.ref("comprobantes/g1_123.jpg").put(bytes, jpg);
  });
});

const st = (uid) => env.authenticatedContext(uid).storage();

describe("subidas", () => {
  test("dueño sube su foto", async () => {
    await assertSucceeds(st("p1").ref("profiles/p1.jpg").put(bytes, jpg));
  });
  test("no se sube la foto de otro", async () => {
    await assertFails(st("p1").ref("profiles/g1.jpg").put(bytes, jpg));
  });
});

describe("lectura de documentos sensibles", () => {
  test("cédula: dueño", async () => { await assertSucceeds(st("g1").ref("cedulas/g1.pdf").getMetadata()); });
  test("cédula: admin", async () => { await assertSucceeds(st("a1").ref("cedulas/g1.pdf").getMetadata()); });
  test("cédula: otro no", async () => { await assertFails(st("p1").ref("cedulas/g1.pdf").getMetadata()); });
});

describe("eliminación de cuenta", () => {
  test("dueño borra su foto, cédula y comprobantes", async () => {
    await assertSucceeds(st("g1").ref("profiles/g1.jpg").delete());
    await assertSucceeds(st("g1").ref("cedulas/g1.pdf").delete());
    await assertSucceeds(st("g1").ref("comprobantes/g1_123.jpg").delete());
  });
  test("otro usuario no borra archivos ajenos", async () => {
    await assertFails(st("p1").ref("profiles/g1.jpg").delete());
    await assertFails(st("p1").ref("cedulas/g1.pdf").delete());
    await assertFails(st("p1").ref("comprobantes/g1_123.jpg").delete());
  });
});
