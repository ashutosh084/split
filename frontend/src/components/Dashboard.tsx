"use client";

import { useState } from "react";
import type { DashboardData } from "@/lib/api";
import { BalanceDrilldownModal } from "./BalanceDrilldownModal";
import { useTheme } from "./ThemeProvider";

interface Props {
  data: DashboardData;
  currentUserId?: string;
  onSettled?: () => void;
}

/** Safely format a number to 2 decimal places, even for absurdly large values */
function fmt(n: number): string {
  if (!isFinite(n)) return "₹0.00";
  if (n > 1e15 || n < -1e15) return "₹0.00";
  return `₹${n.toFixed(2)}`;
}

export function Dashboard({ data, currentUserId, onSettled }: Props) {
  const { theme } = useTheme();
  const [drilldown, setDrilldown] = useState<{
    open: boolean;
    type: string;
    title: string;
  } | null>(null);

  const stats = [
    {
      type: "total_spent",
      label: "Total Spent",
      value: fmt(data.totalSpent),
      color: "text-tac-primary",
    },
    {
      type: "i_owe",
      label: "You Owe",
      value: fmt(data.iOwe),
      color: "text-red-400",
    },
    {
      type: "others_owe",
      label: "You Are Owed",
      value: fmt(data.othersOweMe),
      color: "text-tac-accent",
    },
    {
      type: "net",
      label: "Net Balance",
      value: `${data.netBalance >= 0 ? "+" : ""}${fmt(data.netBalance).replace("₹", "")}`,
      color: data.netBalance >= 0 ? "text-tac-accent" : "text-red-400",
    },
  ];

  return (
    <div>
      <h2 className="text-sm uppercase tracking-[0.3em] text-tac-muted font-mono mb-4 border-b border-tac-border pb-3">
        {theme === "material-you" ? "Dashboard" : "[ Dashboard ]"}
      </h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            onClick={() =>
              setDrilldown({
                open: true,
                type: stat.type,
                title: stat.label,
              })
            }
            className="stat-card cursor-pointer hover:border-tac-primary/80 transition-all group flex flex-col justify-between"
            role="button"
            tabIndex={0}
            title="Click to view itemized breakdown"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                setDrilldown({
                  open: true,
                  type: stat.type,
                  title: stat.label,
                });
              }
            }}
          >
            <div>
              <p className="stat-label">{stat.label}</p>
              <p className={`stat-value ${stat.color} mt-1`}>{stat.value}</p>
            </div>
            <div className="flex justify-end mt-2 pt-1.5 border-t border-tac-border/40">
              <span className="text-[10px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
                {theme === "material-you" ? "Details" : "[ DETAILS ]"}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Quick summary */}
      <div className="card-tactical mt-4">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-3 border-b border-tac-border pb-2">
          {theme === "material-you" ? "Summary" : "[ Summary ]"}
        </h3>
        {data.iOwe === 0 && data.othersOweMe === 0 ? (
          <p className="text-xs text-tac-dim font-mono">
            You&apos;re all settled up! 🎉
          </p>
        ) : data.iOwe > 0 && data.othersOweMe > 0 ? (
          <p className="text-xs text-tac-muted font-mono">
            You owe{" "}
            <span className="font-bold text-red-400">
              ₹{data.iOwe.toFixed(2)}
            </span>{" "}
            and are owed{" "}
            <span className="font-bold text-tac-accent">
              ₹{data.othersOweMe.toFixed(2)}
            </span>
            .
            {data.netBalance > 0
              ? ` Overall, you're in the green by ${fmt(data.netBalance)}.`
              : ` Overall, you're in the red by ${fmt(Math.abs(data.netBalance))}.`}
          </p>
        ) : data.iOwe > 0 ? (
          <p className="text-xs text-tac-muted font-mono">
            You owe{" "}
            <span className="font-bold text-red-400">
              ₹{data.iOwe.toFixed(2)}
            </span>
            . Time to settle up!
          </p>
        ) : (
          <p className="text-xs text-tac-muted font-mono">
            You&apos;re owed{" "}
            <span className="font-bold text-tac-accent">
              ₹{data.othersOweMe.toFixed(2)}
            </span>
            .
          </p>
        )}
      </div>

      {/* Balance Drilldown Modal */}
      {drilldown?.open && (
        <BalanceDrilldownModal
          open={drilldown.open}
          onClose={() => setDrilldown(null)}
          title={drilldown.title}
          type={drilldown.type}
          currentUserId={currentUserId || ""}
          onSettled={onSettled}
        />
      )}
    </div>
  );
}
