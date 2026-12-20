import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import QRCode from "qrcode";
import {
  IconArrowLeft,
  IconCheck,
  IconMinus,
  IconPlus,
  IconShoppingCart,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Card,
  Divider,
  FileInput,
  Grid,
  Group,
  Image,
  Modal,
  NumberInput,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  fetchRetailSettings,
  quoteRetailCart,
  submitRetailOrder,
} from "../api";
import { useShopCart } from "../ShopContext";

interface PaymentTxDraft {
  reference: string;
  amount: number;
  proof_base64: string;
  fileName: string;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${id}${len}${value}`;
}

function crc16Ccitt(str: string): string {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function buildPayNowSgqr(uen: string, merchantName: string, amount: number): string {
  const merchantInfo =
    tlv("00", "SG.PAYNOW") +
    tlv("01", "2") + // 2 = UEN
    tlv("02", uen.trim().toUpperCase()) +
    tlv("03", "0"); // 0 = amount not editable
  const payloadWithoutCrc =
    tlv("00", "01") +
    tlv("01", "12") + // 12 = dynamic
    tlv("26", merchantInfo) +
    tlv("52", "0000") +
    tlv("53", "702") + // SGD
    tlv("54", amount.toFixed(2)) +
    tlv("58", "SG") +
    tlv("59", merchantName.slice(0, 25)) +
    tlv("60", "Singapore") +
    "6304";
  return payloadWithoutCrc + crc16Ccitt(payloadWithoutCrc);
}

export function CartPage() {
  const navigate = useNavigate();
  const {
    cart,
    updateQty,
    clearCart,
    couponInput,
    setCouponInput,
    appliedCoupon,
    setAppliedCoupon,
    authPhone,
    authName,
    addLocalOrder,
  } = useShopCart();

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [customerName, setCustomerName] = useState(authName || "");
  const [phone, setPhone] = useState(authPhone ? authPhone.replace(/^\+?65/, "") : "");
  const [sgqrDataUrl, setSgqrDataUrl] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [postal, setPostal] = useState("");
  const [remark, setRemark] = useState("");
  const [txs, setTxs] = useState<PaymentTxDraft[]>([
    { reference: "", amount: 0, proof_base64: "", fileName: "" },
  ]);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    doc_number: string;
    or_number: string;
    total: number;
  } | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["retail-settings"],
    queryFn: fetchRetailSettings,
  });

  const minAmount = Number(settingsQuery.data?.min_order_amount ?? 100) || 100;
  const cartItems = Object.values(cart);

  const cartQuoteItems = useMemo(
    () =>
      cartItems.map((c) => ({
        sku: c.product.sku,
        qty: c.qty,
        unit_price: c.product.retail_price,
      })),
    [cartItems]
  );

  const quoteQuery = useQuery({
    queryKey: ["retail-quote", cartQuoteItems, appliedCoupon],
    queryFn: () =>
      quoteRetailCart({ items: cartQuoteItems, coupon_code: appliedCoupon || undefined }),
    enabled: cartQuoteItems.length > 0,
  });

  const fallbackSubtotal = cartItems.reduce((s, c) => s + c.qty * c.product.retail_price, 0);
  const subtotal = quoteQuery.data ? quoteQuery.data.subtotal : fallbackSubtotal;
  const gst = quoteQuery.data
    ? quoteQuery.data.gst_amount
    : Math.round(subtotal * 0.09 * 100) / 100;
  const grandTotal = quoteQuery.data
    ? quoteQuery.data.grand_total
    : Math.round((subtotal + gst) * 100) / 100;
  const meetsMinimum = grandTotal + 0.01 >= minAmount;
  const totalTxPaid = txs.reduce((s, t) => s + (Number(t.amount) || 0), 0);

  useEffect(() => {
    if (authName && !customerName) setCustomerName(authName);
    if (authPhone && !phone) setPhone(authPhone.replace(/^\+?65/, ""));
  }, [authName, authPhone, customerName, phone]);

  useEffect(() => {
    if (!checkoutOpen || grandTotal <= 0) {
      setSgqrDataUrl("");
      return;
    }
    const uen = settingsQuery.data?.paynow_uen || "202301234K";
    const merchant = settingsQuery.data?.paynow_merchant_name || "HSG GLOBAL PTE LTD";
    const payload = buildPayNowSgqr(uen, merchant, grandTotal);
    QRCode.toDataURL(payload, { width: 180, margin: 1 })
      .then(setSgqrDataUrl)
      .catch(() => setSgqrDataUrl(""));
  }, [checkoutOpen, grandTotal, settingsQuery.data]);

  const submitMutation = useMutation({
    mutationFn: () => {
      const validTxs = txs.filter((t) => Number(t.amount) > 0 && t.proof_base64);
      if (validTxs.length === 0) {
        throw new Error("Please upload at least one payment receipt.");
      }
      return submitRetailOrder({
        customer_name: customerName.trim(),
        contact_phone: phone.trim(),
        email: email.trim(),
        delivery_address: address.trim(),
        postal_code: postal.trim(),
        remark: remark.trim(),
        coupon_code: appliedCoupon || undefined,
        items: cartItems.map((c) => ({
          sku: c.product.sku,
          product_name: c.product.product_name,
          uom: c.product.uom || "EA",
          qty: c.qty,
          unit_price: c.product.retail_price,
        })),
        payment_transactions: validTxs.map((t) => ({
          reference: t.reference || "PayNow",
          amount: Number(t.amount),
          proof_base64: t.proof_base64,
        })),
      });
    },
    onSuccess: (res) => {
      addLocalOrder({
        doc_number: res.doc_number,
        or_number: res.or_number,
        status: "Pending Payment",
        create_date: Date.now(),
        grand_total: res.total,
        payment_verified: false,
        items: cartItems.map((c) => ({
          sku: c.product.sku,
          product_name: c.product.product_name,
          qty: c.qty,
          unit_price: c.product.retail_price,
        })),
      });
      setConfirmedOrder(res);
      setCheckoutOpen(false);
      clearCart();
      notifications.show({
        color: "green",
        title: "Order Received",
        message: `Thank you! Order ${res.doc_number} has been placed.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Checkout Failed", message: err.message });
    },
  });

  return (
    <>
      <Stack gap="md">
        <Group justify="space-between" align="center">
          <Button
            variant="default"
            size="xs"
            leftSection={<IconArrowLeft size={14} />}
            onClick={() => navigate({ to: "/shop" })}
          >
            Continue Shopping
          </Button>
          <Title order={3}>Shopping Cart</Title>
        </Group>

        {confirmedOrder && (
          <Alert
            color="green"
            icon={<IconCheck size={18} />}
            title="Thank you for your order!"
            withCloseButton
            onClose={() => setConfirmedOrder(null)}
          >
            Your order <strong>{confirmedOrder.doc_number}</strong> (Receipt{" "}
            <strong>{confirmedOrder.or_number}</strong>) for{" "}
            <strong>${confirmedOrder.total.toFixed(2)}</strong> has been received and is pending
            payment verification.
          </Alert>
        )}

        {cartItems.length === 0 ? (
          <Card withBorder p="xl" radius="md">
            <Stack align="center" gap="sm" py="md">
              <IconShoppingCart size={32} stroke={1.4} color="gray" />
              <Text size="sm" c="dimmed">
                Your shopping cart is empty.
              </Text>
              <Button size="sm" onClick={() => navigate({ to: "/shop" })}>
                Browse Products
              </Button>
            </Stack>
          </Card>
        ) : (
          <Grid>
            <Grid.Col span={{ base: 12, md: 8 }}>
              <Card withBorder p={{ base: "sm", sm: "md" }} radius="md">
                <Stack gap="sm">
                  {cartItems.map(({ product, qty }, idx) => (
                    <Box key={product.sku}>
                      {idx > 0 && <Divider mb="sm" />}
                      <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                        <Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                          <Box
                            bg="gray.0"
                            style={{
                              width: 64,
                              height: 64,
                              borderRadius: 6,
                              overflow: "hidden",
                              flexShrink: 0,
                              position: "relative",
                            }}
                          >
                            {product.image_url ? (
                              <Image
                                src={product.image_url}
                                pos="absolute"
                                inset={0}
                                w="100%"
                                h="100%"
                                fit="cover"
                              />
                            ) : null}
                          </Box>
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Text size="sm" fw={600} lineClamp={2}>
                              {product.product_name}
                            </Text>
                            <Group gap={6} align="baseline">
                              <Text size="xs" fw={600} c="hsgGreen.8">
                                ${product.retail_price.toFixed(2)}
                              </Text>
                              {product.b2c_cut_price &&
                                product.b2c_cut_price > product.retail_price && (
                                  <Text size="xs" c="dimmed" td="line-through">
                                    ${product.b2c_cut_price.toFixed(2)}
                                  </Text>
                                )}
                            </Group>
                          </Box>
                        </Group>

                        <Group gap="xs" wrap="nowrap">
                          <Group gap={4} wrap="nowrap">
                            <ActionIcon
                              size="sm"
                              variant="default"
                              onClick={() => updateQty(product, -1)}
                            >
                              <IconMinus size={13} />
                            </ActionIcon>
                            <Text size="xs" fw={700} w={24} ta="center">
                              {qty}
                            </Text>
                            <ActionIcon
                              size="sm"
                              variant="default"
                              onClick={() => updateQty(product, 1)}
                            >
                              <IconPlus size={13} />
                            </ActionIcon>
                          </Group>
                          <Text
                            size="sm"
                            fw={700}
                            w={70}
                            ta="right"
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            ${(qty * product.retail_price).toFixed(2)}
                          </Text>
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            color="red"
                            aria-label="Remove item"
                            onClick={() => updateQty(product, -qty)}
                          >
                            <IconTrash size={14} />
                          </ActionIcon>
                        </Group>
                      </Group>
                    </Box>
                  ))}
                </Stack>
              </Card>
            </Grid.Col>

            <Grid.Col span={{ base: 12, md: 4 }}>
              <Card withBorder p="md" radius="md" pos="sticky" style={{ top: 16 }}>
                <Stack gap="sm">
                  <Title order={4}>Order Summary</Title>
                  <Divider />

                  <Stack gap={6}>
                    <Group gap="xs" wrap="nowrap">
                      <TextInput
                        size="xs"
                        flex={1}
                        placeholder="Enter promo code"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.currentTarget.value.toUpperCase())}
                      />
                      {appliedCoupon ? (
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() => {
                            setAppliedCoupon("");
                            setCouponInput("");
                          }}
                        >
                          Remove
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={!couponInput.trim()}
                          onClick={() => setAppliedCoupon(couponInput.trim().toUpperCase())}
                        >
                          Apply
                        </Button>
                      )}
                    </Group>
                    {quoteQuery.data?.coupon_error && (
                      <Text size="xs" c="red">
                        {quoteQuery.data.coupon_error}
                      </Text>
                    )}
                  </Stack>

                  <Divider />

                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Subtotal
                    </Text>
                    <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${subtotal.toFixed(2)}
                    </Text>
                  </Group>
                  {(quoteQuery.data?.auto_discounts || []).map((d) => (
                    <Group key={d.id} justify="space-between">
                      <Text size="xs" c="teal.7">
                        {d.name}
                      </Text>
                      <Text size="xs" c="teal.7" style={{ fontVariantNumeric: "tabular-nums" }}>
                        -${d.amount.toFixed(2)}
                      </Text>
                    </Group>
                  ))}
                  {quoteQuery.data?.coupon_applied && (
                    <Group justify="space-between">
                      <Text size="xs" c="teal.7">
                        Promo ({quoteQuery.data.coupon_applied.code})
                      </Text>
                      <Text size="xs" c="teal.7" style={{ fontVariantNumeric: "tabular-nums" }}>
                        -${quoteQuery.data.coupon_applied.amount.toFixed(2)}
                      </Text>
                    </Group>
                  )}
                  {(quoteQuery.data?.free_gifts || []).map((g, i) => (
                    <Group key={`${g.sku}-${i}`} justify="space-between">
                      <Text size="xs" c="teal.7">
                        Free Gift: {g.qty} × {g.product_name}
                      </Text>
                      <Text size="xs" c="teal.7">
                        FREE
                      </Text>
                    </Group>
                  ))}
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      GST (9%)
                    </Text>
                    <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${gst.toFixed(2)}
                    </Text>
                  </Group>
                  <Divider />
                  <Group justify="space-between">
                    <Text size="sm" fw={700}>
                      Total
                    </Text>
                    <Text size="md" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${grandTotal.toFixed(2)}
                    </Text>
                  </Group>

                  {!meetsMinimum && (
                    <Alert color="orange" p="xs">
                      <Text size="xs">
                        Add ${(minAmount - grandTotal).toFixed(2)} more to reach the $
                        {minAmount.toFixed(2)} minimum order.
                      </Text>
                    </Alert>
                  )}

                  <Button
                    fullWidth
                    disabled={!meetsMinimum}
                    onClick={() => {
                      setTxs([{ reference: "", amount: grandTotal, proof_base64: "", fileName: "" }]);
                      setCheckoutOpen(true);
                    }}
                  >
                    Proceed to Checkout
                  </Button>
                </Stack>
              </Card>
            </Grid.Col>
          </Grid>
        )}
      </Stack>

      <Modal
        opened={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        title={`Checkout — $${grandTotal.toFixed(2)}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="Full Name"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.currentTarget.value)}
            />
            <TextInput
              label="Phone"
              required
              value={phone}
              onChange={(e) => setPhone(e.currentTarget.value)}
            />
          </Group>
          <TextInput
            label="Email (Optional)"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <Textarea
            label="Delivery Address"
            required
            minRows={2}
            value={address}
            onChange={(e) => setAddress(e.currentTarget.value)}
          />
          <Group grow>
            <TextInput
              label="Postal Code"
              value={postal}
              onChange={(e) => setPostal(e.currentTarget.value)}
            />
            <TextInput
              label="Delivery Note (Optional)"
              value={remark}
              onChange={(e) => setRemark(e.currentTarget.value)}
            />
          </Group>

          <Divider label="PayNow SGQR Payment" labelPosition="left" />

          {sgqrDataUrl && (
            <Card withBorder p="sm" radius="md" bg="gray.0">
              <Group align="center" justify="center" gap="md" wrap="wrap">
                <Image src={sgqrDataUrl} w={150} h={150} radius="sm" />
                <Stack gap={4}>
                  <Text size="xs" fw={700}>
                    {settingsQuery.data?.paynow_merchant_name || "HSG GLOBAL PTE LTD"}
                  </Text>
                  <Text size="xs" c="dimmed">
                    PayNow UEN: {settingsQuery.data?.paynow_uen || "202301234K"}
                  </Text>
                  <Text size="sm" fw={700} c="hsgGreen.8">
                    Amount: ${grandTotal.toFixed(2)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    Scan with any Singapore banking app, then upload your receipt below.
                  </Text>
                </Stack>
              </Group>
            </Card>
          )}

          <Stack gap="xs">
            {txs.map((tx, idx) => (
              <Group key={idx} align="flex-end" gap="xs" wrap="wrap">
                <TextInput
                  label={idx === 0 ? "Reference No." : undefined}
                  size="xs"
                  w={140}
                  placeholder="PayNow Ref"
                  value={tx.reference}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    setTxs((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, reference: val } : x))
                    );
                  }}
                />
                <NumberInput
                  label={idx === 0 ? "Amount ($)" : undefined}
                  size="xs"
                  w={115}
                  min={0}
                  decimalScale={2}
                  value={tx.amount}
                  onChange={(v) => {
                    const num = Number(v || 0);
                    setTxs((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, amount: num } : x))
                    );
                  }}
                />
                <FileInput
                  label={idx === 0 ? "Payment Receipt" : undefined}
                  size="xs"
                  flex={1}
                  placeholder={tx.fileName || "Upload screenshot..."}
                  leftSection={<IconUpload size={14} />}
                  accept="image/*,.pdf"
                  onChange={async (file) => {
                    if (!file) return;
                    const b64 = await fileToBase64(file);
                    setTxs((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, proof_base64: b64, fileName: file.name } : x
                      )
                    );
                  }}
                />
                {txs.length > 1 && (
                  <ActionIcon
                    size="sm"
                    variant="default"
                    color="red"
                    onClick={() => setTxs((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                )}
              </Group>
            ))}
          </Stack>

          <Group justify="space-between">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setTxs((prev) => [
                  ...prev,
                  { reference: "", amount: 0, proof_base64: "", fileName: "" },
                ])
              }
            >
              Add Another Transfer
            </Button>
            <Text size="xs" fw={600}>
              Total Paid: ${totalTxPaid.toFixed(2)} / ${grandTotal.toFixed(2)}
            </Text>
          </Group>

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setCheckoutOpen(false)}>
              Cancel
            </Button>
            <Button loading={submitMutation.isPending} onClick={() => submitMutation.mutate()}>
              Place Order
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
