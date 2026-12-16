import {
  ActionSpinMotion,
  actionSpinDegreesPerSecond,
  actionSpinMinTurnMs,
} from "./action-spin";

function assertEqual<T>(actual: T, expected: T, message: string, tolerance = 1e-6): void {
  if (typeof actual === "number" && typeof expected === "number") {
    if (Math.abs(actual - expected) > tolerance) {
      throw new Error(`${message}: expected ${expected}, got ${actual}`);
    }
    return;
  }
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(actionSpinMinTurnMs, 640, "minimum turn duration");
assertEqual(actionSpinDegreesPerSecond, 600, "cruise speed");

const instant = new ActionSpinMotion();
instant.start(0);
assertEqual(instant.sample(0).angle, 0, "starts upright");
instant.requestStop(0);
assertEqual(instant.sample(639).done, false, "never finishes before 640ms");
assertEqual(instant.sample(639).angle < 360, true, "still inside the first turn at 639ms");
const instantDone = instant.sample(10000);
assertEqual(instantDone.done, true, "finishes after one whole turn");
assertEqual(instantDone.angle, 360, "an instant stop ends on one whole turn");

const steady = new ActionSpinMotion();
steady.start(1000);
assertEqual(steady.active, true, "active after start");
const atOneSecond = steady.sample(2000).angle;
const atElevenHundred = steady.sample(2100).angle;
assertEqual(atElevenHundred - atOneSecond, 60, "cruises at about 600 degrees per second", 0.01);
assertEqual(steady.active, true, "keeps running without a stop request");

const long = new ActionSpinMotion();
long.start(0);
long.requestStop(1000);
const angleAtStop = long.sample(1000).angle;
assertEqual(angleAtStop > 360 && angleAtStop < 720, true, "stop lands inside the second turn");
let lastAngle = 0;
let finalSample = { angle: 0, done: false };
for (let ms = 0; ms <= 4000; ms += 10) {
  const sample = long.sample(ms);
  if (sample.angle < lastAngle - 1e-6) throw new Error(`angle went backwards at ${ms}ms`);
  lastAngle = sample.angle;
  if (sample.done) {
    finalSample = sample;
    break;
  }
}
assertEqual(finalSample.done, true, "long spin finishes");
assertEqual(finalSample.angle % 360, 0, "a long spin ends on a whole turn");
assertEqual(finalSample.angle, 720, "the long spin ends on the next whole turn");

const repeatedStop = new ActionSpinMotion();
repeatedStop.start(0);
repeatedStop.requestStop(700);
repeatedStop.requestStop(900);
const repeatedFinal = repeatedStop.sample(5000);
assertEqual(repeatedFinal.angle, 720, "repeated stop requests keep the first stop time");

const idle = new ActionSpinMotion();
assertEqual(idle.sample(500).done, true, "an unstarted motion is idle");

console.log("action spin state tests passed");
