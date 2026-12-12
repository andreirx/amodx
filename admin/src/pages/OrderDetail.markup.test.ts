// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// Existing Settings.markup.test.ts convention: real page/effects/events, only HTTP and identity replaced.
const api = vi.hoisted(() => ({ request: vi.fn(), order: {} as Record<string, any>, fail: false }));
vi.mock("@/lib/api", async (original) => ({
    ...(await original<typeof import("@/lib/api")>()), apiRequest: api.request,
}));
vi.mock("@/context/TenantContext", () => ({ useTenant: () => ({ currentTenant: { id: "t1", locale: "en-US" } }) }));
vi.mock("aws-amplify/auth", () => ({ signOut: vi.fn(), fetchAuthSession: vi.fn() }));
import OrderDetail from "./OrderDetail";

let container: HTMLDivElement;
let root: Root;
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text)!;
const note = () => container.querySelector<HTMLTextAreaElement>("#payment-internal-note")!;
const puts = () => api.request.mock.calls.filter(([, options]) => options?.method === "PUT");
async function enterNote(value: string) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note(), value);
        note().dispatchEvent(new Event("input", { bubbles: true }));
    });
}
async function mount() {
    await act(async () => {
        root.render(createElement(MemoryRouter, { initialEntries: ["/orders/o1"] }, createElement(Routes, {},
            createElement(Route, { path: "/orders/:id", element: createElement(OrderDetail) }))));
    });
}

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    api.order = { id: "o1", orderNumber: "TEST-0001", status: "confirmed", paymentStatus: "pending", items: [] };
    api.fail = false;
    api.request.mockReset().mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
        expect(path).toBe("/orders/o1");
        if (options?.method !== "PUT") return structuredClone(api.order);
        if (api.fail) throw new Error("Payment refused");
        const body = JSON.parse(options.body!);
        // HTTP response double only. Backend storage/atomicity is proved in its own suite.
        api.order.paymentStatus = body.paymentStatus;
        api.order.paymentHistory = [...(api.order.paymentHistory ?? []), {
            status: body.paymentStatus, timestamp: "2026-12-12T10:00:00.000Z", note: body.internalNote.trim() || null,
        }];
        return { message: "Payment status updated", paymentStatus: body.paymentStatus };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true); vi.spyOn(window, "alert").mockImplementation(() => {});
});
afterEach(async () => {
    await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks();
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
});

describe("PAYMENT-NOTE-1 — rendered order page", () => {
    it("renders the private optional note and empty history; real paid/refund clicks send internalNote, then show stored text", async () => {
        await mount();
        expect(container.innerHTML).toContain('for="payment-internal-note"');
        expect(note().maxLength).toBe(500);
        expect(container.textContent).toContain("Admin only. Not sent by email or shown to the customer.");
        expect(container.textContent).toContain("No payment history recorded.");
        await enterNote("  Transfer <reference> TEST-123  ");
        await act(async () => button("Mark as paid").click());
        expect(puts()).toHaveLength(1);
        expect(JSON.parse(puts()[0][1].body)).toEqual({ paymentStatus: "paid", internalNote: "  Transfer <reference> TEST-123  " });
        expect(note().value).toBe("");
        expect(container.innerHTML).toContain("Transfer &lt;reference&gt; TEST-123");
        expect(container.querySelector("time[datetime='2026-12-12T10:00:00.000Z']")).not.toBeNull();
        await enterNote("Refund TEST-456");
        await act(async () => button("Mark as refunded").click());
        expect(JSON.parse(puts()[1][1].body)).toEqual({ paymentStatus: "refunded", internalNote: "Refund TEST-456" });
        expect(container.querySelector("#payment-internal-note")).toBeNull();
        const entries = [...container.querySelectorAll("ol li")].map((e) => e.textContent);
        expect(entries).toHaveLength(2); expect(entries[0]).toContain("refunded"); expect(entries[0]).toContain("Refund TEST-456");
        expect(entries[1]).toContain("Transfer <reference> TEST-123");
        expect(window.confirm).toHaveBeenCalledTimes(2);
    });

    it("blank input is optional and a null-note entry still shows status and time", async () => {
        await mount();
        await act(async () => button("Mark as paid").click());
        expect(JSON.parse(puts()[0][1].body)).toEqual({ paymentStatus: "paid", internalNote: "" });
        const entry = container.querySelector("ol li")!;
        expect(entry.textContent).toContain("paid"); expect(entry.querySelector("time")).not.toBeNull();
        expect(entry.querySelector("p")).toBeNull();
    });

    it("cancel and failed payment retain the draft; failed payment never clears it or changes history", async () => {
        await mount(); await enterNote("Keep draft");
        vi.mocked(window.confirm).mockReturnValue(false);
        await act(async () => button("Mark as paid").click());
        expect(puts()).toHaveLength(0); expect(note().value).toBe("Keep draft");
        vi.mocked(window.confirm).mockReturnValue(true); api.fail = true;
        await act(async () => button("Mark as paid").click());
        expect(puts()).toHaveLength(1); expect(note().value).toBe("Keep draft");
        expect(window.alert).toHaveBeenCalledWith("Failed to update payment: Payment refused");
        expect(container.textContent).toContain("No payment history recorded.");
    });
});
