/**
 * Types for the subset of the Google Health API v4 that WearKit uses, transcribed from the API's
 * discovery document (https://health.googleapis.com/$discovery/rest?version=v4, revision 20261204).
 *
 * Conventions from the API: int64 values arrive as decimal strings, timestamps as RFC 3339
 * strings, and durations as strings such as "3600s". Every field is optional here unless the
 * discovery document marks it as always present in responses, because WearKit must not crash on a
 * sparse response.
 */

export interface GoogleDate {
  year?: number;
  month?: number;
  day?: number;
}

export interface GoogleTimeOfDay {
  hours?: number;
  minutes?: number;
  seconds?: number;
  nanos?: number;
}

export interface GoogleCivilDateTime {
  date?: GoogleDate;
  time?: GoogleTimeOfDay;
}

export interface GoogleCivilTimeInterval {
  start: GoogleCivilDateTime;
  end: GoogleCivilDateTime;
}

export interface GoogleInterval {
  startTime?: string;
  endTime?: string;
}

/** ObservationTimeInterval and SessionTimeInterval share this shape. */
export interface GoogleObservedInterval {
  startTime?: string;
  endTime?: string;
  startUtcOffset?: string;
  endUtcOffset?: string;
  civilStartTime?: GoogleCivilDateTime;
  civilEndTime?: GoogleCivilDateTime;
}

export interface GoogleSampleTime {
  physicalTime?: string;
  utcOffset?: string;
  civilTime?: GoogleCivilDateTime;
}

export interface GoogleDevice {
  displayName?: string;
  manufacturer?: string;
  formFactor?: string;
}

export interface GoogleDataSource {
  recordingMethod?: string;
  platform?: string;
  device?: GoogleDevice;
  application?: { packageName?: string; googleWebClientId?: string; webClientId?: string };
}

export interface GoogleSteps {
  interval?: GoogleObservedInterval;
  count?: string;
}

export interface GoogleHeartRate {
  sampleTime?: GoogleSampleTime;
  beatsPerMinute?: string;
  metadata?: { motionContext?: string; sensorLocation?: string };
}

export interface GoogleDailyRestingHeartRate {
  date?: GoogleDate;
  beatsPerMinute?: string;
  dailyRestingHeartRateMetadata?: { calculationMethod?: string };
}

export interface GoogleDailyVo2Max {
  date?: GoogleDate;
  vo2Max?: number;
  cardioFitnessLevel?: string;
  estimated?: boolean;
  vo2MaxCovariance?: number;
}

export interface GoogleDailyHeartRateVariability {
  date?: GoogleDate;
  averageHeartRateVariabilityMilliseconds?: number;
  deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds?: number;
  nonRemHeartRateBeatsPerMinute?: string;
  entropy?: number;
}

export type GoogleSleepStageType =
  "SLEEP_STAGE_TYPE_UNSPECIFIED" | "AWAKE" | "LIGHT" | "DEEP" | "REM" | "ASLEEP" | "RESTLESS";

export interface GoogleSleepStage {
  type?: GoogleSleepStageType;
  startTime?: string;
  endTime?: string;
  startUtcOffset?: string;
  endUtcOffset?: string;
  createTime?: string;
  updateTime?: string;
}

export interface GoogleSleep {
  interval?: GoogleObservedInterval;
  type?: "SLEEP_TYPE_UNSPECIFIED" | "CLASSIC" | "STAGES";
  stages?: GoogleSleepStage[];
  shortAwakenings?: GoogleSleepStage[];
  outOfBedSegments?: GoogleSleepStage[];
  metadata?: {
    externalId?: string;
    stagesStatus?: string;
    mainSleep?: boolean;
    manuallyEdited?: boolean;
    processed?: boolean;
    nap?: boolean;
  };
  summary?: {
    minutesInSleepPeriod?: string;
    minutesAfterWakeUp?: string;
    minutesToFallAsleep?: string;
    minutesAsleep?: string;
    minutesAwake?: string;
    stagesSummary?: Array<{ type?: GoogleSleepStageType; minutes?: string; count?: string }>;
  };
  createTime?: string;
  updateTime?: string;
}

