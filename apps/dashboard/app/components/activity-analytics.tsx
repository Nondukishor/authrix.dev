"use client";

import { useText } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


export type DailyActivity = {
  day: string;
  daily_active_users: number;
  signups: number;
  failed_logins: number;
};
export type RetentionCohort = {
  cohort: string;
  signups: number;
  day_1_percent: number | null;
  day_7_percent: number | null;
};
export type ActivityAnalyticsData = { daily: DailyActivity[]; retention: RetentionCohort[] };

const pointX = (index: number, length: number) => 40 + (length <= 1 ? 0 : index * 520 / (length - 1));
const pointY = (value: number, max: number) => 150 - value / max * 126;
const labelDate = (date: string, locale: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" });

function MetricChart({ title, description, labels, series, percent = false }: {
  title: string;
  description: string;
  labels: string[];
  series: { name: string; values: (number | null)[]; color: string }[];
  percent?: boolean;
}) {
  const tx = useText();

  const all = series.flatMap(item => item.values.filter((value): value is number => value !== null));
  const max = percent ? 100 : Math.max(1, ...all);
  const ticks = percent ? [0, 50, 100] : [0, Math.ceil(max / 2), max];
  const lastLabel = labels.length ? labelDate(labels.at(-1)!, tx.locale) : "";
  return <Box component="article" sx={{"minWidth":0,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2}}>
    <Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{tx(title)}</Box>
    <Box component="p" sx={{"mt":0.5,"minHeight":5,"fontSize":"0.75rem","color":identityColors.muted}}>{tx(description)}</Box>
    {!labels.length ? <Box component="p" sx={{"py":4,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("No chart data yet.")}</Box> : <>
      <Box component="svg" sx={{"mt":1,"display":"block","width":"100%","overflow":"visible"}} viewBox="0 0 600 190" role="img" aria-label={tx(`${title}; ${description}`)}>
        <title>{tx(title)}</title><desc>{tx(description)}</desc>
        {ticks.map((tick, index) => {
          const y = pointY(tick, max);
          return <g key={`${tick}-${index}`}><line x1="40" x2="560" y1={y} y2={y} stroke={identityColors.border} />
            <text x="34" y={y + 4} textAnchor="end" fontSize="10" fill={identityColors.muted}>{percent ? `${tick}%` : tick}</text></g>;
        })}
        <line x1="40" x2="560" y1="150" y2="150" stroke={identityColors.muted} />
        {series.map(item => {
          const points = item.values.map((value, index) => value === null ? null : `${pointX(index, labels.length)},${pointY(value, max)}`);
          const segments: string[] = [];
          let segment: string[] = [];
          for (const point of points) { if (point === null) { if (segment.length) segments.push(segment.join(" ")); segment = []; } else segment.push(point); }
          if (segment.length) segments.push(segment.join(" "));
          return <g key={tx(item.name)}>
            {segments.map((line, index) => <polyline key={index} points={line} fill="none" stroke={item.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />)}
            {item.values.map((value, index) => value === null ? null : <circle key={index} cx={pointX(index, labels.length)} cy={pointY(value, max)} r="3" fill={item.color}><title>{`${labels[index]}: ${value}${percent ? "%" : ""}`}</title></circle>)}
          </g>;
        })}
        {[0, Math.floor((labels.length - 1) / 2), labels.length - 1].filter((value, index, values) => values.indexOf(value) === index).map(index => <text key={index} x={pointX(index, labels.length)} y="173" textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"} fontSize="10" fill={identityColors.muted}>{labelDate(labels[index], tx.locale)}</text>)}
      </Box>
      <Box component="div" sx={{"mt":1,"display":"flex","flexWrap":"wrap","columnGap":2,"rowGap":0.5,"fontSize":"0.75rem"}}>
        {series.map(item => <Box component="span" key={tx(item.name)} sx={{"display":"inline-flex","alignItems":"center","gap":1}}><Box component="span" aria-hidden="true" sx={{"height":1.25,"width":1.25,"borderRadius":"9999px"}} style={{ backgroundColor: item.color }} />{tx(item.name)}</Box>)}
      </Box>
      <Box component="details" sx={{"mt":1.5,"fontSize":"0.75rem"}}>
        <Box component="summary" sx={{"minHeight":4,"cursor":"pointer","alignContent":"center","fontWeight":500,"color":identityColors.primary}}>{tx("View chart data table")}</Box>
        <Box component="div" sx={{"mt":1,"overflowX":"auto"}}><Box component="table" sx={{"width":"100%","textAlign":"left"}}><Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx(title)} {tx("data")}</Box>
          <thead><tr><Box component="th" scope="col" sx={{"py":0.5,"pr":1.5}}>{tx("Date")}</Box>{series.map(item => <Box component="th" scope="col" key={tx(item.name)} sx={{"px":1,"py":0.5}}>{tx(item.name)}</Box>)}</tr></thead>
          <tbody>{labels.map((label, index) => <Box component="tr" key={label} sx={{"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border}}><Box component="th" scope="row" sx={{"py":0.5,"pr":1.5,"fontWeight":400}}>{tx(label)}</Box>{series.map(item => <Box component="td" key={tx(item.name)} sx={{"px":1,"py":0.5}}>{item.values[index] === null ? tx("—") : `${item.values[index]}${percent ? "%" : ""}`}</Box>)}</Box>)}</tbody>
        </Box></Box>
      </Box>
      <Box component="span" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx("Latest date: ")}{lastLabel}</Box>
    </>}
  </Box>;
}

export function ActivityAnalytics({ data, error }: { data: ActivityAnalyticsData | null; error: string }) {
  const tx = useText();

  if (error) return <Box component="p" role="alert" sx={{"mt":2.5,"fontSize":"0.875rem","color":identityColors.error}}>{tx(error)}</Box>;
  if (!data) return <Box component="p" role="status" sx={{"mt":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("Loading activity analytics…")}</Box>;
  return <Box component="section" aria-labelledby="analytics-title" sx={{"mt":3.5}}>
    <Box component="h2" id="analytics-title" sx={{"fontSize":"1.125rem","fontWeight":600}}>{tx("Authentication analytics")}</Box>
    <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("Daily trends for the past 30 days, scoped to this workspace. Signup and failed-login history starts when analytics tracking was enabled.")}</Box>
    <Box component="div" sx={{"mt":2,"display":"grid","gap":2,"@media (min-width:900px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
      <MetricChart title={tx("Daily active users")} description={tx("Distinct users with at least one successful sign-in that day.")} labels={data.daily.map(row => row.day)} series={[{ name: "Active users", values: data.daily.map(row => row.daily_active_users), color: identityColors.primary }]} />
      <MetricChart title={tx("User retention")} description={tx("Share of each signup cohort that signed in on day 1 or day 7. Recent cohorts are blank until the full period passes.")} labels={data.retention.map(row => row.cohort)} percent series={[
        { name: "Day 1", values: data.retention.map(row => row.day_1_percent), color: identityColors.primary },
        { name: "Day 7", values: data.retention.map(row => row.day_7_percent), color: identityColors.warning },
      ]} />
      <MetricChart title={tx("Signups")} description={tx("New directory users created each day since tracking was enabled.")} labels={data.daily.map(row => row.day)} series={[{ name: "Signups", values: data.daily.map(row => row.signups), color: identityColors.success }]} />
      <MetricChart title={tx("Failed logins")} description={tx("Failed password authentication attempts recorded for this workspace. Locked-out requests are not counted as new attempts.")} labels={data.daily.map(row => row.day)} series={[{ name: "Failed logins", values: data.daily.map(row => row.failed_logins), color: identityColors.error }]} />
    </Box>
  </Box>;
}import { Box } from "@mui/material";

