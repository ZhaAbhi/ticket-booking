export type TicketTier = "VIP" | "FRONT_ROW" | "GENERAL_ADMISSION";

export interface Inventory {
  id: string;
  tier: TicketTier;
  price: string;
  totalQuantity: number;
  availableQuantity: number;
}

export interface Concert {
  id: string;
  name: string;
  artist: string;
  venue: string;
  location: string;
  description: string;
  eventDate: string;
  inventory: Inventory[];
}

export interface ReservationItem {
  id: string;
  tier: TicketTier;
  quantity: number;
  unitPrice: string;
  inventory?: {
    event?: {
      id: string;
      name: string;
      artist: string;
      venue: string;
      location: string;
      eventDate: string;
    };
  };
}

export interface Reservation {
  id: string;
  status: "PENDING" | "CONFIRMED" | "FAILED" | "EXPIRED";
  totalAmount: string;
  expiresAt: string;
  items: ReservationItem[];
  payments: Array<{ status: "PENDING" | "SUCCESS" | "FAILED"; amount: string }>;
}
