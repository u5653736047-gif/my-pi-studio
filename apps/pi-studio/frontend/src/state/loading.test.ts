import {
  createDelayedFlag,
  loadingDelayMs,
  loadingMinVisibleMs,
  type DelayedFlagClock,
} from "./loading";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

class FakeClock implements DelayedFlagClock {
  private time = 0;
  private sequence = 0;
  private readonly tasks = new Map<number, { at: number; callback: () => void }>();

  now(): number {
    return this.time;
  }

  schedule(callback: () => void, ms: number): unknown {
    this.sequence += 1;
    const handle = this.sequence;
    this.tasks.set(handle, { at: this.time + Math.max(0, ms), callback });
    return handle;
  }

  cancel(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  advance(ms: number): void {
    const target = this.time + ms;
    while (true) {
      let nextHandle: number | null = null;
      let nextTask: { at: number; callback: () => void } | null = null;
      for (const [handle, task] of this.tasks) {
        if (task.at <= target && (nextTask === null || task.at < nextTask.at)) {
          nextHandle = handle;
          nextTask = task;
        }
      }
      if (nextHandle === null || nextTask === null) break;
      this.tasks.delete(nextHandle);
      this.time = nextTask.at;
      nextTask.callback();
    }
    this.time = target;
  }
}

assertEqual(loadingDelayMs, 300, "default delay");
assertEqual(loadingMinVisibleMs, 500, "default minimum visible time");

const quickClock = new FakeClock();
const quick = createDelayedFlag({ clock: quickClock });
const quickEvents: boolean[] = [];
quick.subscribe((visible) => quickEvents.push(visible));
quick.set(true);
quickClock.advance(299);
assertEqual(quick.visible, false, "stays hidden before the delay");
quick.set(false);
quickClock.advance(1000);
assertEqual(quick.visible, false, "a wait shorter than the delay never shows");
assertEqual(quickEvents.length, 0, "a wait shorter than the delay never notifies");

const slowClock = new FakeClock();
const slow = createDelayedFlag({ clock: slowClock });
const slowEvents: boolean[] = [];
slow.subscribe((visible) => slowEvents.push(visible));
slow.set(true);
slowClock.advance(299);
assertEqual(slow.visible, false, "still hidden at 299ms");
slowClock.advance(1);
assertEqual(slow.visible, true, "shows at 300ms");
slow.set(false);
slowClock.advance(499);
assertEqual(slow.visible, true, "stays visible for the minimum duration");
slowClock.advance(1);
assertEqual(slow.visible, false, "hides after 500ms visible");
assertEqual(slowEvents.join(","), "true,false", "reports show and hide once each");

const replayClock = new FakeClock();
const replay = createDelayedFlag({ clock: replayClock });
replay.set(true);
replayClock.advance(300);
assertEqual(replay.visible, true, "shows after the delay");
replay.set(false);
replayClock.advance(100);
assertEqual(replay.visible, true, "keeps the minimum visible time pending");
replay.set(true);
replayClock.advance(200);
assertEqual(replay.visible, true, "stays visible when active again");
replay.set(false);
replayClock.advance(199);
assertEqual(replay.visible, true, "measures the minimum from the first show");
replayClock.advance(1);
assertEqual(replay.visible, false, "hides once the minimum elapsed");

const disposeClock = new FakeClock();
const disposed = createDelayedFlag({ clock: disposeClock });
disposed.set(true);
disposed.dispose();
disposeClock.advance(1000);
assertEqual(disposed.visible, false, "disposed flag never shows");

const zeroClock = new FakeClock();
const immediate = createDelayedFlag({ clock: zeroClock, delayMs: 0, minVisibleMs: 0 });
immediate.set(true);
assertEqual(immediate.visible, true, "zero delay shows at once");
immediate.set(false);
assertEqual(immediate.visible, false, "zero minimum hides at once");

console.log("loading state tests passed");
