import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isWearKitError, METRICS, today, type DailySummary, type MetricResult } from "wearkit";
import { BADGES } from "@/server/badge";
import { currentAccount, visitorTimeZone } from "@/server/session";
import { listApiKeys, listEmbeds } from "@/server/store";
import {
  createEmbedAction,
  deleteAccountAction,
  revokeEmbedAction,
  revokeKeyAction,
  signOutAction,
} from "./actions";
import { KeyForm } from "./key-form";
import { TopBar } from "../top-bar";

export const dynamic = "force-dynamic";

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await currentAccount();
  if (!session) redirect("/");
  const { cloud, accountId } = session;
  const params = await searchParams;
  const timeZone = await visitorTimeZone();
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const proto =
    requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${proto}://${host}`;

  const connection = await cloud.wearkit.getConnection(accountId);
  let day: DailySummary | null = null;
  if (connection) {
    try {
      day = await cloud.wearkit.user(accountId).getDailySummary(today(timeZone));
    } catch (error) {
      if (!isWearKitError(error, "REAUTHORIZATION_REQUIRED", "NOT_CONNECTED")) throw error;
    }
  }
  const [keys, embeds] = await Promise.all([
    listApiKeys(cloud.db, accountId),
    listEmbeds(cloud.db, accountId),
  ]);
  const granted = connection?.metrics ?? [];
  const metricOptions = granted.map((name) => ({ name, description: METRICS[name].description }));
  const badgeMetrics = granted.filter((name) => BADGES[name]);
  const tzQuery = timeZone ? `?tz=${encodeURIComponent(timeZone)}` : "";

  return (
    <>
      <TopBar />
      <main className="page">
        {params.error === "confirm" && (
          <p className="alert error">Type &quot;delete&quot; to confirm deleting your account.</p>
        )}
        <h1>your wearable data</h1>
        {!day ? (
          <div className="alert error">
            Your Google connection has expired or was removed. While WearKit Cloud is in early
            access, Google requires reconnecting every 7 days.{" "}
            <a className="pill" href="/api/wearkit/signin">
              Reconnect
            </a>
          </div>
        ) : (
          <>
            <p className="soft">
              Today, {day.date}
              {cloud.wearkit.isMock && " · mock data"}
              {connection?.refreshTokenExpiresAt &&
                ` · connection renews by ${new Date(connection.refreshTokenExpiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}
            </p>
            <section className="grid">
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
                label="Zone minutes"
                metric={day.activeZoneMinutes}
                format={(v) => String(v.total)}
              />
              <Stat
                label="Resting heart rate"
                metric={day.restingHeartRateBpm}
                format={(v) => `${v} bpm`}
              />
              <Stat
                label="HRV"
                metric={day.heartRateVariability}
                format={(v) => `${Math.round(v.averageMs)} ms`}
              />
              <Stat label="Sleep" metric={day.sleep} format={(v) => hours(v.minutesAsleep ?? 0)} />
              <Stat label="Workouts" metric={day.exercises} format={(v) => String(v.length)} />
            </section>
          </>
        )}

        <h2>api keys</h2>
        <p className="soft small">
          For your servers, scripts, and static-site builds. Each key reads only the data you tick,
          and you can revoke it at any time.
        </p>
        {metricOptions.length > 0 && <KeyForm metrics={metricOptions} origin={origin} />}
        <ul className="list">
          {keys.map((key) => (
            <li key={key.id} className="card row">
              <div>
                <h3>{key.name}</h3>
                <div className="soft small">
                  <code>{key.prefix}…</code> · {key.metrics.join(", ")} ·{" "}
                  {key.lastUsedAt
                    ? `last used ${new Date(key.lastUsedAt).toLocaleDateString("en-US")}`
                    : "never used"}
                </div>
              </div>
              <form action={revokeKeyAction}>
                <input type="hidden" name="id" value={key.id} />
                <button className="pill ghost" type="submit">
                  Revoke
                </button>
              </form>
            </li>
          ))}
        </ul>

        <h2>badges for any web page</h2>
        <p className="soft small">
          Public images that show today&apos;s value of the metrics you choose. Anyone who has the
          link can see those values, and nothing else. They refresh about every 10 minutes.
        </p>
        {badgeMetrics.length > 0 && (
          <form action={createEmbedAction} className="card stack">
            <fieldset>
              <legend>Metrics to show</legend>
              <div className="checks">
                {badgeMetrics.map((name) => (
                  <label key={name}>
                    <input
                      type="checkbox"
                      name="metrics"
                      value={name}
                      defaultChecked={name === "steps" || name === "sleep"}
                    />{" "}
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <button className="pill" type="submit">
                Create badges
              </button>
            </div>
          </form>
        )}
        <ul className="list">
          {embeds.map((embed) => (
            <li key={embed.token} className="card">
              <div className="badges">
                {embed.metrics.map((metric) => (
                  <img
                    key={metric}
                    src={`/b/${embed.token}/${metric}.svg${tzQuery}`}
                    alt={`${metric} badge`}
                    height={20}
                  />
                ))}
              </div>
              {embed.metrics.map((metric) => (
                <pre
                  key={metric}
                >{`<img src="${origin}/b/${embed.token}/${metric}.svg${tzQuery}" alt="${BADGES[metric]?.label ?? metric}">`}</pre>
              ))}
              <form action={revokeEmbedAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="token" value={embed.token} />
                <button className="pill ghost" type="submit">
                  Remove these badges
                </button>
              </form>
            </li>
          ))}
        </ul>

        <h2>account</h2>
        <div className="row card">
          <form action={signOutAction}>
            <button className="pill ghost" type="submit">
              Sign out
            </button>
          </form>
          <form action={deleteAccountAction} className="row" style={{ alignItems: "center" }}>
            <label className="small">
              Type <code>delete</code> to remove your account, keys, and badges, and revoke
              WearKit&apos;s Google access:{" "}
              <input type="text" name="confirm" autoComplete="off" style={{ width: 110 }} />
            </label>
            <button className="pill danger" type="submit">
              Delete account
            </button>
          </form>
        </div>
      </main>
    </>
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
    <div className="card stat">
      <div className="label">{label}</div>
      <div className={metric.status === "available" ? "value" : "value empty"}>{text}</div>
    </div>
  );
}

function hours(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
