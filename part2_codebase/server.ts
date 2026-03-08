
import express from "express";
import { clients, appointments, generateId } from "./store";
import { Appointment, ApiResponse } from "./types";

const app = express();
app.use(express.json());

// ============================================================
// HELPER: Time conflict detection
// ============================================================

// Converts "HH:MM" to total minutes from midnight for arithmetic comparison
function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

// Converts total minutes from midnight back to "HH:MM" string
function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60).toString().padStart(2, "0");
  const m = (minutes % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

// Returns true if [startA, startA+durA) overlaps with [startB, startB+durB)
// Two appointments overlap if one starts before the other ends — strict overlap,
// so back-to-back appointments (e.g. 09:00+60 and 10:00) are allowed.
function hasTimeOverlap(
  startA: number, durA: number,
  startB: number, durB: number
): boolean {
  return startA < startB + durB && startB < startA + durA;
}

// ============================================================
// CLIENT ROUTES
// ============================================================

app.get("/clients", (req, res) => {
  res.json({ success: true, data: clients });
});

app.get("/clients/:id", (req, res) => {
  const client = clients.find((c) => c.id === req.params.id);
  if (!client) {
    return res.status(404).json({ success: false, error: "Client not found" });
  }
  res.json({ success: true, data: client });
});

// ============================================================
// APPOINTMENT ROUTES
// ============================================================

app.get("/appointments", (req, res) => {
  let result = [...appointments];

  if (req.query.clientId) {
    result = result.filter((a) => a.clientId === req.query.clientId);
  }
  if (req.query.status) {
    result = result.filter((a) => a.status === req.query.status);
  }
  if (req.query.date) {
    result = result.filter((a) => a.date === req.query.date);
  }

  res.json({ success: true, data: result });
});

// POST /appointments — create new appointment
app.post("/appointments", (req, res) => {
  const { clientId, service, date, time, duration, notes } = req.body;

  if (!clientId || !service || !date || !time || !duration) {
    return res.status(400).json({
      success: false,
      error: "Missing required fields: clientId, service, date, time, duration",
    });
  }

  const client = clients.find((c) => c.id === clientId);
  if (!client) {
    return res.status(400).json({ success: false, error: "Client not found" });
  }

  const validServices = ["consultation", "follow-up", "onboarding"];
  if (!validServices.includes(service)) {
    return res.status(400).json({
      success: false,
      error: "Invalid service. Must be: consultation, follow-up, or onboarding",
    });
  }

  // BUG FIX: Check for scheduling conflicts before creating the appointment.
  // Only "scheduled" appointments block new bookings — cancelled and no-show
  // appointments are ignored so those slots can be reused.
  const newStart = timeToMinutes(time);
  const newDuration = Number(duration);

  const conflict = appointments
    .filter((a) => a.date === date && a.status === "scheduled")
    .find((a) => hasTimeOverlap(newStart, newDuration, timeToMinutes(a.time), a.duration));

  if (conflict) {
    return res.status(409).json({
      success: false,
      error: `Time conflict with existing appointment ${conflict.id} (${conflict.time}, ${conflict.duration} min)`,
    });
  }

  const newAppointment: Appointment = {
    id: generateId(),
    clientId,
    service,
    date,
    time,
    duration: newDuration,
    status: "scheduled",
    notes: notes || undefined,
    createdAt: new Date().toISOString(),
  };

  appointments.push(newAppointment);
  res.status(201).json({ success: true, data: newAppointment });
});

// PATCH /appointments/:id — update appointment status
app.patch("/appointments/:id", (req, res) => {
  const appointment = appointments.find((a) => a.id === req.params.id);
  if (!appointment) {
    return res.status(404).json({ success: false, error: "Appointment not found" });
  }

  const { status, notes } = req.body;

  if (status) {
    const validStatuses = ["scheduled", "completed", "cancelled", "no-show"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ success: false, error: "Invalid status" });
    }
    appointment.status = status;
  }

  if (notes !== undefined) {
    appointment.notes = notes;
  }

  res.json({ success: true, data: appointment });
});

// ============================================================
// CLIENT SUMMARY
// ============================================================

app.get("/clients/:id/summary", (req, res) => {
  const client = clients.find((c) => c.id === req.params.id);
  if (!client) {
    return res.status(404).json({ success: false, error: "Client not found" });
  }

  const clientAppointments = appointments.filter((a) => a.clientId === client.id);
  const total = clientAppointments.length;
  const completed = clientAppointments.filter((a) => a.status === "completed").length;
  const cancelled = clientAppointments.filter((a) => a.status === "cancelled").length;
  const noShows = clientAppointments.filter((a) => a.status === "no-show").length;
  const upcoming = clientAppointments.filter((a) => a.status === "scheduled");

  res.json({
    success: true,
    data: {
      client,
      stats: { total, completed, cancelled, noShows },
      upcoming,
    },
  });
});

// ============================================================
// GET /schedule/:date — Daily schedule view
// ============================================================

const WORK_START = 9 * 60;  // 09:00 in minutes
const WORK_END = 17 * 60;   // 17:00 in minutes

app.get("/schedule/:date", (req, res) => {
  const { date } = req.params;

  // Only show scheduled appointments — completed/cancelled/no-show are
  // historical and shouldn't appear in the daily schedule view
  const dayAppointments = appointments
    .filter((a) => a.date === date && a.status === "scheduled")
    .sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));

  // Enrich each appointment with the client's name and email
  const enriched = dayAppointments.map((a) => {
    const client = clients.find((c) => c.id === a.clientId);
    return {
      id: a.id,
      client: {
        name: client?.name ?? "Unknown",
        email: client?.email ?? "Unknown",
      },
      service: a.service,
      time: a.time,
      duration: a.duration,
      status: a.status,
      ...(a.notes ? { notes: a.notes } : {}),
    };
  });

  // Compute free slots within working hours (09:00–17:00).
  // Walk through booked blocks chronologically; any gap between the end of
  // one block and the start of the next (or working-hours boundaries) is free.
  // Appointments that start before 09:00 or extend past 17:00 are clamped to
  // working hours so they don't produce nonsensical free-slot values.
  const freeSlots: { start: string; end: string; durationMinutes: number }[] = [];
  let cursor = WORK_START;
  let bookedMinutes = 0;

  for (const appt of dayAppointments) {
    const apptStart = Math.max(timeToMinutes(appt.time), WORK_START);
    const apptEnd = Math.min(timeToMinutes(appt.time) + appt.duration, WORK_END);

    // Gap before this appointment
    if (apptStart > cursor) {
      freeSlots.push({
        start: minutesToTime(cursor),
        end: minutesToTime(apptStart),
        durationMinutes: apptStart - cursor,
      });
    }

    // Only count time within working hours as booked
    if (apptEnd > cursor) {
      bookedMinutes += Math.max(0, apptEnd - Math.max(apptStart, cursor));
      cursor = Math.max(cursor, apptEnd);
    }
  }

  // Remaining gap after the last appointment
  if (cursor < WORK_END) {
    freeSlots.push({
      start: minutesToTime(cursor),
      end: minutesToTime(WORK_END),
      durationMinutes: WORK_END - cursor,
    });
  }

  const freeMinutes = WORK_END - WORK_START - bookedMinutes;

  res.json({
    success: true,
    data: {
      date,
      appointments: enriched,
      freeSlots,
      summary: {
        totalAppointments: enriched.length,
        bookedMinutes,
        freeMinutes,
      },
    },
  });
});

// ============================================================
// START SERVER
// ============================================================
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});