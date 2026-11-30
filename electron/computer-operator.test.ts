import { afterEach, describe, expect, it, vi } from "vitest";
import { activateComputerTarget, computerInputInvocation, nativeAction, parseComputerAction, performComputerAction, planComputerAction, quitComputerTarget, readComputerTarget, screenPoint, selectComputerQuitTarget, selectComputerTarget } from "./computer-operator.js";
import { namedAppToQuit, namedAppsToQuit, namedAppsToQuitFromHistory, targetRequestForAction, wantsAppQuit, wantsComputerExecution } from "./computer-intent.js";

afterEach(() => vi.unstubAllGlobals());

describe("computer action boundary", () => {
  it("selects an explicitly named visible app instead of the assistant host", () => {
    const apps = [{ bundle: "com.openai.codex", name: "ChatGPT" }, { bundle: "com.apple.TextEdit", name: "TextEdit" }];
    expect(selectComputerTarget("Type this in TextEdit", apps)).toBe("com.apple.TextEdit");
    expect(selectComputerTarget("Type REN UI automation test in the open TextEdit document for me.", [
      { bundle: "ai.ren.teacher", name: "Ren" }, { bundle: "com.apple.TextEdit", name: "TextEdit" },
    ])).toBe("com.apple.TextEdit");
    expect(() => selectComputerTarget("Operate Ren for me", [
      { bundle: "ai.ren.teacher", name: "Ren" }, { bundle: "com.apple.TextEdit", name: "TextEdit" },
    ])).toThrow(/cannot operate/);
    expect(() => selectComputerTarget("Type this in the app", apps)).toThrow(/Keep the app/);
    expect(() => selectComputerTarget("Type this in TextEdit", [{ bundle: "com.openai.codex", name: "ChatGPT" }])).toThrow(/named app/);
    expect(selectComputerTarget("Make a sketch in Fusion", [{ bundle: "com.autodesk.fusion", name: "Autodesk Fusion 360" }])).toBe("com.autodesk.fusion");
    expect(selectComputerTarget("Create a table in excel", [{ bundle: "com.microsoft.Excel", name: "Microsoft Excel" }])).toBe("com.microsoft.Excel");
    expect(() => selectComputerTarget("Create a table in excel", [{ bundle: "com.apple.Safari", name: "Safari" }])).toThrow(/named app/);
    expect(selectComputerTarget("Type in TextEdit", [{ bundle: "com.apple.Safari", name: "Safari" }], [
      { bundle: "com.apple.Safari", name: "Safari" }, { bundle: "com.apple.TextEdit", name: "TextEdit" },
    ])).toBe("com.apple.TextEdit");
    expect(selectComputerTarget("Type hello in the ChatGPT text box", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ])).toBe("com.apple.Safari");
    expect(selectComputerTarget("Type a query in the YouTube search box", [
      { bundle: "com.google.Chrome", name: "Google Chrome" },
    ])).toBe("com.google.Chrome");
    expect(() => selectComputerTarget("Type hello in the ChatGPT text box", [
      { bundle: "com.apple.Safari", name: "Safari" },
      { bundle: "com.google.Chrome", name: "Google Chrome" },
    ])).toThrow(/More than one browser/);
    expect(() => selectComputerTarget("Type hello in Excel", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ])).toThrow(/named app/);
    expect(selectComputerTarget("Open the Weather app and tell me the forecast", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [
      { bundle: "com.apple.Safari", name: "Safari" },
      { bundle: "ai.ren.teacher", name: "Ren" },
    ], [
      { bundle: "com.apple.weather", name: "Weather" },
    ])).toBe("com.apple.weather");
    expect(selectComputerTarget("Open Weather", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [
      { bundle: "com.example.weatherlite", name: "Weather Lite" },
    ], [
      { bundle: "com.apple.weather", name: "Weather" },
    ])).toBe("com.apple.weather");
    expect(selectComputerTarget("Open Excel", [], [], [
      { bundle: "com.microsoft.Excel", name: "Microsoft Excel" },
    ])).toBe("com.microsoft.Excel");
    expect(selectComputerTarget("Open Notes and write about Weather", [], [
      { bundle: "com.apple.weather", name: "Weather" },
    ], [
      { bundle: "com.apple.Notes", name: "Notes" },
    ])).toBe("com.apple.Notes");
    expect(selectComputerTarget("Open the File menu", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [
      { bundle: "com.apple.Safari", name: "Safari" },
      { bundle: "com.example.filemanager", name: "File Manager" },
    ], [
      { bundle: "com.apple.weather", name: "Weather" },
    ])).toBe("com.apple.Safari");
    expect(selectComputerTarget("Open the Bookmarks menu", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [
      { bundle: "com.example.bookmarks", name: "Bookmarks Manager" },
    ], [])).toBe("com.apple.Safari");
    expect(selectComputerTarget("Type hello", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [], [
      { bundle: "com.apple.TextEdit", name: "TextEdit" },
    ])).toBe("com.apple.Safari");
    expect(selectComputerTarget("Write hello in Notes", [], [], [
      { bundle: "com.apple.Notes", name: "Notes" },
    ])).toBe("com.apple.Notes");
    expect(selectComputerTarget("Write hello in a Google Doc", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [], [])).toBe("com.apple.Safari");
    expect(() => selectComputerTarget("Open the Weather app", [
      { bundle: "com.apple.Safari", name: "Safari" },
    ], [], [])).toThrow(/could not find the named app/);
    expect(() => selectComputerTarget("Open Weather", [], [], [
      { bundle: "com.apple.weather", name: "Weather" },
      { bundle: "com.example.weather", name: "Weather" },
    ])).toThrow(/More than one installed app/);
    expect(() => selectComputerTarget("Open Weather", [], [], [
      { bundle: "com.example.weatherlite", name: "Weather Lite" },
    ])).toThrow(/could not find the named app/);
    expect(() => selectComputerTarget("Open Ren for me", [], [], [
      { bundle: "ai.ren.teacher", name: "Ren" },
    ])).toThrow(/cannot operate/);
  });
  it("maps image fractions to Electron/Quartz screen points, including an offset display", () => {
    const bounds = { x: -1440, y: 180, width: 1440, height: 900 };
    expect(screenPoint({ x: 0, y: 0 }, bounds)).toEqual({ x: -1440, y: 180 });
    expect(screenPoint({ x: 1, y: 1 }, bounds)).toEqual({ x: -1, y: 1079 });
    expect(nativeAction({ action: "drag", from: { x: 0.25, y: 0.5 }, to: { x: 0.75, y: 0.5 } }, bounds)).toEqual({
      action: "drag", from: { x: -1080, y: 630 }, to: { x: -361, y: 630 },
    });
  });

  it("runs the packaged native helper directly and keeps Swift for development", () => {
    const request = { action: "activate", expectedBundle: "com.apple.TextEdit", screenBounds: { x: 0, y: 0, width: 1440, height: 900 } };
    expect(computerInputInvocation("/app/Resources/ren-input-helper", request)).toEqual({
      command: "/app/Resources/ren-input-helper", args: [JSON.stringify(request)],
    });
    expect(computerInputInvocation("/project/scripts/ren-input.swift", request)).toEqual({
      command: "/usr/bin/swift", args: ["/project/scripts/ren-input.swift", JSON.stringify(request)],
    });
  });

  it("stops safely when the native helper cannot run", async () => {
    const bounds = { x: 0, y: 0, width: 1440, height: 900 };
    const missing = "/missing/ren-input-helper";
    await expect(readComputerTarget(missing, "Type hello", bounds)).rejects.toThrow(/could not identify/);
    await expect(activateComputerTarget(missing, "com.apple.TextEdit", bounds)).rejects.toThrow(/could not activate/);
    await expect(performComputerAction({ action: "type", text: "hello" }, bounds, missing, "com.apple.TextEdit")).rejects.toThrow(/could not perform/);
    await expect(quitComputerTarget(missing, "com.apple.TextEdit", bounds)).rejects.toThrow(/could not verify/);
    await expect(quitComputerTarget(missing, "ai.ren.teacher", bounds)).rejects.toThrow(/cannot close/);
  });

  it("routes a quit request to the running app without launching a closed app", () => {
    const visible = [{ bundle: "com.apple.Safari", name: "Safari" }, { bundle: "com.apple.weather", name: "Weather" }];
    const running = [...visible, { bundle: "ai.ren.teacher", name: "Ren" }];
    expect(wantsAppQuit("Hey Ren, close the app")).toBe(true);
    expect(wantsAppQuit("Can you quit Weather app?")).toBe(true);
    expect(wantsAppQuit("Can you close the Weather app for me?")).toBe(true);
    expect(wantsAppQuit("Close it for me")).toBe(true);
    expect(wantsAppQuit("Now, can you close the app for me? ")).toBe(true);
    expect(wantsAppQuit("Okay, and then close Weather, please.")).toBe(true);
    expect(wantsAppQuit("And can you close out the Weather app now? ")).toBe(true);
    expect(wantsAppQuit("Can you just close it for me, please? ")).toBe(true);
    expect(wantsAppQuit("Can you also quit Weather now? ")).toBe(true);
    expect(wantsAppQuit("I need you to quit the Weather app.")).toBe(true);
    const recordedRequest = "Hey Ren, can you quit the Messages app and the Weather app for me?";
    expect(wantsAppQuit(recordedRequest)).toBe(true);
    expect(wantsComputerExecution(recordedRequest)).toBe(true);
    expect(namedAppsToQuit(recordedRequest)).toEqual(["Messages", "Weather"]);
    const recordedRestatement = "Okay, hey Ren, can you go ahead and close the weather app and the messages app fully close out of it, X them out, I don't wanna use them anymore.";
    expect(wantsAppQuit(recordedRestatement)).toBe(true);
    expect(wantsComputerExecution(recordedRestatement)).toBe(true);
    expect(namedAppsToQuit(recordedRestatement)).toEqual(["weather", "messages"]);
    const openedApps = [{ role: "user" as const, content: "Hey Ren, can you go ahead and open the messages app and the weather app for me?" },
      { role: "assistant" as const, content: "I opened Messages and Weather." }];
    const recordedFollowUp = "Okay, hey Ren, now that you've opened them up, I just saw them and I don't need to use them anymore, can you go ahead and close them for me now?";
    expect(wantsAppQuit(recordedFollowUp)).toBe(true);
    expect(wantsComputerExecution(recordedFollowUp)).toBe(true);
    expect(namedAppsToQuitFromHistory(recordedFollowUp, openedApps)).toEqual(["messages", "weather"]);
    expect(namedAppsToQuitFromHistory("Hey Ren, can you just close the two apps for me?", openedApps)).toEqual(["messages", "weather"]);
    expect(namedAppsToQuitFromHistory("Hey Ren, can you close the two apps for me?", openedApps)).toEqual(["messages", "weather"]);
    expect(namedAppsToQuitFromHistory("Can you close them?", [])).toBeNull();
    expect(targetRequestForAction(recordedRequest, [])).toBe(recordedRequest);
    expect(namedAppsToQuit("Can you close Messages, Weather, and Notes?")).toEqual(["Messages", "Weather", "Notes"]);
    const twoApps = [{ bundle: "com.apple.MobileSMS", name: "Messages" }, { bundle: "com.apple.weather", name: "Weather" }];
    expect(namedAppsToQuit(recordedRequest)?.map((name) => selectComputerQuitTarget(`quit ${name} app`, twoApps, twoApps)))
      .toEqual(["com.apple.MobileSMS", "com.apple.weather"]);
    expect(wantsComputerExecution("Now, can you close the app for me? ")).toBe(true);
    expect(wantsComputerExecution("Okay, and then close Weather, please.")).toBe(true);
    expect(namedAppToQuit("Okay, and then close Weather, please.")).toBe("Weather");
    expect(namedAppToQuit("Now, can you close the app for me? ")).toBe(null);
    expect(wantsComputerExecution("Close Weather app")).toBe(true);
    expect(wantsAppQuit("How do I close the app? ")).toBe(false);
    expect(wantsAppQuit("Close the window")).toBe(false);
    expect(wantsAppQuit("Close the document in Weather")).toBe(false);
    expect(wantsAppQuit("Close enough")).toBe(false);
    expect(wantsAppQuit("Could you close this window, please?")).toBe(false);
    expect(wantsAppQuit("And then close the tab for me")).toBe(false);
    expect(wantsAppQuit("Close the Messages window and Weather app")).toBe(false);
    expect(wantsAppQuit("Can you tell me how to close the Weather app?")).toBe(false);
    expect(wantsAppQuit("I just closed the Weather app.")).toBe(false);
    expect(wantsAppQuit("How do I close the two apps?")).toBe(false);
    expect(wantsAppQuit("I can't close them for you.")).toBe(false);
    expect(wantsComputerExecution("How do I close the Weather app?")).toBe(false);
    const history = [
      { role: "user" as const, content: "Open Weather app and tell me what it shows" },
      { role: "assistant" as const, content: "Weather is showing Chicago" },
    ];
    const context = targetRequestForAction("Close the app", history);
    expect(context).toBe(history[0].content);
    expect(targetRequestForAction("Close it for me", history)).toBe(history[0].content);
    expect(targetRequestForAction("Now, can you close the app for me?", history)).toBe(history[0].content);
    expect(selectComputerQuitTarget(context, visible, running)).toBe("com.apple.weather");
    expect(targetRequestForAction("Close Safari app", history)).toBe("Close Safari app");
    expect(selectComputerQuitTarget("Close Safari app", visible, running)).toBe("com.apple.Safari");
    expect(selectComputerQuitTarget("Can you close the Weather app for me?", visible, running)).toBe("com.apple.weather");
    expect(selectComputerQuitTarget("Okay, and then close Weather, please.", visible, running)).toBe("com.apple.weather");
    expect(selectComputerQuitTarget("Close the app", visible, running)).toBe("com.apple.Safari");
    expect(() => selectComputerQuitTarget(context, [{ bundle: "com.apple.Safari", name: "Safari" }], [
      { bundle: "com.apple.Safari", name: "Safari" },
    ])).toThrow(/not running/);
    expect(() => selectComputerQuitTarget("Close Ren app", visible, running)).toThrow(/cannot close/);
  });

  it("rejects invalid, oversized, or invented actions", () => {
    expect(() => parseComputerAction({ action: "click", x: 1.2, y: 0.3 })).toThrow();
    expect(() => parseComputerAction({ action: "drag", from: { x: 0, y: 0 }, to: { x: -1, y: 0 } })).toThrow();
    expect(() => parseComputerAction({ action: "type", text: "x".repeat(1001) })).toThrow();
    expect(() => parseComputerAction({ action: "key", key: "Cmd+Q" })).toThrow();
    expect(() => parseComputerAction({ action: "shell", command: "rm -rf /" })).toThrow();
    expect(parseComputerAction({ action: "click", x: 0.4, y: 0.6 })).toEqual({ action: "click", x: 0.4, y: 0.6 });
  });

  it("routes an explicit delegation after guidance without routing an ordinary explanation", () => {
    const history = [{ role: "user" as const, content: "Walk me through meshing this part in the CAD software" }];
    expect(wantsComputerExecution("Do it for me", history)).toBe(true);
    expect(wantsComputerExecution("Click the visible button for me")).toBe(true);
    expect(wantsComputerExecution("I want to design a bracket in Blender. Can you do it for me?")).toBe(true);
    expect(wantsComputerExecution("Run FEA in this software")).toBe(true);
    expect(wantsComputerExecution("Configure the titration in this app")).toBe(true);
    expect(wantsComputerExecution("Create a CAD model in Fusion 360 for me")).toBe(true);
    expect(wantsComputerExecution("Create a table in excel for me")).toBe(true);
    expect(wantsComputerExecution("Make a sketch in figma")).toBe(true);
    expect(wantsComputerExecution("Hey Ren, can you type hello for me in the ChatGPT text box?")).toBe(true);
    expect(wantsComputerExecution("Hey Ren, type hello, how are you?", [
      { role: "user", content: "Can you type hello for me in the ChatGPT text box?" },
      { role: "assistant", content: "I typed hello." },
    ])).toBe(true);
    expect(wantsComputerExecution("Can you write hello in the ChatGPT text box?")).toBe(true);
    expect(wantsComputerExecution("What's the weather? Open the Weather app and tell me.")).toBe(true);
    expect(wantsComputerExecution("What's the weather, can you open the weather app and tell me?")).toBe(true);
    expect(wantsComputerExecution("Hey Ren, open Notes and write a draft for me.")).toBe(true);
    expect(wantsComputerExecution("I need you to launch the calculator app.")).toBe(true);
    expect(wantsComputerExecution("Write hello in Notes for me")).toBe(true);
    expect(wantsComputerExecution("Write hello on a Google Doc for me")).toBe(true);
    expect(wantsComputerExecution("Please enter hello into the search field")).toBe(true);
    expect(wantsComputerExecution("How do I build this plane in my design software?", history)).toBe(false);
    expect(wantsComputerExecution("How does meshing work?", history)).toBe(false);
    expect(wantsComputerExecution("How do I click the mesh button?", history)).toBe(false);
    expect(wantsComputerExecution("Explain how to create a file in Excel", history)).toBe(false);
    expect(wantsComputerExecution("Can you show me how to create a chart in Excel?", history)).toBe(false);
    expect(wantsComputerExecution("Tell me where to click this button", history)).toBe(false);
    expect(wantsComputerExecution("How do I open the Weather app?", history)).toBe(false);
    expect(wantsComputerExecution("What will happen when I open the Weather app?", history)).toBe(false);
    expect(wantsComputerExecution("What's the weather in Chicago?", history)).toBe(false);
    expect(wantsComputerExecution("Tell me the weather", history)).toBe(false);
    expect(wantsComputerExecution("Create a summary in plain English")).toBe(false);
    expect(wantsComputerExecution("Create a document in plain English")).toBe(false);
    expect(wantsComputerExecution("Do this math for me")).toBe(false);
    expect(wantsComputerExecution("What type of model is this?")).toBe(false);
    expect(wantsComputerExecution("Write a short poem about the screen")).toBe(false);
  });

  it("keeps a brief follow-up in the prior target while respecting a new target", () => {
    const history = [
      { role: "user" as const, content: "Can you type hello in the ChatGPT text box?" },
      { role: "assistant" as const, content: "I typed hello." },
    ];
    expect(targetRequestForAction("Type hello, how are you?", history)).toBe(history[0].content);
    expect(selectComputerTarget(targetRequestForAction("Type hello, how are you?", history), [
      { bundle: "com.apple.Safari", name: "Safari" },
    ])).toBe("com.apple.Safari");
    expect(targetRequestForAction("Type this in TextEdit", history)).toBe("Type this in TextEdit");
    expect(targetRequestForAction("Type this in the Chrome browser", history)).toBe("Type this in the Chrome browser");
    expect(targetRequestForAction("Open the Weather app", history)).toBe("Open the Weather app");
    expect(targetRequestForAction("Type thanks", [
      ...history,
      { role: "user", content: "Type hello, how are you?" },
      { role: "assistant", content: "I typed that." },
    ])).toBe(history[0].content);
    expect(targetRequestForAction("Type hello", [
      ...history, { role: "user", content: "What is on my screen?" },
    ])).toBe("Type hello");
  });

  it("sends one screenshot and accepts only one structured next action", async () => {
    const fetchMock = vi.fn(async (_url, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.messages[1].content[1].image_url.url).toBe("data:image/png;base64,AAAA");
      expect(body.messages[1].content[0].text).toContain("Task: place a box");
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"action":"click","x":0.3,"y":0.7}' } }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await planComputerAction("place a box", "data:image/png;base64,AAAA", [], { apiKey: "test", baseUrl: "https://api.openai.com/v1", model: "test" })).toEqual({ action: "click", x: 0.3, y: 0.7 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
