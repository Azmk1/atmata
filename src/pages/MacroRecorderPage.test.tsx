import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MacroRecorderPage } from "./MacroRecorderPage";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import type {
  MacroDocument,
  MacroEvent,
  MacroPlaybackStatus,
  MacroSummary,
  RecorderStatus,
} from "../lib/types";

const mocks = vi.hoisted(() => ({
  recorderStart: vi.fn(),
  recorderStop: vi.fn(),
  recorderStatus: vi.fn(),
  recorderTake: vi.fn(),
  recorderDiscard: vi.fn(),
  macroNew: vi.fn(),
  macroList: vi.fn(),
  macroLoad: vi.fn(),
  macroSave: vi.fn(),
  macroDelete: vi.fn(),
  macroDuplicate: vi.fn(),
  macroRename: vi.fn(),
  macroExport: vi.fn(),
  macroImport: vi.fn(),
  macroRepair: vi.fn(),
  macroPlay: vi.fn(),
  macroPause: vi.fn(),
  macroResume: vi.fn(),
  macroStopPlayback: vi.fn(),
  macroPlaybackStatus: vi.fn(),
  inputSafetyStatus: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: mocks,
  errorMessage: (e: unknown) => (typeof e === "string" ? e : "error"),
  isTauri: () => true,
}));

const idleRecorder: RecorderStatus = {
  state: "idle",
  events: 0,
  elapsedMs: 0,
  dropped: 0,
  message: null,
};
const idlePlayback: MacroPlaybackStatus = {
  state: "idle",
  progress: { index: 0, eventCount: 0, repeat: 1, repeatCount: 1 },
  stats: { sent: 0, failed: 0 },
  message: null,
};

function makeDoc(events: MacroEvent[], name = "Clicks"): MacroDocument {
  return {
    schemaVersion: 1,
    id: "m-1-abc",
    name,
    createdAt: "2026-10-27T09:41:07Z",
    modifiedAt: "2026-10-27T09:41:07Z",
    events,
  };
}

const clickDoc = makeDoc([
  { delayMs: 0, type: "mouseDown", button: "left" },
  { delayMs: 40, type: "mouseUp", button: "left" },
]);

function renderPage() {
  render(<MacroRecorderPage settings={DEFAULT_SETTINGS} />);
}

function summary(doc: MacroDocument): MacroSummary {
  return {
    id: doc.id,
    name: doc.name,
    eventCount: doc.events.length,
    durationMs: doc.events.reduce((s, e) => s + e.delayMs, 0),
    modifiedAt: doc.modifiedAt,
  };
}

