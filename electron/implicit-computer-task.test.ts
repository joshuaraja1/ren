import { afterEach, describe, expect, it, vi } from "vitest";
import { mayNeedCurrentInformation, planImplicitComputerTask } from "./implicit-computer-task.js";

const credentials = { apiKey: "test-key", model: "test-model", baseUrl: "https://api.openai.com/v1" };
const reply = (value: unknown) => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }),
});

afterEach(() => vi.unstubAllGlobals());

describe("implicit read-only device tasks", () => {
  it("considers direct result requests but leaves explanations and screen questions alone", () => {
    expect(mayNeedCurrentInformation("What's the weather?")).toBe(true);
    expect(mayNeedCurrentInformation("Can you tell me the latest score?")).toBe(true);
    expect(mayNeedCurrentInformation("What is 2 + 2?")).toBe(true); // The planner must reject it.
    expect(mayNeedCurrentInformation("What is this diagram?")).toBe(false);
    expect(mayNeedCurrentInformation("How does weather work?")).toBe(false);
    expect(mayNeedCurrentInformation("How do I open the Weather app?")).toBe(false);
    expect(mayNeedCurrentInformation("Write a note in Notes")).toBe(false);
  });

  it("plans a bounded read-only app check for a high-confidence current fact", async () => {
    const fetch = vi.fn(async () => reply({ mode: "operate", app: "Weather", confidence: 0.98 }));
    vi.stubGlobal("fetch", fetch);
    const task = await planImplicitComputerTask("What's the weather?", [], credentials);
    expect(task).toContain("Open Weather and inspect its current visible information");
    expect(task).toContain("Do not change data");
    const request = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(JSON.stringify(request)).not.toContain("data:image");
  });

  it("can choose a different relevant app without a domain-specific route", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ mode: "operate", app: "Stocks", confidence: 0.96 })));
    expect(await planImplicitComputerTask("What's the current stock price?", [], credentials)).toContain("Open Stocks");
  });

  it.each([
    { mode: "answer", app: null, confidence: 1 },
    { mode: "operate", app: "Terminal", confidence: 0.99 },
    { mode: "operate", app: "Weather", confidence: 0.65 },
    { mode: "operate", app: "../Weather", confidence: 1 },
    { mode: "operate", app: "Weather", confidence: 1.4 },
  ])("rejects an unsafe or uncertain plan: %j", async (decision) => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(decision)));
    expect(await planImplicitComputerTask("What's the weather?", [], credentials)).toBeNull();
  });

  it("skips provider calls for explanations or unavailable credentials", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await planImplicitComputerTask("Explain the weather chart", [], credentials)).toBeNull();
    expect(await planImplicitComputerTask("What's the weather?", [], null)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
