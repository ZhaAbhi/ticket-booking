-- Manual constraints complement Prisma's schema capabilities.
ALTER TABLE "TicketInventory"
  ADD CONSTRAINT "TicketInventory_available_nonnegative" CHECK ("availableQuantity" >= 0),
  ADD CONSTRAINT "TicketInventory_available_lte_total" CHECK ("availableQuantity" <= "totalQuantity"),
  ADD CONSTRAINT "TicketInventory_total_nonnegative" CHECK ("totalQuantity" >= 0);
ALTER TABLE "ReservationItem"
  ADD CONSTRAINT "ReservationItem_quantity_positive" CHECK ("quantity" > 0);
