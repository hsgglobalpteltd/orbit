import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Avatar,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { PageContainer } from "@/components/PageContainer";
import { QuickTapSelector } from "@/components/QuickTapSelector";
import {
  changeOwnPassword,
  updateOwnProfile,
  updateOwnQuickTap,
  uploadOwnPhoto,
  verifyOwnPassword,
} from "@/lib/api";
import { getStoredUser, updateStoredUser, type SessionUser } from "@/lib/session";

function formatDateDMY(ts?: number): string {
  if (!ts || ts <= 0) return "Never";
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

type EditSection =
  | null
  | "name"
  | "phone"
  | "department"
  | "paynow"
  | "notification_email"
  | "emergency"
  | "password"
  | "quick_tap";

function AccountRow({
  label,
  value,
  subtext,
  actionLabel = "Edit",
  onAction,
}: {
  label: string;
  value: string;
  subtext?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <Group justify="space-between" align="center" py="sm" wrap="nowrap">
      <Box w={200} style={{ flexShrink: 0 }}>
        <Text size="xs" fw={600} c="dimmed">
          {label}
        </Text>
      </Box>
      <Box flex={1} mih={0}>
        <Text size="sm" fw={500} truncate>
          {value || "-"}
        </Text>
        {subtext && (
          <Text size="xs" c="dimmed">
            {subtext}
          </Text>
        )}
      </Box>
      {onAction ? (
        <Button size="compact-xs" variant="default" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : (
        <Box w={52} />
      )}
    </Group>
  );
}

export function MyAccountPage() {
  const [user, setUser] = useState<SessionUser | null>(() => getStoredUser());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [editing, setEditing] = useState<EditSection>(null);

  // Form states for active modal
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [department, setDepartment] = useState("");
  const [paynowName, setPaynowName] = useState("");
  const [paynowNumber, setPaynowNumber] = useState("");
  const [notificationEmail, setNotificationEmail] = useState("");
  const [emergencyEmail, setEmergencyEmail] = useState("");
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");

  const [quickAccessEnabled, setQuickAccessEnabled] = useState(false);
  const [quickColor, setQuickColor] = useState("Blue");
  const [quickShape, setQuickShape] = useState("Star");
  const [pin, setPin] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [quickTapUnlocked, setQuickTapUnlocked] = useState(false);

  const syncUserState = (next: SessionUser) => {
    updateStoredUser(next);
    setUser(next);
  };

  const openModal = (section: EditSection) => {
    if (!user) return;
    setName(user.name || "");
    setPhone(user.phone || "");
    setDepartment(user.department || "");
    setPaynowName(user.paynow_name || "");
    setPaynowNumber(user.paynow_number || "");
    setNotificationEmail(user.notification_email || "");
    setEmergencyEmail(user.emergency_email || "");
    setEmergencyContactName(user.emergency_contact_name || "");
    setEmergencyContactPhone(user.emergency_contact_phone || "");
    setQuickAccessEnabled(user.quick_access_enabled === true);
    setQuickColor(user.quick_color || "Blue");
    setQuickShape(user.quick_shape || "Star");
    setPin(user.pin || "");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setQuickTapUnlocked(false);
    setEditing(section);
  };

  const photoMutation = useMutation({
    mutationFn: (base64: string) => uploadOwnPhoto(base64),
    onSuccess: (res) => {
      syncUserState(res.user);
      notifications.show({
        color: "green",
        title: "Photo Updated",
        message: "Corporate photo saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Upload Failed", message: err.message });
    },
  });

  const profileMutation = useMutation({
    mutationFn: () => {
      if (editing === "name") return updateOwnProfile({ name: name.trim() });
      if (editing === "phone") return updateOwnProfile({ phone: phone.trim() });
      if (editing === "department") return updateOwnProfile({ department: department.trim() });
      if (editing === "paynow") {
        return updateOwnProfile({
          paynow_name: paynowName.trim(),
          paynow_number: paynowNumber.trim(),
        });
      }
      if (editing === "notification_email") {
        return updateOwnProfile({ notification_email: notificationEmail.trim() });
      }
      return updateOwnProfile({
        emergency_email: emergencyEmail.trim(),
        emergency_contact_name: emergencyContactName.trim(),
        emergency_contact_phone: emergencyContactPhone.trim(),
      });
    },
    onSuccess: (res) => {
      syncUserState(res.user);
      setEditing(null);
      notifications.show({
        color: "green",
        title: "Saved",
        message: "Account details updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const unlockQuickTapMutation = useMutation({
    mutationFn: () => verifyOwnPassword(currentPassword),
    onSuccess: () => {
      setQuickTapUnlocked(true);
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Verification Failed", message: err.message });
    },
  });

  const quickTapMutation = useMutation({
    mutationFn: () =>
      updateOwnQuickTap({
        current_password: currentPassword,
        quick_access_enabled: quickAccessEnabled,
        quick_color: quickColor,
        quick_shape: quickShape,
        pin: quickAccessEnabled ? pin.trim() : "",
      }),
    onSuccess: (res) => {
      syncUserState(res.user);
      setEditing(null);
      notifications.show({
        color: "green",
        title: "Quick Access Updated",
        message: res.user.quick_access_enabled
          ? "Quick Access is now active."
          : "Quick Access has been disabled and cleared.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: () => {
      if (newPassword !== confirmPassword) {
        throw new Error("New passwords do not match.");
      }
      return changeOwnPassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
    },
    onSuccess: (res) => {
      if (res.user) syncUserState(res.user);
      setEditing(null);
      notifications.show({
        color: "green",
        title: "Password Changed",
        message: "Your password has been updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Change Failed", message: err.message });
    },
  });

  const handlePhotoFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        photoMutation.mutate(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <PageContainer
      title="My Account"
      subtitle={`${user?.email || "No email"} — Role: ${user?.role || "User"}`}
      scrollable
    >
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="xl" verticalSpacing="lg">
        {/* Left Column: Profile + Payout & Contacts */}
        <Stack gap="lg">
          <Box>
            <Text size="sm" fw={700} mb="xs">
              Profile
            </Text>
            <Divider />

            <Group justify="space-between" align="center" py="sm" wrap="nowrap">
              <Box w={160} style={{ flexShrink: 0 }}>
                <Text size="xs" fw={600} c="dimmed">
                  Corporate Photo
                </Text>
              </Box>
              <Group flex={1} gap="sm">
                <Avatar src={user?.photo_url || undefined} size={44} radius="xl">
                  {(user?.name || "U").slice(0, 1).toUpperCase()}
                </Avatar>
                <Text size="xs" c="dimmed">
                  Used for your corporate profile
                </Text>
              </Group>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => handlePhotoFile(e.currentTarget.files?.[0])}
              />
              <Button
                size="compact-xs"
                variant="default"
                loading={photoMutation.isPending}
                onClick={() => fileInputRef.current?.click()}
              >
                Upload
              </Button>
            </Group>
            <Divider />

            <AccountRow
              label="Display Name"
              value={user?.name || "-"}
              onAction={() => openModal("name")}
            />
            <Divider />

            <AccountRow label="Email" value={user?.email || "-"} />
            <Divider />

            <AccountRow
              label="Role / Department"
              value={user?.department ? `${user?.role} — ${user.department}` : user?.role || "-"}
            />
            <Divider />

            <AccountRow
              label="Phone Number"
              value={user?.phone || "-"}
              onAction={() => openModal("phone")}
            />
            <Divider />
          </Box>

          <Box>
            <Text size="sm" fw={700} mb="xs">
              Payout &amp; Contacts
            </Text>
            <Divider />

            <AccountRow
              label="PayNow"
              value={
                user?.paynow_name || user?.paynow_number
                  ? `${user?.paynow_name || "-"} (${user?.paynow_number || "-"})`
                  : "-"
              }
              onAction={() => openModal("paynow")}
            />
            <Divider />

            <AccountRow
              label="Notification Email"
              value={user?.notification_email || "-"}
              onAction={() => openModal("notification_email")}
            />
            <Divider />

            <AccountRow
              label="Emergency Contact"
              value={user?.emergency_email || "-"}
              subtext={
                user?.emergency_contact_name || user?.emergency_contact_phone
                  ? `${user?.emergency_contact_name || ""} ${user?.emergency_contact_phone ? `(${user.emergency_contact_phone})` : ""}`.trim()
                  : undefined
              }
              onAction={() => openModal("emergency")}
            />
            <Divider />
          </Box>
        </Stack>

        {/* Right Column: Security */}
        <Box>
          <Text size="sm" fw={700} mb="xs">
            Security
          </Text>
          <Divider />

          <AccountRow
            label="Password"
            value={
              user?.password_strength
                ? `Password Strength: ${user.password_strength}`
                : "Password Set"
            }
            subtext={`Last changed: ${formatDateDMY(user?.password_changed_at)}`}
            actionLabel="Change"
            onAction={() => openModal("password")}
          />
          <Divider />

          <AccountRow
            label="Quick Access"
            value={user?.quick_access_enabled ? "Quick Access Active" : "Not Active"}
            subtext={
              user?.quick_access_enabled
                ? `Last changed: ${formatDateDMY(user?.quick_tap_changed_at)}`
                : "Tap login is disabled"
            }
            actionLabel="Change"
            onAction={() => openModal("quick_tap")}
          />
          <Divider />
        </Box>
      </SimpleGrid>

      {/* Edit Modal */}
      <Modal
        opened={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={
          editing === "name"
            ? "Edit Display Name"
            : editing === "phone"
              ? "Edit Phone Number"
              : editing === "department"
                ? "Edit Department"
                : editing === "paynow"
                  ? "Edit PayNow Details"
                  : editing === "notification_email"
                    ? "Edit Notification Email"
                    : editing === "emergency"
                      ? "Edit Emergency Contact"
                      : editing === "password"
                        ? "Change Password"
                        : "Change Quick Access"
        }
        centered
        size={editing === "quick_tap" ? "md" : "sm"}
      >
        {editing === "name" && (
          <Stack gap="md">
            <TextInput
              label="Display Name"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "phone" && (
          <Stack gap="md">
            <TextInput
              label="Phone Number"
              placeholder="e.g. +65 9123 4567"
              value={phone}
              onChange={(e) => setPhone(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "department" && (
          <Stack gap="md">
            <TextInput
              label="Department"
              placeholder="e.g. Operations, Warehouse, Finance"
              value={department}
              onChange={(e) => setDepartment(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "paynow" && (
          <Stack gap="md">
            <TextInput
              label="PayNow Name"
              value={paynowName}
              onChange={(e) => setPaynowName(e.currentTarget.value)}
            />
            <TextInput
              label="PayNow Number"
              placeholder="e.g. 91234567"
              value={paynowNumber}
              onChange={(e) => setPaynowNumber(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "notification_email" && (
          <Stack gap="md">
            <TextInput
              label="Email for Notification"
              placeholder="alerts@hsgglobal.sg"
              value={notificationEmail}
              onChange={(e) => setNotificationEmail(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "emergency" && (
          <Stack gap="md">
            <TextInput
              label="Email for Emergency"
              value={emergencyEmail}
              onChange={(e) => setEmergencyEmail(e.currentTarget.value)}
            />
            <TextInput
              label="Emergency Contact Name"
              value={emergencyContactName}
              onChange={(e) => setEmergencyContactName(e.currentTarget.value)}
            />
            <TextInput
              label="Emergency Contact Phone"
              value={emergencyContactPhone}
              onChange={(e) => setEmergencyContactPhone(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "password" && (
          <Stack gap="sm">
            <TextInput
              label="Current Password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.currentTarget.value)}
            />
            <TextInput
              label="New Password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.currentTarget.value)}
            />
            <TextInput
              label="Confirm New Password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.currentTarget.value)}
            />
            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={passwordMutation.isPending} onClick={() => passwordMutation.mutate()}>
                Update Password
              </Button>
            </Group>
          </Stack>
        )}

        {editing === "quick_tap" && (
          !quickTapUnlocked ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                unlockQuickTapMutation.mutate();
              }}
            >
              <Stack gap="md">
                <Text size="xs" c="dimmed">
                  Enter your password to view or change your Quick Access settings.
                </Text>
                <TextInput
                  label="Current Password"
                  type="password"
                  placeholder="Enter your password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.currentTarget.value)}
                />
                <Group justify="flex-end">
                  <Button variant="default" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    loading={unlockQuickTapMutation.isPending}
                    disabled={!currentPassword}
                  >
                    Unlock
                  </Button>
                </Group>
              </Stack>
            </form>
          ) : (
            <Stack gap="md">
              <Switch
                label="Quick Access Active"
                description="Allow signing in with Color, Shape, and 4-Digit PIN"
                checked={quickAccessEnabled}
                onChange={(e) => {
                  const next = e.currentTarget.checked;
                  setQuickAccessEnabled(next);
                  if (!next) {
                    setPin("");
                  }
                }}
              />
              {quickAccessEnabled ? (
                <>
                  <TextInput
                    label="4-Digit PIN"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 4))}
                  />
                  <QuickTapSelector
                    color={quickColor}
                    shape={quickShape}
                    onChangeColor={setQuickColor}
                    onChangeShape={setQuickShape}
                  />
                </>
              ) : (
                <Text size="xs" c="dimmed">
                  Quick Access login by tap will be disabled and your PIN cleared.
                </Text>
              )}
              <Group justify="flex-end">
                <Button variant="default" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button
                  loading={quickTapMutation.isPending}
                  onClick={() => quickTapMutation.mutate()}
                >
                  {quickAccessEnabled ? "Save Quick Access" : "Disable & Clear"}
                </Button>
              </Group>
            </Stack>
          )
        )}
      </Modal>
    </PageContainer>
  );
}
