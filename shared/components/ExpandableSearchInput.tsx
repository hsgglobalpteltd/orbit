import { useState, type ChangeEventHandler, type KeyboardEventHandler } from "react";
import { IconSearch } from "@tabler/icons-react";
import { Box, TextInput } from "@mantine/core";

export interface ExpandableSearchInputProps {
  value: string;
  onChange: ChangeEventHandler<HTMLInputElement>;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  placeholder?: string;
  collapsedWidth?: number;
  expandedWidth?: number;
  "aria-label"?: string;
}

/**
 * Compact 36x36 search icon input that expands leftward on hover, focus, or when non-empty.
 */
export function ExpandableSearchInput({
  value,
  onChange,
  onKeyDown,
  placeholder = "Search",
  collapsedWidth = 36,
  expandedWidth = 260,
  "aria-label": ariaLabel = "Search",
}: ExpandableSearchInputProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const expanded = hovered || focused || value.trim().length > 0;

  return (
    <Box
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: expanded ? expandedWidth : collapsedWidth,
        transition: "width 200ms ease",
        flexShrink: 0,
      }}
    >
      <TextInput
        aria-label={ariaLabel}
        placeholder={expanded ? placeholder : ""}
        leftSection={<IconSearch size={16} stroke={1.6} />}
        leftSectionWidth={36}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        w="100%"
        styles={{
          wrapper: {
            width: "100%",
          },
          input: {
            width: "100%",
            minWidth: 0,
            boxSizing: "border-box",
            height: 36,
            minHeight: 36,
            paddingLeft: expanded ? 36 : 34,
            paddingRight: expanded ? 12 : 0,
            cursor: expanded ? "text" : "pointer",
          },
        }}
      />
    </Box>
  );
}
