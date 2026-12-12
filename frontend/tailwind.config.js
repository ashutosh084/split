/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        tac: {
          bg:              "rgb(var(--tac-bg) / <alpha-value>)",
          surface:         "rgb(var(--tac-surface) / <alpha-value>)",
          "surface-alt":   "rgb(var(--tac-surface-alt) / <alpha-value>)",
          border:          "rgb(var(--tac-border) / <alpha-value>)",
          "border-active": "rgb(var(--tac-border-active) / <alpha-value>)",
          primary:         "rgb(var(--tac-primary) / <alpha-value>)",
          accent:          "rgb(var(--tac-accent) / <alpha-value>)",
          bright:          "rgb(var(--tac-bright) / <alpha-value>)",
          muted:           "rgb(var(--tac-muted) / <alpha-value>)",
          dim:             "rgb(var(--tac-dim) / <alpha-value>)",
        },
      },
      fontFamily: {
        mono: ["var(--font-ui, 'Share Tech Mono')", "monospace"],
        sans: ['"Plus Jakarta Sans"', "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