export interface GoogleMetricsSummary {
  caloriesKcal?: number;
  distanceMillimeters?: number;
  steps?: string;
  averageHeartRateBeatsPerMinute?: string;
  activeZoneMinutes?: string;
  elevationGainMillimeters?: number;
  averageSpeedMillimetersPerSecond?: number;
  averagePaceSecondsPerMeter?: number;
  runVo2Max?: number;
  totalSwimLengths?: number;
  heartRateZoneDurations?: {
    lightTime?: string;
    moderateTime?: string;
    vigorousTime?: string;
    peakTime?: string;
  };
}

export interface GoogleExercise {
  interval?: GoogleObservedInterval;
  exerciseType?: string;
  displayName?: string;
  activeDuration?: string;
  metricsSummary?: GoogleMetricsSummary;
  exerciseMetadata?: { hasGps?: boolean; poolLengthMillimeters?: string };
  notes?: string;
  createTime?: string;
  updateTime?: string;
}

/** A data point. Exactly one data-type field is set, named after the data type in camelCase. */
export interface GoogleDataPoint {
  name?: string;
  dataSource?: GoogleDataSource;
  steps?: GoogleSteps;
  heartRate?: GoogleHeartRate;
  dailyRestingHeartRate?: GoogleDailyRestingHeartRate;
  dailyHeartRateVariability?: GoogleDailyHeartRateVariability;
  dailyVo2Max?: GoogleDailyVo2Max;
  sleep?: GoogleSleep;
  exercise?: GoogleExercise;
  [dataType: string]: unknown;
}

export interface GoogleListDataPointsResponse {
  dataPoints?: GoogleDataPoint[];
  nextPageToken?: string;
}

export interface GoogleRollupValues {
  steps?: { countSum?: string };
  distance?: { millimetersSum?: string };
  activeEnergyBurned?: { kcalSum?: number };
  totalCalories?: { kcalSum?: number };
  heartRate?: {
    beatsPerMinuteAvg?: number;
    beatsPerMinuteMin?: number;
    beatsPerMinuteMax?: number;
  };
  activeZoneMinutes?: {
    sumInFatBurnHeartZone?: string;
    sumInCardioHeartZone?: string;
    sumInPeakHeartZone?: string;
  };
  [rollupType: string]: unknown;
}

export interface GoogleRollupDataPoint extends GoogleRollupValues {
  startTime?: string;
  endTime?: string;
}

export interface GoogleDailyRollupDataPoint extends GoogleRollupValues {
  civilStartTime?: GoogleCivilDateTime;
  civilEndTime?: GoogleCivilDateTime;
}

export interface GoogleRollUpRequest {
  range: GoogleInterval;
  windowSize: string;
  pageSize?: number;
  pageToken?: string;
  dataSourceFamily?: string;
}

export interface GoogleRollUpResponse {
  rollupDataPoints?: GoogleRollupDataPoint[];
  nextPageToken?: string;
}

export interface GoogleDailyRollUpRequest {
  range: GoogleCivilTimeInterval;
  windowSizeDays?: number;
  pageSize?: number;
  pageToken?: string;
  dataSourceFamily?: string;
}

export interface GoogleDailyRollUpResponse {
  rollupDataPoints?: GoogleDailyRollupDataPoint[];
  nextPageToken?: string;
}

export interface GoogleIdentity {
  name?: string;
  healthUserId?: string;
  legacyUserId?: string;
}

/** The error body Google APIs return (google.rpc.Status wrapped in `error`). */
export interface GoogleErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      "@type"?: string;
      reason?: string;
      domain?: string;
      metadata?: Record<string, string>;
    }>;
  };
}

/** Google's OAuth 2.0 token endpoint response. */
export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}
