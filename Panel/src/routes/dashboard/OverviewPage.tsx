import { Text } from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";

export function OperationsPickerPage() {
  return (
    <PageContainer
      title="Operations — Picker"
      subtitle="Warehouse picking jobs, picking queues, and packing handover tracking."
    >
      <Text size="sm" c="dimmed">
        Picker operations module ready.
      </Text>
    </PageContainer>
  );
}

export function OperationsDriverPage() {
  return (
    <PageContainer
      title="Operations — Driver"
      subtitle="Fulfillment jobs (Dispatch & Collect), driver routes, stops, and completed deliveries."
    >
      <Text size="sm" c="dimmed">
        Driver operations module ready.
      </Text>
    </PageContainer>
  );
}

export function OperationsMerchandiserPage() {
  return (
    <PageContainer
      title="Operations — Merchandiser"
      subtitle="Merchandiser movement mapping, outlet stops, and store execution logs."
    >
      <Text size="sm" c="dimmed">
        Merchandiser operations module ready.
      </Text>
    </PageContainer>
  );
}

export function OperationsPromoterPage() {
  return (
    <PageContainer
      title="Operations — Promoter"
      subtitle="Promoter outlet check-ins, shift coverage, and field activity."
    >
      <Text size="sm" c="dimmed">
        Promoter operations module ready.
      </Text>
    </PageContainer>
  );
}
