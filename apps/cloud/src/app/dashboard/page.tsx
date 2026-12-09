import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  addDays,
  isWearKitError,
  METRICS,
  today,
  type DailySummary,
  type InsightResult,
  type Insights,
  type MetricResult,
} from "wearkit";
import { BADGES } from "@/server/badge";
import { dashboardInsights } from "@/server/insights";
import { currentAccount, visitorTimeZone } from "@/server/session";
import { listApiKeys, listEmbeds } from "@/server/store";
import { AppHeader } from "../app-header";
import { CopyButton } from "../copy-button";
import {
  createEmbedAction,
  deleteAccountAction,
  revokeEmbedAction,
  revokeKeyAction,
} from "./actions";
import { KeyForm } from "./key-form";

export const metadata: Metadata = { title: "Dashboard · wearkit" };
export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await currentAccount();
  if (!session) redirect("/signin");
  const { cloud, accountId } = session;
  const params = await searchParams;
  const timeZone = await visitorTimeZone();
  const todayDate = today(timeZone);
  const requested = typeof params.date === "string" && DATE.test(params.date) ? params.date : null;
  const date = requested && requested <= todayDate ? requested : todayDate;
  const origin = await requestOrigin();

  const connection = await cloud.wearkit.getConnection(accountId);
  let week: DailySummary[] | null = null;
  if (connection) {
    try {
      week = await cloud.wearkit
        .user(accountId)
        .getDailySummaries({ start: addDays(date, -6), end: date });
    } catch (error) {
      if (!isWearKitError(error, "REAUTHORIZATION_REQUIRED", "NOT_CONNECTED")) throw error;
    }
  }
  // Insights read 60 days and take seconds, so they stream in after the rest of the page.
  const insights = week ? dashboardInsights(cloud, accountId, date, timeZone) : null;
  const day = week?.find((summary) => summary.date === date) ?? null;
  const [keys, embeds] = await Promise.all([
    listApiKeys(cloud.db, accountId),
    listEmbeds(cloud.db, accountId),
  ]);
  const granted = connection?.metrics ?? [];
  const badgeMetrics = granted.filter((name) => BADGES[name]);
  const tzQuery = timeZone ? `?tz=${encodeURIComponent(timeZone)}` : "";

  return (
    <div className="app">
      <AppHeader signedIn />
      <main className="main">
        <div className="section-head">
          <div>
            <h1 className="page-title">{date === todayDate ? "Today" : longDate(date)}</h1>
            <p className="subtitle">
              {date === todayDate
                ? `${longDate(date)}. Values grow as your device syncs.`
                : "A past day."}
              {cloud.wearkit.isMock && " Showing sample data."}
            </p>
          </div>
          <nav className="daynav" aria-label="Choose a day">
            <a href={`/dashboard?date=${addDays(date, -1)}`} aria-label="Previous day">
              ‹
            </a>
            <a className={date === todayDate ? "current" : undefined} href="/dashboard">
              Today
            </a>
            {date < todayDate ? (
              <a href={`/dashboard?date=${addDays(date, 1)}`} aria-label="Next day">
                ›
              </a>
            ) : (
              <span className="disabled" aria-hidden="true">
                ›
              </span>
            )}
          </nav>
        </div>

        {!day || !week ? (
          <div className="callout" style={{ marginTop: 24 }}>
            <div className="callout-title">Reconnect your Google account</div>
            <p>
              Your connection to Google Health has expired or was removed. During early access,
              Google asks testers to reconnect every 7 days.
            </p>
            <a className="btn primary" href="/api/wearkit/signin">
              Reconnect
            </a>
          </div>
        ) : (
          <>
            <div className="tiles">
              <Tile label="Steps" metric={day.steps} value={(v) => v.toLocaleString("en-US")} />
              <Tile
                label="Distance"
                metric={day.distanceMeters}
                value={(v) => (v / 1000).toFixed(2)}
                unit="km"
              />
              <Tile
                label="Active calories"
                metric={day.activeCaloriesKcal}
                value={(v) => String(Math.round(v))}
                unit="kcal"
              />
              <Tile
                label="Zone minutes"
                metric={day.activeZoneMinutes}
                value={(v) => String(v.total)}
                detail={(v) =>
                  v.total ? `${v.fatBurn} fat burn · ${v.cardio} cardio · ${v.peak} peak` : null
                }
              />
              <Tile
                label="Resting heart rate"
                metric={day.restingHeartRateBpm}
                value={(v) => String(v)}
                unit="bpm"
              />
              <Tile
                label="Heart rate"
                metric={day.heartRate}
                value={(v) => String(Math.round(v.averageBpm))}
                unit="bpm avg"
                detail={(v) => `${Math.round(v.minBpm)}–${Math.round(v.maxBpm)} bpm range`}
              />
              <Tile
                label="Heart rate variability"
                metric={day.heartRateVariability}
                value={(v) => String(Math.round(v.averageMs))}
                unit="ms"
              />
              <Tile
                label="Sleep"
                metric={day.sleep}
                value={(v) => hours(v.minutesAsleep ?? 0)}
                detail={(v) =>
                  v.type === "stages"
                    ? `${hours(v.stageMinutes.deep ?? 0)} deep · ${hours(v.stageMinutes.rem ?? 0)} REM · ${hours(v.stageMinutes.light ?? 0)} light`
                    : null
                }
              />
            </div>
            <div className="week">
              <WeekChart
                title="Steps"
                week={week}
                date={date}
                read={(d) => d.steps.value}
                format={(v) => v.toLocaleString("en-US")}
              />
              <WeekChart
                title="Sleep"
                week={week}
                date={date}
                read={(d) => d.sleep.value?.minutesAsleep ?? null}
                format={hours}
              />
            </div>
            {day.exercises.value && day.exercises.value.length > 0 && (
              <div className="group" style={{ marginTop: 10 }}>
                {day.exercises.value.map((exercise) => (
                  <div className="row" key={exercise.start}>
                    <div className="row-main">
                      <div className="row-title">{exercise.name}</div>
                      <div className="row-meta">
                        {timeOfDay(exercise.start, timeZone)} ·{" "}
                        {Math.round(exercise.durationSeconds / 60)} min
                        {exercise.caloriesKcal !== null &&
                          ` · ${Math.round(exercise.caloriesKcal)} kcal`}
                        {exercise.averageHeartRateBpm !== null &&
                          ` · ${exercise.averageHeartRateBpm} bpm avg`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {insights && (
              <Suspense fallback={<InsightsSection insights={null} />}>
                <LoadedInsights insights={insights} />
              </Suspense>
            )}
          </>
        )}

        <section className="section" aria-labelledby="keys">
          <h2 className="section-title" id="keys">
            API keys
          </h2>
          <p className="section-note">
            Read your data from your own servers, scripts, and site builds. Each key reads only the
            data you choose, and you can revoke it at any time. Keep keys out of browser code.
          </p>
          {granted.length > 0 && (
            <KeyForm
              metrics={granted.map((name) => ({
                name,
                label: label(name),
                description: METRICS[name].description,
              }))}
              origin={origin}
            />
          )}
          <div className="group">
            {keys.length === 0 ? (
              <div className="empty-row">No keys yet. Create one to use your data in code.</div>
            ) : (
              keys.map((key) => (
                <div className="row" key={key.id}>
                  <div className="row-main">
                    <div className="row-title">{key.name}</div>
                    <div className="row-meta">
                      <span className="mono">{key.prefix}…</span> ·{" "}
                      {key.metrics.map(label).join(", ")} ·{" "}
                      {key.lastUsedAt ? `used ${relative(key.lastUsedAt)}` : "never used"}
                    </div>
                  </div>
                  <form action={revokeKeyAction} className="row-actions">
                    <input type="hidden" name="id" value={key.id} />
                    <button className="btn destructive" type="submit">
                      Revoke
                    </button>
                  </form>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="section" aria-labelledby="badges">
          <h2 className="section-title" id="badges">
            Badges
          </h2>
          <p className="section-note">
            Images that show today&apos;s value on any web page. Anyone with a badge link can see
            that value and nothing else. They refresh about every 10 minutes.
          </p>
          {badgeMetrics.length > 0 && (
            <form action={createEmbedAction} className="group form" style={{ marginBottom: 10 }}>
              <fieldset className="chips">
                <legend>Metrics to show</legend>
                {badgeMetrics.map((name) => (
                  <label className="chip" key={name}>
                    <input
                      type="checkbox"
                      name="metrics"
                      value={name}
                      defaultChecked={name === "steps" || name === "sleep"}
                    />
                    <span>{label(name)}</span>
                  </label>
                ))}
              </fieldset>
              <div className="form-actions">
                <button className="btn primary" type="submit">
                  Create badges
                </button>
              </div>
            </form>
          )}
          {embeds.length === 0 ? (
            <div className="group">
              <div className="empty-row">No badges yet.</div>
            </div>
          ) : (
            embeds.map((embed) => (
              <div className="group" key={embed.token}>
                <div className="row">
                  <div className="badge-preview">
                    {embed.metrics.map((metric) => (
                      <img
                        key={metric}
                        src={`/b/${embed.token}/${metric}.svg${tzQuery}`}
                        alt={`${label(metric)} badge`}
                        height={20}
                      />
                    ))}
                  </div>
                  <form action={revokeEmbedAction} className="row-actions">
                    <input type="hidden" name="token" value={embed.token} />
                    <button className="btn destructive" type="submit">
                      Remove
                    </button>
                  </form>
                </div>
                {embed.metrics.map((metric) => {
                  const snippet = `<img src="${origin}/b/${embed.token}/${metric}.svg${tzQuery}" alt="${BADGES[metric]?.label ?? metric}">`;
                  return (
                    <div className="row" key={metric}>
                      <div className="row-main" style={{ flex: 1 }}>
                        <div className="row-title small">{label(metric)}</div>
                        <div className="row-meta mono snippet" title={snippet}>
                          {snippet}
                        </div>
                      </div>
                      <div className="row-actions">
                        <CopyButton text={snippet} label="Copy HTML" />
                      </div>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </section>

        <section className="section" aria-labelledby="account">
          <h2 className="section-title" id="account">
            Account
          </h2>
          <div className="group" style={{ marginTop: 14 }}>
            <div className="row">
              <div className="row-main">
                <div className="row-title">Google Health</div>
                <div className="row-meta">
                  {connection ? (
                    <span className="status on">
                      Connected since {shortDate(connection.connectedAt)}
                      {connection.refreshTokenExpiresAt &&
                        `, renews by ${shortDate(connection.refreshTokenExpiresAt)}`}
                    </span>
                  ) : (
                    <span className="status off">Not connected</span>
                  )}
                </div>
              </div>
              <div className="row-actions">
                <a className="btn quiet" href="/api/wearkit/signin">
                  Reconnect
                </a>
              </div>
            </div>
            <form action={deleteAccountAction} className="row">
              <div className="row-main">
                <div className="row-title">Delete account</div>
                <div className="row-meta">
                  Revokes WearKit&apos;s Google access and deletes your keys, badges, and sessions.
                  Type <span className="mono">delete</span> to confirm.
                </div>
                {params.error === "confirm" && (
                  <div className="row-meta" role="alert" style={{ color: "var(--red)" }}>
                    Type delete in the box to confirm.
                  </div>
                )}
              </div>
              <div className="row-actions">
                <input
                  className="input"
                  type="text"
                  name="confirm"
                  aria-label="Type delete to confirm"
                  autoComplete="off"
                  style={{ width: 110 }}
                />
                <button className="btn destructive" type="submit">
                  Delete
                </button>
              </div>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}

function Tile<T>({
  label: name,
  metric,
  value,
  unit,
  detail,
}: {
  label: string;
  metric: MetricResult<T>;
  value: (value: T) => string;
  unit?: string;
  detail?: (value: T) => string | null;
}): ReactNode {
  return (
    <div className="tile">
      <div className="label">{name}</div>
      {metric.status === "available" ? (
        <>
          <div className="value">
            {value(metric.value)}
            {unit && <span className="unit">{unit}</span>}
          </div>
          {detail?.(metric.value) && <div className="detail">{detail(metric.value)}</div>}
        </>
      ) : (
        <div className="empty">{metric.status === "no_data" ? "No data yet" : "Not shared"}</div>
      )}
    </div>
  );
}

async function LoadedInsights({
  insights,
}: {
  insights: Promise<Insights | null>;
}): Promise<ReactNode> {
  const loaded = await insights;
  return loaded ? <InsightsSection insights={loaded} /> : null;
}

const INSIGHT_LABELS = [
  "Recovery",
  "Resting heart rate trend",
  "Training load",
  "Cardio fitness",
  "Sleep regularity",
  "Sleep schedule",
  "Sleep debt",
  "Daily heart rhythm",
  "Walking cadence",
];

/** The insights, or placeholders while they load (`insights` is null). */
function InsightsSection({ insights }: { insights: Insights | null }): ReactNode {
  const ms = (value: number) => Math.round(value);
  if (!insights) {
    return (
      <section className="section" aria-labelledby="insights" aria-busy="true">
        <h2 className="section-title" id="insights">
          Insights
        </h2>
        <p className="section-note">Comparing today with your last 60 days…</p>
        <div className="tiles insight-tiles">
          {INSIGHT_LABELS.map((name) => (
            <div className="tile" key={name}>
              <div className="label">{name}</div>
              <div className="empty">Calculating</div>
            </div>
          ))}
        </div>
      </section>
    );
  }
  return (
    <section className="section" aria-labelledby="insights">
      <h2 className="section-title" id="insights">
        Insights
      </h2>
      <p className="section-note">
        Each one compares you with your own last 60 days. Wellness information, not medical advice.{" "}
        <a href="https://github.com/aaryanved/Open-WearKit/blob/main/docs/insights.md">
          How these work
        </a>
      </p>
      <div className="tiles insight-tiles">
        <InsightTile
          label="Recovery"
          result={insights.readiness}
          value={(v) => ({ low: "Low", normal: "Normal", high: "High" })[v.state]}
          words
          attention={(v) => v.state === "low"}
          detail={(v) =>
            [
              v.heartRateVariability &&
                `HRV ${ms(v.heartRateVariability.sevenDayAverageMs)} ms ${compared(v.heartRateVariability.state)}`,
              v.restingHeartRate &&
                `resting ${v.restingHeartRate.bpm} bpm ${compared(v.restingHeartRate.state)}`,
            ]
              .filter(Boolean)
              .join(" · ")
          }
        />
        <InsightTile
          label="Resting heart rate trend"
          result={insights.restingHeartRateAlert}
          value={(v) => ({ none: "Steady", watch: "Rising", alert: "Elevated" })[v.level]}
          words
          attention={(v) => v.level !== "none"}
          detail={(v) =>
            `${v.bpm} bpm, usually ${Math.round(v.baselineBpm)}` +
            (v.elevatedDays > 1 ? ` · ${v.elevatedDays} days high` : "")
          }
        />
        <InsightTile
          label="Training load"
          result={insights.trainingLoad}
          value={(v) =>
            ({ below_usual: "Lighter", usual: "Usual", above_usual: "Heavier" })[v.status]
          }
          words
          detail={(v) =>
            `this week ${Math.round(v.acuteLoad)} · usual ${Math.round(v.chronicLoad)} · form ${v.form > 0 ? "+" : ""}${Math.round(v.form)}`
          }
        />
        <InsightTile
          label="Cardio fitness"
          result={insights.cardioFitness}
          value={(v) => v.mlPerKgPerMin.toFixed(1)}
          unit="VO2 max"
          detail={(v) =>
            v.changeSinceMonthAgo === null
              ? v.fitnessLevel && fitnessLevel(v.fitnessLevel)
              : `${v.changeSinceMonthAgo >= 0 ? "+" : ""}${v.changeSinceMonthAgo.toFixed(1)} in a month`
          }
        />
        <InsightTile
          label="Sleep regularity"
          result={insights.sleepRegularity}
          value={(v) => String(Math.round(v.index))}
          unit="/ 100"
          detail={(v) => `same sleep and wake times, over ${v.daysCompared + 1} days`}
        />
        <InsightTile
          label="Sleep schedule"
          result={insights.sleepTiming}
          value={(v) => v.averageBedtime}
          unit="bedtime"
          detail={(v) =>
            `up at ${v.averageWakeTime} · ` +
            (v.socialJetlagMinutes === null
              ? `bedtime varies ±${v.bedtimeVariabilityMinutes} min`
              : `weekends ${Math.abs(v.socialJetlagMinutes)} min ${v.socialJetlagMinutes >= 0 ? "later" : "earlier"}`)
          }
        />
        <InsightTile
          label="Sleep debt"
          result={insights.sleepDebt}
          value={(v) => hours(v.debtMinutes)}
          attention={(v) => v.debtMinutes >= 300}
          detail={(v) => `last ${v.nights} nights, against ${hours(v.needMinutes)} a night`}
        />
        <InsightTile
          label="Daily heart rhythm"
          result={insights.heartRateRhythm}
          value={(v) => `±${Math.round(v.amplitudeBpm)}`}
          unit="bpm"
          detail={(v) => `highest near ${v.peakTime}, lowest near ${v.lowTime}`}
        />
        <InsightTile
          label="Walking cadence"
          result={insights.cadence}
          value={(v) => String(v.peakThirtyMinutes)}
          unit="steps/min"
          detail={(v) => `best 30 minutes · ${v.moderateMinutes + v.vigorousMinutes} brisk minutes`}
        />
      </div>
    </section>
  );
}

function InsightTile<T>({
  label: name,
  result,
  value,
  unit,
  detail,
  words,
  attention,
}: {
  label: string;
  result: InsightResult<T>;
  value: (value: T) => string;
  unit?: string;
  detail?: (value: T) => string | null;
  /** The value is a word, not a number. */
  words?: boolean;
  /** Draw the value in red. */
  attention?: (value: T) => boolean;
}): ReactNode {
  if (result.status !== "available") {
    return (
      <div className="tile">
        <div className="label">{name}</div>
        <div className="empty">
          {result.status === "calibrating"
            ? `Learning your normal: ${result.daysAvailable} of ${result.daysRequired} days`
            : result.status === "no_data"
              ? "No data yet"
              : "Not shared"}
        </div>
      </div>
    );
  }
  const classes = ["value", words && "word", attention?.(result.value) && "attention"];
  const note = detail?.(result.value);
  return (
    <div className="tile">
      <div className="label">{name}</div>
      <div className={classes.filter(Boolean).join(" ")}>
        {value(result.value)}
        {unit && <span className="unit">{unit}</span>}
      </div>
      {note && <div className="detail">{note}</div>}
    </div>
  );
}

function compared(state: "below" | "within" | "above"): string {
  return { below: "below normal", within: "normal", above: "above normal" }[state];
}

function fitnessLevel(level: string): string {
  return level.replace("_", " ").replace(/^./, (first) => first.toUpperCase());
}

function WeekChart({
  title,
  week,
  date,
  read,
  format,
}: {
  title: string;
  week: DailySummary[];
  date: string;
  read: (day: DailySummary) => number | null;
  format: (value: number) => string;
}): ReactNode {
  const values = week.map(read);
  const known = values.filter((value): value is number => value !== null);
  const max = Math.max(1, ...known);
  const average = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
  return (
    <div className="chart">
      <div className="chart-head">
        <span>{title}, last 7 days</span>
        {average !== null && (
          <span>
            avg <strong>{format(Math.round(average))}</strong>
          </span>
        )}
      </div>
      <div className="bars">
        {week.map((day, index) => {
          const value = values[index] ?? null;
          return (
            <a
              key={day.date}
              className={day.date === date ? "bar selected" : "bar"}
              href={`/dashboard?date=${day.date}`}
              title={`${shortDate(day.date)}: ${value === null ? "no data" : format(value)}`}
            >
              <i style={{ height: `${value === null ? 0 : Math.max(3, (value / max) * 100)}%` }} />
              <span>{weekday(day.date)}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

async function requestOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const proto =
    requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const LABELS: Record<string, string> = {
  steps: "Steps",
  distance: "Distance",
  activeCalories: "Active calories",
  totalCalories: "Total calories",
  activeZoneMinutes: "Zone minutes",
  heartRate: "Heart rate",
  restingHeartRate: "Resting heart rate",
  heartRateVariability: "HRV",
  sleep: "Sleep",
  exercise: "Workouts",
  vo2Max: "Cardio fitness",
};

function label(metric: string): string {
  return LABELS[metric] ?? metric;
}

function hours(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(Math.round(minutes % 60)).padStart(2, "0")}m`;
}

function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function shortDate(value: string): string {
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: value.length === 10 ? "UTC" : undefined,
  });
}

function weekday(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "narrow",
    timeZone: "UTC",
  });
}

function timeOfDay(instant: string, timeZone: string | undefined): string {
  return new Date(instant).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

function relative(instant: string): string {
  const days = Math.floor((Date.now() - Date.parse(instant)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
