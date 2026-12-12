# Split — Tactical Design System & UI Reference

## 1. Core Visual Philosophy

Split employs a **tactical retro-monochrome / sci-fi military terminal** design language. All new UI features, modals, and components must adhere strictly to these patterns to preserve visual harmony.

- **Primary Colors**:
  - Background: `bg-tac-bg` (`#091208`)
  - Surfaces: `bg-tac-surface` (`#0d1f0d`), `bg-tac-surface-alt` (`#0a180a`)
  - Primary Text: `text-tac-primary` (`#84cc74`)
  - Accents / Highlights: `text-tac-accent` (`#4ade80`), `text-tac-bright` (`#a3e635`)
  - Muted / Dim: `text-tac-muted` (`#4a7a4a`), `text-tac-dim` (`#2a4a2a`)
  - Borders: `border-tac-border` (`#1a3a1a`), `border-tac-border-active` (`#2d5a2d`)
- **Typography**:
  - Font: `"Share Tech Mono"`, `monospace`
  - Text transforms: Uppercase with tracking (`tracking-[0.15em]` / `tracking-[0.2em]`)
  - Action labels wrapped in square brackets: `[ + ADD EXPENSE ]`, `[ CANCEL ]`, `[ CONFIRM ]`
- **Visual Texture**:
  - Scanline background effect (`repeating-linear-gradient` on body)
  - Card inner glows: `shadow-[inset_0_0_20px_rgba(74,222,128,0.02)]`

---

## 2. Reusable Utility Classes

| UI Element | CSS Class | Usage Example |
| :--- | :--- | :--- |
| **Primary Action Button** | `.btn-tactical-primary` | Main submit buttons, create actions |
| **Ghost / Secondary Button**| `.btn-tactical-ghost` | Back buttons, dismissals, gallery picker |
| **Destructive Button** | `.btn-tactical-danger` | Delete expense, remove member |
| **Card / Container** | `.card-tactical` | Content containers, modals, forms |
| **Form Inputs** | `.input-tactical` | Text fields, amount inputs, search bars |
| **Stat Cards** | `.stat-card`, `.stat-label`, `.stat-value` | Dashboard summaries, metrics |
| **Status Badges** | `.badge-tactical-green`, `.badge-tactical-amber`, `.badge-tactical-red` | Approval status, settlement tags |
| **Spinners / Loading** | `.spinner-tactical`, `.spinner-tactical-sm` | Loading states |
| **Split Member Rows** | `.split-row`, `.split-row-selected` | Checkbox lists for multi-user selection |

---

## 3. Sample Screen Reference

A sample screen image or UI reference is maintained in this directory (`references/`) to provide visual grounding for layout structure, spacing, contrast, and interactive states whenever developing new screens or refactoring existing ones.
