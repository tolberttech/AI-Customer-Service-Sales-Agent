import type { Tone } from "./ui";

export const STATUS: Record<string, [string, Tone]> = { AI: ["AI replying", "neutral"], WAITING: ["Waiting for you", "warn"], HUMAN: ["With your team", "good"], RESOLVED: ["Resolved", "neutral"] };
export const ORDER_TONE: Record<string, Tone> = { DRAFT: "warn", CONFIRMED: "neutral", PAID: "good", SHIPPED: "neutral", DELIVERED: "good", CANCELLED: "bad" };
export const BOOKING_TONE: Record<string, Tone> = { requested: "warn", confirmed: "good", cancelled: "bad", completed: "neutral" };
