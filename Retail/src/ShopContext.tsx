import { createContext, useContext, useState, type ReactNode } from "react";
import type { CustomerOrderRecord, RetailProduct } from "./api";

export interface CartEntry {
  product: RetailProduct;
  qty: number;
}

const LOCAL_ORDERS_KEY = "hsg_retail_local_orders";

function readLocalOrders(): CustomerOrderRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalOrders(orders: CustomerOrderRecord[]) {
  try {
    localStorage.setItem(LOCAL_ORDERS_KEY, JSON.stringify(orders));
  } catch {
    // ignore storage errors
  }
}

interface ShopContextValue {
  cart: Record<string, CartEntry>;
  updateQty: (p: RetailProduct, delta: number) => void;
  setCartItems: (entries: CartEntry[]) => void;
  clearCart: () => void;
  couponInput: string;
  setCouponInput: (v: string) => void;
  appliedCoupon: string;
  setAppliedCoupon: (v: string) => void;
  authPhone: string;
  authName: string;
  loginModalOpen: boolean;
  setLoginModalOpen: (open: boolean) => void;
  loginWithWhatsapp: (phone: string, name: string) => void;
  logoutWhatsapp: () => void;
  localOrders: CustomerOrderRecord[];
  addLocalOrder: (order: CustomerOrderRecord) => void;
  syncLocalOrders: (remoteOrders: CustomerOrderRecord[]) => void;
}

const ShopContext = createContext<ShopContextValue | null>(null);

export function ShopProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Record<string, CartEntry>>({});
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState("");

  const [authPhone, setAuthPhone] = useState(() => {
    try {
      return localStorage.getItem("hsg_retail_auth_phone") || "";
    } catch {
      return "";
    }
  });
  const [authName, setAuthName] = useState(() => {
    try {
      return localStorage.getItem("hsg_retail_auth_name") || "";
    } catch {
      return "";
    }
  });
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [localOrders, setLocalOrders] = useState<CustomerOrderRecord[]>(readLocalOrders);

  const addLocalOrder = (order: CustomerOrderRecord) => {
    setLocalOrders((prev) => {
      const filtered = prev.filter((o) => o.doc_number !== order.doc_number);
      const next = [order, ...filtered];
      writeLocalOrders(next);
      return next;
    });
  };

  const syncLocalOrders = (remoteOrders: CustomerOrderRecord[]) => {
    setLocalOrders((prev) => {
      const map = new Map<string, CustomerOrderRecord>();
      for (const o of prev) map.set(o.doc_number, o);
      for (const o of remoteOrders) map.set(o.doc_number, o);
      const next = Array.from(map.values()).sort(
        (a, b) => Number(b.create_date || 0) - Number(a.create_date || 0)
      );
      writeLocalOrders(next);
      return next;
    });
  };

  const updateQty = (p: RetailProduct, delta: number) => {
    const moq = Math.max(1, Number(p.b2c_moq || 1));
    setCart((prev) => {
      const cur = prev[p.sku]?.qty || 0;
      let next = cur === 0 && delta > 0 ? Math.max(moq, delta) : cur + delta;
      if (delta < 0 && next > 0 && next < moq) {
        next = 0;
      }
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[p.sku];
        return copy;
      }
      return { ...prev, [p.sku]: { product: p, qty: next } };
    });
  };

  const setCartItems = (entries: CartEntry[]) => {
    const next: Record<string, CartEntry> = {};
    for (const e of entries) {
      if (e.qty > 0) next[e.product.sku] = e;
    }
    setCart(next);
  };

  const clearCart = () => {
    setCart({});
    setCouponInput("");
    setAppliedCoupon("");
  };

  const loginWithWhatsapp = (phone: string, name: string) => {
    setAuthPhone(phone);
    setAuthName(name);
    try {
      localStorage.setItem("hsg_retail_auth_phone", phone);
      localStorage.setItem("hsg_retail_auth_name", name);
    } catch {
      // ignore storage errors
    }
  };

  const logoutWhatsapp = () => {
    setAuthPhone("");
    setAuthName("");
    try {
      localStorage.removeItem("hsg_retail_auth_phone");
      localStorage.removeItem("hsg_retail_auth_name");
    } catch {
      // ignore storage errors
    }
  };

  return (
    <ShopContext.Provider
      value={{
        cart,
        updateQty,
        setCartItems,
        clearCart,
        couponInput,
        setCouponInput,
        appliedCoupon,
        setAppliedCoupon,
        authPhone,
        authName,
        loginModalOpen,
        setLoginModalOpen,
        loginWithWhatsapp,
        logoutWhatsapp,
        localOrders,
        addLocalOrder,
        syncLocalOrders,
      }}
    >
      {children}
    </ShopContext.Provider>
  );
}

export function useShopCart() {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error("useShopCart must be used within ShopProvider");
  return ctx;
}
