import { Box, SimpleGrid, Stack, Text, UnstyledButton } from "@/ui";

export const QUICK_COLORS = [
  { name: "Red", hex: "#DC2626" },
  { name: "Blue", hex: "#2563EB" },
  { name: "Green", hex: "#16A34A" },
  { name: "Yellow", hex: "#EAB308" },
] as const;

export const QUICK_SHAPES = ["Circle", "Square", "Triangle", "Star"] as const;

export function ShapeGlyph({
  shape,
  color = "currentColor",
  size = 24,
}: {
  shape: string;
  color?: string;
  size?: number;
}) {
  switch (shape) {
    case "Circle":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case "Square":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
        </svg>
      );
    case "Triangle":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <polygon points="12,3 21,20 3,20" />
        </svg>
      );
    case "Star":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" />
        </svg>
      );
    default:
      return null;
  }
}

export function QuickTapSelector({
  color,
  shape,
  onChangeColor,
  onChangeShape,
}: {
  color: string;
  shape: string;
  onChangeColor: (next: string) => void;
  onChangeShape: (next: string) => void;
}) {
  const activeHex = QUICK_COLORS.find((c) => c.name === color)?.hex || "#2563EB";

  return (
    <SimpleGrid cols={2} spacing="md">
      <Box>
        <Text size="xs" fw={600} c="dimmed" mb={6}>
          Color
        </Text>
        <SimpleGrid cols={2} spacing="xs" maw={140}>
          {QUICK_COLORS.map((c) => {
            const selected = color === c.name;
            return (
              <UnstyledButton
                key={c.name}
                type="button"
                aria-label={c.name}
                onClick={() => onChangeColor(c.name)}
                style={{
                  aspectRatio: "1 / 1",
                  width: "100%",
                  borderRadius: "var(--mantine-radius-default)",
                  backgroundColor: c.hex,
                  border: selected
                    ? "3px solid var(--mantine-color-text)"
                    : "2px solid transparent",
                  boxShadow: selected ? "0 0 0 2px var(--mantine-color-body) inset" : "none",
                }}
              />
            );
          })}
        </SimpleGrid>
      </Box>

      <Box>
        <Text size="xs" fw={600} c="dimmed" mb={6}>
          Shape
        </Text>
        <SimpleGrid cols={2} spacing="xs" maw={140}>
          {QUICK_SHAPES.map((s) => {
            const selected = shape === s;
            return (
              <UnstyledButton
                key={s}
                type="button"
                aria-label={s}
                onClick={() => onChangeShape(s)}
                style={{
                  aspectRatio: "1 / 1",
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "var(--mantine-radius-default)",
                  border: selected
                    ? `2px solid ${activeHex}`
                    : "1px solid var(--mantine-color-default-border)",
                  backgroundColor: selected
                    ? "var(--mantine-color-default-hover)"
                    : "transparent",
                }}
              >
                <ShapeGlyph shape={s} color={selected ? activeHex : "currentColor"} size={24} />
              </UnstyledButton>
            );
          })}
        </SimpleGrid>
      </Box>
    </SimpleGrid>
  );
}
