import React from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { Button, Menu } from "@mantine/core";

export interface TableSplitButtonProps {
  /** Primary button label (e.g. "Preview", "View", "Edit", "Open") */
  label: string;
  /** Handler for clicking the primary button */
  onClick: () => void;
  /** Optional dropdown menu items; when omitted, renders a single button at the exact same height */
  children?: React.ReactNode;
  /** Optional disabled state for the primary button */
  disabled?: boolean;
  /** Optional loading state for the primary button */
  loading?: boolean;
  /** Optional leftSection icon for the primary button */
  leftSection?: React.ReactNode;
  /** Button size (defaults to "xs" for table rows) */
  size?: "xs" | "sm";
}

/**
 * Standard Orbit Table Split Action Button (`variant="default"`, `size="xs"` = 30px height).
 * Renders as a Split Button when `children` are provided, or a single button at the same height.
 */
export function TableSplitButton({
  label,
  onClick,
  children,
  disabled,
  loading,
  leftSection,
  size = "xs",
}: TableSplitButtonProps) {
  const hasMenu = React.Children.toArray(children).filter(Boolean).length > 0;

  if (!hasMenu) {
    return (
      <Button
        size={size}
        variant="default"
        leftSection={leftSection}
        onClick={onClick}
        disabled={disabled}
        loading={loading}
      >
        {label}
      </Button>
    );
  }

  return (
    <Button.Group>
      <Button
        size={size}
        variant="default"
        leftSection={leftSection}
        onClick={onClick}
        disabled={disabled}
        loading={loading}
      >
        {label}
      </Button>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Button size={size} variant="default" px={6} aria-label={`${label} actions`}>
            <IconChevronDown size={14} stroke={1.6} />
          </Button>
        </Menu.Target>
        <Menu.Dropdown>{children}</Menu.Dropdown>
      </Menu>
    </Button.Group>
  );
}
