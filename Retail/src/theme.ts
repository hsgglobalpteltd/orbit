import { Anchor, createTheme } from "@mantine/core";

export const retailTheme = createTheme({
  primaryColor: "hsgGreen",
  colors: {
    hsgGreen: [
      "#f2f5f1",
      "#e2e9df",
      "#c4d2bf",
      "#a4ba9d",
      "#85a27d",
      "#668a5e",
      "#476b41",
      "#2d4728",
      "#1c2b1b",
      "#111b10",
    ],
  },
  fontFamily:
    'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  headings: {
    fontFamily:
      'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  defaultRadius: "md",
  components: {
    Anchor: Anchor.extend({
      defaultProps: {
        underline: "never",
      },
    }),
  },
});
