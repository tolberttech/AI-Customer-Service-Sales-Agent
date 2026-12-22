"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const axis = { stroke: "var(--muted-foreground)", fontSize: 12, tickLine: false, axisLine: false } as const;
const tooltip = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--popover-foreground)", fontSize: 13 }, labelStyle: { color: "var(--muted-foreground)" }, itemStyle: { color: "var(--popover-foreground)" } };
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

export function ActivityChart({ data }: { data: { day: string; conversations: number; leads: number }[] }) {
  return (
    <figure>
      <div className="mb-3 flex gap-5 text-sm" aria-hidden><span className="flex items-center gap-2"><i className="h-0.5 w-4 bg-chart-1" />Conversations</span><span className="flex items-center gap-2"><i className="h-0.5 w-4 bg-chart-2" />Leads</span></div>
      <div className="h-64" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart accessibilityLayer={false} data={data} margin={{ left: -24, right: 8, top: 4 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={32} {...axis} />
            <YAxis allowDecimals={false} {...axis} />
            <Tooltip {...tooltip} labelFormatter={(d) => shortDay(String(d))} cursor={{ stroke: "var(--input)" }} />
            <Line dataKey="conversations" name="Conversations" stroke="var(--chart-1)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
            <Line dataKey="leads" name="Leads" stroke="var(--chart-2)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <div className="mt-2 max-h-60 overflow-auto"><table className="tabular w-full"><thead><tr className="text-left text-muted-foreground"><th>Day</th><th>Conversations</th><th>Leads</th></tr></thead><tbody>{data.map((d) => <tr key={d.day}><td>{d.day}</td><td>{d.conversations}</td><td>{d.leads}</td></tr>)}</tbody></table></div>
      </details>
    </figure>
  );
}

/** Single-series bars; every value is printed, so no tooltip or table is needed to read it. */
export function RankBars({ data, empty }: { data: { name: string; count: number }[]; empty: string }) {
  if (!data.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...data.map((d) => d.count));
  return (
    <ul className="space-y-3">
      {data.map((d) => (
        <li key={d.name} className="text-sm">
          <div className="flex justify-between gap-3"><span className="min-w-0 break-words first-letter:uppercase">{d.name}</span><span className="tabular text-muted-foreground">{d.count}</span></div>
          <div className="mt-1 h-2 rounded-r bg-muted" aria-hidden><div className="h-2 rounded-r bg-chart-1" style={{ width: `${(d.count / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

export function ColumnChart({ data, unit }: { data: { name: string; value: number }[]; unit: string }) {
  return (
    <div className="h-56" role="img" aria-label={data.map((d) => `${d.name}: ${unit}${d.value}`).join(", ")}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart accessibilityLayer={false} data={data} margin={{ left: -8, right: 8, top: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="name" minTickGap={16} {...axis} /><YAxis {...axis} tickFormatter={(v) => `${unit}${v}`} />
          <Tooltip {...tooltip} formatter={(v) => `${unit}${v}`} cursor={{ fill: "var(--muted)" }} />
          <Bar dataKey="value" name="Total" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
