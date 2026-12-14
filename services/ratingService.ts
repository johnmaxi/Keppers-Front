// services/ratingService.ts
// Promedio real de calificaciones calculado en Firestore (agregación
// average/count) a partir de los servicios calificados, sin Cloud Functions.
import {
  average, collection, count, getAggregateFromServer, query, where,
} from "firebase/firestore";
import { useEffect, useState } from "react";
import { db } from "../lib/firebase";

export type RatedRole = "goalkeeper" | "player";

export interface RatingSummary {
  average: number | null; // null = aún sin calificaciones
  count:   number;
}

// Requiere los índices compuestos (confirmedGkId, gkRatingGiven) y
// (playerId, playerRatingGiven) de firestore.indexes.json.
export async function getRatingSummary(userId: string, role: RatedRole): Promise<RatingSummary> {
  const idField     = role === "goalkeeper" ? "confirmedGkId" : "playerId";
  const ratingField = role === "goalkeeper" ? "gkRatingGiven" : "playerRatingGiven";
  const q = query(
    collection(db, "services"),
    where(idField, "==", userId),
    where(ratingField, ">", 0),
  );
  const snap = await getAggregateFromServer(q, { avg: average(ratingField), n: count() });
  const { avg, n } = snap.data();
  return {
    average: n > 0 && typeof avg === "number" ? Math.round(avg * 10) / 10 : null,
    count:   n,
  };
}

export function formatRating(summary: RatingSummary | null, failed = false): string {
  if (failed) return "—";
  if (!summary) return "…";
  if (summary.average === null) return "Nuevo";
  return `${summary.average.toFixed(1)} (${summary.count})`;
}

export function useRatingSummary(userId: string | undefined, role: RatedRole | undefined) {
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [failed,  setFailed]  = useState(false);

  useEffect(() => {
    if (!userId || !role) return;
    let alive = true;
    setSummary(null);
    setFailed(false);
    getRatingSummary(userId, role)
      .then((s) => { if (alive) setSummary(s); })
      .catch((e) => {
        console.error("rating summary error:", e?.code || e);
        if (alive) setFailed(true);
      });
    return () => { alive = false; };
  }, [userId, role]);

  return { summary, failed, label: formatRating(summary, failed) };
}
