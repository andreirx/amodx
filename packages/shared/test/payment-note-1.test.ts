import { describe, expect, it } from "vitest";
import { OrderSchema, PaymentHistoryEntrySchema } from "../src/orders-and-customers.js";

describe("PAYMENT-NOTE-1 — admin payment history data", () => {
    it("old orders without paymentHistory default to an empty list", () => {
        expect(OrderSchema.shape.paymentHistory.parse(undefined)).toEqual([]);
    });
    it("history preserves its status, timestamp and nullable note, with one absence representation", () => {
        for (const note of ["Transfer TEST-123", null]) {
            const entry = { status: "paid", timestamp: "2026-12-12T10:00:00.000Z", note };
            expect(PaymentHistoryEntrySchema.parse(entry)).toEqual(entry);
        }
        expect(PaymentHistoryEntrySchema.safeParse({ status: "paid", timestamp: "now" }).success).toBe(false);
    });
    it("refuses an unknown payment state or a non-text non-null note", () => {
        expect(PaymentHistoryEntrySchema.safeParse({ status: "PAID", timestamp: "now", note: null }).success).toBe(false);
        expect(PaymentHistoryEntrySchema.safeParse({ status: "refunded", timestamp: "now", note: 123 }).success).toBe(false);
    });
});
