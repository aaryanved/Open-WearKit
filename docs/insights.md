# Insights

Raw daily numbers say what happened. Insights add context: each compares a person with their own
recent history, so "62 bpm" becomes "resting heart rate is above your normal range". This page
explains how each insight is calculated, what it needs, and the research behind it.

Insights are wellness information, not medical advice, and WearKit never presents them as a
diagnosis.

```ts
const insights = await wearkit.user(userId).getInsights(); // today, in the configured time zone
const insights = await wearkit.user(userId).getInsights({ date: "2026-12-07", age: 34 });

// Or from data you already have, with no requests:
import { computeInsights } from "wearkit";
const insights = computeInsights({ days, sleep, heartRate, steps, timeZone: "America/Toronto" });

// From WearKit Cloud, with an API key:
const insights = await createWearKitClient().getInsights();
```

`getInsights` reads the 60 days before the date (daily summaries; daily heart rate for the last 14
only), the last 14 days of sleep sessions, 7 days of hourly heart rate, and the day's steps by
minute. That is around 20 requests to Google and can take several seconds, mostly Google's heart
rate rollup, so cache the result. Each insight only uses metrics the user granted, or that an API
key may read.

## Statuses

Every insight is an `InsightResult`, like the metrics in a `DailySummary`:

| Status           | Meaning                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| `available`      | Calculated. `value` holds the result.                                     |
| `calibrating`    | Not enough history yet: `daysAvailable` of `daysRequired` days with data. |
| `no_data`        | The data it needs wasn't recorded.                                        |
| `not_authorized` | The data it needs wasn't shared.                                          |

Baselines use the median and a median-based spread where they can, so a few sick or sleepless days
don't shift what "normal" means.

## Recovery (`readiness`)

Whether the body looks recovered, from three signals:

- **Heart rate variability.** The 7-day average of ln(RMSSD) against a 60-day baseline. The normal
  range is the baseline ± 0.5 standard deviations, the "smallest worthwhile change" used in
  HRV-guided training. Changes inside it are normal day-to-day noise. Averaging over a week and
  using the log follow the Australian Institute of Sport's HRV guidelines and Plews et al.
- **Resting heart rate.** The day's value against the 60-day median ± one robust standard deviation.
  Higher than usual is a strain signal.
- **Sleep.** Last night's sleep against the usual amount.

The state is `low` when two or more signals are off (HRV below normal, resting heart rate above
normal, short sleep), `high` when HRV is above normal and nothing is off, and `normal` otherwise.
WearKit reports the parts as well as the whole, and doesn't invent a 0–100 score: HRV has no
population norm, so only the comparison with yourself means something.

Needs 14 days of HRV or resting heart rate history.

## Resting heart rate trend (`restingHeartRateAlert`)

A sustained rise in resting heart rate. The last 14 days are compared with a baseline from the 46
days before them using a one-sided cumulative sum (CUSUM, slack 0.5 standard deviations): small rises
add up over days, single noisy days don't.

- `alert`: the sum crossed 4 and today is at least one standard deviation above baseline.
- `watch`: the sum crossed 2, or today is two standard deviations above baseline.
- `none`: otherwise.

Smartwatch studies have detected infections, including COVID-19, from rises like this before
symptoms (Mishra et al. 2020). WearKit only says the value is unusual for the person.

Google reports a day's resting heart rate after the night's sleep, so until today's value arrives
the trend uses yesterday's. Needs 21 days of resting heart rate before the last 14.

## Training load (`trainingLoad`)

Banister's fitness-fatigue model. Each workout scores a training impulse (TRIMP): active minutes ×
the share of heart rate reserve used, `(average − resting) / (maximum − resting)`. This is the
simple form, without the sex-specific weighting, because WearKit doesn't know the person's sex.

Daily loads are smoothed with exponentially weighted moving averages: 7 days for fatigue
(`acuteLoad`) and 28 days for fitness (`chronicLoad`). A review of acute:chronic workload methods
found they model the decay of training effects better than rolling sums. `form` is fitness minus
fatigue, and `ratio` is fatigue divided by fitness. The status is `above_usual` above 1.3 and `below_usual` under 0.8.
Whether that ratio predicts injury is disputed, so WearKit only calls it heavier or lighter than
usual.

- Resting heart rate is the median of the period.
- Maximum heart rate is `maxHeartRate` if given, else `208 − 0.7 × age` (Tanaka) if `age` is given,
  else the highest heart rate seen in the last 14 days, from at least 7 days of data (which can
  underestimate it).
- Workouts without an average heart rate can't be scored and are counted in `unscoredSessions`.

Needs 28 days with data.

