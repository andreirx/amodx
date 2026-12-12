import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "fs";
import * as path from "path";
import { cutoverExpectation, GOLDEN_FILE, SCENARIOS, canonical, runTrace, serialize } from "./cmrc-1-command-trace.js";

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
const golden = cutoverExpectation(goldenText);

describe("CMRC-4 T1b — only the authorized storage, mail key and audit deltas", () => {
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
});
