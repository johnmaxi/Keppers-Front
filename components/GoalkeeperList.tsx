// components/GoalkeeperList.tsx
// Porteros reales aprobados (Firestore) para la pestaña Explorar del jugador.
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useRatingSummary } from "../services/ratingService";

interface PublicGK {
  id:         string;
  nombre:     string;
  ciudad:     string;
  disponible: boolean;
  photoURL:   string | null;
}

const MAX_GKS = 50;

function GoalkeeperCard({ gk, onRequest }: { gk: PublicGK; onRequest: () => void }) {
  const { label } = useRatingSummary(gk.id, "goalkeeper");
  const initials = (gk.nombre || "?").split(" ").map((p) => p.charAt(0)).slice(0, 2).join("").toUpperCase();
  return (
    <View style={s.card}>
      <View style={s.row}>
        {gk.photoURL
          ? <Image source={{ uri: gk.photoURL }} style={s.avatarImg} />
          : <View style={s.avatar}><Text style={s.avatarText}>{initials}</Text></View>}
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{gk.nombre}</Text>
          <Text style={s.city}>📍 {gk.ciudad}</Text>
        </View>
        <View style={[s.badge, { backgroundColor: gk.disponible ? "rgba(0,255,135,.1)" : "rgba(255,71,87,.1)" }]}>
          <Text style={[s.badgeText, { color: gk.disponible ? "#00ff87" : "#ff4757" }]}>
            {gk.disponible ? "Disponible" : "No disponible"}
          </Text>
        </View>
      </View>
      <Text style={s.rating}>⭐ {label}</Text>
      <TouchableOpacity style={s.btn} onPress={onRequest}>
        <Text style={s.btnText}>Solicitar portero</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function GoalkeeperList({ city, onRequest }: { city: string; onRequest: () => void }) {
  const [gks,     setGks]     = useState<PublicGK[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed,  setFailed]  = useState(false);

  useEffect(() => {
    setLoading(true);
    setFailed(false);
    const filters = [
      where("role", "==", "goalkeeper"),
      where("registrationStatus", "==", "approved"),
      ...(city ? [where("ciudad", "==", city)] : []),
    ];
    const q = query(collection(db, "users"), ...filters, limit(MAX_GKS));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id, nombre: x.nombre || "Portero", ciudad: x.ciudad || "",
            disponible: !!x.disponible, photoURL: x.photoURL || null,
          };
        });
        // Disponibles primero, luego por nombre.
        list.sort((a, b) => Number(b.disponible) - Number(a.disponible) || a.nombre.localeCompare(b.nombre));
        setGks(list);
        setLoading(false);
      },
      (err) => {
        console.error("goalkeepers listener error:", err);
        setFailed(true);
        setLoading(false);
      },
    );
    return () => unsub();
  }, [city]);

  if (loading) return <ActivityIndicator color="#00ff87" style={{ marginTop: 30 }} />;

  if (failed) {
    return (
      <View style={s.empty}>
        <Text style={s.emptyEmoji}>⚠️</Text>
        <Text style={s.emptyTitle}>No pudimos cargar los porteros</Text>
        <Text style={s.emptyText}>Revisa tu conexión e inténtalo de nuevo.</Text>
      </View>
    );
  }

  if (gks.length === 0) {
    return (
      <View style={s.empty}>
        <Text style={s.emptyEmoji}>🧤</Text>
        <Text style={s.emptyTitle}>Aún no hay porteros {city ? `en ${city}` : "registrados"}</Text>
        <Text style={s.emptyText}>
          Publica tu solicitud de todas formas: los porteros que se unan podrán ofertar.
        </Text>
        <TouchableOpacity style={[s.btn, { alignSelf: "stretch" }]} onPress={onRequest}>
          <Text style={s.btnText}>Publicar solicitud</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return <>{gks.map((gk) => <GoalkeeperCard key={gk.id} gk={gk} onRequest={onRequest} />)}</>;
}

const s = StyleSheet.create({
  card:       { backgroundColor: "#13131c", borderRadius: 8, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: "#1e1e2a" },
  row:        { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 },
  avatar:     { width: 44, height: 44, borderRadius: 22, backgroundColor: "#00ff87", alignItems: "center", justifyContent: "center" },
  avatarImg:  { width: 44, height: 44, borderRadius: 22 },
  avatarText: { color: "#0a0a0f", fontWeight: "800", fontSize: 15 },
  name:       { color: "#f0ede8", fontWeight: "700", fontSize: 15 },
  city:       { color: "#555", fontSize: 12, marginTop: 2 },
  badge:      { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText:  { fontSize: 11, fontWeight: "700" },
  rating:     { color: "#888", fontSize: 12, marginBottom: 12 },
  btn:        { backgroundColor: "#00ff87", paddingVertical: 12, borderRadius: 4, alignItems: "center" },
  btnText:    { color: "#0a0a0f", fontWeight: "700", fontSize: 14 },
  empty:      { alignItems: "center", paddingVertical: 30, paddingHorizontal: 10 },
  emptyEmoji: { fontSize: 36, marginBottom: 10 },
  emptyTitle: { color: "#f0ede8", fontWeight: "700", fontSize: 15, marginBottom: 6, textAlign: "center" },
  emptyText:  { color: "#666", fontSize: 13, textAlign: "center", lineHeight: 19, marginBottom: 16 },
});
