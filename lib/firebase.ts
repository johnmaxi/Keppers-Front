// lib/firebase.ts
import { initializeApp } from "firebase/app";
import { AppCheck, CustomProvider, getToken as getAppCheckToken, initializeAppCheck } from "firebase/app-check";
import { initializeAuth, getReactNativePersistence } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getFunctions } from "firebase/functions";
import ReactNativeAsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

const firebaseConfig = {
  apiKey:            "AIzaSyC83T40z81pLm5Wg2MY3FuBvBJOXjhgdbo",
  authDomain:        "keepersapp-6b982.firebaseapp.com",
  projectId:         "keepersapp-6b982",
  storageBucket:     "keepersapp-6b982.firebasestorage.app",
  messagingSenderId: "449005221403",
  appId:             "1:449005221403:web:7a85734b4d113b0ce5eabe",
};

export const STORAGE_BUCKET = firebaseConfig.storageBucket;

const app = initializeApp(firebaseConfig);

// ── App Check ────────────────────────────────────────────────────────────────
// El token lo emite el SDK nativo (Play Integrity en release, proveedor
// "debug" en desarrollo) vía @react-native-firebase/app-check, y se entrega al
// SDK JS con un CustomProvider para que Firestore, Functions y Storage lo envíen.
// En Expo Go no hay módulo nativo: la app sigue funcionando sin App Check.
let appCheck: AppCheck | null = null;

function setupAppCheck() {
  if (Constants.appOwnership === "expo") return;
  try {
    // require dinámico: si el módulo nativo no está en el build, no rompe el arranque.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rnfbApp = require("@react-native-firebase/app");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rnfbAppCheck = require("@react-native-firebase/app-check");
    const provider = new rnfbAppCheck.ReactNativeFirebaseAppCheckProvider();
    provider.configure({
      android: {
        provider: __DEV__ ? "debug" : "playIntegrity",
        debugToken: process.env.EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN,
      },
      apple: {
        provider: __DEV__ ? "debug" : "appAttestWithDeviceCheckFallback",
        debugToken: process.env.EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN,
      },
    });
    const nativeAppCheck = rnfbAppCheck.initializeAppCheck(rnfbApp.getApp(), {
      provider, isTokenAutoRefreshEnabled: true,
    });
    appCheck = initializeAppCheck(app, {
      provider: new CustomProvider({
        getToken: async () => {
          const { token } = await rnfbAppCheck.getToken(nativeAppCheck);
          // Los tokens de App Check duran ≥ 1 h; refrescamos antes.
          return { token, expireTimeMillis: Date.now() + 30 * 60 * 1000 };
        },
      }),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (e) {
    console.warn("App Check no disponible:", (e as Error)?.message ?? e);
  }
}
setupAppCheck();

/** Token de App Check para llamadas REST hechas a mano (Storage). null si no hay. */
export async function appCheckToken(): Promise<string | null> {
  if (!appCheck) return null;
  try {
    return (await getAppCheckToken(appCheck, false)).token;
  } catch {
    return null;
  }
}

// Auth con persistencia real entre sesiones
export const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(ReactNativeAsyncStorage),
});

export const db = getFirestore(app);
export const functions = getFunctions(app, "us-central1");
export default app;
