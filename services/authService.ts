// services/authService.ts
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  User,
} from "firebase/auth";
import { doc, setDoc, getDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { uploadBase64 } from "../lib/storageRest";
import { recordError } from "../lib/telemetry";

export interface AppUser {
  id:               string;
  nombre:           string;
  email:            string;
  telefono:         string;
  ciudad:           string;
  role:             "player" | "goalkeeper" | "admin";
  rating:           number;
  reviews:          number;
  disponible:       boolean;
  pushToken:        string | null;
  photoURL:         string | null;
  saldo?:           number;   // solo lo escriben las Cloud Functions
  // Tallas portero
  tallaGuantes?:     string;
  tallaGuayos?:      string;
  tallaCamisa?:      string;
  tallaLicra?:       string;
  tallaPantaloneta?: string;
  // Tallas jugador
  tallaGuayosJ?:      string;
  tallaCamisaJ?:      string;
  tallaLicraJ?:       string;
  tallaPantalonetaJ?: string;
  // Admin
  registrationStatus?: "pending" | "approved" | "rejected";
  registrationNote?:   string;
}

// ── Datos sensibles: users/{uid}/private/datos (solo dueño y admin) ──────────
export interface PrivateData {
  cedula?:     string;
  cedulaURL?:  string | null;
  banco?:      string;
  numCuenta?:  string;
  tipoCuenta?: string;
}

export async function getPrivateData(uid: string): Promise<PrivateData | null> {
  const snap = await getDoc(doc(db, "users", uid, "private", "datos"));
  return snap.exists() ? (snap.data() as PrivateData) : null;
}

// ── Registro ──────────────────────────────────────────────────────────────────
export async function registerUser(form: any): Promise<AppUser> {
  const cred = await createUserWithEmailAndPassword(auth, form.email, form.password);
  const uid  = cred.user.uid;

  let photoURL:  string | null = null;
  let cedulaURL: string | null = null;

  // Subir foto de perfil
  if (form.photoBase64) {
    try {
      photoURL = await uploadBase64(`profiles/${uid}.jpg`, form.photoBase64, "image/jpeg");
    } catch (e) {
      recordError(e, "register:photo");
    }
  }

  // Subir cédula (solo porteros)
  if (form.role === "goalkeeper" && form.cedulaBase64) {
    const ext  = form.cedulaFileName?.endsWith(".pdf") ? "pdf" : "jpg";
    const mime = ext === "pdf" ? "application/pdf" : "image/jpeg";
    try {
      cedulaURL = await uploadBase64(`cedulas/${uid}.${ext}`, form.cedulaBase64, mime);
    } catch (e) {
      recordError(e, "register:cedula");
    }
  }

  // Perfil público: sin cédula ni datos bancarios.
  const user: AppUser = {
    id:               uid,
    nombre:           form.nombre,
    email:            form.email,
    telefono:         form.telefono,
    ciudad:           form.ciudad,
    role:             form.role,
    rating:           5,
    reviews:          0,
    disponible:       true,
    pushToken:        null,
    photoURL,
    // Tallas
    tallaGuantes:      form.tallaGuantes || "",
    tallaGuayos:       form.role === "goalkeeper" ? form.tallaGuayos : form.tallaGuayosJ || "",
    tallaCamisa:       form.role === "goalkeeper" ? form.tallaCamisa : form.tallaCamisaJ || "",
    tallaLicra:        form.role === "goalkeeper" ? form.tallaLicra  : form.tallaLicraJ  || "",
    tallaPantaloneta:  form.role === "goalkeeper" ? form.tallaPantaloneta : form.tallaPantalonetaJ || "",
    registrationStatus: form.role === "goalkeeper" ? "pending" : "approved",
  };

  const { id: _id, ...publicProfile } = user;
  await setDoc(doc(db, "users", uid), { ...publicProfile, createdAt: serverTimestamp() });

  // Datos sensibles en el documento privado.
  const priv: PrivateData = {
    banco:      form.banco || "",
    numCuenta:  form.numCuenta || "",
    tipoCuenta: form.tipoCuenta || "Ahorros",
    cedula:     form.cedula || "",
    cedulaURL,
  };
  await setDoc(doc(db, "users", uid, "private", "datos"), priv);
  return user;
}

// ── Login ─────────────────────────────────────────────────────────────────────
export async function loginUser(email: string, password: string): Promise<AppUser> {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const snap = await getDoc(doc(db, "users", cred.user.uid));
  if (!snap.exists()) throw new Error("Usuario no encontrado en base de datos");
  return { id: snap.id, ...snap.data() } as AppUser;
}

// ── Logout ────────────────────────────────────────────────────────────────────
export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

// ── Observer de auth ──────────────────────────────────────────────────────────
export function onAuthChanged(callback: (user: AppUser | null) => void): () => void {
  return onAuthStateChanged(auth, async (firebaseUser: User | null) => {
    if (!firebaseUser) { callback(null); return; }
    try {
      const snap = await getDoc(doc(db, "users", firebaseUser.uid));
      if (snap.exists()) {
        callback({ id: snap.id, ...snap.data() } as AppUser);
      } else {
        callback(null);
      }
    } catch {
      callback(null);
    }
  });
}
