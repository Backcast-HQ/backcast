// Running a few things at a time (ADR 0059): what a plugin asks for can't take more than its share.
import { describe, expect, it } from "vitest";
import { atMost, TooManyWaitingError } from "../src/turns.ts";

function held() {
  let release: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (release = resolve));
  return { done, release: () => release() };
}

describe("atMost", () => {
  it("runs a few at a time, the rest in order, and frees a slot when one fails", async () => {
    const turn = atMost(2);
    const started: number[] = [];
    const jobs = [held(), held(), held(), held()];
    const runs = jobs.map((job, i) =>
      turn(async () => {
        started.push(i);
        await job.done;
        if (i === 0) throw new Error("broke");
        return i;
      }).catch((e: Error) => e.message),
    );
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    jobs[0]?.release();
    expect(await runs[0]).toBe("broke");
    expect(started).toEqual([0, 1, 2]);
    for (const job of jobs) job.release();
    expect(await Promise.all(runs)).toEqual(["broke", 1, 2, 3]);
  });

  it("turns away one that would wait behind too many", async () => {
    const turn = atMost(1, 1);
    const job = held();
    const first = turn(() => job.done);
    const second = turn(async () => "second");
    await expect(turn(async () => "third")).rejects.toThrow(TooManyWaitingError);
    job.release();
    await first;
    expect(await second).toBe("second");
    expect(await turn(async () => "later")).toBe("later");
  });
});
