import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import type { BuyerRecord } from "@/lib/api";
import { fetchRetailSettings, updateRetailSettings } from "@/lib/warehouseApi";
import { notifyApiError } from "@/lib/notifyApiError";
import { Card, Collapse } from "@mantine/core";
import {
  Box,
  Button,
  Group,
  NumberInput,
  Select,
  Stack,
  Text,
  notifications,
} from "@/ui";

export function B2cRetailSettingsCard({ buyers }: { buyers: BuyerRecord[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [minAmount, setMinAmount] = useState<number>(100);
  const [buyerId, setBuyerId] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["retail-settings"],
    queryFn: fetchRetailSettings,
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    setMinAmount(Number(settingsQuery.data.min_order_amount ?? 100));
    setBuyerId(settingsQuery.data.b2c_buyer_id || null);
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const matched = buyers.find((b) => b.id === buyerId);
      return updateRetailSettings({
        min_order_amount: minAmount,
        b2c_buyer_id: buyerId || "",
        b2c_buyer_name: matched?.company_details?.company_name || matched?.buyer_name || "",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["retail-settings"] });
      notifications.show({
        color: "green",
        title: "Saved",
        message: "Retail Store settings updated.",
      });
    },
    onError: (err) => notifyApiError(err, "Failed to save Retail Store settings"),
  });

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group
          justify="space-between"
          align="flex-start"
          wrap="nowrap"
          style={{ cursor: "pointer" }}
          onClick={() => setOpen((v) => !v)}
        >
          <Box>
            <Group gap={6} align="center" wrap="nowrap">
              {open ? (
                <IconChevronDown size={15} stroke={1.8} />
              ) : (
                <IconChevronRight size={15} stroke={1.8} />
              )}
              <Text fw={600} size="sm">
                Retail Store Settings (hsgglobal.sg/shop)
              </Text>
            </Group>
            <Text size="xs" c="dimmed" mt={2} ml={21}>
              Minimum purchase amount and Retail Output Company Buyer assignment.
            </Text>
          </Box>
        </Group>

        <Collapse expanded={open}>
          <Stack gap="sm" pt="xs">
            <NumberInput
              label="Minimum Purchase Amount ($)"
              size="xs"
              min={0}
              decimalScale={2}
              value={minAmount}
              onChange={(v) => setMinAmount(Number(v || 0))}
            />
            <Select
              label="Retail Output Company Buyer (for Monthly Tax Invoice)"
              size="xs"
              searchable
              clearable
              placeholder="Select Buyer..."
              data={buyers.map((b) => ({
                value: b.id,
                label: b.company_details?.company_name
                  ? `${b.company_details.company_name} (${b.buyer_name})`
                  : b.buyer_name,
              }))}
              value={buyerId}
              onChange={setBuyerId}
            />
            <Group justify="flex-end">
              <Button
                size="xs"
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                Save Retail Settings
              </Button>
            </Group>
          </Stack>
        </Collapse>
      </Stack>
    </Card>
  );
}
