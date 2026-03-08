// ============================================================
// PART 1 — CODE REVIEW (30 minutes)
// ============================================================
//
// This file is a simplified order processing service.
// It has at least 4 issues — a mix of bugs and bad practices.
//
// Your task:
//   1. Find and fix all the bugs
//   2. Identify the bad practices and explain why they're bad
//   3. For each fix, write a short comment explaining what
//      was wrong and why your fix is correct
//
// Do NOT rewrite the entire file. Just fix what's broken
// and mark the bad practice.
// ============================================================

import { Request, Response } from "express";

interface Order {
  id: string;
  customerEmail: string;
  items: { name: string; price: number; qty: number }[];
  status: "pending" | "confirmed" | "cancelled";
  createdAt: Date;
}

// In-memory store (simulating a database)
const orders: Order[] = [];

// --- Helper: generate a simple ID ---
function generateId(): string {
  return Math.random().toString(36).substr(2, 9);
}

// --- Helper: send confirmation email ---
async function sendConfirmationEmail(email: string, orderId: string): Promise<boolean> {
  // Simulates an async email API call
  return new Promise((resolve) => {
    setTimeout(() => {
      console.log(`Email sent to ${email} for order ${orderId}`);
      resolve(true);
    }, 100);
  });
}


// BUG FIX 1: Off-by-one error — loop condition was `i <= items.length`,
// which causes items[items.length] to be accessed (undefined), throwing
// a runtime TypeError. Fixed to `i < items.length`.

// --- Helper: calculate order total ---
// Iterates through all items and sums up (price * qty) for each
function calculateTotal(items: { name: string; price: number; qty: number }[]): number {
  let total = 0;
  for (let i = 0; i < items.length; i++) {
    total += items[i].price * items[i].qty;
  }
  return total;
}

// --- POST /orders — Create a new order ---
// Validates input, calculates total, saves order, sends email, and confirms
async function createOrder(req: Request, res: Response) {
  const { customerEmail, items } = req.body;

  // Validate required fields before processing
  if (!customerEmail || !items) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const total = calculateTotal(items);

  const order: Order = {
    id: generateId(),
    customerEmail: customerEmail,
    items: items,
    status: "pending",
    createdAt: new Date(),
  };

  orders.push(order);

    // BUG FIX 2: Missing `await` on sendConfirmationEmail — without it, the
  // status is set to "confirmed" immediately before the email resolves (or
  // potentially fails). The order should only be confirmed after the email
  // succeeds. Wrapped in try/catch so a failed email doesn't silently
  // leave the order in a wrong state.

  // Send confirmation email and then update status to confirmed
  try {
    await sendConfirmationEmail(order.customerEmail, order.id);
    order.status = "confirmed";
  } catch (error) {
    console.error(`Failed to send confirmation email for order ${order.id}:`, error);
    return res.status(500).json({ error: "Failed to send confirmation email" });
  }


  return res.status(201).json({
    message: "Order created",
    orderId: order.id,
    total: total,
  });
}


// BUG FIX 3 (and BAD PRACTICE FIX 2): Both getOrder and cancelOrder used
// `==` (loose equality) instead of `===` (strict equality). The comment
// above each even said "strict comparison" — but the code contradicted it.
// With `==`, JavaScript coerces types before comparing, which can lead to
// subtle, hard-to-debug matches (e.g., 0 == "" is true). Always use `===`
// for predictable identity checks.


// --- GET /orders/:id — Get order by ID ---
// Uses strict comparison to find the order by ID
function getOrder(req: Request, res: Response) {
  const order = orders.find((o) => o.id === req.params.id);

  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }

  return res.status(200).json(order);
}

// --- DELETE /orders/:id — Cancel an order ---
// Uses strict comparison to find the order by ID
function cancelOrder(req: Request, res: Response) {
  const order = orders.find((o) => o.id === req.params.id);

  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }

  order.status = "cancelled";

  return res.status(200).json({ message: "Order cancelled", orderId: order.id });
}

export { createOrder, getOrder, cancelOrder };
