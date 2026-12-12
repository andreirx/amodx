import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const { send, audit, mail } = vi.hoisted(() => {
    process.env.SES_FROM_EMAIL = "shop@example.invalid";
    return { send: vi.fn(), audit: vi.fn(), mail: vi.fn() };
});
vi.mock("../../src/lib/db.js", () => ({ db: { send }, TABLE_NAME: "test-main" }));
vi.mock("../../src/lib/events.js", () => ({ publishAudit: audit }));
vi.mock("@aws-sdk/client-ses", () => ({ SESClient: class { send = mail; }, SendEmailCommand: class { constructor(public input: unknown) {} } }));

import { handler } from "../../src/orders/update.js";

const NOW = "2026-12-12T10:00:00.000Z";
const KEY = { PK: "TENANT#t1", SK: "ORDER#o1" };
const initialOrder = () => ({ ...KEY, id: "o1", orderNumber: "TEST-0001", customerName: "Synthetic Buyer",
    customerEmail: "buyer@example.invalid", paymentStatus: "pending", internalNotes: "Unrelated internal text",
    statusHistory: [{ status: "placed", timestamp: "2026-12-11T10:00:00.000Z", note: "Public status note" }] });
let stored: Record<string, any>;
let writes: Record<string, any>[];
let beforeWrite: () => void;
const updates = () => send.mock.calls.map(([cmd]) => cmd).filter((cmd) => cmd instanceof UpdateCommand);

