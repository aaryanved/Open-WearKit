import type { CSSProperties } from "react";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addDays, isWearKitError, today, type DailySummary, type MetricResult } from "wearkit";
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

  // ?date=YYYY-MM-DD selects a day; the default is today in WEARKIT_TIME_ZONE (or the server's zone).
  const todayDate = today(wearkit.timeZone);
  const requested =
    typeof params.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : null;
  const date = requested && requested <= todayDate ? requested : todayDate;

  let week: DailySummary[];
  try {
    // One call returns the selected day and the six days before it.
    week = await wearkit.user(userId).getDailySummaries({ start: addDays(date, -6), end: date });
  } catch (cause) {
    if (isWearKitError(cause, "REAUTHORIZATION_REQUIRED", "NOT_CONNECTED"))
      redirect("/api/wearkit/connect");
    throw cause;
  }
  // The latest day in the range is the selected one. reduce() keeps the type non-optional.
  const day = week.reduce((latest, d) => (d.date > latest.date ? d : latest));
  const sleep = day.sleep.value;
  const exercises = day.exercises.value ?? [];
  const maxSteps = Math.max(1, ...week.map((d) => d.steps.value ?? 0));
  const maxSleep = Math.max(1, ...week.map((d) => d.sleep.value?.minutesAsleep ?? 0));

  return (
    <main style={styles.main}>
      <nav style={styles.nav}>
        <a href={`/wearkit?date=${addDays(date, -1)}`} style={styles.navLink}>
          ← Previous day
        </a>
        {date < todayDate && (
          <a href={`/wearkit?date=${addDays(date, 1)}`} style={styles.navLink}>
            Next day →
          </a>
        )}
      </nav>
      <h1 style={styles.h1}>{date === todayDate ? "Today" : longDate(date)}</h1>
      <p style={styles.muted}>
        {date === todayDate ? `${longDate(date)} · partial until your device syncs` : date}
        {wearkit.isMock && " · mock data"}
      </p>
      <section style={styles.grid}>
        <Stat label="Steps" metric={day.steps} format={(v) => v.toLocaleString("en-US")} />
        <Stat
          label="Distance"
          metric={day.distanceMeters}
          format={(v) => `${(v / 1000).toFixed(2)} km`}
        />
        <Stat
          label="Active calories"
          metric={day.activeCaloriesKcal}
          format={(v) => `${Math.round(v)} kcal`}
        />
        <Stat
          label="Active Zone Minutes"
          metric={day.activeZoneMinutes}
          format={(v) => String(v.total)}
        />
        <Stat
          label="Resting heart rate"
          metric={day.restingHeartRateBpm}
          format={(v) => `${v} bpm`}
        />
        <Stat
          label="Average heart rate"
          metric={day.heartRate}
          format={(v) => `${Math.round(v.averageBpm)} bpm`}
        />
        <Stat
          label="HRV"
          metric={day.heartRateVariability}
          format={(v) => `${Math.round(v.averageMs)} ms`}
        />
        <Stat label="Sleep" metric={day.sleep} format={(v) => duration(v.minutesAsleep ?? 0)} />
      </section>
      {sleep && (
        <p style={styles.muted}>
          Sleep stages: deep {duration(sleep.stageMinutes.deep ?? 0)} · REM{" "}
          {duration(sleep.stageMinutes.rem ?? 0)} · light {duration(sleep.stageMinutes.light ?? 0)}{" "}
          · awake {duration(sleep.stageMinutes.awake ?? 0)}
        </p>
      )}
      {exercises.length > 0 && (
        <section>
          <h2 style={styles.h2}>Exercise</h2>
          <ul style={styles.list}>
            {exercises.map((exercise) => (
              <li key={exercise.start}>
                {exercise.name}: {Math.round(exercise.durationSeconds / 60)} min
                {exercise.caloriesKcal !== null && `, ${Math.round(exercise.caloriesKcal)} kcal`}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2 style={styles.h2}>Last 7 days</h2>
        <div style={styles.week}>
          {week.map((d) => (
            <a
              key={d.date}
              href={`/wearkit?date=${d.date}`}
              style={{ ...styles.weekRow, fontWeight: d.date === date ? 600 : 400 }}
            >
              <span>{shortDate(d.date)}</span>
              <Bar
                value={d.steps.value}
                max={maxSteps}
                label={d.steps.value === null ? "–" : d.steps.value.toLocaleString("en-US")}
              />
              <Bar
                value={d.sleep.value?.minutesAsleep ?? null}
                max={maxSleep}
                label={d.sleep.value ? duration(d.sleep.value.minutesAsleep ?? 0) : "–"}
                tone="#6b5bd6"
              />
            </a>
          ))}
        </div>
        <p style={styles.legend}>
          Steps (dark) and sleep (purple) per day. Select a day to see it.
        </p>
      </section>
      <form action={disconnect}>
        <button type="submit" style={styles.secondary}>
          Disconnect
        </button>
      </form>
    </main>
  );
}

function Bar({
  value,
  max,
  label,
  tone = "#111",
}: {
  value: number | null;
  max: number;
  label: string;
  tone?: string;
}) {
  return (
    <span style={styles.barCell}>
      {/* The bar scales inside its own track, so the label always has room beside it. */}
      <span style={styles.barTrack}>
        <span
          style={{
            ...styles.bar,
            width: `${value === null ? 0 : Math.max(2, (value / max) * 100)}%`,
            background: tone,
          }}
        />
      </span>
      <span style={styles.barLabel}>{label}</span>
    </span>
  );
}

function longDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function shortDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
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
  nav: { display: "flex", justifyContent: "space-between", marginBottom: 16, fontSize: 14 },
  navLink: { color: "#444", textDecoration: "none" },
  h2: { fontSize: 18, margin: "28px 0 10px" },
  list: { margin: 0, paddingLeft: 20, lineHeight: 1.8 },
  week: { display: "grid", gap: 6 },
  weekRow: {
    display: "grid",
    gridTemplateColumns: "92px 1fr 1fr",
    gap: 12,
    alignItems: "center",
    color: "inherit",
    textDecoration: "none",
    fontSize: 14,
  },
  barCell: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 64px",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  barTrack: { display: "block", minWidth: 0 },
  bar: { display: "block", height: 10, borderRadius: 5 },
  barLabel: { fontSize: 13, color: "#555", whiteSpace: "nowrap" },
  legend: { fontSize: 13, color: "#888", margin: "8px 0 24px" },
};
