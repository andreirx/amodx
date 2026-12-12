import { beforeEach, describe, expect, it, vi } from "vitest";

const seam = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../src/lib/db.js", () => ({ db: { send: seam.send } }));

import { MemoryTable } from "./memory-table.js";
import { handler as publicGet } from "../../src/orders/public-get.js";
import { orderHistoryHandler, orderLookupHandler, profileReadHandler } from "../../src/customers/self-service.js";

const PRIVATE = [{ status: "paid", timestamp: "2026-12-12T10:00:00.000Z", note: "PRIVATE-PAYMENT-SENTINEL" }];
const email = "buyer@example.invalid";
const statusHistory = [{ status: "confirmed", timestamp: "2026-12-11T10:00:00.000Z", note: "Public status note" }];
const order = {
    PK: "TENANT#t1", SK: "ORDER#o1", id: "o1", orderNumber: "TEST-0001", customerEmail: email,
    paymentStatus: "paid", paidAt: "2026-12-12T10:00:00.000Z", statusHistory, internalNotes: "PRIVATE-ORDER-SENTINEL",
};
const event = (body: Record<string, unknown> = {}) => ({
    headers: { "x-tenant-id": "t1" }, pathParameters: { id: "o1" }, queryStringParameters: { email },
    body: JSON.stringify({ email, ...body }),
    requestContext: { authorizer: { lambda: { sub: "renderer", role: "RENDERER", tenantId: "ALL" } } },
}) as never;
const callPublic = async () => await publicGet(event(), {} as never, () => {}) as { statusCode: number; body: string };

let table: MemoryTable;
beforeEach(() => {
    table = new MemoryTable();
    seam.send.mockReset().mockImplementation((cmd) => table.send(cmd));
});

describe("PAYMENT-NOTE-1 — customer output boundaries", () => {
    it("public order retains today's fields and status notes, but not keys or internalNotes", async () => {
        table.put(order);
        const res = await callPublic();
        expect(res.statusCode).toBe(200);
        const { PK, SK, internalNotes, ...expected } = order;
        expect(JSON.parse(res.body)).toEqual(expected);
        expect(res.body).toContain("Public status note");
        expect(res.body).not.toContain("PRIVATE-ORDER-SENTINEL");
    });

    it("public order excludes payment history and its private note without dropping other fields", async () => {
        table.put({ ...order, paymentHistory: PRIVATE });
        const res = await callPublic();
        expect(res.statusCode).toBe(200);
        const { PK, SK, internalNotes, ...expected } = order;
        expect(JSON.parse(res.body)).toEqual(expected);
        expect(res.body).not.toContain("paymentHistory");
        expect(res.body).not.toContain("PRIVATE-PAYMENT-SENTINEL");
    });

    it("renderer order history answers only its five fields, even with private data on the index", async () => {
        table.put({ PK: "TENANT#t1", SK: `CUSTORDER#${email}#o1`, orderNumber: "TEST-0001", total: 25,
            status: "confirmed", createdAt: "2026-12-11T10:00:00.000Z", paymentHistory: PRIVATE });
        const res = await orderHistoryHandler(event());
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body as string)).toEqual({ orders: [{ orderNumber: "TEST-0001", total: 25,
            status: "confirmed", createdAt: "2026-12-11T10:00:00.000Z", orderId: "o1" }] });
        expect(res.body).not.toContain("paymentHistory");
        expect(res.body).not.toContain("PRIVATE-PAYMENT-SENTINEL");
    });

    it("renderer profile projection answers only the five profile attributes", async () => {
        const profile = { email, name: "Synthetic Buyer", phone: null, birthday: null, defaultAddress: null };
        table.put({ PK: "TENANT#t1", SK: `CUSTOMER#${email}`, ...profile, paymentHistory: PRIVATE });
        const res = await profileReadHandler(event());
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body as string)).toEqual({ profile });
        expect(res.body).not.toContain("paymentHistory");
        expect(res.body).not.toContain("PRIVATE-PAYMENT-SENTINEL");
    });

    it.each([false, true])("renderer order lookup excludes payment history (full item double: %s)", async (fullItem) => {
        const stored = { ...order, paymentHistory: PRIVATE };
        table.put(stored);
        if (fullItem) seam.send.mockResolvedValue({ Item: stored });
        const res = await orderLookupHandler(event({ orderId: "o1" }));
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body as string)).toEqual({ order: { id: "o1", orderNumber: "TEST-0001", statusHistory } });
        expect(res.body).toContain("Public status note");
        expect(res.body).not.toContain("paymentHistory");
        expect(res.body).not.toContain("PRIVATE-PAYMENT-SENTINEL");
    });
});
