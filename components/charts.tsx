"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { monthName } from "@/lib/dates";
import { formatBRL, cents } from "@/lib/money";

export function MoneyChart({ rows }: { rows: { month: string; vendido: number; recebido: number }[] }) {
  const data = rows.map((row) => ({
    month: row.month.slice(5),
    vendido: row.vendido / 100,
    recebido: row.recebido / 100,
  }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid stroke="#E2E8F0" vertical={false} />
          <XAxis dataKey="month" tick={{ fill: "#64748B", fontSize: 12 }} />
          <YAxis tick={{ fill: "#64748B", fontSize: 12 }} />
          <Tooltip formatter={(value) => formatBRL(cents(Math.round(Number(value) * 100)))} />
          <Bar dataKey="vendido" fill="#94A3B8" radius={4} />
          <Bar dataKey="recebido" fill="#0F766E" radius={4} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PlatformChart({ rows }: { rows: { month: string; mensalidades: number; margem: number }[] }) {
  const data = rows.map((row) => ({ month: `${monthName(`${row.month}-01`).slice(0, 3)}/${row.month.slice(2, 4)}`, mensalidades: row.mensalidades / 100, margem: row.margem / 100 }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid stroke="#E2E8F0" vertical={false} />
          <XAxis dataKey="month" tick={{ fill: "#64748B", fontSize: 12 }} />
          <YAxis tick={{ fill: "#64748B", fontSize: 12 }} />
          <Tooltip formatter={(value) => formatBRL(cents(Math.round(Number(value) * 100)))} />
          <Bar dataKey="mensalidades" name="Mensalidades" stackId="receita" fill="#0F766E" />
          <Bar dataKey="margem" name="Margem" stackId="receita" fill="#94A3B8" radius={[4, 4, 0, 0]} />
          <Legend wrapperStyle={{ fontSize: 13 }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
