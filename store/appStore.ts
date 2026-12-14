// store/appStore.ts
import { create } from "zustand";
import Constants from "expo-constants";
import { onSnapshot, doc, updateDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { recordError, setTelemetryUser } from "../lib/telemetry";
import {
  AppUser, loginUser, registerUser, logoutUser, onAuthChanged,
} from "../services/authService";
import {
  Service, Offer,
  createService, updateService as fbUpdateService,
  updateOffer as fbUpdateOffer,
  listenAvailableServices, listenPlayerServices, listenGoalkeeperServices,
} from "../services/serviceService";
import { sendMessage, listenMessages, Message } from "../services/chatService";

interface AppState {
  currentUser:  AppUser | null;
  authLoading:  boolean;
  services:     Service[];
  chats:        Record<string, Message[]>;
  // Listeners separados: los de datos se reinician sin tocar auth/perfil/chats.
  _unsubs:      (() => void)[];   // servicios (dependen del rol)
  _authUnsub:   (() => void) | null;
  _profileUnsub:(() => void) | null;
  _chatUnsubs:  Record<string, () => void>;

  initAuth:       () => void;
  login:          (email: string, password: string) => Promise<void>;
  register:       (form: any) => Promise<void>;
  logout:         () => Promise<void>;
  startListening: () => void;
  stopListening:  () => void;
  addService:     (data: Omit<Service, "id" | "createdAt">) => Promise<void>;
  updateService:  (id: string, patch: Partial<Omit<Service, "id">>) => Promise<void>;
  updateOffer:    (serviceId: string, offerId: string, patch: Partial<Offer>) => Promise<void>;
  listenChat:     (serviceId: string) => void;
  sendMsg:        (serviceId: string, msg: Omit<Message, "id" | "createdAt">) => Promise<void>;
}

// ── Registrar push token y canales Android ───────────────────────────────────
async function setupPushNotifications(userId: string, projectId: string) {
  try {
    const Notifications = await import("expo-notifications");
    const { isDevice }  = await import("expo-device");
    const { Platform }  = await import("react-native");
    if (!isDevice) return;

    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== "granted") return;

    if (Platform.OS === "android") {
      const channels = [
        { id: "keepers-default",      name: "Keepers General",    sound: "default",         importance: Notifications.AndroidImportance.MAX },
        { id: "keepers-solicitud",    name: "Nuevas Solicitudes", sound: "nueva_solicitud", importance: Notifications.AndroidImportance.MAX },
        { id: "keepers-oferta",       name: "Ofertas",            sound: "oferta_recibida", importance: Notifications.AndroidImportance.HIGH },
        { id: "keepers-contraoferta", name: "Contraofertas",      sound: "contraoferta",    importance: Notifications.AndroidImportance.HIGH },
        { id: "keepers-aceptado",     name: "Aceptados",          sound: "aceptado",        importance: Notifications.AndroidImportance.MAX },
        { id: "keepers-completado",   name: "Completados",        sound: "completado",      importance: Notifications.AndroidImportance.HIGH },
        { id: "keepers-aprobado",     name: "Aprobaciones",       sound: "aprobado",        importance: Notifications.AndroidImportance.MAX },
        { id: "keepers-rechazado",    name: "Rechazos",           sound: "rechazado",       importance: Notifications.AndroidImportance.HIGH },
        { id: "keepers-recarga",      name: "Recargas",           sound: "recarga",         importance: Notifications.AndroidImportance.MAX },
      ];
      for (const ch of channels) {
        await Notifications.setNotificationChannelAsync(ch.id, {
          name: ch.name, importance: ch.importance,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#00ff87", sound: ch.sound, enableVibrate: true,
        });
      }
    }

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenData.data;
    await updateDoc(doc(db, "users", userId), {
      pushToken: token,
      pushTokenUpdatedAt: Date.now(),
    });
  } catch (e: any) {
    recordError(e, "push setup");
  }
}

// projectId de EAS: debe ser el mismo con el que se configuraron las
// credenciales FCM en expo.dev; se toma de app.json (extra.eas.projectId).
const EAS_PROJECT_ID: string =
  Constants.expoConfig?.extra?.eas?.projectId ?? "108de958-46ee-4038-91aa-cd611a20a1c5";

