import { Chip, type ChipProps } from "@mui/material";

export type Status = "active" | "enabled" | "pending" | "planned" | "disabled" | "error" | "info";

const colors: Record<Status, ChipProps["color"]> = {
  active: "success",
  enabled: "success",
  pending: "warning",
  planned: "default",
  disabled: "default",
  error: "error",
  info: "info",
};

/** Small status badge with consistent colors across apps. */
export function StatusChip({ status, label }: { status: Status; label: string }) {
  return (
    <Chip
      size="small"
      color={colors[status]}
      variant={status === "planned" ? "outlined" : "filled"}
      label={label}
    />
  );
}