describe("MacroRecorderPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.recorderStatus.mockResolvedValue(idleRecorder);
    mocks.macroPlaybackStatus.mockResolvedValue(idlePlayback);
    mocks.macroList.mockResolvedValue([]);
    mocks.recorderStart.mockResolvedValue(undefined);
    mocks.recorderStop.mockResolvedValue(undefined);
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: false,
      target: null,
      error: null,
    });
    mocks.recorderDiscard.mockResolvedValue(undefined);
    mocks.macroSave.mockResolvedValue(undefined);
    mocks.macroPlay.mockResolvedValue(undefined);
    mocks.macroPause.mockResolvedValue(true);
    mocks.macroResume.mockResolvedValue(true);
    mocks.macroStopPlayback.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts idle with nothing to play", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("macro-recorder-state")).toHaveTextContent(
        "Idle",
      ),
    );
    expect(screen.getByTestId("macro-record")).toBeEnabled();
    expect(screen.getByTestId("macro-stop-record")).toBeDisabled();
    expect(screen.getByTestId("macro-play")).toBeDisabled();
    expect(screen.getByTestId("macro-empty-editor")).toBeInTheDocument();
  });

  it("starts a recording with keyboard input on", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("macro-record"));
    await waitFor(() =>
      expect(mocks.recorderStart).toHaveBeenCalledWith(true, "screen"),
    );
  });

  it("sends a mouse-only recording when keyboard recording is off", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("macro-record-keys"));
    fireEvent.click(screen.getByTestId("macro-record"));
    await waitFor(() =>
      expect(mocks.recorderStart).toHaveBeenCalledWith(false, "screen"),
    );
    expect(
      screen.getByText(/only mouse events are captured/i),
    ).toBeInTheDocument();
  });

  it("records window-client coordinates when that space is selected", async () => {
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: true,
      target: {
        hwnd: 10,
        pid: 42,
        processName: "ClickTarget.exe",
        title: "UDA Click Target",
        foreground: true,
        available: true,
      },
      error: null,
    });
    renderPage();
    fireEvent.change(screen.getByTestId("macro-coordinate-mode"), {
      target: { value: "window" },
    });
    expect(await screen.findByText(/UDA Click Target/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("macro-record"));
    await waitFor(() =>
      expect(mocks.recorderStart).toHaveBeenCalledWith(true, "window"),
    );
  });

  it("shows the recording state and event counter", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "recording",
      events: 42,
      elapsedMs: 3_400,
      dropped: 0,
      message: null,
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("macro-recorder-state")).toHaveTextContent(
        "Recording",
      ),
    );
    expect(screen.getByTestId("macro-recorder-events")).toHaveTextContent("42");
    expect(screen.getByTestId("macro-recorder-timer")).toHaveTextContent(
      "00:03.400",
    );
    expect(screen.getByTestId("macro-record")).toBeDisabled();
    expect(screen.getByTestId("macro-stop-record")).toBeEnabled();
    fireEvent.click(screen.getByTestId("macro-stop-record"));
    await waitFor(() => expect(mocks.recorderStop).toHaveBeenCalledTimes(1));
  });

  it("warns when events were dropped by the recorder", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "recording",
      events: 10,
      elapsedMs: 500,
      dropped: 7,
      message: null,
    });
    renderPage();
    expect(
      await screen.findByTestId("macro-recorder-dropped"),
    ).toHaveTextContent("7 events were dropped");
  });

  it("loads a finished recording into the editor for review", async () => {
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 2,
        elapsedMs: 1_200,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    mocks.recorderTake.mockResolvedValue(clickDoc);
    renderPage();

    fireEvent.click(await screen.findByTestId("macro-claim"));
    await waitFor(() => expect(mocks.recorderTake).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("macro-name")).toHaveValue("Clicks"),
    );
    expect(screen.getByTestId("macro-row-0")).toBeInTheDocument();
    expect(screen.getByTestId("macro-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("macro-play")).toBeEnabled();
  });

  it("does not take a recording silently on load", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "ready",
      events: 2,
      elapsedMs: 1_200,
      dropped: 0,
      message: null,
    });
    mocks.recorderTake.mockResolvedValue(clickDoc);
    renderPage();
    await screen.findByTestId("macro-claim");
    expect(mocks.recorderTake).not.toHaveBeenCalled();
  });

  it("asks before discarding an unsaved recording", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    mocks.recorderStatus.mockResolvedValue({
      state: "ready",
      events: 2,
      elapsedMs: 500,
      dropped: 0,
      message: null,
    });
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-discard-recording"));
    expect(mocks.recorderDiscard).not.toHaveBeenCalled();
  });

  it("saves edits made in the timeline", async () => {
    mocks.recorderTake.mockResolvedValue(clickDoc);
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 2,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");

    fireEvent.change(screen.getByTestId("macro-delay-0"), {
      target: { value: "250" },
    });
    expect(screen.getByTestId("macro-dirty")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("macro-save"));

    await waitFor(() => expect(mocks.macroSave).toHaveBeenCalledTimes(1));
    const saved = mocks.macroSave.mock.calls[0][0] as MacroDocument;
    expect(saved.events[0].delayMs).toBe(250);
  });

  it("edits a label and shows it in the row", async () => {
    mocks.recorderTake.mockResolvedValue(clickDoc);
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 2,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");
    fireEvent.change(screen.getByTestId("macro-label-0"), {
      target: { value: "Open menu" },
    });
    expect(screen.getByTestId("macro-label-0")).toHaveValue("Open menu");
  });

  it("reorders events and flags a sequence that becomes invalid", async () => {
    const twoKeys = makeDoc([
      { delayMs: 0, type: "keyDown", key: "A" },
      { delayMs: 5, type: "keyUp", key: "A" },
      { delayMs: 5, type: "keyDown", key: "B" },
      { delayMs: 5, type: "keyUp", key: "B" },
    ]);
    mocks.recorderTake.mockResolvedValue(twoKeys);
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 4,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");

    expect(screen.getByTestId("macro-label-0")).toHaveAttribute(
      "placeholder",
      "A down",
    );
    fireEvent.click(screen.getByTestId("macro-down-0"));
    expect(screen.getByTestId("macro-label-0")).toHaveAttribute(
      "placeholder",
      "A up",
    );
    expect(screen.getByTestId("macro-validation")).toHaveTextContent(
      /never pressed/,
    );
  });

  it("blocks playback when deleting an event unbalances the sequence", async () => {
    mocks.recorderTake.mockResolvedValue(clickDoc);
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 2,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");

    fireEvent.click(screen.getByTestId("macro-delete-1"));
    expect(screen.getByTestId("macro-validation")).toHaveTextContent(
      /still pressed/,
    );
    expect(screen.getByTestId("macro-play")).toBeDisabled();
    expect(screen.getByTestId("macro-save")).toBeDisabled();
    expect(mocks.macroPlay).not.toHaveBeenCalled();
  });

  it("repairs an unbalanced sequence without inventing events", async () => {
    const broken = makeDoc([
      { delayMs: 0, type: "mouseDown", button: "left" },
      { delayMs: 10, type: "mouseUp", button: "left" },
      { delayMs: 10, type: "keyDown", key: "Shift" },
    ]);
    const fixed = makeDoc([
      { delayMs: 0, type: "mouseDown", button: "left" },
      { delayMs: 10, type: "mouseUp", button: "left" },
    ]);
    mocks.recorderTake.mockResolvedValue(broken);
    mocks.macroRepair.mockResolvedValue({
      document: fixed,
      removed: 1,
      notes: ["Removed 1 press event(s) that were never released."],
    });
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 3,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");

    fireEvent.click(screen.getByTestId("macro-repair"));
    await waitFor(() => expect(mocks.macroRepair).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("macro-notice")).toHaveTextContent(
        "Removed 1 press event",
      ),
    );
    expect(screen.getByTestId("macro-play")).toBeEnabled();
  });

  it("plays the editor's macro with the chosen settings", async () => {
    mocks.recorderTake.mockResolvedValue(clickDoc);
    mocks.recorderStatus
      .mockResolvedValueOnce({
        state: "ready",
        events: 2,
        elapsedMs: 500,
        dropped: 0,
        message: null,
      })
      .mockResolvedValue(idleRecorder);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-claim"));
    await screen.findByTestId("macro-row-0");

    fireEvent.change(screen.getByTestId("macro-play-speed"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByTestId("macro-play-repeat"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByTestId("macro-play"));

    await waitFor(() => expect(mocks.macroPlay).toHaveBeenCalledTimes(1));
    expect(mocks.macroPlay).toHaveBeenCalledWith(clickDoc, 3, 2, 0);
  });

  it("shows playback progress and controls pause, resume and stop", async () => {
    mocks.macroPlaybackStatus.mockResolvedValue({
      state: "running",
      progress: { index: 4, eventCount: 10, repeat: 2, repeatCount: 3 },
      stats: { sent: 14, failed: 0 },
      message: null,
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("macro-playback-state")).toHaveTextContent(
        "Playing",
      ),
    );
    expect(screen.getByTestId("macro-play-position")).toHaveTextContent(
      "5 / 10",
    );
    expect(screen.getByTestId("macro-play-repeat-index")).toHaveTextContent(
      "2 / 3",
    );
    expect(screen.getByTestId("macro-play-sent")).toHaveTextContent("14");

    fireEvent.click(screen.getByTestId("macro-pause"));
    await waitFor(() => expect(mocks.macroPause).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("macro-stop-playback"));
    await waitFor(() =>
      expect(mocks.macroStopPlayback).toHaveBeenCalledTimes(1),
    );
  });

  it("enables Resume only while paused", async () => {
    mocks.macroPlaybackStatus.mockResolvedValue({
      state: "paused",
      progress: { index: 1, eventCount: 4, repeat: 1, repeatCount: 1 },
      stats: { sent: 1, failed: 0 },
      message: null,
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("macro-playback-state")).toHaveTextContent(
        "Paused",
      ),
    );
    expect(screen.getByTestId("macro-resume")).toBeEnabled();
    expect(screen.getByTestId("macro-pause")).toBeDisabled();
    fireEvent.click(screen.getByTestId("macro-resume"));
    await waitFor(() => expect(mocks.macroResume).toHaveBeenCalledTimes(1));
  });

  it("shows a playback error", async () => {
    mocks.macroPlaybackStatus.mockResolvedValue({
      state: "error",
      progress: { index: 0, eventCount: 2, repeat: 1, repeatCount: 1 },
      stats: { sent: 0, failed: 1 },
      message: "Could not send mouse input: denied",
    });
    renderPage();
    expect(
      await screen.findByTestId("macro-playback-message"),
    ).toHaveTextContent("Could not send mouse input: denied");
    expect(screen.getByTestId("macro-playback-state")).toHaveTextContent(
      "Error",
    );
  });

  it("opens a saved macro from the library", async () => {
    mocks.macroList.mockResolvedValue([summary(clickDoc)]);
    mocks.macroLoad.mockResolvedValue(clickDoc);
    renderPage();
    fireEvent.click(await screen.findByTitle("Open Clicks"));
    await waitFor(() =>
      expect(mocks.macroLoad).toHaveBeenCalledWith("m-1-abc"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("macro-name")).toHaveValue("Clicks"),
    );
  });

  it("imports pasted JSON as a new macro", async () => {
    const imported = makeDoc(
      [
        { delayMs: 0, type: "keyDown", key: "A" },
        { delayMs: 5, type: "keyUp", key: "A" },
      ],
      "Imported",
    );
    mocks.macroImport.mockResolvedValue(imported);
    renderPage();
    fireEvent.change(await screen.findByTestId("macro-import-json"), {
      target: { value: '{"schemaVersion":1}' },
    });
    fireEvent.click(screen.getByTestId("macro-import-paste"));
    await waitFor(() =>
      expect(mocks.macroImport).toHaveBeenCalledWith('{"schemaVersion":1}'),
    );
    await waitFor(() =>
      expect(screen.getByTestId("macro-name")).toHaveValue("Imported"),
    );
  });

  it("shows a clear error when an import is rejected", async () => {
    mocks.macroImport.mockRejectedValue("This is not a valid macro file: EOF");
    renderPage();
    fireEvent.change(await screen.findByTestId("macro-import-json"), {
      target: { value: "{}" },
    });
    fireEvent.click(screen.getByTestId("macro-import-paste"));
    expect(await screen.findByTestId("macro-library-error")).toHaveTextContent(
      "not a valid macro file",
    );
  });

  it("deletes a saved macro only after confirmation", async () => {
    mocks.macroList.mockResolvedValue([summary(clickDoc)]);
    vi.mocked(window.confirm).mockReturnValue(false);
    renderPage();
    fireEvent.click(await screen.findByTestId("macro-delete-saved-Clicks"));
    expect(mocks.macroDelete).not.toHaveBeenCalled();

    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByTestId("macro-delete-saved-Clicks"));
    await waitFor(() =>
      expect(mocks.macroDelete).toHaveBeenCalledWith("m-1-abc"),
    );
  });

  it("reports a backend failure from the recorder as an alert", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "failed",
      events: 0,
      elapsedMs: 0,
      dropped: 0,
      message: "Windows refused to install the input hook.",
    });
    renderPage();
    expect(
      await screen.findByTestId("macro-recorder-message"),
    ).toHaveTextContent("refused to install");
    expect(screen.getByTestId("macro-record")).toBeEnabled();
  });

  it("explains that Record is unavailable while a recording waits to be reviewed", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "ready",
      events: 4,
      elapsedMs: 900,
      dropped: 0,
      message: null,
    });
    renderPage();
    await screen.findByTestId("macro-claim");
    expect(screen.getByTestId("macro-record")).toBeDisabled();
  });

  // Phase 2C usability regressions: recording during playback, a stale-looking
  // timer, and indistinguishable library rows.
  it("disables Record while playback is paused and says why", async () => {
    mocks.macroPlaybackStatus.mockResolvedValue({
      state: "paused",
      progress: { index: 1, eventCount: 4, repeat: 1, repeatCount: 1 },
      stats: { sent: 1, failed: 0 },
      message: null,
    });
    renderPage();
    await screen.findByText("Paused");
    expect(screen.getByTestId("macro-record")).toBeDisabled();
    expect(screen.getByTestId("macro-record-blocked")).toHaveTextContent(
      "Recording is unavailable while macro playback is paused",
    );
  });

  it("disables Record while playback is running", async () => {
    mocks.macroPlaybackStatus.mockResolvedValue({
      state: "running",
      progress: { index: 0, eventCount: 4, repeat: 1, repeatCount: 1 },
      stats: { sent: 0, failed: 0 },
      message: null,
    });
    renderPage();
    await screen.findByText("Playing");
    expect(screen.getByTestId("macro-record")).toBeDisabled();
    expect(screen.getByTestId("macro-record-blocked")).toHaveTextContent(
      "macro playback is running",
    );
  });

  it("labels a retained duration as the last recording instead of live time", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "idle",
      events: 6,
      elapsedMs: 2400,
      dropped: 0,
      message: null,
    });
    renderPage();
    const label = await screen.findByTestId("macro-recorder-timer-label");
    expect(screen.getByTestId("macro-recorder-timer")).toHaveTextContent(
      "00:02.400",
    );
    expect(label).toHaveTextContent("Last recording");
  });

  it("labels the duration as elapsed while recording", async () => {
    mocks.recorderStatus.mockResolvedValue({
      state: "recording",
      events: 3,
      elapsedMs: 1200,
      dropped: 0,
      message: null,
    });
    renderPage();
    await screen.findByText("Recording");
    expect(screen.getByTestId("macro-recorder-timer-label")).toHaveTextContent(
      "Elapsed",
    );
  });

  it("tells same-named saved macros apart by id and saved date", async () => {
    const first = summary(clickDoc);
    const second = {
      ...summary(clickDoc),
      id: "m-1-def",
      modifiedAt: "2026-11-02T08:12:00Z",
    };
    mocks.macroList.mockResolvedValue([first, second]);
    renderPage();
    const rows = await screen.findAllByTestId("macro-meta-Clicks");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("#-1-abc");
    expect(rows[0]).toHaveTextContent("2026-10-27 09:41");
    expect(rows[1]).toHaveTextContent("#-1-def");
    expect(rows[1]).toHaveTextContent("2026-11-02 08:12");
  });
});
