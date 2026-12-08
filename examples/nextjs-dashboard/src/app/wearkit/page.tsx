import type { CSSProperties } from "react";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isWearKitError, type DailySummary, type MetricResult } from "wearkit";
import { getUserId, getWearKit } from "@/lib/wearkit";

// Rendered on the server for every request: health data is per-user and must never be cached.
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function WearKitPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const userId = getUserId();
  if (!userId) redirect("/");

  const wearkit = getWearKit();
  const connection = await wearkit.getConnection(userId);
  const error = typeof params.wearkit_error === "string" ? params.wearkit_error : null;

  async function disconnect() {
    "use server";
    const id = getUserId();
    if (id) await getWearKit().disconnect(id);
    revalidatePath("/wearkit");
  }

  if (!connection) {
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Wearable data</h1>
        {error && <p style={styles.error}>{errorMessage(error)}</p>}
        <p style={styles.muted}>
          Connect a Google account to show steps, sleep, and heart rate from a Fitbit or Pixel
          Watch.
          {wearkit.isMock && " Mock mode is on, so no real account or data is used."}
        </p>
        {/* A plain link: the connect route redirects to Google's consent screen. */}
        <a href="/api/wearkit/connect" style={styles.button}>
          Connect Google Health
        </a>
      </main>
    );
  }

  let today: DailySummary;
  try {
    today = await wearkit.user(userId).getDailySummary();
  } catch (cause) {
    if (isWearKitError(cause, "REAUTHORIZATION_REQUIRED", "NOT_CONNECTED"))
      redirect("/api/wearkit/connect");
    throw cause;
  }
  const sleep = today.sleep.value;

  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Today</h1>
      <p style={styles.muted}>
        {today.date}
        {wearkit.isMock && " · mock data"}
      </p>
      <section style={styles.grid}>
        <Stat label="Steps" metric={today.steps} format={(v) => v.toLocaleString("en-US")} />
        <Stat
          label="Distance"
          metric={today.distanceMeters}
          format={(v) => `${(v / 1000).toFixed(2)} km`}
        />
        <Stat
          label="Active calories"
          metric={today.activeCaloriesKcal}
          format={(v) => `${Math.round(v)} kcal`}
        />
        <Stat
          label="Resting heart rate"
          metric={today.restingHeartRateBpm}
          format={(v) => `${v} bpm`}
        />
        <Stat
          label="Average heart rate"
          metric={today.heartRate}
          format={(v) => `${Math.round(v.averageBpm)} bpm`}
        />
        <Stat
          label="HRV"
          metric={today.heartRateVariability}
          format={(v) => `${Math.round(v.averageMs)} ms`}
        />
        <Stat label="Sleep" metric={today.sleep} format={(v) => duration(v.minutesAsleep ?? 0)} />
        <Stat label="Exercises" metric={today.exercises} format={(v) => String(v.length)} />
      </section>
      {sleep && (
        <p style={styles.muted}>
          Sleep stages: deep {duration(sleep.stageMinutes.deep ?? 0)} · REM{" "}
          {duration(sleep.stageMinutes.rem ?? 0)} · light {duration(sleep.stageMinutes.light ?? 0)}{" "}
          · awake {duration(sleep.stageMinutes.awake ?? 0)}
        </p>
      )}
      <form action={disconnect}>
        <button type="submit" style={styles.secondary}>
          Disconnect
        </button>
      </form>
    </main>
  );
}

function Stat<T>({
  label,
  metric,
  format,
}: {
  label: string;
  metric: MetricResult<T>;
  format: (value: T) => string;
}) {
  const text =
    metric.status === "available"
      ? format(metric.value)
      : metric.status === "no_data"
        ? "No data yet"
        : "Not shared";
  return (
    <div style={styles.card}>
      <div style={styles.label}>{label}</div>
      <div style={metric.status === "available" ? styles.value : styles.empty}>{text}</div>
    </div>
  );
}

function duration(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function errorMessage(code: string) {
  switch (code) {
    case "OAUTH_DENIED":
      return "Access wasn't granted. You can try again at any time.";
    case "ACCOUNT_NOT_LINKED":
      return "This Google account has no Google Health profile yet. Sign in to the Google Health app on your phone, then try again.";
    case "INSUFFICIENT_SCOPE":
      return "No health data permissions were granted. Connect again and allow at least one.";
    default:
      return `Connecting failed (${code}). Please try again.`;
  }
}

const styles: Record<string, CSSProperties> = {
  main: {
    maxWidth: 720,
    margin: "48px auto",
    padding: "0 24px",
    fontFamily: "system-ui, sans-serif",
  },
  h1: { fontSize: 28, margin: "0 0 4px" },
  muted: { color: "#666", margin: "8px 0 24px" },
  error: { color: "#b42318", background: "#fef3f2", padding: "12px 16px", borderRadius: 8 },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
    gap: 12,
    marginBottom: 16,
  },
  card: { border: "1px solid #e5e5e5", borderRadius: 10, padding: "14px 16px" },
  label: { fontSize: 13, color: "#666" },
  value: { fontSize: 22, fontWeight: 600, marginTop: 4 },
  empty: { fontSize: 15, color: "#999", marginTop: 8 },
  button: {
    display: "inline-block",
    background: "#111",
    color: "#fff",
    padding: "10px 18px",
    borderRadius: 8,
    textDecoration: "none",
  },
  secondary: {
    background: "none",
    border: "1px solid #ccc",
    padding: "8px 14px",
    borderRadius: 8,
    cursor: "pointer",
  },
};
