/**
 * The OAuth scopes WearKit can request. All are read-only. Verified against the Google Health API
 * v4 discovery document (revision 20261204).
 */
export const GOOGLE_HEALTH_SCOPES = {
  activityAndFitness: "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  healthMetrics:
    "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
  sleep: "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
} as const;

export type GoogleHealthScope = (typeof GOOGLE_HEALTH_SCOPES)[keyof typeof GOOGLE_HEALTH_SCOPES];

/** A metric that WearKit normalizes. Each maps to one or more Google Health API data types. */
export type MetricName =
  | "steps"
  | "distance"
  | "activeCalories"
  | "totalCalories"
  | "activeZoneMinutes"
  | "heartRate"
  | "restingHeartRate"
  | "heartRateVariability"
  | "sleep"
  | "exercise"
  | "vo2Max";

export interface MetricDefinition {
  /** The Google Health API data types this metric reads. */
  readonly dataTypes: readonly string[];
  /** The OAuth scope that grants read access. */
  readonly scope: GoogleHealthScope;
  readonly description: string;
}

/** Every metric WearKit supports, with the Google data types and scope behind it. */
export const METRICS: Readonly<Record<MetricName, MetricDefinition>> = {
  steps: {
    dataTypes: ["steps"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Step count.",
  },
  distance: {
    dataTypes: ["distance"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Distance traveled, in meters.",
  },
  activeCalories: {
    dataTypes: ["active-energy-burned"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Energy burned through activity, excluding basal metabolism, in kilocalories.",
  },
  totalCalories: {
    dataTypes: ["total-calories"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Total energy burned including basal metabolism, in kilocalories.",
  },
  activeZoneMinutes: {
    dataTypes: ["active-zone-minutes"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Active Zone Minutes earned in the fat burn, cardio, and peak heart rate zones.",
  },
  heartRate: {
    dataTypes: ["heart-rate"],
    scope: GOOGLE_HEALTH_SCOPES.healthMetrics,
    description: "Heart rate in beats per minute.",
  },
  restingHeartRate: {
    dataTypes: ["daily-resting-heart-rate"],
    scope: GOOGLE_HEALTH_SCOPES.healthMetrics,
    description: "Daily resting heart rate in beats per minute.",
  },
  heartRateVariability: {
    dataTypes: ["daily-heart-rate-variability"],
    scope: GOOGLE_HEALTH_SCOPES.healthMetrics,
    description: "Daily heart rate variability (RMSSD during sleep), in milliseconds.",
  },
  sleep: {
    dataTypes: ["sleep"],
    scope: GOOGLE_HEALTH_SCOPES.sleep,
    description: "Sleep sessions with stages (awake, light, deep, REM) and summaries.",
  },
  exercise: {
    dataTypes: ["exercise"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Exercise sessions with type, duration, and summary metrics.",
  },
  vo2Max: {
    dataTypes: ["daily-vo2-max"],
    scope: GOOGLE_HEALTH_SCOPES.activityAndFitness,
    description: "Cardio fitness (VO2 max) as estimated by Google, in ml/kg/min.",
  },
};

export const ALL_METRICS = Object.keys(METRICS) as MetricName[];

/** Checks whether a string is a supported metric name. */
export function isMetricName(value: string): value is MetricName {
  return Object.hasOwn(METRICS, value);
}

/** The minimal, de-duplicated set of scopes needed to read the given metrics. */
export function scopesForMetrics(metrics: readonly MetricName[]): GoogleHealthScope[] {
  return [...new Set(metrics.map((metric) => METRICS[metric].scope))].sort();
}

/** The metrics that the given granted scopes allow reading. */
export function metricsForScopes(scopes: readonly string[]): MetricName[] {
  const granted = new Set(scopes);
  return ALL_METRICS.filter((metric) => granted.has(METRICS[metric].scope));
}
