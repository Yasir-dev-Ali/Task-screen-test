# NOTES.md

## Task 1 — Conflict Detection Fix

Added `timeToMinutes`, `minutesToTime`, and `hasTimeOverlap` helpers at the top
of the file. The overlap check uses a standard interval-intersection formula:
two ranges [A, A+durA) and [B, B+durB) overlap iff A < B+durB && B < A+durA.
Back-to-back appointments (e.g. 09:00+60 and 10:00) are intentionally allowed —
only true overlaps are rejected. The check filters to `status === "scheduled"`
only, so cancelled/no-show slots remain bookable.

## Task 2 — Daily Schedule Endpoint

`GET /schedule/:date` filters to scheduled appointments, sorts by time, then
enriches each with the matching client name and email via a `.find()` on the
clients store. Free slots are computed by walking appointments in order and
collecting gaps between `cursor` (end of last block) and the next start time,
bounded by 09:00–17:00. Appointments starting before 09:00 or ending after
17:00 are clamped so bookedMinutes and freeMinutes always sum to exactly 480
(the working day). Edge cases covered: no appointments (one free slot spanning
the full day), fully packed days (empty freeSlots array), and overlapping
windows left over from before the fix was applied.
