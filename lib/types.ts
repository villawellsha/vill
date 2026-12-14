// Shapes shared by the server and the browser. No server code in here.

export type RegionGroup = "ncr" | "luzon" | "vismin";
export type PaymentMethod = "cod" | "gcash";
export type OrderStatus = "new" | "confirmed" | "shipped" | "delivered" | "cancelled";

/** One line as kept in localStorage and sent to the server. */
export type CartItem = { variantId: number; qty: number };

/** What the server knows right now about a variant in the cart. */
export type CartLineInfo = {
  variantId: number;
  slug: string;
  productName: string;
  variantName: string;
  price: number;
  image: string | null;
  stock: number;
};

export type Province = { slug: string; name: string };

export type ProductCard = {
  id: number;
  slug: string;
  name: string;
  category: string;
  price: number;
  compareAt: number | null;
  image: string | null;
  soldOut: boolean;
};

export type VariantInfo = { id: number; name: string; sku: string; stock: number; active: boolean };

export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cod: "Cash on delivery", gcash: "GCash" };
export const STATUS_LABEL: Record<OrderStatus, string> = {
  new: "New",
  confirmed: "Confirmed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
export const REGION_LABEL: Record<RegionGroup, string> = { ncr: "Metro Manila", luzon: "Luzon", vismin: "Visayas and Mindanao" };
