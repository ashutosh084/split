"use client";

interface Props {
  userId: string;
  userName: string;
  amountOwed: string;
  splitMode: "equal" | "custom";
  isSelf: boolean;
  isSelected: boolean;
  isPayer: boolean;
  onToggle: () => void;
  onSelectPayer: () => void;
  onAmountChange: (value: string) => void;
}

/**
 * Single split participant row.
 * - Self row: always visible with checkbox + "(you)"; amount shown only when selected.
 * - Friend row: shown only when selected, with "✕" to remove.
 * - Payer selector: tactical button to designate this user as the one who paid.
 */
export function SplitRow({
  userId,
  userName,
  amountOwed,
  splitMode,
  isSelf,
  isSelected,
  isPayer,
  onToggle,
  onSelectPayer,
  onAmountChange,
}: Props) {
  return (
    <div
      key={userId}
      className={`split-row ${isSelected ? "split-row-selected" : "split-row-unselected"}`}
      onClick={onToggle}
    >
      {isSelf ? (
        <>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggle}
            className="rounded accent-tac-accent"
          />
          <span className="text-xs flex-1 font-mono truncate">
            {userName}{" "}
            <span className="text-[10px] text-tac-accent font-mono ml-1">
              (you)
            </span>
          </span>
        </>
      ) : (
        <>
          <span className="text-[10px] text-tac-accent font-mono mr-1 cursor-pointer select-none">
            ✕
          </span>
          <span className="text-xs flex-1 font-mono truncate">{userName}</span>
        </>
      )}

      {/* Custom Tactical Payer Selector */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelectPayer();
        }}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[9px] uppercase tracking-wider font-mono border rounded transition-all duration-150 select-none ${
          isPayer
            ? "bg-tac-accent/20 border-tac-accent text-tac-accent font-bold shadow-[0_0_8px_rgb(var(--tac-accent)/0.25)]"
            : "bg-tac-bg/60 border-tac-border/80 text-tac-dim hover:text-tac-primary hover:border-tac-border hover:bg-tac-surface"
        }`}
        title={isPayer ? "This user paid the expense" : "Click to set as payer"}
      >
        <span
          className={`inline-block w-2 h-2 rounded-full border transition-all ${
            isPayer
              ? "bg-tac-accent border-tac-accent shadow-[0_0_4px_rgb(var(--tac-accent))]"
              : "border-tac-dim/60 bg-transparent"
          }`}
        />
        <span>{isPayer ? "PAID BY" : "PAYER"}</span>
      </button>

      {isSelected && (
        <input
          type="number"
          step="0.01"
          min="0.01"
          className={`input-tactical w-24 text-[10px] py-1 ${splitMode === "equal" ? "opacity-60" : ""}`}
          value={amountOwed}
          onChange={(e) => {
            e.stopPropagation();
            onAmountChange(e.target.value);
          }}
          onClick={(e) => e.stopPropagation()}
          placeholder="0.00"
          readOnly={splitMode === "equal"}
          required
        />
      )}
    </div>
  );
}
