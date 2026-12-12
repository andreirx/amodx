import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "fs";
import * as path from "path";
import { cutoverExpectation, paymentHistoryExpectation, GOLDEN_FILE, SCENARIOS, canonical, runTrace, serialize } from "./cmrc-1-command-trace.js";

/**
 * CMRC-4, T1b: transform only the expected side of the CMRC-1A trace. Keep the key grammar
 * independent of commerce-db.ts. Never transform handler output or rewrite the stored capture.
 *
 * The scenarios and the recorder are in `cmrc-1-command-trace.ts`. The golden was written by
 * `cmrc-1-command-trace.capture.test.ts` on the baseline (procedure in that file's header). A difference here means a
 * command or an answer changed: that is a stop condition of the slice, never a reason to capture the golden again.
 *
 * The six `vi.mock` lines are the same as in the capture file.
 */

vi.mock("../../src/lib/db.js", async () => (await import("./cmrc-1-command-trace.js")).dbModule);
vi.mock("../../src/lib/events.js", async () => (await import("./cmrc-1-command-trace.js")).eventsModule);
vi.mock("../../src/lib/tenant-verify.js", async () => (await import("./cmrc-1-command-trace.js")).tenantVerifyModule);
vi.mock("../../src/lib/recaptcha.js", async () => (await import("./cmrc-1-command-trace.js")).recaptchaModule);
vi.mock("@aws-sdk/client-ses", async () => (await import("./cmrc-1-command-trace.js")).sesModule);
vi.mock("@aws-sdk/s3-request-presigner", async () => (await import("./cmrc-1-command-trace.js")).presignerModule);

const goldenText = readFileSync(path.join(__dirname, GOLDEN_FILE), "utf8");
const golden = paymentHistoryExpectation(goldenText);

describe("CMRC-4 / PAYMENT-NOTE-1 — only authorized storage, mail key, audit and payment-history deltas", () => {
    let trace: Awaited<ReturnType<typeof runTrace>>;
    beforeAll(async () => { trace = await runTrace(); }, 120_000);

    it("the golden holds exactly the scenarios of the trace module (the golden lists them sorted by name)", () => {
        expect(Object.keys(golden.scenarios)).toEqual([...SCENARIOS.map((s) => s.name)].sort());
    });

    // One row per scenario, so a failure names the handler path that changed.
    it.each(SCENARIOS.map((s) => s.name))("%s", (name) => {
        expect(canonical(trace.scenarios[name])).toEqual(golden.scenarios[name]);
    });

    it("the whole trace serializes to the derived expectation, byte for byte", () => {
        expect(serialize(trace)).toBe(serialize(golden));
    });

    it("PAYMENT-NOTE-1 inventory: only expression and values of the four attempted payment updates change", () => {
        const before = cutoverExpectation(goldenText);
        const changed: string[] = [];
        for (const [name, scenario] of Object.entries(golden.scenarios)) {
            const original = before.scenarios[name];
            if (serialize(scenario) === serialize(original)) continue;
            changed.push(name);
            expect(scenario.answer).toEqual(original.answer);
            expect(scenario.effects).toHaveLength(original.effects.length);
            scenario.effects.forEach((effect, i) => {
                const old = original.effects[i];
                if (effect.kind !== "dynamodb" || old.kind !== "dynamodb" || effect.command !== "UpdateCommand") {
                    expect(effect).toEqual(old);
                    return;
                }
                const input = effect.input as any;
                const previous = old.input as any;
                expect(Object.keys(input).filter((key) => serialize(input[key]) !== serialize(previous[key])).sort())
                    .toEqual(["ExpressionAttributeValues", "UpdateExpression"]);
                const { ":emptyHistory": empty, ":paymentEntry": entry, ...values } = input.ExpressionAttributeValues;
                expect(values).toEqual(previous.ExpressionAttributeValues);
                expect(empty).toEqual([]);
                expect(entry).toEqual([{ status: values[":next"], timestamp: values[":now"], note: null }]);
            });
        }
        expect(changed.sort()).toEqual([
            "order payment: pending → paid with a note → 200, audit, mail",
            "order payment: no stored state → paid → 200, condition attribute_not_exists",
            "order payment: paid → refunded → 200, audit, no mail",
            "order payment: the state changed between read and write → 409",
        ].sort());
    });
});
