// components/DeleteAccountSection.tsx
// Botón y flujo de "Eliminar cuenta" (requisito de Google Play).
import { useState } from "react";
import {
  ActivityIndicator, Alert, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { useRouter } from "expo-router";
import {
  DeletionBlockedError, checkAccountDeletion, deleteAccount,
} from "../services/accountService";

function authErrorMessage(e: any): string {
  switch (e?.code) {
    case "auth/wrong-password":
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
      return "Contraseña incorrecta.";
    case "auth/too-many-requests":
      return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    case "auth/network-request-failed":
    case "unavailable":
      return "Sin conexión. Revisa tu internet e inténtalo de nuevo.";
    default:
      return e?.message || "No se pudo eliminar la cuenta.";
  }
}

export default function DeleteAccountSection({ userId }: { userId: string }) {
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [open,     setOpen]     = useState(false);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);

  const start = async () => {
    setChecking(true);
    try {
      const c = await checkAccountDeletion(userId);
      if (c.activeServices > 0) {
        Alert.alert(
          "No puedes eliminar tu cuenta todavía",
          `Tienes ${c.activeServices} servicio(s) confirmado(s) o en progreso. Finalízalos o cancélalos primero.`,
        );
        return;
      }
      const avisos: string[] = [
        "Se borrarán tu perfil, tu foto, tu cédula y tus comprobantes de recarga. Esta acción no se puede deshacer.",
      ];
      if (c.pendingServices > 0) {
        avisos.push(`Se cancelarán tus ${c.pendingServices} solicitud(es) publicada(s).`);
      }
      if (c.saldo < 0) {
        avisos.push(`Tienes una deuda de $${Math.abs(c.saldo).toLocaleString()} COP. Eliminar la cuenta no la cancela: el registro contable se conserva.`);
      } else if (c.saldo > 0) {
        avisos.push(`Tienes $${c.saldo.toLocaleString()} COP de saldo, que se perderá. Si quieres reclamarlo, contáctanos antes de continuar.`);
      }
      avisos.push("Conservamos el historial de servicios, chats, recargas y movimientos de saldo.");
      Alert.alert("¿Eliminar tu cuenta?", avisos.join("\n\n"), [
        { text: "Cancelar", style: "cancel" },
        { text: "Continuar", style: "destructive", onPress: () => setOpen(true) },
      ]);
    } catch (e: any) {
      Alert.alert("Error", authErrorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  const confirm = async () => {
    if (!password) { Alert.alert("Error", "Ingresa tu contraseña"); return; }
    setDeleting(true);
    try {
      await deleteAccount(password);
      setOpen(false);
      Alert.alert("Cuenta eliminada", "Tu cuenta y tus datos personales fueron eliminados.");
      router.replace("/" as any);
    } catch (e: any) {
      if (e instanceof DeletionBlockedError) setOpen(false);
      Alert.alert("Error", authErrorMessage(e));
    } finally {
      setDeleting(false);
      setPassword("");
    }
  };

  return (
    <View style={s.section}>
      <Text style={s.title}>Zona de peligro</Text>
      <TouchableOpacity style={s.btn} onPress={start} disabled={checking}>
        {checking
          ? <ActivityIndicator color="#ff4757" />
          : <Text style={s.btnText}>🗑️ Eliminar mi cuenta</Text>}
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => !deleting && setOpen(false)}>
        <View style={s.overlay}>
          <View style={s.box}>
            <Text style={s.boxTitle}>Confirma con tu contraseña</Text>
            <Text style={s.boxText}>Por seguridad, ingresa tu contraseña para eliminar definitivamente tu cuenta.</Text>
            <TextInput
              style={s.input} secureTextEntry autoFocus
              placeholder="Contraseña" placeholderTextColor="#444"
              value={password} onChangeText={setPassword} editable={!deleting}
            />
            <TouchableOpacity style={[s.btnDanger, deleting && { opacity: 0.6 }]} onPress={confirm} disabled={deleting}>
              {deleting
                ? <ActivityIndicator color="#fff" />
                : <Text style={s.btnDangerText}>Eliminar definitivamente</Text>}
            </TouchableOpacity>
            <TouchableOpacity style={s.cancel} onPress={() => { setOpen(false); setPassword(""); }} disabled={deleting}>
              <Text style={s.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  section:       { backgroundColor: "#13131c", borderRadius: 8, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: "rgba(255,71,87,.3)" },
  title:         { fontSize: 14, fontWeight: "800", color: "#ff4757", marginBottom: 12 },
  btn:           { borderWidth: 1.5, borderColor: "#ff4757", borderRadius: 6, paddingVertical: 12, alignItems: "center" },
  btnText:       { color: "#ff4757", fontWeight: "700", fontSize: 14 },
  overlay:       { flex: 1, backgroundColor: "rgba(0,0,0,.75)", justifyContent: "center", padding: 24 },
  box:           { backgroundColor: "#13131c", borderRadius: 12, padding: 20, borderWidth: 1, borderColor: "#2a2a35" },
  boxTitle:      { color: "#f0ede8", fontWeight: "800", fontSize: 16, marginBottom: 8 },
  boxText:       { color: "#888", fontSize: 13, lineHeight: 19, marginBottom: 14 },
  input:         { backgroundColor: "#16161f", borderWidth: 1.5, borderColor: "#2a2a35", color: "#f0ede8", padding: 13, borderRadius: 4, fontSize: 14, marginBottom: 14 },
  btnDanger:     { backgroundColor: "#ff4757", borderRadius: 6, paddingVertical: 14, alignItems: "center" },
  btnDangerText: { color: "#fff", fontWeight: "800", fontSize: 14 },
  cancel:        { paddingVertical: 12, alignItems: "center" },
  cancelText:    { color: "#888", fontSize: 13 },
});
