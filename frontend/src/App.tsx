import { useEffect, useRef, useState } from "react";
import { Link, Route, Routes, useParams } from "react-router-dom";
import { createReservation, getEvent, getEvents, getMyReservations, payReservation } from "./api";
import type { Concert, Reservation, TicketTier } from "./types";

const tierLabels: Record<TicketTier, string> = {
  VIP: "VIP",
  FRONT_ROW: "Front Row",
  GENERAL_ADMISSION: "General Admission"
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short" }).format(new Date(value));
}

function Listing() {
  const [events, setEvents] = useState<Concert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    getEvents().then(setEvents).catch((err: Error) => setError(err.message)).finally(() => setLoading(false));
  }, []);
  if (loading) return <div className="state">Loading concerts…</div>;
  if (error) return <div className="alert error">{error}</div>;
  if (!events.length) return <div className="state">No concerts scheduled.</div>;
  return (
    <main className="page">
      <section className="hero"><p className="eyebrow">Live this season</p><h1>Find your next unforgettable night.</h1></section>
      <div className="concert-grid">
        {events.map((event) => (
          <article className="concert-card" key={event.id}>
            <div className="concert-art"><span>{event.artist.charAt(0)}</span></div>
            <div className="card-body">
              <p className="date">{formatDate(event.eventDate)}</p>
              <h2>{event.name}</h2>
              <p className="artist">{event.artist}</p>
              <p className="venue">{event.venue} · {event.location}</p>
              <p className="description">{event.description}</p>
              <Link className="primary" to={`/events/${event.id}`}>View tickets</Link>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}

function Details() {
  const { eventId } = useParams();
  const [event, setEvent] = useState<Concert>();
  const [quantities, setQuantities] = useState<Record<TicketTier, number>>({ VIP: 0, FRONT_ROW: 0, GENERAL_ADMISSION: 0 });
  const [reservation, setReservation] = useState<Reservation>();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const pendingRequest = useRef<{ selection: string; key: string } | null>(null);

  useEffect(() => {
    if (eventId) getEvent(eventId).then(setEvent).catch((err: Error) => setError(err.message)).finally(() => setLoading(false));
  }, [eventId]);

  const total = event?.inventory.reduce((sum, tier) =>
    sum + Number(tier.price) * quantities[tier.tier], 0) ?? 0;

  async function checkout() {
    if (!event || submitting) return;
    const tickets = event.inventory
      .filter((tier) => quantities[tier.tier] > 0)
      .map((tier) => ({ tier: tier.tier, quantity: quantities[tier.tier]! }));
    const selection = JSON.stringify({ eventId: event.id, tickets });
    if (pendingRequest.current?.selection !== selection) {
      pendingRequest.current = { selection, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    setError("");
    try { setReservation(await createReservation(event.id, tickets, pendingRequest.current.key)); }
    catch (err) { setError((err as Error).message); }
    finally { setSubmitting(false); }
  }

  if (loading) return <div className="state">Loading concert…</div>;
  if (error && !event) return <div className="alert error">{error}</div>;
  if (!event) return null;

  return (
    <main className="detail-page">
      <Link className="back" to="/">← All concerts</Link>
      <header className="detail-header"><div><p className="eyebrow">{formatDate(event.eventDate)}</p><h1>{event.name}</h1><p className="artist">{event.artist}</p><p>{event.venue} · {event.location}</p></div></header>
      {reservation ? <ReservationView reservation={reservation} onUpdate={setReservation} /> : (
        <section className="booking-panel">
          <div className="tiers">
            {event.inventory.map((tier) => (
              <div className="tier" key={tier.tier}>
                <div><h3>{tierLabels[tier.tier]}</h3><p>{tier.availableQuantity} available</p></div>
                <strong>${Number(tier.price).toFixed(2)}</strong>
                <div className="stepper">
                  <button aria-label={`Decrease ${tierLabels[tier.tier]}`} onClick={() => setQuantities((q) => ({ ...q, [tier.tier]: Math.max(0, q[tier.tier] - 1) }))}>−</button>
                  <span>{quantities[tier.tier]}</span>
                  <button aria-label={`Increase ${tierLabels[tier.tier]}`} disabled={quantities[tier.tier] >= Math.min(tier.availableQuantity, 20)} onClick={() => setQuantities((q) => ({ ...q, [tier.tier]: q[tier.tier] + 1 }))}>+</button>
                </div>
              </div>
            ))}
          </div>
          <aside className="summary"><p>Order summary</p><strong>${total.toFixed(2)}</strong><button className="primary" disabled={!total || submitting} onClick={checkout}>{submitting ? "Reserving…" : "Reserve tickets"}</button>{error && <div className="alert error">{error}</div>}</aside>
        </section>
      )}
    </main>
  );
}

function ReservationView({ reservation, onUpdate }: { reservation: Reservation; onUpdate: (value: Reservation) => void }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((new Date(reservation.expiresAt).getTime() - Date.now()) / 1000)));
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);
  useEffect(() => {
    if (reservation.status !== "PENDING") return;
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((new Date(reservation.expiresAt).getTime() - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [reservation]);

  async function pay(outcome: "SUCCESS" | "FAILED") {
    if (paying) return;
    setPaying(true);
    setError("");
    try { onUpdate(await payReservation(reservation.id, outcome)); }
    catch (err) { setError((err as Error).message); }
    finally { setPaying(false); }
  }
  const minute = Math.floor(seconds / 60);
  const second = String(seconds % 60).padStart(2, "0");
  return (
    <section className="reservation">
      <p className="eyebrow">Reservation {reservation.id}</p>
      <h2>{reservation.status}</h2>
      {reservation.status === "PENDING" && <div className="countdown">Hold expires in <strong>{minute}:{second}</strong></div>}
      <div className="reservation-items">{reservation.items.map((item) => <div key={item.id}><span>{item.quantity} × {tierLabels[item.tier]}</span><strong>${(Number(item.unitPrice) * item.quantity).toFixed(2)}</strong></div>)}</div>
      <div className="reservation-total"><span>Total</span><strong>${Number(reservation.totalAmount).toFixed(2)}</strong></div>
      {reservation.status === "PENDING" && seconds > 0 && <div className="payment-actions"><button className="primary" disabled={paying} onClick={() => void pay("SUCCESS")}>Simulate successful payment</button><button className="secondary" disabled={paying} onClick={() => void pay("FAILED")}>Simulate failed payment</button></div>}
      {reservation.status === "PENDING" && seconds === 0 && <div className="alert error">This reservation has expired. Please select tickets again.</div>}
      {reservation.status === "CONFIRMED" && <div className="alert success">Payment successful. Your tickets are confirmed.</div>}
      {reservation.status === "FAILED" && <div className="alert error">Payment failed. The inventory hold was released.</div>}
      {reservation.status === "EXPIRED" && <div className="alert error">This reservation expired and its tickets were released.</div>}
      {error && <div className="alert error">{error}</div>}
    </section>
  );
}

function MyTickets() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    getMyReservations()
      .then(setReservations)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="state">Loading your tickets…</div>;
  if (error) return <div className="alert error">{error}</div>;
  if (!reservations.length) {
    return (
      <main className="detail-page">
        <section className="reservation">
          <h1>My tickets</h1>
          <p>You do not have any bookings yet.</p>
          <Link className="primary" to="/">Browse concerts</Link>
        </section>
      </main>
    );
  }

  const booked = reservations.filter((reservation) => reservation.status === "CONFIRMED");
  return (
    <main className="detail-page">
      <h1>My tickets</h1>
      {booked.length === 0 && <div className="alert">You have no confirmed tickets yet.</div>}
      <div className="ticket-list">
        {booked.map((reservation) => {
          const event = reservation.items[0]?.inventory?.event;
          return (
            <article className="ticket-card" key={reservation.id}>
              <p className="eyebrow">Confirmed · {reservation.id}</p>
              <h2>{event?.name ?? "Concert"}</h2>
              {event && <p className="artist">{event.artist} · {event.venue}</p>}
              {event && <p>{formatDate(event.eventDate)} · {event.location}</p>}
              <div className="reservation-items">
                {reservation.items.map((item) => (
                  <div key={item.id}>
                    <span>{item.quantity} × {tierLabels[item.tier]}</span>
                    <strong>${(Number(item.unitPrice) * item.quantity).toFixed(2)}</strong>
                  </div>
                ))}
              </div>
              <div className="reservation-total"><span>Total</span><strong>${Number(reservation.totalAmount).toFixed(2)}</strong></div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

export default function App() {
  return (
    <>
      <nav><Link className="brand" to="/">ENCORE</Link><div className="nav-links"><Link to="/tickets">My tickets</Link></div></nav>
      <Routes><Route path="/" element={<Listing />} /><Route path="/events/:eventId" element={<Details />} /><Route path="/tickets" element={<MyTickets />} /></Routes>
    </>
  );
}
