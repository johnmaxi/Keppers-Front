// services/notificationService.ts
// Las notificaciones push las envían las Cloud Functions (functions/src/push.ts).
// El cliente ya no lee el pushToken de otros usuarios ni llama a exp.host:
// solo registra su propio token (store/appStore.ts) y muestra avisos locales.

// ── Notificación local (feedback inmediato en el propio dispositivo) ──────────
export async function showLocalNotification(title: string, body: string): Promise<void> {
  try {
    const Notifications = await import("expo-notifications");
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: "default" },
      trigger: null,
    });
  } catch {}
}