async function call(body: unknown) {
    return await (handler as any)({ headers: { "x-tenant-id": "t1" }, pathParameters: { id: "o1" }, body: JSON.stringify(body),
        requestContext: { http: { sourceIp: "127.0.0.1" }, authorizer: { lambda: {
            sub: "admin-test", email: "admin@example.invalid", role: "TENANT_ADMIN", tenantId: "t1",
        } } } }, {}, () => {}) as { statusCode: number; body: string };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    stored = initialOrder(); writes = []; beforeWrite = () => {};
    audit.mockReset().mockResolvedValue(undefined); mail.mockReset().mockResolvedValue({}); send.mockReset();
    send.mockImplementation(async (cmd) => {
        if (cmd instanceof GetCommand) {
            if (cmd.input.Key?.PK === "SYSTEM") return { Item: { name: "Test Shop", integrations: {
                contactEmail: "admin@example.invalid", orderProcessingEmail: "processing@example.invalid",
            }, orderEmailConfig: { templates: { paid: {
                subject: "Paid {{note}}", body: "Customer note: {{note}}; {{paymentHistory}}; {{internalNote}}",
                sendToCustomer: true, sendToAdmin: true, sendToProcessing: true,
            } } } } };
            return { Item: structuredClone(stored) };
        }
        if (!(cmd instanceof UpdateCommand)) throw new Error("Unexpected command");
        const input = cmd.input;
        const v = input.ExpressionAttributeValues!;
        // Test-local SDK contract: only this one conditional SET form is accepted. No partial mutation on failure.
        expect(input.TableName).toBe("test-commerce"); expect(input.Key).toEqual(KEY);
        const time = v[":next"] === "paid" ? "paidAt" : "refundedAt";
        expect(input.UpdateExpression).toBe(`SET #paymentStatus = :next, #updatedAt = :now, #${time} = :now, paymentHistory = list_append(if_not_exists(paymentHistory, :emptyHistory), :paymentEntry)`);
        expect(input.ExpressionAttributeNames).toEqual({ "#paymentStatus": "paymentStatus", "#updatedAt": "updatedAt", [`#${time}`]: time });
        expect(input.ConditionExpression).toBe(v[":previous"] === undefined
            ? "attribute_exists(SK) AND attribute_not_exists(#paymentStatus)"
            : "attribute_exists(SK) AND #paymentStatus = :previous");
        beforeWrite();
        const matches = v[":previous"] === undefined ? !("paymentStatus" in stored) : stored.paymentStatus === v[":previous"];
        if (!matches) throw Object.assign(new Error("Conditional check failed"), { name: "ConditionalCheckFailedException" });
        const next = structuredClone(stored);
        next.paymentStatus = v[":next"]; next.updatedAt = v[":now"]; next[time] = v[":now"];
        next.paymentHistory = [...(stored.paymentHistory ?? v[":emptyHistory"]), ...v[":paymentEntry"]];
        stored = next; writes.push(structuredClone(next));
        return {};
    });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("PAYMENT-NOTE-1 — private payment transition storage", () => {
    it("stores each transition and trimmed note in ONE conditional update, preserves previous entries and unrelated data", async () => {
        const original = initialOrder();
        expect((await call({ paymentStatus: "paid", internalNote: "  Transfer reference TEST-123 \n" })).statusCode).toBe(200);
        expect(writes).toHaveLength(1); expect(updates()).toHaveLength(1);
        expect(stored.paymentHistory).toEqual([{ status: "paid", timestamp: NOW, note: "Transfer reference TEST-123" }]);
        expect((await call({ paymentStatus: "refunded", internalNote: "Refund reference TEST-456" })).statusCode).toBe(200);
        expect(writes).toHaveLength(2); expect(updates()).toHaveLength(2);
        expect(stored.paymentHistory).toEqual([
            { status: "paid", timestamp: NOW, note: "Transfer reference TEST-123" },
            { status: "refunded", timestamp: NOW, note: "Refund reference TEST-456" },
        ]);
        expect(stored.statusHistory).toEqual(original.statusHistory); expect(stored.internalNotes).toBe(original.internalNotes);
        expect(stored.paidAt).toBe(NOW); expect(stored.refundedAt).toBe(NOW);
        for (const [entry] of audit.mock.calls) {
            expect(entry.target).toEqual({ title: "TEST-0001" });
            expect(Object.keys(entry.details).sort()).toEqual(["next", "previous"]);
            expect(entry.actor.email).toBe("admin@example.invalid");
            expect(JSON.stringify(entry)).not.toContain("reference");
        }
    });

    it.each([undefined, "", " \n "])("absent or blank note (%j) stores null; old order without paymentStatus is supported", async (internalNote) => {
        delete stored.paymentStatus;
        expect((await call({ paymentStatus: "paid", internalNote })).statusCode).toBe(200);
        expect(stored.paymentHistory).toEqual([{ status: "paid", timestamp: NOW, note: null }]);
        expect(writes).toHaveLength(1);
    });

    it("500 raw characters are accepted and then trimmed; a longer raw string is refused like note", async () => {
        const valid = " " + "x".repeat(498) + " ";
        expect((await call({ paymentStatus: "paid", internalNote: valid })).statusCode).toBe(200);
        expect(stored.paymentHistory[0].note).toBe("x".repeat(498));
        send.mockClear();
        const res = await call({ paymentStatus: "refunded", internalNote: " " + "x".repeat(500) });
        expect(res.statusCode).toBe(400);
        expect(JSON.parse(res.body)).toEqual({ error: "internalNote must be text of at most 500 characters" });
        expect(send).not.toHaveBeenCalled();
    });

    it.each([null, 1, true, [], {}, "x".repeat(501)])("invalid internalNote (%j) refuses before any read/write", async (internalNote) => {
        const res = await call({ paymentStatus: "paid", internalNote });
        expect(res.statusCode).toBe(400);
        expect(JSON.parse(res.body)).toEqual({ error: "internalNote must be text of at most 500 characters" });
        expect(send).not.toHaveBeenCalled(); expect(writes).toEqual([]);
    });

    it.each([{ internalNote: "Private" }, { internalNote: "Private", trackingNumber: "TEST-TRACK" }, { internalNote: null }])(
        "internalNote without paymentStatus refuses the WHOLE request (%j)", async (body) => {
            const res = await call(body);
            expect(res.statusCode).toBe(400); expect(JSON.parse(res.body)).toEqual({ error: "internalNote requires paymentStatus" });
            expect(send).not.toHaveBeenCalled(); expect(writes).toEqual([]);
        });

    it("a changed state yields 409 with NO payment/note write, audit or mail (positive write control above)", async () => {
        const concurrent = { ...initialOrder(), paymentStatus: "paid", paidAt: "2026-12-12T09:59:59.000Z" };
        beforeWrite = () => { stored = structuredClone(concurrent); };
        const res = await call({ paymentStatus: "paid", internalNote: "PRIVATE-RACE-SENTINEL" });
        expect(res.statusCode).toBe(409); expect(updates()).toHaveLength(1);
        expect(stored).toEqual(concurrent); expect(writes).toEqual([]);
        expect(audit).not.toHaveBeenCalled(); expect(mail).not.toHaveBeenCalled();
    });

    it("no-op and refused transitions cannot be used to append notes", async () => {
        for (const paymentStatus of ["pending", "refunded"]) {
            const before = structuredClone(stored);
            expect((await call({ paymentStatus, internalNote: "No append" })).statusCode).toBe(paymentStatus === "pending" ? 200 : 409);
            expect(stored).toEqual(before);
        }
        expect(updates()).toEqual([]); expect(writes).toEqual([]); expect(audit).not.toHaveBeenCalled(); expect(mail).not.toHaveBeenCalled();
    });

    it("legacy note stays untrimmed in every paid mail; internalNote/history never enter mail or audit", async () => {
        const res = await call({ paymentStatus: "paid", note: "  CUSTOMER-MAIL-SENTINEL  ", internalNote: "PRIVATE-PAYMENT-SENTINEL" });
        expect(res.statusCode).toBe(200); expect(mail).toHaveBeenCalledTimes(2);
        expect(mail.mock.calls[0][0].input.Destination.ToAddresses).toEqual(["buyer@example.invalid"]);
        expect(mail.mock.calls[1][0].input.Destination.ToAddresses).toEqual(["admin@example.invalid", "processing@example.invalid"]);
        for (const [cmd] of mail.mock.calls) {
            expect(cmd.input.Message.Subject.Data).toBe("[Test Shop] Paid   CUSTOMER-MAIL-SENTINEL  ");
            expect(cmd.input.Message.Body.Text.Data).toBe("Customer note:   CUSTOMER-MAIL-SENTINEL  ; {{paymentHistory}}; {{internalNote}}");
            expect(JSON.stringify(cmd.input)).not.toContain("PRIVATE-PAYMENT-SENTINEL");
        }
        expect(JSON.stringify(stored)).not.toContain("CUSTOMER-MAIL-SENTINEL");
        expect(JSON.stringify(audit.mock.calls)).not.toContain("SENTINEL");
        mail.mockClear();
        expect((await call({ paymentStatus: "refunded", note: "Unused legacy refund note", internalNote: "Private refund" })).statusCode).toBe(200);
        expect(mail).not.toHaveBeenCalled(); expect(stored.paymentHistory[1].note).toBe("Private refund");
    });
});