## Cardio fitness (`cardioFitness`)

Google's own VO2 max estimate (the `vo2Max` metric), its fitness level, and the change since about a
month ago. WearKit doesn't estimate VO2 max itself: formulas from heart rate alone, such as
`15.3 × maximum / resting` (Uth et al. 2004), have errors of around 8% when maximum heart rate is
estimated from age, and Google's estimate uses more information.

## Sleep regularity (`sleepRegularity`)

The Sleep Regularity Index (Phillips et al. 2017): the chance of being in the same state, asleep or
awake, at two moments 24 hours apart, scaled from -100 to 100. 100 means sleeping and waking at
exactly the same times every day. In UK Biobank, sleep regularity predicted mortality more strongly
than sleep duration (Windred et al. 2024; Cribb et al. 2023).

WearKit uses every sleep session of the last 14 days, including naps, minute by minute. Days without
any sleep data are left out, so a night without the tracker doesn't count as a sleepless one.

Needs 7 days with sleep.

## Sleep schedule (`sleepTiming`)

Average bedtime, wake time, and midpoint of the main sleep over the last 28 days, with how much
bedtime and wake time vary. Also social jetlag (Wittmann et al. 2006): how much later the middle of
sleep falls on free days (nights before Saturday and Sunday) than on work days.

Needs 3 nights; social jetlag needs 2 free nights and 3 work nights.

## Sleep debt (`sleepDebt`)

Sleep owed over the last 14 nights: the sum of need minus actual sleep, where extra sleep pays debt
back. The need is `sleepNeedMinutes` if given, else the median sleep on free nights when there are
at least four (people tend to sleep to need without an alarm), else 8 hours.

Needs 5 nights.

## Daily heart rhythm (`heartRateRhythm`)

A 24-hour cosinor fit to hourly heart rate over the last week: least squares on
`bpm = M + b·cos(ωt) + c·sin(ωt)`, with `t` the local clock time. It gives the rhythm-adjusted daily
average (MESOR), the swing between day and night (amplitude), when heart rate is highest
(acrophase) and lowest, and how much of the variation the curve explains (`fit`). Researchers have
studied circadian rhythm this way in large Fitbit cohorts.

Needs 3 days and 18 different hours of the day.

## Walking cadence (`cadence`)

From the day's steps by minute: the busiest minute, the average of the 30 busiest minutes (not
necessarily in a row), and minutes at 100 to 129 steps a minute (about moderate intensity) and 130 or
more (about vigorous) (Tudor-Locke et al. 2018). The thresholds are for adults and are less exact for
older adults.

## Steps against the evidence (`steps`)

Only with `age`. Average daily steps over the last week against the range where the mortality benefit
of more steps levels off (Paluch et al. 2022): 6,000 to 8,000 a day at 60 and over, 8,000 to 10,000
under 60.

## Sources

- Australian Institute of Sport, [HRV best-practice guidelines](https://www.ais.gov.au/__data/assets/pdf_file/0013/1130260/HRV-BPG_FINAL.pdf)
- Plews et al. 2012, [HRV in trained athletes](https://pubmed.ncbi.nlm.nih.gov/22367011/);
  Buchheit 2014, [monitoring training status with HR measures](https://pmc.ncbi.nlm.nih.gov/articles/PMC3936188)
- Banister's fitness-fatigue model, [review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6041726);
  acute:chronic workload and EWMA, [review](https://pmc.ncbi.nlm.nih.gov/articles/PMC9012875)
- Mishra et al. 2020, [pre-symptomatic detection of COVID-19 from smartwatch data](https://www.nature.com/articles/s41551-020-00640-6)
- Phillips et al. 2017 (Sleep Regularity Index); Windred et al. 2024,
  [sleep regularity and mortality](https://pmc.ncbi.nlm.nih.gov/articles/PMC10782501);
  Cribb et al. 2023, [eLife](https://elifesciences.org/articles/88359v1)
- Wittmann et al. 2006, [social jetlag](https://pubmed.ncbi.nlm.nih.gov/16687322/)
- Tudor-Locke et al. 2018, [walking cadence and intensity](https://pubmed.ncbi.nlm.nih.gov/29858465/)
- Paluch et al. 2022, [daily steps and mortality](https://pubmed.ncbi.nlm.nih.gov/35247352/)
- Uth et al. 2004, [VO2 max from the heart rate ratio](https://link.springer.com/doi/10.1007/s00421-003-0988-y)
- Google Research, [circadian rhythm of heart rate and activity](https://research.google/pubs/circadian-rhythm-of-heart-rate-and-activity-a-cross-sectional-study/)
