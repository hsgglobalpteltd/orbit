import { Anchor, createTheme, NavLink, Tooltip, type MantineColorsTuple } from "@mantine/core";

/**
 * Official HSG Global forest-green palette anchored on #1C2818.
 */
const hsg: MantineColorsTuple = [
  "#f2f5f0",
  "#e2e8de",
  "#c4d0bd",
  "#a3b798",
  "#859f77",
  "#6b875d",
  "#546e48",
  "#3d5234",
  "#1c2818",
  "#131c10",
];

/**
 * Pure Mantine theme with automatic Light & Dark mode compatibility.
 * Universal corner radius is controlled by `defaultRadius` (--mantine-radius-default).
 */
export const theme = createTheme({
  primaryColor: "hsg",
  primaryShade: { light: 8, dark: 5 },
  colors: { hsg },
  defaultRadius: "md",
  fontFamily:
    'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  headings: {
    fontFamily:
      'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    fontWeight: "600",
  },
  components: {
    NavLink: NavLink.extend({
      styles: {
        root: {
          borderRadius: "var(--mantine-radius-default)",
        },
      },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: {
        fz: "xs",
        px: 8,
        py: 3,
      },
    }),
    Anchor: Anchor.extend({
      defaultProps: {
        underline: "never",
      },
    }),
  },
});
