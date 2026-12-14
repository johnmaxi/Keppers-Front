// hooks/useNotifications.ts — navegación al tocar una notificación push.
// El registro del token lo hace el store (setupPushNotifications) y el
// handler de primer plano está en app/_layout.tsx.
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useAppStore } from "../store/appStore";

const isExpoGo = Constants.appOwnership === "expo";

const ROUTES: Record<string, string> = {
  "player/dashboard":     "/player/dashboard",
  "goalkeeper/dashboard": "/goalkeeper/dashboard",
  "profile":              "/profile",
  "recargar":             "/recargar",
};

export function useNotifications() {
  const router = useRouter();
  const userId = useAppStore((s) => s.currentUser?.id);

  useEffect(() => {
    if (!userId || isExpoGo) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      const screen = typeof data?.screen === "string" ? data.screen : null;
      const route = screen ? ROUTES[screen] : null;
      if (route) router.push(route as any);
    });
    return () => sub.remove();
  }, [userId, router]);
}
