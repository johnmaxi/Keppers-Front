// app/_layout.tsx
import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import { ErrorBoundaryProps, Stack, useRouter, useSegments } from "expo-router";
import { useAppStore } from "../store/appStore";
import { View, ActivityIndicator, Text, TouchableOpacity } from "react-native";
import { useNotifications } from "../hooks/useNotifications";
import { recordError } from "../lib/telemetry";

// Mostrar notificaciones aunque la app esté abierta
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList:   true,
    shouldPlaySound:  true,
    shouldSetBadge:   true,
  }),
});

const PROTECTED = ["player", "goalkeeper", "profile", "admin", "chat", "map", "rating", "recargar"];
const AUTH_ONLY = ["", "login", "register"];

// Pantalla de error global (expo-router): registra en Crashlytics y permite reintentar.
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { recordError(error, "ErrorBoundary"); }, [error]);
  return (
    <View style={{ flex: 1, backgroundColor: "#0a0a0f", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ fontSize: 36, marginBottom: 12 }}>⚠️</Text>
      <Text style={{ color: "#f0ede8", fontSize: 18, fontWeight: "800", marginBottom: 8 }}>Algo salió mal</Text>
      <Text style={{ color: "#888", fontSize: 13, textAlign: "center", marginBottom: 20 }}>
        Ya registramos el error. Intenta de nuevo.
      </Text>
      <TouchableOpacity onPress={retry}
        style={{ backgroundColor: "#00ff87", paddingVertical: 14, paddingHorizontal: 28, borderRadius: 6 }}>
        <Text style={{ color: "#0a0a0f", fontWeight: "800" }}>Reintentar</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function RootLayout() {
  const router   = useRouter();
  const segments = useSegments();
  const { currentUser, authLoading, initAuth } = useAppStore();
  useNotifications(); // navegar al tocar una notificación push
  const timer   = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    initAuth();
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (timer.current) clearTimeout(timer.current);

    timer.current = setTimeout(() => {
      if (!mounted.current) return;
      const seg0   = (segments[0] as string) ?? "";
      const inApp  = PROTECTED.includes(seg0);
      const isAuth = AUTH_ONLY.includes(seg0);

      if (!currentUser && inApp) {
        router.replace("/" as any);
      } else if (currentUser && isAuth) {
        if (currentUser.role === "admin") {
          router.replace("/admin/dashboard" as any);
        } else if (currentUser.role === "player") {
          router.replace("/player/dashboard" as any);
        } else {
          router.replace("/goalkeeper/dashboard" as any);
        }
      }
    }, 150);

    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [currentUser?.id, authLoading, segments[0]]);

  if (authLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: "#0a0a0f", alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color="#00ff87" size="large" />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="login" />
      <Stack.Screen name="register" />
      <Stack.Screen name="player/dashboard" />
      <Stack.Screen name="goalkeeper/dashboard" />
      <Stack.Screen name="admin/dashboard" />
      <Stack.Screen name="profile/index" options={{ presentation: "card" }} />
      <Stack.Screen name="chat/index" options={{ presentation: "card" }} />
      <Stack.Screen name="map/index" options={{ presentation: "card" }} />
      <Stack.Screen name="rating/index" options={{ presentation: "card" }} />
    </Stack>
  );
}