export const useAppStore = create<AppState>((set, get) => ({
  currentUser: null,
  authLoading: true,
  services:    [],
  chats:       {},
  _unsubs:     [],
  _authUnsub:   null,
  _profileUnsub:null,
  _chatUnsubs:  {},

  initAuth: () => {
    if (get()._authUnsub) return; // evitar doble suscripción (StrictMode / remount)
    const unsub = onAuthChanged(async (user) => {
      set({ currentUser: user, authLoading: false });
      setTelemetryUser(user?.id ?? null);
      get()._profileUnsub?.();
      set({ _profileUnsub: null });
      if (user) {
        get().startListening();
        setupPushNotifications(user.id, EAS_PROJECT_ID);
        // Escuchar cambios en tiempo real del perfil (saldo, estado de registro, etc.)
        const userUnsub = onSnapshot(
          doc(db, "users", user.id),
          (snap) => {
            if (snap.exists()) {
              set((s) => ({
                currentUser: s.currentUser
                  ? { ...s.currentUser, ...snap.data(), id: user.id } as any
                  : null,
              }));
            }
          },
          (err) => recordError(err, "profile listener"),
        );
        set({ _profileUnsub: userUnsub });
      } else {
        get().stopListening();
        set({ services: [], chats: {} });
      }
    });
    set({ _authUnsub: unsub });
  },

  // onAuthStateChanged se encarga de cargar perfil, listeners y push.
  login: async (email, password) => {
    const user = await loginUser(email, password);
    set({ currentUser: user });
  },

  register: async (form) => {
    const user = await registerUser(form);
    set({ currentUser: user });
    get().startListening();
  },

  logout: async () => {
    get().stopListening();
    get()._profileUnsub?.();
    set({ _profileUnsub: null });
    await logoutUser();
    set({ currentUser: null, services: [], chats: {} });
  },

  startListening: () => {
    const { currentUser, _unsubs } = get();
    if (!currentUser) return;
    _unsubs.forEach((u) => u());
    const newUnsubs: (() => void)[] = [];

    if (currentUser.role === "player") {
      newUnsubs.push(
        listenPlayerServices(currentUser.id, (svcs) => set({ services: svcs }))
      );
      newUnsubs.push(
        listenAvailableServices((available) => {
          set((s) => {
            const myIds  = new Set(s.services.map((x) => x.id));
            const merged = [...s.services, ...available.filter((a) => !myIds.has(a.id))];
            return { services: merged };
          });
        })
      );
    } else {
      newUnsubs.push(
        listenAvailableServices((svcs) => {
          set((s) => {
            const nonPending    = s.services.filter((x) => x.status !== "pending");
            const nonPendingIds = new Set(nonPending.map((x) => x.id));
            return { services: [...nonPending, ...svcs.filter((x) => !nonPendingIds.has(x.id))] };
          });
        })
      );
      newUnsubs.push(
        listenGoalkeeperServices(currentUser.id, (confirmed) => {
          set((s) => {
            const confirmedIds = new Set(confirmed.map((x) => x.id));
            return { services: [...s.services.filter((x) => !confirmedIds.has(x.id)), ...confirmed] };
          });
        })
      );
    }
    set({ _unsubs: newUnsubs });
  },

  stopListening: () => {
    get()._unsubs.forEach((u) => u());
    Object.values(get()._chatUnsubs).forEach((u) => u());
    set({ _unsubs: [], _chatUnsubs: {} });
  },

  // Las notificaciones (nueva solicitud, portero en camino…) las envían las
  // Cloud Functions mediante triggers; el cliente solo escribe el documento.
  addService: async (data) => {
    await createService(data);
  },

  // Solo para cambios permitidos al cliente (iniciar servicio, calificar,
  // confirmar que pagó). Completar/cancelar/aceptar → services/backend.ts.
  updateService: async (id, patch) => {
    await fbUpdateService(id, patch);
  },

  updateOffer: async (serviceId, offerId, patch) => {
    await fbUpdateOffer(serviceId, offerId, patch);
  },

  listenChat: (serviceId) => {
    if (get().chats[serviceId] !== undefined) return;
    const unsub = listenMessages(serviceId, (msgs) => {
      set((s) => ({ chats: { ...s.chats, [serviceId]: msgs } }));
    });
    set((s) => ({
      chats:       { ...s.chats, [serviceId]: [] },
      _chatUnsubs: { ...s._chatUnsubs, [serviceId]: unsub },
    }));
  },

  sendMsg: async (serviceId, msg) => {
    await sendMessage(serviceId, msg);
  },
}));