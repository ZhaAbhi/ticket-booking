import type { Concert, Reservation } from "./types";

const API = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({ error: "Invalid server response" }));
  if (!response.ok) throw new Error(data.error ?? "Request failed");
  return data as T;
}

export const getEvents = () => request<Concert[]>(`${API}/events`);
export const getEvent = (id: string) => request<Concert>(`${API}/events/${id}`);

export function createReservation(eventId: string, tickets: { tier: string; quantity: number }[], idempotencyKey: string) {
  return request<Reservation>(`${API}/reservations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ eventId, userId: "demo-user", tickets })
  });
}

export function getReservation(id: string) {
  return request<Reservation>(`${API}/reservations/${id}`);
}

export function getMyReservations() {
  return request<Reservation[]>(`${API}/users/demo-user/reservations`);
}

export function payReservation(id: string, outcome: "SUCCESS" | "FAILED") {
  return request<Reservation>(`${API}/reservations/${id}/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome })
  });
}
